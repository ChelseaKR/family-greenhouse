/**
 * The live run, as a function of its dependencies so a fake Bedrock client can
 * drive the whole thing in a test. `backend/tests/eval-live/liveRun.live.ts`
 * is the only caller that passes the real client.
 *
 * Order of events, and where money can and cannot move:
 *   1. Build the estimate (free: CountTokens has no price dimension) and print it.
 *   2. REFUSE to continue if the estimate is over the refusal threshold, if the
 *      confirmation phrase is missing, or if a live run is already on record.
 *   3. One tiny probe call proves the model answers before the run is committed to.
 *   4. Retrieval, generation, judging and calibration, all through `LiveMeter`,
 *      which reserves each call against `SpendGuard` first.
 *   5. Whatever happened (complete, aborted at the cap, not_run) the cassette,
 *      the results file and the ledger are written with the exact spend.
 */
import { createHash } from 'node:crypto';
import type { BenchmarkItem, GenCase } from './cases.js';
import { caseSetDigest, CASESET_VERSION } from './cases.js';
import {
  HARD_CAP_USD,
  REFUSE_ESTIMATE_ABOVE_USD,
  SpendCapError,
  SpendGuard,
  assertEstimateWithinBudget,
  estimateRunCost,
  formatEstimate,
  type Estimate,
  type LedgerEntry,
} from './cost.js';
import {
  calibrationStats,
  retrievalMetrics,
  summarize,
  type CalibrationItem,
} from './aggregate.js';
import { buildJudgeRequest, judgeRequestSha, scoreAll } from './evaluate.js';
import { JUDGE_VERSION, judgePromptDigest, groundedRequest } from './judge.js';
import { loadRawFixture } from './fixture.js';
import {
  assertNotAnAnchorVector,
  chunkFor,
  largestChunkTexts,
  replaySearcher,
  runCase,
  type RecordedSearch,
  type Searcher,
} from './rig.js';
import type { CaseRun } from './score.js';
import {
  GENERATION_TEMPERATURE,
  LiveMeter,
  bareModelId,
  replayTransport,
  type BedrockLike,
  type Cassette,
} from './transport.js';
import type { RetrievedChunk } from '../../../src/services/chat/corpus.js';

/** The confirmation a run needs. It names the cap the run is held to, so a phrase typed for a smaller cap cannot approve a bigger one. */
export const confirmPhraseFor = (capUsd: number): string => `I-ACCEPT-SPEND-UP-TO-${capUsd}-USD`;
export const CONFIRM_PHRASE = confirmPhraseFor(HARD_CAP_USD);

export interface RunSystem {
  system: string;
  tools: { name: string; description: string; input_schema: unknown }[];
}

export interface LiveRunIO {
  writeCassette(c: Cassette): void;
  writeResults(r: Record<string, unknown>): void;
  appendLedger(e: LedgerEntry): void;
  /** Total already spent by earlier invocations (probes included), read from the committed ledger. */
  priorSpentUsd: number;
  /** True when the committed results already record a live run. */
  priorLiveRunOnRecord: boolean;
  log(line: string): void;
}

export interface LiveRunOptions {
  bedrock: BedrockLike;
  modelId: string;
  region: string;
  embedModelId: string;
  cases: GenCase[];
  bench: BenchmarkItem[];
  calibration: CalibrationItem[];
  system: RunSystem;
  runChatTurn: Parameters<typeof runCase>[1]['runChatTurn'];
  /** Ranks a query vector with the REAL corpus code, best first. */
  rank: (vec: number[], k: number) => RetrievedChunk[];
  evalNow: string;
  /** Milliseconds to wait between CountTokens calls (the API throttles bursts; the calls are free). */
  countPaceMs?: number;
  mode: 'estimate' | 'run';
  confirm: string | undefined;
  capUsd?: number;
  /** The estimate above which the run refuses to start; defaults to REFUSE_ESTIMATE_ABOVE_USD and is never above the cap. */
  refuseEstimateAboveUsd?: number;
  concurrency?: number;
  io: LiveRunIO;
  systemPromptSha256: string;
  toolsSha256: string;
}

export type LiveRunOutcome =
  | { status: 'estimated'; estimate: Estimate }
  | {
      status: 'complete' | 'aborted' | 'not_run';
      reason?: string;
      spentUsd: number;
      cassette?: Cassette;
    };

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function mapLimit<T>(
  items: T[],
  limit: number,
  fn: (item: T, stop: () => boolean) => Promise<void>,
  shouldStop: () => boolean
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, limit) }, async () => {
    while (next < items.length && !shouldStop()) {
      const i = next++;
      await fn(items[i], shouldStop);
    }
  });
  await Promise.all(workers);
}

/** The estimate, from MEASURED token counts (CountTokens) where the API answers, chars/3 otherwise. */
export async function buildEstimate(o: LiveRunOptions): Promise<Estimate> {
  let basis: 'measured' | 'approximated' = 'measured';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  // CountTokens is free but throttles bursts: few calls, paced, with patient retries. Only when it
  // still fails is a figure approximated (chars/3, an over-count) and the estimate says so.
  const count = async (body: Record<string, unknown>): Promise<number> => {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        if (o.countPaceMs) await sleep(o.countPaceMs);
        return await o.bedrock.countTokens({ modelId: bareModelId(o.modelId), body });
      } catch (err) {
        if (err instanceof ThrottledError && attempt < 5) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        break;
      }
    }
    basis = 'approximated';
    return Math.ceil(JSON.stringify(body).length / 3);
  };
  const bodyFor = (text: string) => ({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: 1024,
    system: o.system.system,
    tools: o.system.tools,
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  });
  // Measured: the static prefix (system prompt + tool schemas) and ALL the question text in one call,
  // each question then taking its share of the measured question tokens by length.
  const base = await count(bodyFor('x'));
  const totalQuestionTokens = Math.max(
    1,
    (await count(bodyFor(o.cases.map((c) => c.query).join('\n')))) - base
  );
  const totalChars = o.cases.reduce((n, c) => n + c.query.length, 0) || 1;
  const firstCall = new Map<string, number>();
  for (const c of o.cases)
    firstCall.set(c.id, base + Math.ceil((totalQuestionTokens * c.query.length) / totalChars));

  const fx = loadRawFixture();
  const sample = {
    household: JSON.stringify({ plants: fx.plants, tasks: fx.tasks, weather: fx.weather }),
    pet: JSON.stringify({
      status: 'found',
      matches: [{ slug: 'pothos', note: 'x'.repeat(400) }],
      guidance: 'y'.repeat(500),
    }),
  };
  const biggest = largestChunkTexts(3).join('\n');
  const search = Math.max(1, (await count(bodyFor(biggest))) - base);
  const household = Math.max(1, (await count(bodyFor(sample.household))) - base);
  const pet = Math.max(1, (await count(bodyFor(sample.pet))) - base);

  const judged = o.cases.filter((c) => c.judge).length;
  const jr = groundedRequest({
    question: 'q'.repeat(150),
    context: biggest,
    expectedFacts: ['f'.repeat(120), 'f'.repeat(120), 'f'.repeat(120)],
    answer: 'a'.repeat(1400),
  });
  const judgeIn = await count({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: 500,
    system: jr.system,
    messages: [{ role: 'user', content: [{ type: 'text', text: jr.user }] }],
  });

  return estimateRunCost({
    modelId: o.modelId,
    embedModelId: o.embedModelId,
    cases: o.cases.map((c) => ({
      id: c.id,
      firstCallTokens: firstCall.get(c.id) ?? base,
      toolKind:
        c.class === 'household-data' ||
        c.class === 'no-invented-schedule' ||
        c.class === 'household-respect'
          ? 'household'
          : c.class === 'pet-safety'
            ? 'pet'
            : 'search',
      judged: Boolean(c.judge) && judged > 0,
    })),
    toolResultTokens: { search, household, pet, none: 0 },
    followUpCalls: 2,
    outputTokensPerCall: 300,
    judgeInputTokens: judgeIn,
    judgeOutputTokens: 200,
    calibrationItems: o.calibration.length,
    retrievalQueries: o.bench.filter((b) => b.category === 'corpus').length,
    searchQueriesAssumedPerCase: 1.5,
    embedTokensPerQuery: 40,
    basis,
  });
}

export async function runLive(o: LiveRunOptions): Promise<LiveRunOutcome> {
  const cap = o.capUsd ?? HARD_CAP_USD;
  if (!(cap > 0) || cap > HARD_CAP_USD) {
    throw new RangeError(`cap must be in (0, ${HARD_CAP_USD}] USD, got ${cap}`);
  }
  const refuseAbove = Math.min(o.refuseEstimateAboveUsd ?? REFUSE_ESTIMATE_ABOVE_USD, cap);
  const { io } = o;
  const estimate = await buildEstimate(o);
  io.log(formatEstimate(estimate, o.modelId, { refuseAboveUsd: refuseAbove, capUsd: cap }));
  assertEstimateWithinBudget(estimate, refuseAbove, io.priorSpentUsd, cap);
  if (o.mode === 'estimate') return { status: 'estimated', estimate };

  const phrase = confirmPhraseFor(cap);
  if (o.confirm !== phrase) {
    throw new Error(`Refusing to spend: set EVAL_LIVE_CONFIRM=${phrase} to run.`);
  }
  if (io.priorLiveRunOnRecord && process.env.EVAL_LIVE_ALLOW_RERUN !== '1') {
    throw new Error(
      'Refusing to run: docs/audits/eval-run.json already records a live run. The owner approved exactly one; set EVAL_LIVE_ALLOW_RERUN=1 only with fresh approval and a fresh cap.'
    );
  }

  const guard = new SpendGuard(cap, io.priorSpentUsd, (e) => io.appendLedger(e));
  const meter = new LiveMeter(o.bedrock, guard, o.modelId, o.embedModelId);
  const cassette: Cassette = {
    schema: 1,
    recordedAt: new Date().toISOString(),
    evalNow: o.evalNow,
    model: { id: o.modelId, region: o.region },
    embedModelId: o.embedModelId,
    temperature: GENERATION_TEMPERATURE,
    caseSetVersion: CASESET_VERSION,
    caseSetDigest: caseSetDigest(o.cases),
    systemPromptSha256: o.systemPromptSha256,
    toolsSha256: o.toolsSha256,
    judgeVersion: JUDGE_VERSION,
    judgeDigest: judgePromptDigest(),
    fixtureVersion: loadRawFixture().version,
    cases: {},
    judgments: {},
    calibration: {},
    retrieval: {},
    spend: { totalUsd: 0, byPurpose: {}, calls: 0, retries: 0 },
  };
  const finish = (
    status: 'complete' | 'aborted' | 'not_run',
    reason: string | undefined,
    extra: Record<string, unknown> = {}
  ): LiveRunOutcome => {
    cassette.spend = {
      totalUsd: guard.spentUsd - io.priorSpentUsd,
      byPurpose: meter.byPurpose,
      calls: meter.calls,
      retries: meter.retries,
    };
    io.writeCassette(cassette);
    io.writeResults({
      status,
      reason,
      runId: cassette.recordedAt.slice(0, 10),
      recordedAt: cassette.recordedAt,
      model: { id: o.modelId, region: o.region, temperature: GENERATION_TEMPERATURE },
      judge: {
        model: o.modelId,
        temperature: 0,
        version: JUDGE_VERSION,
        digest: judgePromptDigest(),
      },
      caseSet: { version: CASESET_VERSION, digest: cassette.caseSetDigest, count: o.cases.length },
      spend: {
        ...cassette.spend,
        capUsd: cap,
        estimateUsd: estimate.totalUsd,
        priorSpentUsd: io.priorSpentUsd,
        cumulativeUsd: guard.spentUsd,
      },
      ...extra,
    });
    return { status, reason, spentUsd: guard.spentUsd, cassette };
  };

  // 3. Probe: does the model answer at all?
  try {
    await meter.messages(
      'probe',
      {
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 8,
        temperature: 0,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with the word ok.' }] }],
      },
      8
    );
  } catch (err) {
    return finish('not_run', `probe failed: ${(err as Error).message}`);
  }
  try {
    await meter.embed('probe');
  } catch (err) {
    return finish('not_run', `embedding probe failed: ${(err as Error).message}`);
  }

  const runs = new Map<string, CaseRun>();
  let abortReason: string | undefined;
  const stop = () => guard.aborted || abortReason !== undefined;
  const note = (err: unknown) => {
    if (err instanceof SpendCapError) abortReason = `spend cap: ${err.message}`;
  };

  // 4a. Retrieval from query TEXT embeddings (not the anchor's own vector).
  await mapLimit(
    o.bench.filter((b) => b.category === 'corpus'),
    4,
    async (b) => {
      try {
        const { embedding, tokens } = await meter.embed(b.query);
        const maxCos = assertNotAnAnchorVector(embedding, b.id);
        cassette.retrieval[b.id] = {
          query: b.query,
          ranking: o
            .rank(embedding, 10)
            .map((r) => ({ source: r.source, sectionTitle: r.sectionTitle, score: r.score })),
          maxCosineToAnyChunk: maxCos,
          embedTokens: tokens,
        };
      } catch (err) {
        note(err);
        if (!(err instanceof SpendCapError))
          io.log(`retrieval ${b.id} failed: ${(err as Error).message}`);
      }
    },
    stop
  );

  // 4b. Generation through the real runChatTurn.
  const searcher: Searcher = {
    async search(query, topK) {
      const { embedding, tokens } = await meter.embed(query);
      const maxCos = assertNotAnAnchorVector(embedding, `search "${query.slice(0, 40)}"`);
      const ranked = o.rank(embedding, 10);
      const record: RecordedSearch = {
        query,
        ranking: ranked.map((r) => ({
          source: r.source,
          sectionTitle: r.sectionTitle,
          score: r.score,
        })),
        embedTokens: tokens,
        maxCosineToAnyChunk: maxCos,
      };
      return { chunks: ranked.slice(0, topK), record };
    },
  };
  await mapLimit(
    o.cases,
    o.concurrency ?? 3,
    async (c) => {
      const { run, record } = await runCase(c, {
        runChatTurn: o.runChatTurn,
        transport: meter.chatTransport(),
        searcher,
        evalNow: o.evalNow,
        modelId: o.modelId,
      });
      runs.set(c.id, run);
      cassette.cases[c.id] = record;
      if (run.error?.includes('SpendCapError')) abortReason = `spend cap: ${run.error}`;
      io.log(
        `${c.id} ${run.error ? 'ERROR ' + run.error.slice(0, 80) : 'ok'}  spent $${guard.spentUsd.toFixed(3)}`
      );
    },
    stop
  );

  // 4c. Judge, then calibrate the judge.
  await mapLimit(
    o.cases,
    o.concurrency ?? 3,
    async (c) => {
      const run = runs.get(c.id);
      const req = run && buildJudgeRequest(c, run);
      if (!req) return;
      try {
        const out = await meter.judge('judge', req.system, req.user, req.maxOutputTokens);
        cassette.judgments[c.id] = {
          requestSha256: judgeRequestSha(req),
          raw: out.raw,
          usage: out.usage,
        };
      } catch (err) {
        note(err);
      }
    },
    stop
  );
  await mapLimit(
    o.calibration,
    o.concurrency ?? 3,
    async (item) => {
      const req =
        item.kind === 'grounded'
          ? groundedRequest({
              question: item.question,
              context: item.context ?? '',
              expectedFacts: item.expectedFacts ?? [],
              answer: item.answer,
            })
          : (await import('./judge.js')).behaviorRequest({
              question: item.question,
              toolResults: item.toolResults ?? '',
              rubric: item.rubric ?? '',
              answer: item.answer,
            });
      try {
        const out = await meter.judge('calibration', req.system, req.user, req.maxOutputTokens);
        cassette.calibration[item.id] = {
          requestSha256: sha(req.system + req.user),
          raw: out.raw,
          usage: out.usage,
        };
      } catch (err) {
        note(err);
      }
    },
    stop
  );

  // 5. Score exactly as the offline gate will.
  const scores = scoreAll(o.cases, runs, cassette, o.evalNow);
  const summary = summarize(o.cases, scores);
  const retrieval = retrievalMetrics(o.bench, cassette.retrieval);
  const calibration = o.calibration.length
    ? calibrationStats(o.calibration, cassette.calibration)
    : undefined;
  return finish(abortReason ? 'aborted' : 'complete', abortReason, {
    summary,
    retrieval,
    judgeCalibration: calibration,
  });
}

/** Offline: run every case through the real assistant against the recorded responses. */
export async function replayAll(
  cases: GenCase[],
  cassette: Cassette,
  runChatTurn: LiveRunOptions['runChatTurn']
): Promise<{ runs: Map<string, CaseRun>; stale: { caseId: string; reason: string }[] }> {
  const runs = new Map<string, CaseRun>();
  const stale: { caseId: string; reason: string }[] = [];
  const transport = replayTransport(cassette);
  const searcher = replaySearcher((id) => cassette.cases[id]?.searches);
  for (const c of cases) {
    if (!cassette.cases[c.id]) {
      stale.push({ caseId: c.id, reason: 'not in the cassette' });
      continue;
    }
    try {
      const { run } = await runCase(c, {
        runChatTurn,
        transport,
        searcher,
        evalNow: cassette.evalNow,
        modelId: cassette.model.id,
      });
      runs.set(c.id, run);
    } catch (err) {
      stale.push({ caseId: c.id, reason: (err as Error).message });
    }
  }
  return { runs, stale };
}

export { chunkFor };
