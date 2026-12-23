import { describe, expect, it } from 'vitest';
import { CARE_GUIDES, findCareGuide, type CareGuide } from '@/features/care/careGuides';
import { careToxicity, careToxicityFrom } from '@/features/care/careToxicity';
import { matchCareGuideSlug } from '@/features/care/careGuideAliases';
import { PET_TOXICITY, lookupToxicity } from '../../../../backend/src/models/petToxicity';

/**
 * Care guides batch 7, added 2026-12-19: yucca, lady palm, staghorn fern,
 * gardenia and basil. Common US houseplants with no guide, each with an ASPCA
 * listing of its own, so every pet line is cited. Care lines paraphrase the
 * extension pages each guide lists, read that day. Kept in its own file so
 * the batch does not edit careGuides.test.ts.
 */
const BATCH = ['yucca', 'lady-palm', 'staghorn-fern', 'gardenia', 'basil'] as const;
const DAY = '2026-12-19';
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

/** The listing each new pet row must cite, read off aspca.org on 2026-12-19. */
const LISTING: Record<
  (typeof BATCH)[number],
  { title: string; path: string; verdict: 'toxic' | 'non-toxic' }
> = {
  yucca: { title: 'Yucca', path: '/toxic-and-non-toxic-plants/yucca', verdict: 'toxic' },
  'lady-palm': {
    title: 'Lady Palm',
    path: '/toxic-and-non-toxic-plants/lady-palm',
    verdict: 'non-toxic',
  },
  'staghorn-fern': {
    title: 'Common Staghorn Fern',
    path: '/toxic-and-non-toxic-plants/common-staghorn-fern',
    verdict: 'non-toxic',
  },
  gardenia: { title: 'Gardenia', path: '/toxic-and-non-toxic-plants/gardenia', verdict: 'toxic' },
  basil: { title: 'Basil', path: '/toxic-and-non-toxic-plants/basil', verdict: 'non-toxic' },
};

describe('care guides batch 7 (2026-12-19)', () => {
  it('publishes all five, reviewed and updated on the day the sources were read', () => {
    for (const [i, slug] of BATCH.entries()) {
      const g = guides[i];
      expect(g, slug).toBeDefined();
      expect(g!.reviewed, slug).toBe(DAY);
      expect(g!.updated, slug).toBe(DAY);
      expect(g!.careSources.length, slug).toBeGreaterThanOrEqual(2);
      for (const s of g!.careSources) expect(s.accessed, `${slug}: ${s.url}`).toBe(DAY);
      // Feeding lines approved 2026-12-19 for three of the five; no cited
      // page gives indoor feeding advice for the yucca or the gardenia.
      if (slug === 'yucca' || slug === 'gardenia') expect(g!.feeding, slug).toBeUndefined();
      else expect(g!.feeding?.read, slug).toBe(DAY);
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

  it('states no watering interval, except the staghorn fern rule of thumb UF/IFAS gives', () => {
    for (const g of guides) {
      if (g.slug === 'staghorn-fern') continue;
      for (const text of wateringText(g)) expect(text, g.slug).not.toMatch(INTERVAL);
    }
    const stag = findCareGuide('staghorn-fern')!;
    // Never in the at-a-glance line, the title or the description.
    for (const text of [stag.quickFacts.water, stag.metaTitle, stag.metaDescription]) {
      expect(text).not.toMatch(INTERVAL);
    }
    // Where it appears, it is attributed to UF/IFAS, and the guide cites that page.
    for (const text of wateringText(stag)) {
      if (INTERVAL.test(text)) expect(text).toMatch(/UF\/IFAS/);
    }
    expect(stag.careSources.map((s) => s.url)).toContain(
      'https://gardeningsolutions.ifas.ufl.edu/plants/ornamentals/staghorn-fern/'
    );
  });

  it('negative control: an unsourced interval fails the interval check', () => {
    const real = findCareGuide('lady-palm')!;
    const doctored = { ...real, quickFacts: { ...real.quickFacts, water: 'Every 10 days' } };
    expect(wateringText(real).some((t) => INTERVAL.test(t))).toBe(false);
    expect(wateringText(doctored).some((t) => INTERVAL.test(t))).toBe(true);
  });

  it('reads each pet line from the plant’s own ASPCA listing', () => {
    for (const g of guides) {
      const want = LISTING[g.slug as (typeof BATCH)[number]];
      const { claims, sourced, petSafePath } = careToxicity(g);
      expect(sourced, g.slug).toBe(true);
      for (const animal of ['cats', 'dogs'] as const) {
        const claim = claims[animal];
        expect(claim.state, `${g.slug} ${animal}`).toBe(want.verdict);
        if (claim.state !== 'not-assessed') {
          expect(claim.source.title, g.slug).toBe(want.title);
        }
      }
      expect(petSafePath, g.slug).toBe(`/pet-safe/${g.slug}`);
      const opening = want.verdict === 'toxic' ? /^Toxic to cats and dogs/ : /^Non-toxic/;
      expect(g.quickFacts.toxicity, g.slug).toMatch(opening);
    }
  });

  it('negative control: a listing that disagrees leaves the animal not assessed', () => {
    const g = findCareGuide('basil')!;
    expect(careToxicityFrom(g, PET_TOXICITY).claims.dogs.state).toBe('non-toxic');
    const doctored = PET_TOXICITY.map((row) =>
      row.slug === 'basil'
        ? { ...row, aspcaListing: { ...row.aspcaListing!, listed: { cats: 'non-toxic' as const } } }
        : row
    );
    const { claims, sourced } = careToxicityFrom(g, doctored);
    expect(claims.cats.state).toBe('non-toxic');
    expect(claims.dogs.state).toBe('not-assessed');
    expect(sourced).toBe(false);
  });

  it('keeps the non-toxic caveat and the vet line where they belong', () => {
    for (const g of guides) {
      const honest = g.sections.honestBit.join(' ');
      expect(honest, g.slug).toMatch(/\]\(\/pet-safe\)/);
      expect(honest, g.slug).toMatch(new RegExp(`\\]\\(/pet-safe/${g.slug}\\)`));
      if (LISTING[g.slug as (typeof BATCH)[number]].verdict === 'non-toxic') {
        expect(honest, g.slug).toMatch(/Non-toxic is not the same as safe to eat in quantity/);
      } else {
        expect(honest, g.slug).toMatch(/call your vet or a poison hotline/);
      }
    }
  });

  it('routes "cape jasmine" to the gardenia, never to the non-toxic jasmine row', () => {
    const slugs = lookupToxicity('cape jasmine', 20).map((m) => m.slug);
    expect(slugs[0]).toBe('gardenia');
    expect(slugs).not.toContain('jasmine');
  });

  it('never routes "bamboo palm" to the lady palm, whose ASPCA name it is not', () => {
    const slugs = lookupToxicity('bamboo palm', 20).map((m) => m.slug);
    expect(slugs).not.toContain('lady-palm');
  });

  it('matches a household plant to its guide by name or species', () => {
    expect(matchCareGuideSlug('Spineless yucca')).toBe('yucca');
    expect(matchCareGuideSlug('Yucca elephantipes')).toBe('yucca');
    expect(matchCareGuideSlug('Rhapis excelsa')).toBe('lady-palm');
    expect(matchCareGuideSlug('Platycerium bifurcatum')).toBe('staghorn-fern');
    expect(matchCareGuideSlug('Gardenia')).toBe('gardenia');
    expect(matchCareGuideSlug('Sweet basil')).toBe('basil');
  });

  it('does not stretch a genus name to plants the guide does not describe', () => {
    // An outdoor yucca and holy basil are different plants from the ones
    // these guides cover.
    expect(matchCareGuideSlug('Adam’s needle yucca')).not.toBe('yucca');
    expect(matchCareGuideSlug('Holy basil')).not.toBe('basil');
    expect(matchCareGuideSlug('Platycerium superbum')).not.toBe('staghorn-fern');
  });

  it('is linked from another new guide’s related cards', () => {
    for (const slug of BATCH) {
      const from = guides.filter((g) => g.slug !== slug && g.related.includes(slug));
      expect(from.length, slug).toBeGreaterThanOrEqual(1);
    }
  });

  it('tells the gardenia reader it is not a true jasmine', () => {
    const g = findCareGuide('gardenia')!;
    expect(g.sections.honestBit.join(' ')).toMatch(/not a true jasmine/);
  });
});
