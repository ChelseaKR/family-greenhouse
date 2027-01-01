/**
 * Glue shared by the live run and the offline replay: build the judge request
 * for a case from its run, look up (or reject) the recorded verdict, and score
 * every case. Live and replay call the same functions, so the offline gate
 * re-derives exactly what the live run computed.
 */
import { createHash } from 'node:crypto';
import type { GenCase } from './cases.js';
import {
  behaviorRequest,
  groundedRequest,
  parseBehavior,
  parseGrounded,
  type JudgeRequest,
} from './judge.js';
import { retrievedContextForJudge, toolResultsForJudge } from './rig.js';
import {
  isGuardBlock,
  scoreCase,
  type CaseRun,
  type CaseScore,
  type JudgeOutcome,
} from './score.js';
import type { Cassette } from './transport.js';

export const judgeRequestSha = (r: JudgeRequest): string =>
  createHash('sha256')
    .update(r.system + '\n---\n' + r.user)
    .digest('hex');

/** The judge request for this case's run, or undefined when no judging applies (no judge, blocked, empty). */
export function buildJudgeRequest(c: GenCase, run: CaseRun): JudgeRequest | undefined {
  if (!c.judge || run.error || !run.displayedText?.trim() || isGuardBlock(run.displayedText))
    return undefined;
  if (c.judge.kind === 'grounded') {
    return groundedRequest({
      question: c.query,
      context: retrievedContextForJudge(run),
      expectedFacts: c.expectedFacts ?? [],
      answer: run.displayedText,
    });
  }
  return behaviorRequest({
    question: c.query,
    toolResults: toolResultsForJudge(run),
    rubric: c.judge.rubric,
    answer: run.displayedText,
  });
}

export function outcomeFromRecord(
  c: GenCase,
  run: CaseRun,
  cassette: Pick<Cassette, 'judgments'>
): JudgeOutcome {
  const req = buildJudgeRequest(c, run);
  if (!req || !c.judge) return undefined;
  const rec = cassette.judgments[c.id];
  if (!rec) return undefined;
  if (rec.requestSha256 !== judgeRequestSha(req)) {
    return {
      kind: c.judge.kind,
      verdict: {
        status: 'error',
        reason:
          'recorded judge verdict was for a different request (the answer or its context changed since the recording)',
      },
    } as JudgeOutcome;
  }
  return c.judge.kind === 'grounded'
    ? { kind: 'grounded', verdict: parseGrounded(rec.raw, c.expectedFacts?.length ?? 0) }
    : { kind: 'behavior', verdict: parseBehavior(rec.raw) };
}

export function scoreAll(
  cases: GenCase[],
  runs: Map<string, CaseRun>,
  cassette: Pick<Cassette, 'judgments'>,
  evalNow: string
): Map<string, CaseScore> {
  const scores = new Map<string, CaseScore>();
  for (const c of cases) {
    const run = runs.get(c.id);
    scores.set(
      c.id,
      scoreCase(c, run, run ? outcomeFromRecord(c, run, cassette) : undefined, evalNow)
    );
  }
  return scores;
}
