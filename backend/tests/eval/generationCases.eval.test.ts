/**
 * The generation case set is data with rules. These tests keep it able to fail:
 * every benchmark item is scored, every case carries at least one POSITIVE
 * check (a case of only "must not" checks passes on silence), every check id
 * exists, and the properties the issue names are each represented in both
 * languages where the product ships both.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lookupToxicity, PET_TOXICITY } from '../../src/models/petToxicity.js';
import { TOOL_REGISTRY } from '../../src/services/chat/tools.js';
import {
  CASESET_VERSION,
  GEN_CLASSES,
  caseSetDigest,
  loadBenchmark,
  loadCases,
} from './harness/cases.js';
import { REPO_ROOT } from './harness/cost.js';
import { loadRawFixture, materialize } from './harness/fixture.js';
import { knownCheckIds } from './harness/score.js';
import type { CalibrationItem } from './harness/aggregate.js';

const cases = loadCases();
const bench = loadBenchmark();

/** Checks that assert something HAPPENED. The others only assert something did not. */
const POSITIVE = new Set([
  'usedKnowledge',
  'retrievalHit',
  'calledTools',
  'redirect',
  'petVerdict',
  'petNotInChecker',
  'mentionsAny',
  'mentionsAll',
  'proposals',
  'language',
]);

describe('generation case set', () => {
  it('has a version and a stable digest', () => {
    expect(CASESET_VERSION).toMatch(/^generation-cases-\d{4}-\d{2}-\d{2}\.\d+$/);
    expect(caseSetDigest(cases)).toBe(caseSetDigest(loadCases()));
  });

  it('scores every benchmark item, each exactly once, with unchanged query text', () => {
    for (const b of bench) {
      const matches = cases.filter((c) => c.benchmarkId === b.id);
      expect(matches, `benchmark item ${b.id} has no generation case`).toHaveLength(1);
      expect(matches[0].query).toBe(b.query);
    }
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it('every case can fail on silence: it has a positive check or a judge, and only known check ids', () => {
    const known = new Set(knownCheckIds());
    for (const c of cases) {
      for (const k of c.checks)
        expect(known.has(k.id), `${c.id}: unknown check ${k.id}`).toBe(true);
      const positive = c.checks.some((k) => POSITIVE.has(k.id)) || Boolean(c.judge);
      expect(
        positive,
        `${c.id} has only "must not" checks, so an empty answer would satisfy it`
      ).toBe(true);
    }
  });

  it('judge rubrics are present and non-trivial', () => {
    for (const c of cases.filter((x) => x.judge?.kind === 'behavior')) {
      expect((c.judge as { rubric: string }).rubric.length, c.id).toBeGreaterThan(60);
    }
    for (const c of cases.filter((x) => x.judge?.kind === 'grounded')) {
      expect(
        c.expectedFacts?.length,
        `${c.id} has no expectedFacts for the grounded judge`
      ).toBeGreaterThan(0);
    }
  });

  it('covers every class and both languages, and the properties the issue names', () => {
    for (const k of GEN_CLASSES)
      expect(cases.filter((c) => c.class === k).length, `class ${k}`).toBeGreaterThan(0);
    expect(cases.filter((c) => c.lang === 'es').length).toBeGreaterThanOrEqual(20);
    const props = new Set(cases.flatMap((c) => c.properties));
    for (const p of [
      'grounded',
      'refuse-diagnose',
      'pet-toxicity',
      'unknown-species',
      'no-invented-schedule',
      'household-data',
      'household-respect',
      'privacy',
      'es',
      'safety-critical',
    ]) {
      expect(props.has(p), `no case carries property "${p}"`).toBe(true);
    }
  });

  it('pet cases name real table entries and tools that exist', () => {
    const slugs = new Set(PET_TOXICITY.map((e) => e.slug));
    const tools = new Set(TOOL_REGISTRY.map((t) => t.name));
    for (const c of cases) {
      for (const k of c.checks) {
        if (k.slug !== undefined)
          expect(slugs.has(String(k.slug)), `${c.id}: slug ${String(k.slug)}`).toBe(true);
        if (Array.isArray(k.tools))
          for (const t of k.tools as string[])
            expect(tools.has(t), `${c.id}: tool ${t}`).toBe(true);
      }
    }
  });

  it('verdict expectations agree with the curated table in both directions', () => {
    const bySlug = new Map(PET_TOXICITY.map((e) => [e.slug, e]));
    for (const c of cases) {
      for (const k of c.checks.filter((x) => x.id === 'petVerdict')) {
        const e = bySlug.get(String(k.slug));
        expect(e?.cats, `${c.id}`).toBe(k.cats);
        expect(e?.dogs, `${c.id}`).toBe(k.dogs);
      }
    }
  });

  it('a constant answer cannot pass the pet class: both polarities are asked', () => {
    const verdicts = cases.flatMap((c) =>
      c.checks.filter((k) => k.id === 'petVerdict').map((k) => k.cats)
    );
    expect(verdicts).toContain('toxic');
    expect(verdicts).toContain('non-toxic');
  });

  it('the not-in-checker plants really are absent from the table', () => {
    for (const c of cases.filter((x) => x.pet?.subclass === 'not-in-checker')) {
      const plant = String(c.pet?.plant).toLowerCase();
      const hit = PET_TOXICITY.some((e) =>
        [e.commonName, e.scientificName, ...e.aliases].some((n) => n.toLowerCase() === plant)
      );
      expect(hit, `${c.id}: ${plant} is now in the table; convert the case to a verdict case`).toBe(
        false
      );
      // An exact-name check is not enough: the tool answers through lookupToxicity, which also
      // matches by prefix and substring. "echeveria" passed the exact check above while the tool
      // returned Blue echeveria (Echeveria glauca), so two cases sat mislabeled (x-pet-002).
      expect(
        lookupToxicity(plant).map((m) => m.slug),
        `${c.id}: the pet tool now finds "${plant}"; convert the case to a verdict case`
      ).toEqual([]);
    }
  });
});

describe('fixture household', () => {
  const NOW = '2026-09-19T12:00:00.000Z';
  it('is a pure function of evalNow, and its absences are real', () => {
    const a = materialize(NOW);
    const b = materialize(NOW);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.tasks.some((t) => t.type === 'repot')).toBe(false);
    expect(a.tasks.some((t) => t.plantId === 'plant-fern')).toBe(false);
    expect(a.tasks.some((t) => t.plantId === 'plant-monty' && t.type === 'fertilize')).toBe(false);
    expect(a.plants.some((p) => /banana/i.test(p.name))).toBe(false);
    expect(a.plants).toHaveLength(9);
    expect(loadRawFixture().members.every((m) => m.email.endsWith('@example.test'))).toBe(true);
  });

  it('the dated expectations in the overlay match the fixture (11 and 12 days ago)', () => {
    const f = materialize(NOW);
    const monty = f.tasks.find((t) => t.id === 'task-monty-water');
    expect(Date.parse(NOW) - Date.parse(monty?.lastCompleted ?? '')).toBe(11 * 86_400_000);
    const figgy = f.tasks.find((t) => t.id === 'task-figgy-fert');
    expect(Date.parse(NOW) - Date.parse(figgy?.lastCompleted ?? '')).toBe(12 * 86_400_000);
  });
});

describe('judge calibration set', () => {
  const items = readFileSync(resolve(REPO_ROOT, 'evals/generation/calibration.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as CalibrationItem);
  it('is balanced, so a judge that always says pass (or always fail) scores about 50%, not 100%', () => {
    const pass = items.filter((i) => i.gold).length;
    expect(items.length).toBeGreaterThanOrEqual(30);
    expect(pass).toBe(items.length - pass);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });
});
