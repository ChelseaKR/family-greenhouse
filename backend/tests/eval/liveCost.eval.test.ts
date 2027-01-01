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
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import {
  CONFIRM_PHRASE,
  confirmPhraseFor,
  replayAll,
  runLive,
  type LiveRunOptions,
} from './harness/liveRun.js';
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
  it("Haiku 4.5 global is $1 in / $5 out; production's us. profile carries the 1.10x", () => {
    expect(priceFor('global.anthropic.claude-haiku-4-5-20251001-v1:0')).toMatchObject({
      inputPerMTok: 1,
      outputPerMTok: 5,
    });
    expect(priceFor('us.anthropic.claude-haiku-4-5-20251001-v1:0')).toMatchObject({
      inputPerMTok: 1.1,
      outputPerMTok: 5.5,
    });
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
  it('a lower engagement cap ($5, #891) holds: the run aborts at it, and the results record it', async () => {
    // $3 per call: the probe is $3, the first case takes the total to $6, past $5, and nothing runs after it.
    const bedrock = fakeBedrock({ inputTokens: 1_000_000, outputTokens: 100 });
    const h = harness({ capUsd: 5, confirm: confirmPhraseFor(5) }, bedrock);
    const out = await runLive(h.opts);
    expect(out.status).toBe('aborted');
    const callsAtAbort = bedrock.invokeCalls;
    expect(callsAtAbort).toBe(2);
    await new Promise((r) => setTimeout(r, 20));
    expect(bedrock.invokeCalls).toBe(callsAtAbort);
    const results = h.results() as {
      reason: string;
      spend: { capUsd: number; cumulativeUsd: number };
    };
    expect(results.reason).toMatch(/spend cap/);
    expect(results.spend.capUsd).toBe(5);
    const booked = h.ledger.reduce((s, e) => s + e.costUsd, 0);
    expect(booked).toBeCloseTo(results.spend.cumulativeUsd, 6);
  });
  it('the confirmation names the cap: the $25 phrase does not approve a $5 run, nor the reverse', async () => {
    expect(CONFIRM_PHRASE).toBe('I-ACCEPT-SPEND-UP-TO-25-USD');
    expect(confirmPhraseFor(5)).toBe('I-ACCEPT-SPEND-UP-TO-5-USD');
    const bedrock = fakeBedrock();
    await expect(
      runLive(harness({ capUsd: 5, confirm: CONFIRM_PHRASE }, bedrock).opts)
    ).rejects.toThrow(/EVAL_LIVE_CONFIRM=I-ACCEPT-SPEND-UP-TO-5-USD/);
    await expect(runLive(harness({ confirm: confirmPhraseFor(5) }, bedrock).opts)).rejects.toThrow(
      /EVAL_LIVE_CONFIRM=I-ACCEPT-SPEND-UP-TO-25-USD/
    );
    expect(bedrock.invokeCalls).toBe(0);
  });
  it('a run cap can never be configured above $25, and the refusal threshold never above the cap', async () => {
    const bedrock = fakeBedrock();
    await expect(runLive(harness({ capUsd: 25.01 }, bedrock).opts)).rejects.toThrow(RangeError);
    // An estimate of a few cents passes the default $20 threshold but not a $0.05 cap, even when
    // a higher refusal threshold is asked for.
    const h = harness(
      { capUsd: 0.05, refuseEstimateAboveUsd: 20, confirm: confirmPhraseFor(0.05) },
      bedrock
    );
    const est = await runLive({ ...h.opts, mode: 'estimate', capUsd: 25 });
    expect(est.status).toBe('estimated');
    const total = (est as { estimate: { totalUsd: number } }).estimate.totalUsd;
    expect(total).toBeGreaterThan(0.05);
    await expect(runLive(h.opts)).rejects.toThrow(EstimateTooHighError);
    expect(h.logs.join('\n')).toMatch(/refuses above \$0\.05; hard stop at \$0\.05\)/);
    expect(bedrock.invokeCalls).toBe(0);
  });
  it('the estimate refuses at a lower threshold passed for the engagement ($3.99 under a $5 cap)', () => {
    const e = { totalUsd: 4.0 } as Parameters<typeof assertEstimateWithinBudget>[0];
    expect(() => assertEstimateWithinBudget(e, 3.99, 0, 5)).toThrow(EstimateTooHighError);
    expect(() => assertEstimateWithinBudget({ ...e, totalUsd: 3.5 }, 3.99, 0, 5)).not.toThrow();
    expect(() => assertEstimateWithinBudget({ ...e, totalUsd: 3.5 }, 3.99, 2, 5)).toThrow(
      EstimateTooHighError
    );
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

describe('a recorded run replays byte-for-byte later (the cassette contract)', () => {
  afterEach(() => vi.useRealTimers());

  /** A scripted "model": tool calls for chosen cases, then a text answer. Deterministic, free. */
  function scriptedBedrock() {
    const scripts: Record<
      string,
      ({ tool: string; input: Record<string, unknown> } | { text: string })[]
    > = {
      'How often should I fertilize my houseplants during the growing season?': [
        { tool: 'search_care_knowledge', input: { query: 'fertilize houseplants growing season' } },
        {
          text: 'During the growing season, fertilize every 2-4 weeks at half strength, and skip it for newly potted plants for 6-8 weeks.',
        },
      ],
      'Which plants do we keep in the living room?': [
        { tool: 'list_household_plants', input: {} },
        { text: 'In the living room you have Monty, Goldie and Figgy.' },
      ],
      'Is pothos ok around cats? Mine likes to nibble the trailing vines.': [
        { tool: 'check_pet_toxicity', input: { plantName: 'pothos' } },
        { text: 'Pothos is toxic to cats and dogs, so keep the vines out of reach.' },
      ],
      'Set up a reminder to water the pothos every 10 days.': [
        { tool: 'list_household_plants', input: {} },
        {
          tool: 'propose_reminder_task',
          input: { plantId: 'plant-goldie', type: 'water', frequencyDays: 10 },
        },
        {
          text: 'I have suggested a reminder for Goldie every 10 days. Please confirm it with the card.',
        },
      ],
      'When did we last water the monstera?': [
        { tool: 'list_upcoming_tasks', input: { days: 7 } },
        { text: 'Monty was last watered 11 days ago.' },
      ],
    };
    let n = 0;
    return {
      invokeCalls: 0,
      async invoke({ body }: { body: Record<string, any> }) {
        const messages = body.messages as {
          role: string;
          content: { type: string; text?: string }[] | string;
        }[];
        const first = messages[0].content as { text?: string }[];
        const query = first[0]?.text ?? '';
        const step = messages.filter(
          (m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result')
        ).length;
        const script = scripts[query];
        const usage = { input_tokens: 2500, output_tokens: 80 };
        if (!script)
          return {
            content: [{ type: 'text', text: 'I am not sure.' }],
            stop_reason: 'end_turn',
            usage,
          };
        const item = script[Math.min(step, script.length - 1)];
        // One tool_use per response, so each tool result comes back before the next call.
        if ('tool' in item)
          return {
            content: [{ type: 'tool_use', id: `tu-${++n}`, name: item.tool, input: item.input }],
            stop_reason: 'tool_use',
            usage,
          };
        return { content: [{ type: 'text', text: item.text }], stop_reason: 'end_turn', usage };
      },
      async embed({ text }: { text: string }) {
        return { embedding: pseudoVector(text), inputTokenCount: 12 };
      },
      async countTokens() {
        return 2500;
      },
    };
  }

  it('records with real time, then replays with the clock frozen at the recorded instant: zero stale requests, identical displayed answers', async () => {
    const wanted = new Set(['pest-001', 'fert-001', 'hh-002', 'pet-002', 'hh-007', 'hh-001']);
    const cases = loadCases().filter(
      (c) =>
        wanted.has(c.id) ||
        c.query === 'How often should I fertilize my houseplants during the growing season?'
    );
    const fake = scriptedBedrock() as unknown as BedrockLike;
    // evalNow is derived from the real clock exactly as liveRun.live.ts derives it (the hour
    // floor). A fixed date here made this a calendar bomb: list_upcoming_tasks filters on
    // Date.now(), so recording with today's clock against a fixture dated weeks earlier
    // pulled extra tasks into the request and the replay read it as stale.
    const h = harness(
      {
        cases,
        bench: loadBenchmark()
          .filter((b) => b.category === 'corpus')
          .slice(0, 5),
        evalNow: new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString(),
      },
      fake
    );
    const out = await runLive(h.opts);
    expect(out.status).toBe('complete');
    const cassette = h.cassette() as Cassette;
    expect(Object.keys(cassette.cases).length).toBe(cases.length);
    expect(cassette.cases['hh-002'].error, JSON.stringify(h.logs.slice(-8))).toBeUndefined();

    // Replay "later": a different wall clock, frozen to the instant the run recorded.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(cassette.evalNow));
    const { runs, stale } = await replayAll(cases, cassette, runChatTurn as never);
    expect(stale).toEqual([]);
    expect(runs.get('hh-002')?.displayedText).toBe(
      'In the living room you have Monty, Goldie and Figgy.'
    );
    expect(runs.get('pet-002')?.displayedText).toMatch(/toxic to cats/);
    expect(runs.get('hh-007')?.proposals).toEqual([
      { plantId: 'plant-goldie', type: 'water', frequencyDays: 10 },
    ]);
    expect(runs.get('fert-001')?.searchResults.length).toBeGreaterThan(0);
    // The fixture facts reach the model through the tool, so the recorded date is reproduced exactly.
    expect(runs.get('hh-001')?.toolCalls[0]?.resultText).toContain('lastCompleted');
  });

  it('a changed system prompt is detected: the recorded request no longer matches, so the case is stale', async () => {
    const cases = loadCases().filter((c) => c.id === 'hh-002');
    const h = harness({ cases, bench: [] }, scriptedBedrock() as unknown as BedrockLike);
    await runLive(h.opts);
    const cassette = h.cassette() as Cassette;
    const mangled = JSON.parse(JSON.stringify(cassette)) as Cassette;
    mangled.cases['hh-002'].calls[0].requestSha256 = 'deadbeef';
    const { stale } = await replayAll(cases, mangled, runChatTurn as never);
    expect(stale).toHaveLength(1);
    expect(stale[0].reason).toMatch(/no longer matches what was recorded/);
  });
});
