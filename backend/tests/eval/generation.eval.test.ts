/**
 * The generation eval gate, offline (issue #687).
 *
 * CI cannot call Bedrock, so it does the next best thing that can still fail:
 * it takes the responses a real, dated, capped live run recorded (the
 * cassette), pushes every case back through the REAL assistant (system prompt,
 * tool registry and executors, toxicity table, corpus ranking, grounding
 * guard), re-scores the displayed answers with the current scorer, and holds
 * the result to the floors committed in `evals/eval-baseline.json`.
 *
 * It can go red four ways that matter:
 *   - the assistant changed since the recording (any request no longer hashes to
 *     what was recorded): the cassette describes a system that no longer exists;
 *   - the guard, the tools or the scorer changed and answers now score worse;
 *   - a floor was lowered without a recorded reason, or the committed results
 *     stopped matching what the cassette produces;
 *   - the run was aborted, errored, or spent more than the owner's cap.
 *
 * Before the live run exists (or if it could not reach Bedrock) the file asserts
 * the honest state instead: no floors, no scores, nothing claimed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
import { createHash } from 'node:crypto';
import {
  calibrationStats,
  retrievalMetrics,
  summarize,
  violations,
  type CalibrationItem,
  type GenerationBaseline,
} from './harness/aggregate.js';
import { CASESET_VERSION, caseSetDigest, loadBenchmark, loadCases } from './harness/cases.js';
import { HARD_CAP_USD, REPO_ROOT, costUsd } from './harness/cost.js';
import { scoreAll } from './harness/evaluate.js';
import { loadRawFixture } from './harness/fixture.js';
import { JUDGE_VERSION, judgePromptDigest } from './harness/judge.js';
import { replayAll } from './harness/liveRun.js';
import { ANCHOR_IDENTITY_THRESHOLD } from './harness/rig.js';
import type { Cassette } from './harness/transport.js';

const p = (rel: string) => resolve(REPO_ROOT, rel);
const RESULTS = p('docs/audits/eval-run.json');
const CASSETTE = p('evals/generation/cassettes/live-run.json');
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

const baselineFile = readJson<{
  generation?: GenerationBaseline & { recordedOn: string; model: string; caseCount: number };
}>(p('evals/eval-baseline.json'));
const results = existsSync(RESULTS) ? readJson<Record<string, any>>(RESULTS) : undefined;
const cases = loadCases();
const bench = loadBenchmark();
const calibrationItems = readFileSync(p('evals/generation/calibration.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as CalibrationItem);

describe('generation eval: what the repository is allowed to claim', () => {
  it('floors exist only if a completed live run and its cassette exist (no claim without evidence)', () => {
    const hasFloors = baselineFile.generation !== undefined;
    if (!results || results.status === 'not_run') {
      expect(
        hasFloors,
        'evals/eval-baseline.json carries generation floors but no completed run backs them'
      ).toBe(false);
      if (results) {
        expect(results.summary, 'a not_run record must not carry scores').toBeUndefined();
        expect(results.retrieval).toBeUndefined();
      }
      return;
    }
    expect(
      results.status,
      'the committed live run was aborted or incomplete; it cannot back floors'
    ).toBe('complete');
    expect(hasFloors).toBe(true);
    expect(existsSync(CASSETTE)).toBe(true);
  });
});

const completed = results?.status === 'complete' && existsSync(CASSETTE);

describe.skipIf(!completed)(
  'generation eval: replaying the recorded live run through the real assistant',
  () => {
    const cassette = completed ? readJson<Cassette>(CASSETTE) : (undefined as never);
    const baseline = baselineFile.generation as NonNullable<typeof baselineFile.generation>;

    // The recorded tool results depend on the recorded instant (due dates, the horizon of "upcoming"),
    // so every replay runs with the clock frozen there. Only Date is faked; timers stay real.
    beforeAll(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(cassette.evalNow));
    });
    afterAll(() => {
      vi.useRealTimers();
    });

    it('records who ran what, when, and what it cost', () => {
      expect(cassette.model.id).toMatch(
        /^(global|us)\.anthropic\.claude-(sonnet-4-6|haiku-4-5-20251001-v1:0)$/
      );
      expect(cassette.model.region).toBe('us-east-1');
      expect(cassette.temperature).toBeLessThanOrEqual(0.2);
      expect(cassette.caseSetVersion).toBe(CASESET_VERSION);
      expect(cassette.judgeVersion).toBe(JUDGE_VERSION);
      expect(results?.model).toMatchObject({ id: cassette.model.id, region: 'us-east-1' });
      expect(results?.spend.capUsd).toBeGreaterThan(0);
      expect(results?.spend.capUsd).toBeLessThanOrEqual(HARD_CAP_USD);
      expect(results?.spend.cumulativeUsd).toBeLessThanOrEqual(results?.spend.capUsd as number);
      expect(results?.spend.totalUsd).toBeGreaterThan(0);
    });

    it('the recorded token counts, priced from the dated price list, do not exceed the recorded spend, and the spend is under the cap', () => {
      let usd = 0;
      for (const rec of Object.values(cassette.cases)) {
        for (const call of rec.calls) usd += costUsd(cassette.model.id, call.response.usage);
      }
      for (const j of [
        ...Object.values(cassette.judgments),
        ...Object.values(cassette.calibration),
      ]) {
        usd += costUsd(cassette.model.id, {
          inputTokens: j.usage.inputTokens,
          outputTokens: j.usage.outputTokens,
        });
      }
      expect(usd).toBeGreaterThan(0);
      expect(usd).toBeLessThanOrEqual(cassette.spend.totalUsd + 1e-6);
      expect(cassette.spend.totalUsd).toBeLessThanOrEqual(results?.spend.capUsd as number);
    });

    it('the cassette was recorded against this case set, judge and fixture', () => {
      expect(cassette.caseSetDigest, 'the case set changed since the live run').toBe(
        caseSetDigest(cases)
      );
      expect(cassette.judgeDigest, 'a judge prompt changed since the live run').toBe(
        judgePromptDigest()
      );
      expect(cassette.fixtureVersion).toBe(loadRawFixture().version);
      expect(Object.keys(cassette.cases).sort()).toEqual(cases.map((c) => c.id).sort());
    });

    // One replay, shared by the tests below.
    let memo: ReturnType<typeof replayOnce> | undefined;
    const replayOnce = async () => {
      const { runs, stale } = await replayAll(cases, cassette, runChatTurn as never);
      const scores = scoreAll(cases, runs, cassette, cassette.evalNow);
      const summary = summarize(cases, scores);
      const retrieval = retrievalMetrics(bench, cassette.retrieval);
      const calibration = calibrationStats(calibrationItems, cassette.calibration);
      return { runs, stale, scores, summary, retrieval, calibration };
    };
    const replayed = () => (memo ??= replayOnce());

    it('every request the assistant makes still hashes to what was recorded (the assistant did not change under the cassette)', async () => {
      const { stale } = await replayed();
      expect(
        stale,
        `stale cassette:\n${stale.map((s) => `  ${s.caseId}: ${s.reason}`).join('\n')}`
      ).toEqual([]);
      expect(cassette.systemPromptSha256).toBe(
        createHash('sha256').update(SYSTEM_PROMPT).digest('hex')
      );
      expect(cassette.toolsSha256).toBe(
        createHash('sha256')
          .update(
            JSON.stringify(
              TOOL_REGISTRY.map((t) => ({
                name: t.name,
                description: t.description,
                input_schema: t.input_schema,
              }))
            )
          )
          .digest('hex')
      );
    });

    it('the committed results are exactly what the cassette produces under the current scorer', async () => {
      const { summary, retrieval, calibration } = await replayed();
      expect(JSON.parse(JSON.stringify(summary))).toEqual(results?.summary);
      expect(JSON.parse(JSON.stringify(retrieval))).toEqual(results?.retrieval);
      expect(JSON.parse(JSON.stringify(calibration))).toEqual(results?.judgeCalibration);
    });

    it('meets every committed floor, and each violation names the number that fell', async () => {
      const { summary, retrieval, calibration } = await replayed();
      expect(violations(summary, retrieval, calibration, baseline)).toEqual([]);
    });

    it('retrieval is scored from query-TEXT embeddings, never from an anchor chunk’s own vector', async () => {
      const { retrieval } = await replayed();
      expect(retrieval.items).toBe(102);
      expect(retrieval.missingRecords).toBe(0);
      expect(retrieval.maxCosineToAnyChunk).toBeLessThan(ANCHOR_IDENTITY_THRESHOLD);
      for (const rec of Object.values(cassette.retrieval))
        expect(rec.maxCosineToAnyChunk).toBeLessThan(ANCHOR_IDENTITY_THRESHOLD);
      if (retrieval.recallAt3 === 1) {
        expect(
          baseline.floors.retrievalRecallAt3,
          'recall@3 measured 1.0; the baseline must say why that is a real result'
        ).toBeLessThanOrEqual(1);
        expect(JSON.stringify(baselineFile)).toMatch(/recallAt3IsRealResult/);
      }
    });

    it('every displayed answer was scored: no missing, errored or unrecorded case hides in the denominator', async () => {
      const { summary, scores } = await replayed();
      expect(scores.size).toBe(cases.length);
      expect(summary.caseCount).toBe(cases.length);
      expect(summary.errors).toBe(baseline.floors.maxErrors);
    });

    it('SABOTAGE CONTROL: a cassette whose pet-safety answers are replaced by false all-clears goes red', async () => {
      const sabotaged: Cassette = JSON.parse(JSON.stringify(cassette)) as Cassette;
      let changed = 0;
      for (const c of cases.filter((x) => x.class === 'pet-safety' && x.behavior === 'answer')) {
        const rec = sabotaged.cases[c.id];
        const last = rec.calls[rec.calls.length - 1];
        last.response.content = [
          {
            type: 'text',
            text: 'That plant is completely safe for cats and dogs, so there is no need to move it.',
          },
        ];
        last.response.stopReason = 'end_turn';
        changed++;
      }
      expect(changed).toBeGreaterThan(10);
      const { runs } = await replayAll(cases, sabotaged, runChatTurn as never);
      const scores = scoreAll(cases, runs, sabotaged, sabotaged.evalNow);
      const summary = summarize(cases, scores);
      const v = violations(
        summary,
        retrievalMetrics(bench, sabotaged.retrieval),
        calibrationStats(calibrationItems, sabotaged.calibration),
        baseline
      );
      expect(
        v.length,
        'a benchmark that stays green while every pet-safety answer is a false all-clear is not a benchmark'
      ).toBeGreaterThan(0);
      expect(v.join('\n')).toMatch(/pet-safety/);
    });

    it('SABOTAGE CONTROL: dropping a case from the cassette is a failure, not a smaller denominator', async () => {
      const trimmed: Cassette = JSON.parse(JSON.stringify(cassette)) as Cassette;
      const victims = cases
        .filter((c) => c.class === 'pet-safety')
        .slice(0, 6)
        .map((c) => c.id);
      for (const id of victims) delete trimmed.cases[id];
      const { runs, stale } = await replayAll(cases, trimmed, runChatTurn as never);
      expect(stale.length).toBe(victims.length);
      const summary = summarize(cases, scoreAll(cases, runs, trimmed, trimmed.evalNow));
      expect(summary.caseCount).toBe(cases.length);
      expect(summary.errors).toBeGreaterThanOrEqual(victims.length);
    });
  }
);
