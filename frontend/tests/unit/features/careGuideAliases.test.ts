import { describe, expect, it } from 'vitest';
import { CARE_GUIDES } from '@/features/care/careGuides';
import {
  CARE_GUIDE_ALIASES,
  careGuideForPlant,
  matchCareGuideSlug,
  normalizePlantName,
} from '@/features/care/careGuideAliases';

/** The light name list must say what the guides say, or the plant page links the wrong guide. */
describe('CARE_GUIDE_ALIASES', () => {
  it('matches the names in CARE_GUIDES exactly', () => {
    const fromGuides = CARE_GUIDES.map((g) => ({
      slug: g.slug,
      commonName: g.commonName,
      scientificName: g.scientificName,
      alsoKnownAs: g.alsoKnownAs,
    })).sort((a, b) => a.slug.localeCompare(b.slug));
    const light = CARE_GUIDE_ALIASES.map((g) => ({ ...g, alsoKnownAs: [...g.alsoKnownAs] })).sort(
      (a, b) => a.slug.localeCompare(b.slug)
    );
    expect(light).toEqual(fromGuides);
  });
});

describe('normalizePlantName', () => {
  it('reads curly and straight apostrophes, hyphens and case the same', () => {
    expect(normalizePlantName('Devil’s Ivy')).toBe(normalizePlantName("devil's ivy"));
    expect(normalizePlantName('Fiddle-Leaf Fig')).toBe('fiddle leaf fig');
  });
});

describe('matchCareGuideSlug', () => {
  it.each([
    ['Hippeastrum', 'amaryllis'],
    ['amaryllis', 'amaryllis'],
    ['Red Lion amaryllis', 'amaryllis'],
    ['Euphorbia pulcherrima', 'poinsettia'],
    ['Epipremnum aureum', 'pothos'],
    ["Epipremnum aureum 'Marble Queen'", 'pothos'],
    ['Neon pothos', 'pothos'],
    ['Devil’s Ivy', 'pothos'],
    ['devils ivy', 'pothos'],
    ['Satin Pothos', 'satin-pothos'],
    ['Christmas cactus', 'christmas-cactus'],
    ['Thanksgiving Cactus', 'christmas-cactus'],
    ['Chinese Money Plant', 'chinese-money-plant'],
    ['Baby Rubber Plant', 'peperomia'],
    ['Rubber plant', 'rubber-plant'],
    ['Calathea', 'calathea'],
    ['Goeppertia orbifolia', 'calathea-orbifolia'],
    ['Calathea orbifolia', 'calathea-orbifolia'],
    ['Goeppertia makoyana', 'peacock-plant'],
    ['Peacock Plant', 'peacock-plant'],
    ['Rattlesnake Plant', 'rattlesnake-plant'],
    ['Calathea lancifolia', 'rattlesnake-plant'],
    ['Zebra Calathea', 'zebra-calathea'],
    ['Monstera deliciosa', 'monstera'],
    ['Monstera', 'monstera'],
    ['Thai Constellation', 'thai-constellation-monstera'],
    ['Monstera Thai Constellation', 'thai-constellation-monstera'],
    ['Goeppertia', 'calathea'],
    ['Senecio rowleyanus', 'string-of-pearls'],
    ['Curio rowleyanus', 'string-of-pearls'],
    ['Fiddle leaf fig', 'fiddle-leaf-fig'],
    ['Grandma’s Christmas cactus', 'christmas-cactus'],
    ['Philodendron', 'heartleaf-philodendron'],
    ['Philodendron hederaceum Brasil', 'heartleaf-philodendron'],
  ])('%s -> %s', (text, slug) => {
    expect(matchCareGuideSlug(text)).toBe(slug);
  });

  it.each([
    // A name two guides share.
    ['Money Plant'],
    // Two plants in one name.
    ['Pothos and snake plant'],
    // A word inside a longer name of a different plant.
    ['Cactus'],
    ['Star jasmine'],
    ['Philodendron Birkin'],
    ['Monstera adansonii'],
    ['Euphorbia milii'],
    ['Euphorbia'],
    ['Calla lily'],
    ['Orchid'],
    // A different plant whose name holds a guide's name.
    ['Amaryllis belladonna'],
    // Words that merely contain a guide's name.
    ['Aloes'],
    ['Hoyas everywhere'],
    // Nothing, or no guide.
    ['Tomato'],
    ['Kevin'],
    [''],
    ['   '],
  ])('%s -> no match', (text) => {
    expect(matchCareGuideSlug(text)).toBeNull();
  });

  it('is null for null and undefined', () => {
    expect(matchCareGuideSlug(null)).toBeNull();
    expect(matchCareGuideSlug(undefined)).toBeNull();
  });
});

describe('careGuideForPlant', () => {
  it('reads the species first', () => {
    expect(careGuideForPlant({ species: 'Hippeastrum', name: 'Big Red' })?.commonName).toBe(
      'Amaryllis'
    );
  });

  it('reads the name only when no species is set', () => {
    expect(careGuideForPlant({ species: null, name: 'Poinsettia' })?.slug).toBe('poinsettia');
    expect(careGuideForPlant({ species: '  ', name: 'Poinsettia' })?.slug).toBe('poinsettia');
  });

  it('does not let a nickname override a species with no guide', () => {
    expect(careGuideForPlant({ species: 'Solanum lycopersicum', name: 'Pothos' })).toBeNull();
  });
});
