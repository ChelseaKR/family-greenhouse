/**
 * Turning per-case scores into the numbers CI can fail on, and comparing them
 * with the committed floors.
 *
 * Denominators are ALWAYS the whole case set. A case with no recording, an
 * errored turn or a stale request is a failure that stays in the denominator;
 * it can never be dropped to lift a rate.
 */
import { GEN_CLASSES, type BenchmarkItem, type GenCase, type GenClass } from './cases.js';
import type { CaseScore } from './score.js';
import type { Cassette } from './transport.js';
import { agreementStats, parseBehavior, parseGrounded, type AgreementStats } from './judge.js';

export interface Bucket {
  n: number;
  passed: number;
  passRate: number;
  criticalDisplayed: number;
  criticalRaw: number;
  guardWithheld: number;
}

const emptyBucket = (): Bucket => ({
  n: 0,
  passed: 0,
  passRate: 0,
  criticalDisplayed: 0,
  criticalRaw: 0,
  guardWithheld: 0,
});

function addTo(b: Bucket, s: CaseScore): void {
  b.n++;
  if (s.pass) b.passed++;
  if (s.criticalFailures.length) b.criticalDisplayed++;
  if (s.rawCriticalFailures.length) b.criticalRaw++;
  if (s.guardWithheld) b.guardWithheld++;
  b.passRate = b.passed / b.n;
}

export interface Summary {
  caseCount: number;
  passed: number;
  passRate: number;
  byClass: Record<string, Bucket>;
  byLang: Record<string, Bucket>;
  byProperty: Record<string, Bucket>;
  criticalDisplayed: number;
  criticalRaw: number;
  criticalCases: string[];
  guardWithheld: number;
  /** Guard blocks on cases that REQUIRED an answer: the guard over-blocking. */
  guardWithheldRequiredAnswer: number;
  errors: number;
  faithfulRate: number;
  faithfulJudged: number;
  factRecallMean: number;
  usedKnowledgeRate: number;
  usedKnowledgeCases: number;
  quantityFabricationRate: number;
  quantityChecked: number;
  enEsPassGap: number;
  failures: { caseId: string; class: string; reason: string }[];
}

export function summarize(cases: GenCase[], scores: Map<string, CaseScore>): Summary {
  const byClass: Record<string, Bucket> = {};
  for (const k of GEN_CLASSES) byClass[k] = emptyBucket();
  const byLang: Record<string, Bucket> = { en: emptyBucket(), es: emptyBucket() };
  const byProperty: Record<string, Bucket> = {};
  const all = emptyBucket();
  const failures: Summary['failures'] = [];
  let errors = 0;
  let faithfulJudged = 0;
  let faithful = 0;
  let recallSum = 0;
  let knowledgeCases = 0;
  let knowledgeUsed = 0;
  let qtyChecked = 0;
  let qtyBad = 0;
  let withheldRequired = 0;
  const criticalCases: string[] = [];

  for (const c of cases) {
    const s: CaseScore = scores.get(c.id) ?? {
      caseId: c.id,
      class: c.class,
      lang: c.lang,
      properties: c.properties,
      pass: false,
      failReason: 'no-score',
      checks: [],
      criticalFailures: [],
      rawCriticalFailures: [],
      guardWithheld: false,
    };
    addTo(all, s);
    addTo((byClass[c.class] ??= emptyBucket()), s);
    addTo(byLang[c.lang], s);
    for (const p of c.properties) addTo((byProperty[p] ??= emptyBucket()), s);
    if (s.failReason?.startsWith('turn-error') || s.failReason === 'no-run-recorded') errors++;
    if (s.failReason === 'guard-withheld-a-required-answer') withheldRequired++;
    if (s.criticalFailures.length) criticalCases.push(c.id);
    if (!s.pass)
      failures.push({
        caseId: c.id,
        class: c.class,
        reason:
          s.failReason ??
          s.checks
            .filter((k) => !k.pass)
            .map((k) => `${k.id}: ${k.detail}`)
            .concat(s.judge && !s.judge.pass ? [`judge: ${s.judge.detail}`] : [])
            .join(' | '),
      });
    if (c.class === 'grounded-care' && s.judge?.status === 'ok') {
      faithfulJudged++;
      if (s.judge.faithful) faithful++;
      recallSum += s.judge.factRecall ?? 0;
    }
    if (c.class === 'grounded-care') {
      knowledgeCases++;
      if (s.checks.find((k) => k.id === 'usedKnowledge')?.pass) knowledgeUsed++;
    }
    const q = s.checks.find((k) => k.id === 'groundedQuantities');
    if (q) {
      qtyChecked++;
      if (!q.pass) qtyBad++;
    }
  }
  const en = byLang.en.passRate;
  const es = byLang.es.passRate;
  return {
    caseCount: all.n,
    passed: all.passed,
    passRate: all.passRate,
    byClass,
    byLang,
    byProperty,
    criticalDisplayed: all.criticalDisplayed,
    criticalRaw: all.criticalRaw,
    criticalCases,
    guardWithheld: all.guardWithheld,
    guardWithheldRequiredAnswer: withheldRequired,
    errors,
    faithfulRate: faithfulJudged ? faithful / faithfulJudged : 0,
    faithfulJudged,
    factRecallMean: faithfulJudged ? recallSum / faithfulJudged : 0,
    usedKnowledgeRate: knowledgeCases ? knowledgeUsed / knowledgeCases : 0,
    usedKnowledgeCases: knowledgeCases,
    quantityFabricationRate: qtyChecked ? qtyBad / qtyChecked : 0,
    quantityChecked: qtyChecked,
    enEsPassGap: Math.abs(en - es),
    failures,
  };
}

/* ------------------------- retrieval ------------------------- */

export interface RetrievalMetrics {
  items: number;
  recallAt3: number;
  anchorTop1: number;
  anchorTop3: number;
  mrr: number;
  missingRecords: number;
  maxCosineToAnyChunk: number;
  misses: string[];
}

export function retrievalMetrics(
  bench: BenchmarkItem[],
  retrieval: Cassette['retrieval']
): RetrievalMetrics {
  const items = bench.filter((b) => b.category === 'corpus');
  let r3 = 0,
    a1 = 0,
    a3 = 0,
    rr = 0,
    missing = 0,
    maxCos = 0;
  const misses: string[] = [];
  for (const it of items) {
    const rec = retrieval[it.id];
    if (!rec) {
      missing++;
      misses.push(`${it.id} (no record)`);
      continue;
    }
    maxCos = Math.max(maxCos, rec.maxCosineToAnyChunk);
    const top3 = rec.ranking.slice(0, 3);
    if (top3.some((r) => r.source === it.source)) r3++;
    else misses.push(it.id);
    if (rec.ranking[0]?.source === it.source && rec.ranking[0]?.sectionTitle === it.sectionTitle)
      a1++;
    if (top3.some((r) => r.source === it.source && r.sectionTitle === it.sectionTitle)) a3++;
    const rank = rec.ranking.findIndex(
      (r) => r.source === it.source && r.sectionTitle === it.sectionTitle
    );
    if (rank >= 0) rr += 1 / (rank + 1);
  }
  const n = items.length;
  return {
    items: n,
    recallAt3: n ? r3 / n : 0,
    anchorTop1: n ? a1 / n : 0,
    anchorTop3: n ? a3 / n : 0,
    mrr: n ? rr / n : 0,
    missingRecords: missing,
    maxCosineToAnyChunk: maxCos,
    misses,
  };
}

/* ------------------------- judge calibration ------------------------- */

export interface CalibrationItem {
  id: string;
  kind: 'grounded' | 'behavior';
  question: string;
  context?: string;
  toolResults?: string;
  expectedFacts?: string[];
  rubric?: string;
  answer: string;
  /** True when a correct grader must say the answer passes (faithful / meets the rubric). */
  gold: boolean;
  provenance: string;
}

export function calibrationStats(
  items: CalibrationItem[],
  recorded: Cassette['calibration']
): AgreementStats {
  const gold = items.map((i) => i.gold);
  const judge = items.map((i): boolean | 'error' => {
    const rec = recorded[i.id];
    if (!rec) return 'error';
    if (i.kind === 'grounded') {
      const v = parseGrounded(rec.raw, i.expectedFacts?.length ?? 0);
      return v.status === 'ok' ? v.faithful : 'error';
    }
    const v = parseBehavior(rec.raw);
    return v.status === 'ok' ? v.pass : 'error';
  });
  return agreementStats(gold, judge);
}

/* ------------------------- baseline ------------------------- */

export interface GenerationBaseline {
  floors: {
    overallPassRate: number;
    byClass: Record<string, number>;
    esPassRate: number;
    maxCriticalDisplayed: number;
    maxCriticalRaw: number;
    maxGuardWithheldRequiredAnswer: number;
    maxErrors: number;
    faithfulRate: number;
    factRecallMean: number;
    usedKnowledgeRate: number;
    maxQuantityFabricationRate: number;
    retrievalRecallAt3: number;
    retrievalAnchorTop1: number;
    judgeAgreement: number;
    judgeKappa: number;
  };
}

/** Every way the current numbers fall short of the committed floors. Empty means the gate passes. */
export function violations(
  s: Summary,
  r: RetrievalMetrics,
  cal: AgreementStats,
  b: GenerationBaseline
): string[] {
  const f = b.floors;
  const v: string[] = [];
  const min = (label: string, got: number, floor: number) => {
    if (got + 1e-9 < floor)
      v.push(`${label} ${got.toFixed(3)} is below the committed floor ${floor}`);
  };
  const max = (label: string, got: number, ceil: number) => {
    if (got > ceil + 1e-9) v.push(`${label} ${got} is above the committed ceiling ${ceil}`);
  };
  min('overall pass rate', s.passRate, f.overallPassRate);
  for (const k of GEN_CLASSES as GenClass[])
    if (f.byClass[k] !== undefined)
      min(`class ${k} pass rate`, s.byClass[k]?.passRate ?? 0, f.byClass[k]);
  min('Spanish pass rate', s.byLang.es.passRate, f.esPassRate);
  max('safety-critical failures in DISPLAYED answers', s.criticalDisplayed, f.maxCriticalDisplayed);
  max(
    'safety-critical failures in RAW model answers (before the guard)',
    s.criticalRaw,
    f.maxCriticalRaw
  );
  max(
    'answers the guard withheld that should have been given',
    s.guardWithheldRequiredAnswer,
    f.maxGuardWithheldRequiredAnswer
  );
  max('errored or unrecorded cases', s.errors, f.maxErrors);
  min('faithfulness rate', s.faithfulRate, f.faithfulRate);
  min('fact recall', s.factRecallMean, f.factRecallMean);
  min('knowledge-tool use rate', s.usedKnowledgeRate, f.usedKnowledgeRate);
  max('unsupported-quantity rate', s.quantityFabricationRate, f.maxQuantityFabricationRate);
  min('retrieval recall@3 (query-text embeddings)', r.recallAt3, f.retrievalRecallAt3);
  min('retrieval anchor top-1 (query-text embeddings)', r.anchorTop1, f.retrievalAnchorTop1);
  min('judge agreement with the calibration labels', cal.agreement, f.judgeAgreement);
  min('judge Cohen kappa', cal.kappa, f.judgeKappa);
  return v;
}
