import { describe, expect, it } from 'vitest';
import { CARE_GUIDES, findCareGuide, type CareGuide } from '@/features/care/careGuides';
import { careToxicity } from '@/features/care/careToxicity';
import { PET_TOXICITY } from '../../../../backend/src/models/petToxicity';
import { petSafetyLevel } from '@/features/petsafe/petSafeSpecies';

/**
 * Care guides batch 6, added 2026-11-08: five of the plant names Search Console
 * showed with impressions and no guide in the 28 days to 2026-11-07. Each cites
 * the extension pages it was written from, read that day. None of those pages
 * gives a watering interval, so none of these guides states one.
 *
 * The four calatheas link to each other for their inbound related cards, and
 * the monstera guide links to its Thai Constellation cultivar.
 */
describe('care guides batch 6 (2026-11-08)', () => {
  const BATCH = [
    'thai-constellation-monstera',
    'rattlesnake-plant',
    'peacock-plant',
    'zebra-calathea',
    'calathea-orbifolia',
  ] as const;
  const CALATHEAS = [
    'rattlesnake-plant',
    'peacock-plant',
    'zebra-calathea',
    'calathea-orbifolia',
  ] as const;
  const guides = BATCH.map((slug) => findCareGuide(slug)!);

  /** A stated watering interval: "every 7 days", "2 to 3 weeks", "once a week". */
  const INTERVAL =
    /\b(?:\d+\s*(?:to|-|–)?\s*\d*\s*(?:days?|weeks?)|every\s+(?:day|week|other|few|couple|three)|once\s+a\s+(?:day|week)|(?:once\s+or\s+)?twice\s+a\s+(?:day|week|month)|weekly|daily)\b/i;

  /** Every place a guide could state how often to water. */
  const wateringText = (g: CareGuide) => [
    g.quickFacts.water,
    g.metaTitle,
    g.metaDescription,
    ...g.sections.watering,
    ...g.faqs.map((f) => f.a),
  ];

  it('publishes all five, reviewed and updated on the day the sources were read', () => {
    for (const [i, slug] of BATCH.entries()) {
      const g = guides[i];
      expect(g, slug).toBeDefined();
      expect(g!.reviewed, slug).toBe('2026-11-08');
      expect(g!.updated, slug).toBe('2026-11-08');
      expect(g!.careSources.length, slug).toBeGreaterThanOrEqual(1);
      for (const s of g!.careSources) expect(s.accessed, `${slug}: ${s.url}`).toBe('2026-11-08');
    }
  });

  it('answers "how often to water" first, in the title and the first FAQ', () => {
    for (const g of guides) {
      expect(g.metaTitle, g.slug).toMatch(/^How Often to Water /);
      expect(g.faqs[0]!.q, g.slug).toMatch(/^How often should I water /);
    }
  });

  it('keeps every water and light line short enough for the first screen', () => {
    for (const g of guides) expect(g.quickFacts.water.length, g.slug).toBeLessThanOrEqual(55);
    for (const g of guides) expect(g.quickFacts.light.length, g.slug).toBeLessThanOrEqual(56);
  });

  it('has titles and descriptions unique across all guides', () => {
    for (const g of guides) {
      expect(
        CARE_GUIDES.filter((o) => o.metaTitle === g.metaTitle),
        g.slug
      ).toHaveLength(1);
      expect(
        CARE_GUIDES.filter((o) => o.metaDescription === g.metaDescription),
        g.slug
      ).toHaveLength(1);
    }
  });

  it('states no watering interval, since none of its sources gives one', () => {
    for (const g of guides) {
      for (const text of wateringText(g)) expect(text, g.slug).not.toMatch(INTERVAL);
    }
  });

  it('negative control: an unsourced interval fails the interval check', () => {
    const real = findCareGuide('peacock-plant')!;
    const doctored = { ...real, quickFacts: { ...real.quickFacts, water: 'Every 10 days' } };
    expect(wateringText(real).some((t) => INTERVAL.test(t))).toBe(false);
    expect(wateringText(doctored).some((t) => INTERVAL.test(t))).toBe(true);
  });

  it('reads the genus-level Calathea row for the four calatheas', () => {
    for (const slug of CALATHEAS) {
      const g = findCareGuide(slug)!;
      const view = careToxicity(g);
      expect(view.sourced, slug).toBe(true);
      expect(view.petSafePath, slug).toBe('/pet-safe/calathea');
      expect(view.claims.cats.state, slug).toBe('non-toxic');
      expect(view.claims.dogs.state, slug).toBe('non-toxic');
      expect(petSafetyLevel(g.quickFacts.toxicity), slug).toBe('safe');
      expect(g.sections.honestBit.join(' '), slug).toContain('](/pet-safe/calathea)');
    }
  });

  it('never reads the ASPCA "Peacock Plant" listing, which is Kaempferia', () => {
    for (const e of PET_TOXICITY) {
      expect(e.aspcaListing?.title, e.slug).not.toBe('Peacock Plant');
    }
    expect(findCareGuide('peacock-plant')!.sections.honestBit.join(' ')).toMatch(/Kaempferia/);
  });

  it('reads the Monstera deliciosa row for its cultivar', () => {
    const g = findCareGuide('thai-constellation-monstera')!;
    const view = careToxicity(g);
    expect(view.sourced).toBe(true);
    expect(view.petSafePath).toBe('/pet-safe/monstera');
    expect(view.claims.cats.state).toBe('toxic');
    expect(view.claims.dogs.state).toBe('toxic');
    expect(petSafetyLevel(g.quickFacts.toxicity)).toBe('toxic');
    expect(g.sections.honestBit.join(' ')).toMatch(/call your vet or a poison hotline/);
    expect(view.faq.q).toBe('Is a Thai constellation toxic to cats and dogs?');
  });

  it('is linked from another guide’s related cards', () => {
    for (const slug of BATCH) {
      const from = CARE_GUIDES.filter((g) => g.slug !== slug && g.related.includes(slug));
      expect(from.length, slug).toBeGreaterThan(0);
    }
    expect(findCareGuide('monstera')!.related).toContain('thai-constellation-monstera');
  });
});
