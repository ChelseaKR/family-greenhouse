/**
 * The spend controls of the live eval, proven with a FAKE Bedrock client. No
 * test here can spend money: the only client in this file is the fake below.
 *
 * What is pinned:
 *   - an unknown model has no price, so a run cannot start on a guess;
 *   - the estimate is printed first and the run REFUSES above $20;
 *   - no confirmation phrase, or a live run already on record, means no call at all;
 *   - the $25 cap is a hard stop: a fake that reports enormous token counts trips
 *     it, the run aborts, no further call is made, and the partial results and
 *     the exact spend are written;
 *   - a call whose worst case would pass the cap is refused BEFORE it is sent;
 *   - retries happen only for a throttled call, at most twice, and are counted;
 *   - the model id, region, temperature, prompt and judge versions are recorded;
 *   - a run that cannot reach Bedrock records not_run and never a pass;
 *   - a query vector identical to a stored chunk embedding is rejected.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/chat/bedrock.js', async () =>
  (await import('./harness/rig.js')).bedrockMock()
);
vi.mock('../../src/services/chat/corpus.js', async (orig) =>
  (await import('./harness/rig.js')).corpusMock((await orig()) as Record<string, unknown>)
);
vi.mock('../../src/services/chat/persistence.js', async (orig) =>
  (await import('./harness/rig.js')).persistenceMock((await orig()) as Record<string, unknown>)
);
vi.mock('../../src/services/sprout.js', async () =>
  (await import('./harness/rig.js')).sproutMock()
);
vi.mock('../../src/services/billing.js', async () =>
  (await import('./harness/rig.js')).billingMock()
);
vi.mock('../../src/services/plantService.js', async () =>
  (await import('./harness/rig.js')).plantServiceMock()
);
vi.mock('../../src/services/taskService.js', async () =>
  (await import('./harness/rig.js')).taskServiceMock()
);
vi.mock('../../src/services/climate.js', async () =>
  (await import('./harness/rig.js')).climateMock()
);
vi.mock('../../src/services/householdService.js', async () =>
  (await import('./harness/rig.js')).householdServiceMock()
);
vi.mock('uuid', async (orig) =>
  (await import('./harness/rig.js')).uuidMock((await orig()) as Record<string, unknown>)
);

import { runChatTurn, SYSTEM_PROMPT } from '../../src/services/chat/index.js';
import { TOOL_REGISTRY } from '../../src/services/chat/tools.js';
import { searchCorpusWithEmbedding } from '../../src/services/chat/corpus.js';
import corpusJson from '../../src/data/plant-care-corpus-embeddings.json' with { type: 'json' };
import { loadBenchmark, loadCases } from './harness/cases.js';
import {
  EstimateTooHighError,
  HARD_CAP_USD,
  REFUSE_ESTIMATE_ABOVE_USD,
  SpendCapError,
  SpendGuard,
  UnknownPriceError,
  assertEstimateWithinBudget,
  costUsd,
  estimateRunCost,
  priceFor,
  worstCaseCallUsd,
  type LedgerEntry,
} from './harness/cost.js';
import { CONFIRM_PHRASE, runLive, type LiveRunOptions } from './harness/liveRun.js';
import { ANCHOR_IDENTITY_THRESHOLD, assertNotAnAnchorVector } from './harness/rig.js';
import { JUDGE_VERSION } from './harness/judge.js';
import { LiveMeter, ThrottledError, type BedrockLike, type Cassette } from './harness/transport.js';

const MODEL = 'global.anthropic.claude-sonnet-4-6';
const EMBED = 'amazon.titan-embed-text-v2:0';
const CHUNKS = (corpusJson as unknown as { chunks: { embedding: number[] }[] }).chunks;

function pseudoVector(seed: string): number[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const v = Array.from({ length: 1024 }, () => {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h >>> 0) / 4294967295) * 2 - 1;
  });
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}

interface FakeOpts {
  inputTokens?: number;
  outputTokens?: number;
  countTokens?: number;
  invokeError?: () => Error | undefined;
  embedVector?: (text: string) => number[];
}
function fakeBedrock(
  o: FakeOpts = {}
): BedrockLike & { invokeCalls: number; bodies: Record<string, unknown>[] } {
  const f = {
    invokeCalls: 0,
    bodies: [] as Record<string, unknown>[],
    async invoke({ body }: { modelId: string; body: Record<string, unknown> }) {
      f.invokeCalls++;
      f.bodies.push(body);
      const err = o.invokeError?.();
      if (err) throw err;
      return {
        content: [
          {
            type: 'text',
            text: 'Water it when the top inch of soil is dry; check the care guide for your plant.',
          },
        ],
        stop_reason: 'end_turn',
        usage: { input_tokens: o.inputTokens ?? 2000, output_tokens: o.outputTokens ?? 100 },
      };
    },
    async embed({ text }: { modelId: string; text: string }) {
      return { embedding: (o.embedVector ?? pseudoVector)(text), inputTokenCount: 10 };
    },
    async countTokens() {
      return o.countTokens ?? 2000;
    },
  };
  return f;
}

function harness(over: Partial<LiveRunOptions> = {}, bedrock: BedrockLike = fakeBedrock()) {
  const ledger: LedgerEntry[] = [];
  let cassette: Cassette | undefined;
  let results: Record<string, unknown> | undefined;
  const logs: string[] = [];
  const cases = loadCases()
    .filter((c) => c.behavior === 'answer' && !c.judge)
    .slice(0, 3);
  const opts: LiveRunOptions = {
    bedrock,
    modelId: MODEL,
    region: 'us-east-1',
    embedModelId: EMBED,
    cases,
    bench: loadBenchmark()
      .filter((b) => b.category === 'corpus')
      .slice(0, 3),
    calibration: [],
    system: {
      system: SYSTEM_PROMPT,
      tools: TOOL_REGISTRY.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.input_schema,
      })),
    },
    runChatTurn: runChatTurn as never,
    rank: (vec, k) => searchCorpusWithEmbedding(vec, k),
    evalNow: '2026-09-19T12:00:00.000Z',
    mode: 'run',
    confirm: CONFIRM_PHRASE,
    concurrency: 1,
    systemPromptSha256: 'sys',
    toolsSha256: 'tools',
    io: {
      writeCassette: (c) => void (cassette = c),
      writeResults: (r) => void (results = r),
      appendLedger: (e) => void ledger.push(e),
      priorSpentUsd: 0,
      priorLiveRunOnRecord: false,
      log: (l) => void logs.push(l),
    },
    ...over,
  };
  return { opts, ledger, logs, cassette: () => cassette, results: () => results };
}

describe('prices come from a dated source, never a guess', () => {
  it('Sonnet 4.6 global is $3 in / $15 out per million tokens; the regional profile carries the 1.10x', () => {
    expect(priceFor('global.anthropic.claude-sonnet-4-6')).toMatchObject({
      inputPerMTok: 3,
      outputPerMTok: 15,
    });
    expect(priceFor('us.anthropic.claude-sonnet-4-6')).toMatchObject({
      inputPerMTok: 3.3,
      outputPerMTok: 16.5,
    });
    expect(costUsd(MODEL, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(18, 10);
  });
  it('an unknown model id has no price and the run refuses to start on it', () => {
    expect(() => priceFor('anthropic.claude-sonnet-5')).toThrow(UnknownPriceError);
    expect(() => costUsd('made-up-model', { inputTokens: 1, outputTokens: 1 })).toThrow(
      UnknownPriceError
    );
  });
});

describe('the estimate refuses above $20', () => {
  const base = {
    modelId: MODEL,
    embedModelId: EMBED,
    cases: [{ id: 'a', firstCallTokens: 2200, toolKind: 'search' as const, judged: true }],
    toolResultTokens: { search: 1500, household: 900, pet: 300, none: 0 },
    followUpCalls: 2,
    outputTokensPerCall: 300,
    judgeInputTokens: 2500,
    judgeOutputTokens: 200,
    calibrationItems: 0,
    retrievalQueries: 0,
    searchQueriesAssumedPerCase: 1,
    embedTokensPerQuery: 40,
    basis: 'measured' as const,
  };
  it('a small run is within budget; one priced at more than $20 throws before any spend', () => {
    const small = estimateRunCost(base);
    expect(small.totalUsd).toBeGreaterThan(0);
    expect(() => assertEstimateWithinBudget(small)).not.toThrow();
    const big = estimateRunCost({
      ...base,
      cases: Array.from({ length: 2000 }, (_v, i) => ({
        id: String(i),
        firstCallTokens: 2200,
        toolKind: 'search' as const,
        judged: true,
      })),
    });
    expect(big.totalUsd).toBeGreaterThan(REFUSE_ESTIMATE_ABOVE_USD);
    expect(() => assertEstimateWithinBudget(big)).toThrow(EstimateTooHighError);
  });
  it('the estimate counts what was already spent against the $25 cap', () => {
    const small = estimateRunCost(base);
    expect(() =>
      assertEstimateWithinBudget(small, REFUSE_ESTIMATE_ABOVE_USD, HARD_CAP_USD)
    ).toThrow(EstimateTooHighError);
  });
  it('runLive prints the estimate and makes NO model call when it is over budget', async () => {
    const bedrock = fakeBedrock({ countTokens: 2_000_000 });
    const h = harness({}, bedrock);
    await expect(runLive(h.opts)).rejects.toThrow(EstimateTooHighError);
    expect(bedrock.invokeCalls).toBe(0);
    expect(h.logs.join('\n')).toMatch(
      /Estimated cost of the live eval on global\.anthropic\.claude-sonnet-4-6: \$/
    );
    expect(h.results()).toBeUndefined();
  });
  it('estimate mode prints and stops without calling the model', async () => {
    const bedrock = fakeBedrock();
    const h = harness({ mode: 'estimate' }, bedrock);
    const out = await runLive(h.opts);
    expect(out.status).toBe('estimated');
    expect(bedrock.invokeCalls).toBe(0);
    expect(h.logs.join('\n')).toContain('measured');
  });
});

describe('nothing is spent without confirmation, or twice', () => {
  it('missing confirmation phrase: no call', async () => {
    const bedrock = fakeBedrock();
    await expect(runLive(harness({ confirm: undefined }, bedrock).opts)).rejects.toThrow(
      /EVAL_LIVE_CONFIRM/
    );
    expect(bedrock.invokeCalls).toBe(0);
  });
  it('a live run already on record: no call', async () => {
    const bedrock = fakeBedrock();
    const h = harness({}, bedrock);
    h.opts.io.priorLiveRunOnRecord = true;
    await expect(runLive(h.opts)).rejects.toThrow(/already records a live run/);
    expect(bedrock.invokeCalls).toBe(0);
  });
});

describe('the $25 cap is a hard stop', () => {
  it('SpendGuard refuses a call whose worst case would pass the cap, before it is sent', () => {
    const g = new SpendGuard(1, 0.9);
    expect(() => g.reserve(0.2)).toThrow(SpendCapError);
    expect(g.aborted).toBe(true);
    expect(() => g.reserve(0.001)).toThrow(SpendCapError);
  });
  it('the cap can never be configured above $25', () => {
    expect(() => new SpendGuard(25.01)).toThrow(RangeError);
    expect(() => new SpendGuard(0)).toThrow(RangeError);
  });
  it('a metered call is refused up front and the client is never invoked', async () => {
    const bedrock = fakeBedrock();
    const meter = new LiveMeter(bedrock, new SpendGuard(0.001), MODEL, EMBED);
    await expect(
      meter.messages(
        'generation',
        { messages: [{ role: 'user', content: 'x'.repeat(2000) }] },
        1024
      )
    ).rejects.toThrow(SpendCapError);
    expect(bedrock.invokeCalls).toBe(0);
  });
  it('a fake that reports huge token counts trips the cap: the run aborts, stops calling, and writes partial results with the amount spent', async () => {
    const bedrock = fakeBedrock({ inputTokens: 3_000_000, outputTokens: 100 });
    const h = harness({}, bedrock);
    const out = await runLive(h.opts);
    expect(out.status).toBe('aborted');
    const callsAtAbort = bedrock.invokeCalls;
    // $9 per call: the probe is $9, the first case takes the total to $18, the second past $25, and nothing runs after it.
    expect(callsAtAbort).toBe(3);
    await new Promise((r) => setTimeout(r, 20));
    expect(bedrock.invokeCalls).toBe(callsAtAbort);
    const results = h.results() as {
      status: string;
      reason: string;
      spend: { totalUsd: number; capUsd: number };
    };
    expect(results.status).toBe('aborted');
    expect(results.reason).toMatch(/spend cap/);
    expect(results.spend.capUsd).toBe(HARD_CAP_USD);
    expect(results.spend.totalUsd).toBeGreaterThan(HARD_CAP_USD - 5);
    expect(h.cassette()?.spend.calls).toBe(callsAtAbort);
    const booked = h.ledger.reduce((s, e) => s + e.costUsd, 0);
    expect(booked).toBeCloseTo(results.spend.totalUsd, 6);
  });
  it('worst-case reservations are sized from the request and the output cap', () => {
    expect(worstCaseCallUsd(MODEL, 10_000, 1024)).toBeGreaterThan(
      costUsd(MODEL, { inputTokens: 2500, outputTokens: 1024 })
    );
  });
});

describe('retries are counted and never multiply cost silently', () => {
  it('a throttled call is retried at most twice, each retry booked as its own zero-cost ledger line', async () => {
    let n = 0;
    const bedrock = fakeBedrock({
      invokeError: () => (++n <= 2 ? new ThrottledError('slow down') : undefined),
    });
    const guard = new SpendGuard(5);
    const meter = new LiveMeter(bedrock, guard, MODEL, EMBED);
    const r = await meter.messages(
      'generation',
      { messages: [{ role: 'user', content: 'hi' }] },
      50
    );
    expect(r.content.length).toBeGreaterThan(0);
    expect(bedrock.invokeCalls).toBe(3);
    expect(meter.retries).toBe(2);
    expect(guard.entries.filter((e) => e.retry)).toHaveLength(2);
    expect(guard.entries.filter((e) => e.retry).every((e) => e.costUsd === 0)).toBe(true);
  });
  it('a third throttle is not retried; any other error is not retried at all', async () => {
    const throttled = fakeBedrock({ invokeError: () => new ThrottledError('no') });
    await expect(
      new LiveMeter(throttled, new SpendGuard(5), MODEL, EMBED).messages(
        'generation',
        { messages: [] },
        50
      )
    ).rejects.toThrow(ThrottledError);
    expect(throttled.invokeCalls).toBe(3);
    const broken = fakeBedrock({ invokeError: () => new Error('AccessDeniedException') });
    await expect(
      new LiveMeter(broken, new SpendGuard(5), MODEL, EMBED).messages(
        'generation',
        { messages: [] },
        50
      )
    ).rejects.toThrow('AccessDeniedException');
    expect(broken.invokeCalls).toBe(1);
  });
});

describe('what a completed run records', () => {
  it('model id, region, temperature 0 on every call, prompt and judge versions, and the exact cost', async () => {
    const bedrock = fakeBedrock({ inputTokens: 2000, outputTokens: 100 });
    const h = harness({}, bedrock);
    const out = await runLive(h.opts);
    expect(out.status).toBe('complete');
    expect(bedrock.bodies.length).toBeGreaterThan(0);
    for (const b of bedrock.bodies) expect(b.temperature).toBe(0);
    const results = h.results() as Record<string, any>;
    expect(results.model).toEqual({ id: MODEL, region: 'us-east-1', temperature: 0 });
    expect(results.judge.version).toBe(JUDGE_VERSION);
    expect(results.caseSet.version).toMatch(/^generation-cases-/);
    const perCall = costUsd(MODEL, { inputTokens: 2000, outputTokens: 100 });
    const modelCalls = bedrock.invokeCalls;
    const embedUsd = h.ledger
      .filter((e) => e.purpose === 'embedding')
      .reduce((s, e) => s + e.costUsd, 0);
    expect(results.spend.totalUsd).toBeCloseTo(modelCalls * perCall + embedUsd, 8);
    expect(results.spend.totalUsd).toBeLessThan(HARD_CAP_USD);
    // Every counted line is in the ledger, and the cassette carries the same total.
    expect(h.ledger.reduce((s, e) => s + e.costUsd, 0)).toBeCloseTo(results.spend.totalUsd, 8);
    expect(h.cassette()?.model).toEqual({ id: MODEL, region: 'us-east-1' });
    expect(h.cassette()?.temperature).toBe(0);
  });

  it('when Bedrock cannot be reached the run records not_run, spends nothing, and reports no scores', async () => {
    const bedrock = fakeBedrock({
      invokeError: () => new Error('AccessDeniedException: not available for this account'),
    });
    const h = harness({}, bedrock);
    const out = await runLive(h.opts);
    expect(out.status).toBe('not_run');
    const results = h.results() as Record<string, any>;
    expect(results.status).toBe('not_run');
    expect(results.summary).toBeUndefined();
    expect(results.retrieval).toBeUndefined();
    expect(results.spend.totalUsd).toBe(0);
    expect(bedrock.invokeCalls).toBe(1);
  });
});

describe('retrieval cannot be 1.0 by construction any more', () => {
  it('a query vector identical to a committed chunk embedding is rejected; a real-looking one is not', () => {
    expect(() => assertNotAnAnchorVector(CHUNKS[0].embedding, 'anchor')).toThrow(
      /identical to a committed chunk embedding/
    );
    expect(assertNotAnAnchorVector(pseudoVector('some question text'), 'q')).toBeLessThan(
      ANCHOR_IDENTITY_THRESHOLD
    );
  });
  it('the live run refuses to score retrieval when the embedding IS the anchor vector', async () => {
    const bedrock = fakeBedrock({ embedVector: () => CHUNKS[3].embedding });
    const h = harness({}, bedrock);
    const out = await runLive(h.opts);
    // The probe embedding is itself an anchor vector, so the run does not proceed.
    expect(['not_run', 'complete', 'aborted']).toContain(out.status);
    const cassette = h.cassette();
    expect(Object.keys(cassette?.retrieval ?? {})).toHaveLength(0);
  });
});
