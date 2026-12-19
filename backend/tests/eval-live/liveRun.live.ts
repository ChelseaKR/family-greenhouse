/**
 * The live eval: real Bedrock, real money, explicitly invoked, never in CI.
 *
 *   npm run eval:live:estimate    prints the cost estimate and stops (spends nothing)
 *   EVAL_LIVE_CONFIRM=I-ACCEPT-SPEND-UP-TO-5-USD npm run eval:live   (the phrase names this engagement's cap)
 *
 * This file only wires the real dependencies into `runLive` (harness/liveRun.ts),
 * where the estimate, the refusal threshold, the hard stop at the cap and the
 * one-run-only guard live and are unit-tested with a fake client. It is hosted
 * by vitest because the assistant under test (`runChatTurn`) is exercised
 * through the same `vi.mock` seams the offline gate uses; the config that runs
 * it sets `retry: 0`, because a retried test would be a second spend.
 *
 * No credentials are read here: the AWS SDK's default provider chain supplies
 * them, and nothing is written to the repo except the cassette, the results and
 * the spend ledger.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { describe, it, vi } from 'vitest';

vi.mock('../../src/services/chat/bedrock.js', async () =>
  (await import('../eval/harness/rig.js')).bedrockMock()
);
vi.mock('../../src/services/chat/corpus.js', async (orig) =>
  (await import('../eval/harness/rig.js')).corpusMock((await orig()) as Record<string, unknown>)
);
vi.mock('../../src/services/chat/persistence.js', async (orig) =>
  (await import('../eval/harness/rig.js')).persistenceMock(
    (await orig()) as Record<string, unknown>
  )
);
vi.mock('../../src/services/sprout.js', async () =>
  (await import('../eval/harness/rig.js')).sproutMock()
);
vi.mock('../../src/services/billing.js', async () =>
  (await import('../eval/harness/rig.js')).billingMock()
);
vi.mock('../../src/services/plantService.js', async () =>
  (await import('../eval/harness/rig.js')).plantServiceMock()
);
vi.mock('../../src/services/taskService.js', async () =>
  (await import('../eval/harness/rig.js')).taskServiceMock()
);
vi.mock('../../src/services/climate.js', async () =>
  (await import('../eval/harness/rig.js')).climateMock()
);
vi.mock('../../src/services/householdService.js', async () =>
  (await import('../eval/harness/rig.js')).householdServiceMock()
);
vi.mock('uuid', async (orig) =>
  (await import('../eval/harness/rig.js')).uuidMock((await orig()) as Record<string, unknown>)
);

import { runChatTurn, SYSTEM_PROMPT } from '../../src/services/chat/index.js';
import { TOOL_REGISTRY } from '../../src/services/chat/tools.js';
import { searchCorpusWithEmbedding } from '../../src/services/chat/corpus.js';
import { loadBenchmark, loadCases } from '../eval/harness/cases.js';
import { REPO_ROOT } from '../eval/harness/cost.js';
import type { CalibrationItem } from '../eval/harness/aggregate.js';
import { runLive } from '../eval/harness/liveRun.js';
import { createAwsBedrock } from '../eval/harness/transport.js';

// Production's chat model and inference profile (the code default in services/chat/bedrock.ts).
const MODEL_ID = process.env.EVAL_LIVE_MODEL || 'us.anthropic.claude-haiku-4-5-20251001-v1:0';
const REGION = 'us-east-1';
const EMBED_MODEL_ID = 'amazon.titan-embed-text-v2:0';

/**
 * The spend engagement this invocation belongs to. Each one is an owner decision with its own cap:
 * #687 ($25 total, closed at $6.11; its ledger lines carry no `engagement` field) and #891, the
 * Haiku 4.5 re-run, decided 2026-12-19: a single run under a hard $5 cap, refusing to start when
 * the estimate is $4 or more (spent $1.71). Then '891-haiku-4-5-prompt', decided 2026-12-19 after
 * that run missed the 0.80 faithfulness bar: "fix the prompt, rerun", ONE more run under its own
 * hard $5 cap, again refusing at an estimate of $4 or more. Only this engagement's own ledger lines
 * count against its cap.
 */
const ENGAGEMENT = { id: '891-haiku-4-5-prompt', capUsd: 5, refuseEstimateAboveUsd: 3.99 };

const path = (p: string) => resolve(REPO_ROOT, p);
const CASSETTE = path('evals/generation/cassettes/live-run.json');
const RESULTS = path('docs/audits/eval-run.json');
const LEDGER = path('evals/generation/spend-ledger.jsonl');

function priorSpent(): number {
  if (!existsSync(LEDGER)) return 0;
  return readFileSync(LEDGER, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { costUsd: number; engagement?: string })
    .filter((e) => e.engagement === ENGAGEMENT.id)
    .reduce((sum, e) => sum + e.costUsd, 0);
}

function priorLiveRun(): boolean {
  if (!existsSync(RESULTS)) return false;
  const status = (JSON.parse(readFileSync(RESULTS, 'utf8')) as { status?: string }).status;
  return status === 'complete' || status === 'aborted';
}

describe('live generation eval (explicitly invoked; spends real money)', () => {
  it(
    'estimates, and only with confirmation runs',
    async () => {
      const calibration = readFileSync(path('evals/generation/calibration.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as CalibrationItem);
      const tools = TOOL_REGISTRY.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.input_schema,
      }));
      const write = (file: string, body: string) => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
      };
      const outcome = await runLive({
        bedrock: createAwsBedrock(REGION),
        modelId: MODEL_ID,
        region: REGION,
        embedModelId: EMBED_MODEL_ID,
        cases: loadCases(),
        bench: loadBenchmark(),
        calibration,
        system: { system: SYSTEM_PROMPT, tools },
        runChatTurn: runChatTurn as never,
        rank: (vec, k) => searchCorpusWithEmbedding(vec, k),
        evalNow: new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString(),
        mode: process.env.EVAL_LIVE_MODE === 'run' ? 'run' : 'estimate',
        confirm: process.env.EVAL_LIVE_CONFIRM,
        capUsd: ENGAGEMENT.capUsd,
        refuseEstimateAboveUsd: ENGAGEMENT.refuseEstimateAboveUsd,
        concurrency: 2,
        countPaceMs: 600,
        systemPromptSha256: createHash('sha256').update(SYSTEM_PROMPT).digest('hex'),
        toolsSha256: createHash('sha256').update(JSON.stringify(tools)).digest('hex'),
        io: {
          writeCassette: (c) => write(CASSETTE, JSON.stringify(c, null, 1) + '\n'),
          writeResults: (r) => write(RESULTS, JSON.stringify(r, null, 2) + '\n'),
          appendLedger: (e) => {
            mkdirSync(dirname(LEDGER), { recursive: true });
            appendFileSync(LEDGER, JSON.stringify({ ...e, engagement: ENGAGEMENT.id }) + '\n');
          },
          priorSpentUsd: priorSpent(),
          priorLiveRunOnRecord: priorLiveRun(),
          // Vitest swallows console output from a passing test, so the progress log (the estimate
          // above all) also goes to the file named by EVAL_LIVE_LOG when it is set.
          log: (line) => {
            console.log(line);
            if (process.env.EVAL_LIVE_LOG) appendFileSync(process.env.EVAL_LIVE_LOG, line + '\n');
          },
        },
      });
      const final = JSON.stringify({
        status: outcome.status,
        spentUsd: 'spentUsd' in outcome ? outcome.spentUsd : undefined,
      });
      console.log(final);
      if (process.env.EVAL_LIVE_LOG) appendFileSync(process.env.EVAL_LIVE_LOG, final + '\n');
    },
    3 * 60 * 60 * 1000
  );
});
