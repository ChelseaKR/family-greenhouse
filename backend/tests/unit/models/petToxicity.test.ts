import { describe, it, expect } from 'vitest';
import {
  PET_TOXICITY,
  citedVerdict,
  verdictModeFromQuery,
  normalizeName,
  lookupToxicity,
  type PetToxicityEntry,
} from '../../../src/models/petToxicity.js';

const VERDICTS = ['toxic', 'non-toxic'] as const;

describe('pet toxicity catalog integrity', () => {
  it('ships at least one entry', () => {
    expect(PET_TOXICITY.length).toBeGreaterThan(0);
  });

  it('every entry has all required fields present and non-empty', () => {
    for (const e of PET_TOXICITY) {
      expect(typeof e.slug, `${e.slug}: slug`).toBe('string');
      expect(e.slug.length, `${e.slug}: slug non-empty`).toBeGreaterThan(0);
      expect(e.commonName?.trim().length, `${e.slug}: commonName`).toBeGreaterThan(0);
      expect(e.scientificName?.trim().length, `${e.slug}: scientificName`).toBeGreaterThan(0);
      expect(Array.isArray(e.aliases), `${e.slug}: aliases is array`).toBe(true);
      expect(e.note?.trim().length, `${e.slug}: note`).toBeGreaterThan(0);
    }
  });

  it('every slug is unique', () => {
    const slugs = PET_TOXICITY.map((e) => e.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('every slug is kebab-case and url-safe', () => {
    for (const e of PET_TOXICITY) {
      expect(e.slug, `${e.slug}: kebab-case`).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('no two entries share a scientific name (case-insensitive)', () => {
    const sci = PET_TOXICITY.map((e) => e.scientificName.toLowerCase());
    const dups = sci.filter((s, i) => sci.indexOf(s) !== i);
    expect(dups, `duplicate scientific names: ${[...new Set(dups)].join(', ')}`).toEqual([]);
  });

  it('cats and dogs verdicts are valid enum members', () => {
    for (const e of PET_TOXICITY) {
      expect(VERDICTS, `${e.slug}: cats`).toContain(e.cats);
      expect(VERDICTS, `${e.slug}: dogs`).toContain(e.dogs);
    }
  });

  it('aliases are non-empty strings with no exact (raw) duplicates', () => {
    // Catch true copy-paste dupes. We dedupe on the raw (trimmed, lowercased)
    // string — NOT the normalized form — because the catalog intentionally
    // lists punctuation/spelling variants (e.g. "devil's ivy" + "devils ivy")
    // that the matcher's normalizeName folds together at query time.
    for (const e of PET_TOXICITY) {
      for (const alias of e.aliases) {
        expect(typeof alias, `${e.slug}: alias type`).toBe('string');
        expect(alias.trim().length, `${e.slug}: alias non-empty`).toBeGreaterThan(0);
      }
      const raw = e.aliases.map((a) => a.trim().toLowerCase());
      expect(new Set(raw).size, `${e.slug}: exact duplicate aliases`).toBe(raw.length);
    }
  });

  it('no normalized name collides across two different entries', () => {
    // The matcher indexes commonName + scientificName + aliases. If the same
    // normalized token maps to two different slugs, an "exact" lookup becomes
    // ambiguous — flag it so we notice before shipping a confusing answer.
    const seen = new Map<string, string>();
    for (const e of PET_TOXICITY) {
      const names = [e.commonName, e.scientificName, ...e.aliases].map(normalizeName);
      for (const n of names) {
        const prior = seen.get(n);
        if (prior && prior !== e.slug) {
          throw new Error(`normalized name "${n}" maps to both "${prior}" and "${e.slug}"`);
        }
        seen.set(n, e.slug);
      }
    }
  });

  it('the note (the harm-sensitive field) is substantive, not a stub', () => {
    // The note is what a worried pet owner reads. Guard against an accidental
    // one-word placeholder while leaving room for honest brevity.
    for (const e of PET_TOXICITY) {
      expect(e.note.length, `${e.slug}: note too short`).toBeGreaterThanOrEqual(20);
    }
  });

  it('the aloe, anthurium and bird of paradise notes carry the ASPCA signs and the call-a-vet line', () => {
    const want: Record<string, RegExp[]> = {
      'aloe-vera': [/saponins/i, /anthraquinones/i, /vomiting, lethargy and diarrhea/i],
      anthurium: [/calcium oxalates/i, /difficulty swallowing/i],
      'bird-of-paradise': [/mild nausea, vomiting and drowsiness/i, /Caesalpinia gilliesii/],
    };
    for (const [slug, patterns] of Object.entries(want)) {
      const e = PET_TOXICITY.find((x) => x.slug === slug)!;
      for (const re of patterns) expect(e.note, `${slug}: ${re}`).toMatch(re);
      expect(e.note, `${slug}: hotline line`).toMatch(/call your vet or a poison hotline/);
      expect(e.note, `${slug}: gel is not called fine`).not.toMatch(/gel inside is fine/i);
    }
  });

  it('a fully-toxic entry never calls itself non-toxic in its own note', () => {
    // Liability guard: an entry marked toxic must not contain reassuring
    // "non-toxic to cats and dogs" prose. This catches a verdict/prose
    // contradiction without re-litigating the (ASPCA-grounded) verdict itself.
    for (const e of PET_TOXICITY) {
      if (e.cats === 'toxic' && e.dogs === 'toxic') {
        expect(
          e.note.toLowerCase().includes('non-toxic to cats and dogs'),
          `${e.slug}: toxic entry claims non-toxic in its note`
        ).toBe(false);
      }
    }
  });
});

/**
 * `aspcaListing` is what lets a `/pet-safe/<slug>` page print a verdict: the
 * page shows a verdict only beside the listing that states it. So a listing
 * that disagrees with its own entry is not a curiosity, it is a verdict that
 * silently stops being published (the page falls back to "not assessed") —
 * and more likely a verdict someone edited without re-reading the source.
 */
describe('per-plant ASPCA listings', () => {
  const listed = PET_TOXICITY.filter((e) => e.aspcaListing !== undefined);

  it('records at least the listings the #384 care-guide entries were verified against', () => {
    expect(listed.map((e) => e.slug).sort()).toEqual(
      [
        'anthurium',
        'bird-of-paradise',
        'chinese-evergreen',
        'christmas-cactus',
        'english-ivy',
        'hoya',
        'money-tree',
        'nerve-plant',
        'parlor-palm',
        // Read off the live ASPCA pages on 2026-10-02 so the /care guides for
        // these plants can cite their verdicts (see CareGuidePage).
        'aloe-vera',
        'boston-fern',
        'calathea',
        'dieffenbachia',
        'fiddle-leaf-fig',
        'jade-plant',
        'monstera',
        'orchid',
        'peace-lily',
        'philodendron',
        'pothos',
        'rubber-plant',
        'snake-plant',
        'spider-plant',
        // Read off the live ASPCA pages on 2026-10-02 when the checker began
        // answering "unknown" for uncited rows.
        'african-violet',
        'asparagus-fern',
        'lily',
        'poinsettia',
        'sago-palm',
        // Read off the live ASPCA pages on 2026-10-21 (see 'rows read on
        // 2026-10-21' below for each verdict and path).
        'alocasia',
        'areca-palm',
        'begonia',
        'blue-echeveria',
        'burros-tail',
        'cast-iron-plant',
        'corn-plant',
        'haworthia',
        'jasmine',
        'ponytail-palm',
        'schefflera',
        // Read off the live ASPCA page on 2026-11-03 for the peperomia care
        // guide: the "Baby Rubber Plant" listing (Peperomia obtusifolia).
        'peperomia',
        // Read off the live ASPCA pages on 2026-11-04 for the holiday care
        // guides: "Barbados Lily" (Hippeastrum spp.), "Australian Pine"
        // (Araucaria heterophylla), "Cyclamen" and "Kalanchoe" (both spp).
        'amaryllis',
        'norfolk-island-pine',
        'cyclamen',
        'kalanchoe',
        // Read off the live ASPCA page on 2026-11-05 for the rosemary care
        // guide: the "Rosemary" listing (Rosmarinus officinalis).
        'rosemary',
        // Read off the live ASPCA pages on 2026-11-05 for the fifth batch of
        // care guides: "Satin Pothos" (Scindapsus pictus), "Madagascar Dragon
        // Tree" (Dracaena marginata), "Arrow-Head Vine" (Syngonium
        // podophyllum), "Weeping Fig" (Ficus sp.) and "Polka Dot Plant"
        // (Hypoestes phyllostachya).
        'satin-pothos',
        'dragon-tree',
        'arrowhead-plant',
        'weeping-fig',
        'polka-dot-plant',
        // Read off the live ASPCA pages on 2026-11-07 for watering guides
        // batch 2: the genus-level "Ribbon Plant" (Dracaena spp.), "Venus Fly
        // Trap" (Dionaea muscipula), "Majesty Palm" (Ravenea rivularis),
        // "Kentia Palm" (Howea forsteriana), "Paper White" (Narcissus spp) and
        // the genus-level "Shamrock Plant" (Oxalis spp.).
        'lucky-bamboo',
        'venus-flytrap',
        'majesty-palm',
        'kentia-palm',
        'paperwhite',
        'purple-shamrock',
        // Read off the live ASPCA pages on 2026-12-19 for care guides batch 7:
        // the genus-level "Yucca" (Yucca spp.), "Lady Palm" (Rhapis
        // flabelliformus), "Common Staghorn Fern" (Platycerium bifurcatum),
        // "Gardenia" (Gardenia jasminoides) and "Basil" (Ocimum basilicum).
        'yucca',
        'lady-palm',
        'staghorn-fern',
        'gardenia',
        'basil',
      ].sort()
    );
  });

  it('every listing names a title, a species and a well-formed ASPCA path', () => {
    for (const e of listed) {
      const listing = e.aspcaListing!;
      expect(listing.title.trim().length, `${e.slug}: title`).toBeGreaterThan(0);
      expect(listing.scientificName.trim().length, `${e.slug}: scientificName`).toBeGreaterThan(0);
      expect(listing.path, `${e.slug}: path`).toMatch(
        /^\/toxic-and-non-toxic-plants\/[a-z0-9]+(-[a-z0-9]+)*$/
      );
    }
  });

  it('every verdict a listing states is the verdict its entry records', () => {
    for (const e of listed) {
      const { listed: verdicts } = e.aspcaListing!;
      for (const animal of ['cats', 'dogs'] as const) {
        if (verdicts[animal] === undefined) continue;
        expect(verdicts[animal], `${e.slug}: ${animal} listing vs entry`).toBe(e[animal]);
      }
    }
  });

  it('no listing path is shared by two entries, except a genus-level listing within its genus', () => {
    // ASPCA lists Ficus once, at genus level ("Weeping Fig", Ficus sp.), and
    // two care guides (fiddle-leaf fig, rubber plant) are Ficus species. That
    // is the only sharing allowed: the listing must name a genus ("<Genus>
    // sp." or "spp.") and every entry citing it must be in that genus. Any
    // other repeat is a copy-paste of the wrong plant's source.
    const byPath = new Map<string, typeof listed>();
    for (const e of listed) {
      const path = e.aspcaListing!.path;
      byPath.set(path, [...(byPath.get(path) ?? []), e]);
    }
    for (const [path, entries] of byPath) {
      if (entries.length === 1) continue;
      const genusLevel = /^([A-Z][a-z]+) spp?\.$/.exec(entries[0]!.aspcaListing!.scientificName);
      expect(genusLevel, `${path} is shared but is not a genus-level listing`).not.toBeNull();
      for (const e of entries) {
        expect(e.scientificName.split(' ')[0], `${e.slug} cites ${path}`).toBe(genusLevel![1]);
      }
    }
  });
});

describe('normalizeName', () => {
  it('lowercases, strips punctuation, and collapses whitespace', () => {
    expect(normalizeName('Snake-Plant!')).toBe('snake plant');
    expect(normalizeName('  Devil’s   Ivy  ')).toBe('devils ivy');
    expect(normalizeName("Mother-in-law's tongue")).toBe('mother in laws tongue');
  });
});

describe('lookupToxicity', () => {
  it('resolves an exact common name to its entry', () => {
    const [hit] = lookupToxicity('pothos');
    expect(hit?.slug).toBe('pothos');
    expect(hit?.cats).toBe('toxic');
  });

  it('resolves via alias and scientific name', () => {
    expect(lookupToxicity('devil’s ivy')[0]?.slug).toBe('pothos');
    expect(lookupToxicity('Epipremnum aureum')[0]?.slug).toBe('pothos');
  });

  it('flags the dangerous true lily as toxic to cats', () => {
    // "lilium" is unique to the true-lily entry (the genus-level scientific
    // name); a bare "lily" substring-matches peace lily / daylily too.
    const [hit] = lookupToxicity('lilium');
    expect(hit?.slug).toBe('lily');
    expect(hit?.cats).toBe('toxic');
  });

  it('returns the dangerous true lily somewhere in the results for a bare "lily" query', () => {
    const slugs = lookupToxicity('lily', 10).map((m) => m.slug);
    expect(slugs).toContain('lily');
  });

  it('returns nothing for sub-2-char or unknown queries', () => {
    expect(lookupToxicity('a')).toEqual([]);
    expect(lookupToxicity('zzzznotaplant')).toEqual([]);
  });

  it('honors the result limit', () => {
    expect(lookupToxicity('plant', 2).length).toBeLessThanOrEqual(2);
  });

  it('never returns a match shape with missing verdicts', () => {
    for (const m of lookupToxicity('lily', 5)) {
      expect(VERDICTS).toContain(m.cats);
      expect(VERDICTS).toContain(m.dogs);
      expect(m.note.length).toBeGreaterThan(0);
    }
  });

  it('flags asparagus fern as toxic, not the unrelated non-toxic Boston fern', () => {
    // Regression: "asparagus fern" used to word-overlap-match Boston fern's
    // bare "fern" alias and return a confident (wrong) non-toxic verdict for
    // a genuinely toxic plant.
    const slugs = lookupToxicity('asparagus fern', 5).map((m) => m.slug);
    expect(slugs).toContain('asparagus-fern');
    expect(slugs).not.toContain('boston-fern');
    const [hit] = lookupToxicity('asparagus fern');
    expect(hit?.cats).toBe('toxic');
    expect(hit?.dogs).toBe('toxic');
  });

  it('emerald fern and foxtail fern (asparagus fern aliases) also resolve to the toxic entry', () => {
    expect(lookupToxicity('emerald fern')[0]?.slug).toBe('asparagus-fern');
    expect(lookupToxicity('foxtail fern')[0]?.slug).toBe('asparagus-fern');
  });

  it('a bare single-word query still matches via the loose word-overlap tier', () => {
    // The tightened word tier requires ALL query words to match — for a
    // single-word query that's unchanged behavior (every === some here).
    const slugs = lookupToxicity('fern', 5).map((m) => m.slug);
    expect(slugs).toContain('boston-fern');
  });

  it('the word-overlap tier requires every query word to appear, not just one', () => {
    // A query combining a real word from one entry with a nonsense word
    // should NOT match on the strength of the one real word alone.
    expect(lookupToxicity('zzznotaword fern').map((m) => m.slug)).not.toContain('boston-fern');
  });

  it('"air plant" does not borrow the spider plant’s verdict through "airplane plant"', () => {
    // Tillandsia has no ASPCA listing, so the honest answer is "not in the
    // checker". The word tier used to match "air" inside the spider plant's
    // "airplane plant" alias and answer non-toxic for a different plant.
    for (const query of ['air plant', 'Air Plant', 'air plants', 'tillandsia']) {
      expect(
        lookupToxicity(query, 10).map((m) => m.slug),
        query
      ).not.toContain('spider-plant');
    }
    // Negative control: the spider plant's own alias still finds it, so the
    // check above is not passing because the alias went missing.
    expect(lookupToxicity('airplane plant')[0]?.slug).toBe('spider-plant');
    // And the word tier still matches whole words in any order.
    expect(lookupToxicity('fern boston')[0]?.slug).toBe('boston-fern');
  });
});

describe('batch-5 guide names route to their own row, or to none', () => {
  it('keeps the old names on their old rows', () => {
    // The new rows must not take over a name another row already answers.
    expect(lookupToxicity('pothos')[0]?.slug).toBe('pothos');
    expect(lookupToxicity('golden pothos')[0]?.slug).toBe('pothos');
    expect(lookupToxicity('ficus')[0]?.slug).toBe('fiddle-leaf-fig');
    expect(lookupToxicity('fig')[0]?.slug).toBe('fiddle-leaf-fig');
    expect(lookupToxicity('dracaena')[0]?.slug).toBe('snake-plant');
    expect(lookupToxicity('ribbon plant')[0]?.slug).toBe('spider-plant');
  });

  it('answers no tradescantia name with another plant’s verdict', () => {
    // ASPCA lists the inch plant only as Tradescantia fluminensis, not the
    // T. zebrina the guide covers, so the honest answer is "not in the
    // checker". "Spiderwort" must not reach the spider plant, nor "zebra
    // plant" anything else.
    for (const query of [
      'tradescantia',
      'Tradescantia zebrina',
      'inch plant',
      'silver inch plant',
      'wandering dude',
      'spiderwort',
      'zebra plant',
    ]) {
      expect(lookupToxicity(query, 10), query).toEqual([]);
    }
    // Negative control: the matcher is live, and a near name still finds its row.
    expect(lookupToxicity('spider plant')[0]?.slug).toBe('spider-plant');
  });

  it('does not route "baby’s tears" to the polka dot plant', () => {
    // A listed name of Hypoestes that also belongs to Soleirolia.
    expect(lookupToxicity('baby’s tears', 10).map((m) => m.slug)).not.toContain('polka-dot-plant');
    expect(lookupToxicity('freckle face')[0]?.slug).toBe('polka-dot-plant');
  });
});

describe('watering batch 2 names route to their own row, or to none', () => {
  it('keeps the old names on their old rows', () => {
    // The new rows must not take over a name another row already answers.
    expect(lookupToxicity('dracaena')[0]?.slug).toBe('snake-plant');
    expect(lookupToxicity('ribbon plant')[0]?.slug).toBe('spider-plant');
    expect(lookupToxicity('corn plant')[0]?.slug).toBe('corn-plant');
    expect(lookupToxicity('sago palm')[0]?.slug).toBe('sago-palm');
    expect(lookupToxicity('areca palm')[0]?.slug).toBe('areca-palm');
    expect(lookupToxicity('parlor palm')[0]?.slug).toBe('parlor-palm');
  });

  it('answers no bird’s nest fern name with another plant’s verdict', () => {
    // ASPCA has no Asplenium nidus listing. Its "Golden Bird's Nest" is a
    // Sansevieria, so the fern must not reach the snake plant row.
    for (const query of [
      'bird’s nest fern',
      "bird's nest fern",
      'birds nest fern',
      'asplenium nidus',
      'nest fern',
    ]) {
      expect(lookupToxicity(query, 10), query).toEqual([]);
    }
    // Negative control: the matcher is live, and a near name still finds its row.
    expect(lookupToxicity('boston fern')[0]?.slug).toBe('boston-fern');
  });

  it('keeps the guarded names off the new rows', () => {
    const added = [
      'lucky-bamboo',
      'venus-flytrap',
      'majesty-palm',
      'kentia-palm',
      'paperwhite',
      'purple-shamrock',
    ].flatMap((slug) => PET_TOXICITY.find((e) => e.slug === slug)!.aliases);
    for (const guarded of [
      'dracaena',
      'ribbon plant',
      'bamboo',
      'palm',
      'sentry palm',
      'howea',
      'narcissus',
      'daffodil',
      'good luck plant',
      'sorrel',
    ]) {
      expect(added, guarded).not.toContain(guarded);
    }
  });
});

describe('care-guide coverage (#384)', () => {
  // Every /care/<plant> guide must resolve in the checker, or /pet-safe says
  // "we don't have that one yet" for a plant the site publishes a full guide
  // for. Slugs are the care-guide slugs; the toxicity table is allowed to
  // reach them via a different slug (heartleaf-philodendron → philodendron)
  // as long as the lookup lands on a row.
  const GUIDE_QUERIES: Array<[query: string, expectedSlug: string]> = [
    // Pre-existing guides.
    ['pothos', 'pothos'],
    ['snake plant', 'snake-plant'],
    ['monstera', 'monstera'],
    ['spider plant', 'spider-plant'],
    ['peace lily', 'peace-lily'],
    ['heartleaf philodendron', 'philodendron'],
    ['zz plant', 'zz-plant'],
    ['aloe vera', 'aloe-vera'],
    ['dieffenbachia', 'dieffenbachia'],
    ['calathea', 'calathea'],
    // Guides added by #384.
    ['fiddle leaf fig', 'fiddle-leaf-fig'],
    ['rubber plant', 'rubber-plant'],
    ['bird of paradise', 'bird-of-paradise'],
    ['anthurium', 'anthurium'],
    ['chinese evergreen', 'chinese-evergreen'],
    ['jade plant', 'jade-plant'],
    ['english ivy', 'english-ivy'],
    ['boston fern', 'boston-fern'],
    ['money tree', 'money-tree'],
    ['christmas cactus', 'christmas-cactus'],
    ['parlor palm', 'parlor-palm'],
    ['orchid', 'orchid'],
    ['hoya', 'hoya'],
    ['nerve plant', 'nerve-plant'],
    // Guides added 2026-11-05 whose plant has its own ASPCA listing. The air
    // plant guide has none, so it is not here: see 'air plant' below.
    ['rosemary', 'rosemary'],
    ['rosemary tree', 'rosemary'],
    ['ponytail palm', 'ponytail-palm'],
    ['areca palm', 'areca-palm'],
    ['schefflera', 'schefflera'],
    // Batch-5 guides of 2026-11-05 whose plant has its own ASPCA listing, by
    // name and by the aliases a searcher is likely to type. Tradescantia has
    // none, so it is not here: see the tradescantia test below.
    ['satin pothos', 'satin-pothos'],
    ['scindapsus', 'satin-pothos'],
    ['silk pothos', 'satin-pothos'],
    ['dragon tree', 'dragon-tree'],
    ['madagascar dragon tree', 'dragon-tree'],
    ['dracaena marginata', 'dragon-tree'],
    ['arrowhead plant', 'arrowhead-plant'],
    ['arrowhead vine', 'arrowhead-plant'],
    ['nephthytis', 'arrowhead-plant'],
    ['weeping fig', 'weeping-fig'],
    ['ficus benjamina', 'weeping-fig'],
    ['polka dot plant', 'polka-dot-plant'],
    ['hypoestes', 'polka-dot-plant'],
    // Watering guides batch 2 (2026-11-07) whose plant has its own ASPCA
    // listing. Jasmine reads its existing row; the bird's nest fern has no
    // listing, so it is not here: see the batch-2 tests below.
    ['jasmine', 'jasmine'],
    ['lucky bamboo', 'lucky-bamboo'],
    ['dracaena sanderiana', 'lucky-bamboo'],
    ['venus flytrap', 'venus-flytrap'],
    ['venus fly trap', 'venus-flytrap'],
    ['majesty palm', 'majesty-palm'],
    ['majestic palm', 'majesty-palm'],
    ['kentia palm', 'kentia-palm'],
    ['paradise palm', 'kentia-palm'],
    ['paperwhite', 'paperwhite'],
    ['paper white', 'paperwhite'],
    ['purple shamrock', 'purple-shamrock'],
    ['oxalis triangularis', 'purple-shamrock'],
    ['shamrock plant', 'purple-shamrock'],
  ];

  it.each(GUIDE_QUERIES)('“%s” resolves to the %s row', (query, expectedSlug) => {
    const [hit] = lookupToxicity(query);
    expect(hit?.slug, `"${query}" did not resolve to a toxicity row`).toBe(expectedSlug);
  });

  it('every care-guide plant returns a row, with a cited verdict except the ZZ plant', () => {
    for (const [query, slug] of GUIDE_QUERIES) {
      const results = lookupToxicity(query);
      expect(
        results.length,
        `"${query}": /pet-safe would say "not in our checker"`
      ).toBeGreaterThan(0);
      // ZZ plant has no ASPCA listing, so the cited answer is "unknown".
      const expected = slug === 'zz-plant' ? ['unknown'] : VERDICTS;
      expect(expected, `"${query}": cats`).toContain(results[0].cats);
      expect(expected, `"${query}": dogs`).toContain(results[0].dogs);
    }
  });
});

describe('verdicts for the #384 additions match their ASPCA entry', () => {
  // Each expectation below was read off that plant's own ASPCA listing.
  // Changing one of these means you are contradicting the ASPCA — go re-read
  // the source page first.
  const EXPECTED: Array<[slug: string, cats: string, dogs: string, aspcaEntry: string]> = [
    ['bird-of-paradise', 'toxic', 'toxic', 'Bird of Paradise Flower (Strelitzia reginae)'],
    ['anthurium', 'toxic', 'toxic', 'Flamingo Flower (Anthurium scherzeranum)'],
    ['chinese-evergreen', 'toxic', 'toxic', 'Chinese Evergreen (Aglaonema modestum)'],
    ['english-ivy', 'toxic', 'toxic', 'English Ivy (Hedera helix)'],
    ['money-tree', 'non-toxic', 'non-toxic', 'Money Tree (Pachira aquatica)'],
    ['christmas-cactus', 'non-toxic', 'non-toxic', 'Christmas Cactus (Schlumbergera bridgesii)'],
    ['parlor-palm', 'non-toxic', 'non-toxic', 'Parlor Palm (Chamaedorea elegans)'],
    ['hoya', 'non-toxic', 'non-toxic', "Wax Plant (Hoya carnosa 'krinkle kurl')"],
    ['nerve-plant', 'non-toxic', 'non-toxic', 'Nerve Plant (Fittonia verschaffeltii)'],
  ];

  it.each(EXPECTED)('%s is %s to cats / %s to dogs per ASPCA %s', (slug, cats, dogs) => {
    const entry = PET_TOXICITY.find((e) => e.slug === slug);
    expect(entry, `${slug} missing from the catalog`).toBeDefined();
    expect(entry?.cats).toBe(cats);
    expect(entry?.dogs).toBe(dogs);
  });
});

describe('alias collision traps', () => {
  // These are the cases where a fuzzy match would tell someone a toxic plant
  // is safe for their cat. Each one is a real, documented ambiguity in common
  // plant naming — not a hypothetical.

  it('“money plant” resolves to toxic pothos, NOT the non-toxic money tree', () => {
    // ASPCA lists "Money Plant" as an additional common name for the
    // non-toxic Pachira aquatica, but in ordinary use it far more often means
    // pothos or jade — both toxic. The checker must take the conservative
    // reading rather than hand a pothos owner a green "pet-safe" card.
    const results = lookupToxicity('money plant', 10);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].slug).toBe('pothos');
    expect(results[0].cats).toBe('toxic');
    expect(results.map((m) => m.slug)).not.toContain('money-tree');
  });

  it('no non-toxic row is reachable from a “money plant” query at all', () => {
    for (const m of lookupToxicity('money plant', 20)) {
      expect(
        m.cats === 'toxic' || m.dogs === 'toxic',
        `"money plant" surfaced non-toxic ${m.slug}`
      ).toBe(true);
    }
  });

  it('“money tree” resolves to the non-toxic Pachira and not to pothos or jade', () => {
    const [hit] = lookupToxicity('money tree');
    expect(hit?.slug).toBe('money-tree');
    expect(hit?.cats).toBe('non-toxic');
    const slugs = lookupToxicity('money tree', 10).map((m) => m.slug);
    expect(slugs).not.toContain('pothos');
    expect(slugs).not.toContain('jade-plant');
  });

  it('the money tree row never claims the “money plant” name', () => {
    // Structural guard: even if someone "helpfully" adds the alias later,
    // this fails before it can ship.
    const moneyTree = PET_TOXICITY.find((e) => e.slug === 'money-tree');
    const names = [moneyTree!.commonName, moneyTree!.scientificName, ...moneyTree!.aliases].map(
      normalizeName
    );
    expect(names, 'money-tree must not carry the ambiguous "money plant" alias').not.toContain(
      'money plant'
    );
  });

  it('a bare “palm” query leads with the severely toxic sago palm', () => {
    // Sago palm causes liver failure and is often fatal. Parlor palm is
    // non-toxic. If the non-toxic one leads, a worried owner reads
    // "pet-safe" for the plant that can kill their dog.
    const results = lookupToxicity('palm', 10);
    const slugs = results.map((m) => m.slug);
    expect(slugs).toContain('sago-palm');
    expect(results[0].slug).toBe('sago-palm');
    expect(results[0].cats).toBe('toxic');
  });

  it('“sago palm” never resolves to the non-toxic parlor palm', () => {
    const slugs = lookupToxicity('sago palm', 10).map((m) => m.slug);
    expect(slugs).toContain('sago-palm');
    expect(slugs).not.toContain('parlor-palm');
    expect(lookupToxicity('sago palm')[0].cats).toBe('toxic');
  });

  it('“parlor palm” resolves to the non-toxic row without dragging in sago palm', () => {
    const [hit] = lookupToxicity('parlor palm');
    expect(hit?.slug).toBe('parlor-palm');
    expect(hit?.cats).toBe('non-toxic');
    expect(lookupToxicity('parlor palm', 10).map((m) => m.slug)).not.toContain('sago-palm');
  });

  it('the parlor palm row never claims the bare “palm” name', () => {
    const parlor = PET_TOXICITY.find((e) => e.slug === 'parlor-palm');
    const names = [parlor!.commonName, parlor!.scientificName, ...parlor!.aliases].map(
      normalizeName
    );
    expect(names, 'parlor-palm must not carry a bare "palm" alias').not.toContain('palm');
  });

  it('a bare “fern” query leads with the toxic asparagus fern, not Boston fern', () => {
    // Asparagus fern is not a true fern and IS toxic; Boston fern is safe.
    // Both legitimately match "fern", so the toxic one must lead.
    const results = lookupToxicity('fern', 10);
    const slugs = results.map((m) => m.slug);
    expect(slugs).toContain('asparagus-fern');
    expect(slugs).toContain('boston-fern');
    expect(results[0].slug).toBe('asparagus-fern');
    expect(results[0].cats).toBe('toxic');
  });

  it('a bare “christmas” query leads with toxic poinsettia, not the non-toxic cactus', () => {
    const results = lookupToxicity('christmas', 10);
    const slugs = results.map((m) => m.slug);
    expect(slugs).toContain('poinsettia');
    expect(slugs).toContain('christmas-cactus');
    expect(results[0].slug).toBe('poinsettia');
    expect(results[0].cats).toBe('toxic');
  });

  it('“christmas cactus” resolves to the non-toxic cactus, not to poinsettia', () => {
    const [hit] = lookupToxicity('christmas cactus');
    expect(hit?.slug).toBe('christmas-cactus');
    expect(hit?.cats).toBe('non-toxic');
    expect(lookupToxicity('christmas cactus', 10).map((m) => m.slug)).not.toContain('poinsettia');
  });

  it('the dangerous true lily still surfaces for a bare “lily” query at the default limit', () => {
    // Adding anthurium's "flamingo lily" alias must not push the true lily
    // (fatal kidney failure in cats) out of the default result window.
    const slugs = lookupToxicity('lily').map((m) => m.slug);
    expect(slugs, 'true lily fell out of the default "lily" results').toContain('lily');
  });

  it('every “lily”-matching row is toxic, so the query can never read as safe', () => {
    for (const m of lookupToxicity('lily', 20)) {
      expect(m.cats === 'toxic' || m.dogs === 'toxic', `"lily" surfaced non-toxic ${m.slug}`).toBe(
        true
      );
    }
  });

  it('every “ivy”-matching row is toxic (english ivy and devil’s ivy both are)', () => {
    const results = lookupToxicity('ivy', 20);
    expect(results.length).toBeGreaterThan(0);
    expect(results.map((m) => m.slug)).toContain('english-ivy');
    for (const m of results) {
      expect(m.cats === 'toxic' || m.dogs === 'toxic', `"ivy" surfaced non-toxic ${m.slug}`).toBe(
        true
      );
    }
  });

  it('“prayer plant” and “maranta” no longer answer with the calathea row', () => {
    // The names belong to Maranta leuconeura, which has its own care guide and
    // no ASPCA listing that names it, so its pet line is "Unknown" (owner
    // decision, 2026-11-03). Neither name may borrow calathea's verdict.
    expect(lookupToxicity('prayer plant', 20).map((m) => m.slug)).not.toContain('calathea');
    expect(lookupToxicity('maranta', 20).map((m) => m.slug)).not.toContain('calathea');
    const calathea = PET_TOXICITY.find((e) => e.slug === 'calathea')!;
    expect(calathea.aliases).not.toContain('prayer plant');
    expect(calathea.aliases).not.toContain('maranta');
    // Calathea's own names still reach it.
    expect(lookupToxicity('calathea')[0]?.slug).toBe('calathea');
    expect(lookupToxicity('rattlesnake plant')[0]?.slug).toBe('calathea');
  });

  it('“bird of paradise” resolves toxic regardless of which species is meant', () => {
    // Two plants share the name: Strelitzia reginae (this row) and the
    // harsher Caesalpinia gilliesii. Both are toxic, so the verdict is safe
    // either way — but the row must not be reachable by Caesalpinia's own
    // common names, which would answer about the wrong plant.
    const [hit] = lookupToxicity('bird of paradise');
    expect(hit?.slug).toBe('bird-of-paradise');
    expect(hit?.cats).toBe('toxic');
    expect(hit?.dogs).toBe('toxic');
    for (const caesalpinia of ['peacock flower', 'pride of barbados', 'poinciana']) {
      expect(
        lookupToxicity(caesalpinia).map((m) => m.slug),
        `${caesalpinia} (Caesalpinia) must not resolve to the Strelitzia row`
      ).not.toContain('bird-of-paradise');
    }
  });

  it('“asparagus fern” still never returns the non-toxic Boston fern', () => {
    // Re-assert the original regression now that more fern-adjacent rows and
    // the toxic-first ordering exist.
    const slugs = lookupToxicity('asparagus fern', 10).map((m) => m.slug);
    expect(slugs).toContain('asparagus-fern');
    expect(slugs).not.toContain('boston-fern');
  });

  it('“boston fern” resolves to the non-toxic row without dragging in asparagus fern', () => {
    const [hit] = lookupToxicity('boston fern');
    expect(hit?.slug).toBe('boston-fern');
    expect(hit?.cats).toBe('non-toxic');
    expect(lookupToxicity('boston fern', 10).map((m) => m.slug)).not.toContain('asparagus-fern');
  });
});

describe('toxic-first ordering never widens the result set', () => {
  // The ordering change must be a pure permutation within tiers: same
  // entries, different order. If it ever adds a match it has loosened the
  // matcher, which is the one thing we must not do.
  const QUERIES = [
    'fern',
    'palm',
    'lily',
    'ivy',
    'christmas',
    'plant',
    'money plant',
    'money tree',
    'pothos',
    'zzzznotaplant',
  ];

  it.each(QUERIES)('“%s” returns only entries that genuinely match', (query) => {
    const q = normalizeName(query);
    const qWords = q.split(' ').filter((w) => w.length >= 3);
    for (const m of lookupToxicity(query, 50)) {
      const entry = PET_TOXICITY.find((e) => e.slug === m.slug)!;
      const names = [entry.commonName, entry.scientificName, ...entry.aliases].map(normalizeName);
      const matches =
        names.some((n) => n === q || n.startsWith(q) || n.includes(q)) ||
        (qWords.length > 0 && qWords.every((w) => names.some((n) => n.includes(w))));
      expect(matches, `"${query}" returned ${m.slug}, which does not actually match`).toBe(true);
    }
  });
});

// Type-only guard: keeps the exported entry type exercised by the suite.
const _typeCheck: PetToxicityEntry | undefined = PET_TOXICITY[0];
void _typeCheck;

/**
 * The citation rule behind GET /species/toxicity, the sitter brief and the
 * assistant's tool, and the legacy mode that keeps old clients (whose bundles
 * render anything but 'toxic' as "Non-toxic") from ever seeing an uncited
 * all-clear.
 */
describe('citedVerdict', () => {
  const LISTING = {
    title: 'Fixture',
    scientificName: 'Fixtura plantae',
    path: '/toxic-and-non-toxic-plants/fixture',
    listed: { cats: 'non-toxic', dogs: 'non-toxic' },
  };
  const ROW = { cats: 'non-toxic', dogs: 'non-toxic', aspcaListing: LISTING };

  it('reports a verdict its own listing states', () => {
    expect(citedVerdict(ROW, 'cats')).toBe('non-toxic');
    expect(citedVerdict(ROW, 'dogs')).toBe('non-toxic');
  });

  it.each([
    ['no listing', { ...ROW, aspcaListing: undefined }],
    [
      'a listing that disagrees',
      { ...ROW, aspcaListing: { ...LISTING, listed: { cats: 'toxic', dogs: 'toxic' } } },
    ],
    ['a silent listing', { ...ROW, aspcaListing: { ...LISTING, listed: {} } }],
    ['a blank verdict', { ...ROW, cats: '', dogs: '' }],
    ['an unexpected verdict', { ...ROW, cats: 'safe', dogs: 'Non-toxic' }],
    ['a non-ASPCA path', { ...ROW, aspcaListing: { ...LISTING, path: 'https://example.com/x' } }],
    ['a blank listing title', { ...ROW, aspcaListing: { ...LISTING, title: ' ' } }],
  ] as const)('%s is unknown, never non-toxic', (_label, row) => {
    expect(citedVerdict(row as never, 'cats')).toBe('unknown');
    expect(citedVerdict(row as never, 'dogs')).toBe('unknown');
  });

  it('leaves exactly one row in the table uncited: the ZZ plant', () => {
    const uncited = PET_TOXICITY.filter(
      (e) => citedVerdict(e, 'cats') === 'unknown' || citedVerdict(e, 'dogs') === 'unknown'
    );
    expect(uncited.map((e) => e.slug)).toEqual(['zz-plant']);
  });
});

describe('verdict modes', () => {
  it('opts in to cited verdicts only with unknown=1', () => {
    expect(verdictModeFromQuery({ unknown: '1' })).toBe('cited');
    expect(verdictModeFromQuery({ unknown: 'true' })).toBe('legacy');
    expect(verdictModeFromQuery({ q: 'zz' })).toBe('legacy');
    expect(verdictModeFromQuery(null)).toBe('legacy');
  });

  it('cited: the ZZ plant is unknown for both animals, with no note', () => {
    const [zz] = lookupToxicity('zz plant', 5, 'cited');
    expect(zz).toMatchObject({ slug: 'zz-plant', cats: 'unknown', dogs: 'unknown', note: null });
  });

  it('legacy: the ZZ plant keeps the toxic answer old clients have always had', () => {
    const [zz] = lookupToxicity('zz plant', 5, 'legacy');
    expect(zz).toMatchObject({ slug: 'zz-plant', cats: 'toxic', dogs: 'toxic' });
    expect(zz!.note).toEqual(expect.any(String));
  });

  it('legacy never sends unknown, and never an uncited non-toxic, for any row', () => {
    for (const entry of PET_TOXICITY) {
      for (const match of lookupToxicity(entry.commonName, 5, 'legacy')) {
        const row = PET_TOXICITY.find((e) => e.slug === match.slug)!;
        for (const animal of ['cats', 'dogs'] as const) {
          expect(['toxic', 'non-toxic'], `${match.slug} ${animal}`).toContain(match[animal]);
          if (match[animal] === 'non-toxic') {
            expect(citedVerdict(row, animal), `${match.slug} ${animal}`).toBe('non-toxic');
          }
        }
      }
    }
  });

  it('negative control: an uncited non-toxic row is dropped for legacy and unknown for cited', () => {
    const fake = {
      slug: 'fixture-uncited',
      commonName: 'Fixturewort',
      scientificName: 'Fixtura uncitata',
      aliases: [],
      cats: 'non-toxic' as const,
      dogs: 'non-toxic' as const,
      note: 'A fixture note that nothing cites.',
    };
    PET_TOXICITY.push(fake);
    try {
      // Prove the sabotage landed before reading anything.
      expect(PET_TOXICITY.at(-1)).toBe(fake);
      expect(lookupToxicity('fixturewort', 5, 'legacy')).toEqual([]);
      expect(lookupToxicity('fixturewort', 5, 'cited')).toEqual([
        expect.objectContaining({ cats: 'unknown', dogs: 'unknown', note: null }),
      ]);
    } finally {
      PET_TOXICITY.pop();
    }
    expect(PET_TOXICITY.some((e) => e.slug === 'fixture-uncited')).toBe(false);
  });

  it('cited: true lily is toxic to cats and, per its listing, non-toxic to dogs', () => {
    const [lily] = lookupToxicity('true lily', 5, 'cited');
    expect(lily).toMatchObject({ slug: 'lily', cats: 'toxic', dogs: 'non-toxic' });
  });
});

/**
 * Each row below was added after reading that plant's own ASPCA page on
 * 2026-10-21. The expectations are pinned here, not derived from the table, so
 * editing a verdict or a path in the table fails a test until the listing has
 * been re-read.
 */
describe('rows read on 2026-10-21', () => {
  const READ: Array<{
    slug: string;
    path: string;
    title: string;
    listingScientificName: string;
    cats: 'toxic' | 'non-toxic';
    dogs: 'toxic' | 'non-toxic';
  }> = [
    {
      slug: 'alocasia',
      path: 'alocasia',
      title: 'Alocasia',
      listingScientificName: 'Alocasia spp.',
      cats: 'toxic',
      dogs: 'toxic',
    },
    {
      slug: 'areca-palm',
      path: 'areca-palm',
      title: 'Areca Palm',
      listingScientificName: 'Dypsis lutescens',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'corn-plant',
      path: 'corn-plant',
      title: 'Corn Plant',
      listingScientificName: 'Dracaena fragrans',
      cats: 'toxic',
      dogs: 'toxic',
    },
    {
      slug: 'ponytail-palm',
      path: 'pony-tail',
      title: 'Pony Tail',
      listingScientificName: 'Beaucarnea recurvata',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'begonia',
      path: 'begonia',
      title: 'Begonia',
      listingScientificName: 'Begonia spp.',
      cats: 'toxic',
      dogs: 'toxic',
    },
    {
      slug: 'cast-iron-plant',
      path: 'cast-iron-plant',
      title: 'Cast Iron Plant',
      listingScientificName: 'Aspidistra elatior',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'jasmine',
      path: 'jasmine',
      title: 'Jasmine',
      listingScientificName: 'Jasminum species',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'blue-echeveria',
      path: 'blue-echeveria',
      title: 'Blue Echeveria',
      listingScientificName: 'Echeveria glauca',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'haworthia',
      path: 'haworthia',
      title: 'Haworthia',
      listingScientificName: 'Haworthia species',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'burros-tail',
      path: 'burros-tail',
      title: 'Burro’s Tail',
      listingScientificName: 'Sedum morganianum',
      cats: 'non-toxic',
      dogs: 'non-toxic',
    },
    {
      slug: 'schefflera',
      path: 'schefflera',
      title: 'Schefflera',
      listingScientificName: 'Schefflera',
      cats: 'toxic',
      dogs: 'toxic',
    },
  ];

  it.each(READ)('$slug records the listing it was read from and its verdicts', (row) => {
    const entry = PET_TOXICITY.find((e) => e.slug === row.slug);
    expect(entry, `${row.slug} missing from the catalog`).toBeDefined();
    // The fields read that day. Details read later (detailsRead, horses) are
    // pinned by their own block, e.g. 'listing details read on 2026-11-05'.
    const { title, scientificName, path, listed } = entry!.aspcaListing!;
    expect({ title, scientificName, path }).toEqual({
      title: row.title,
      scientificName: row.listingScientificName,
      path: `/toxic-and-non-toxic-plants/${row.path}`,
    });
    expect({ cats: listed.cats, dogs: listed.dogs }).toEqual({ cats: row.cats, dogs: row.dogs });
    if (!entry!.aspcaListing!.detailsRead) {
      expect(entry!.aspcaListing).toEqual({
        title,
        scientificName,
        path,
        listed: { cats: row.cats, dogs: row.dogs },
      });
    }
    expect(entry!.cats).toBe(row.cats);
    expect(entry!.dogs).toBe(row.dogs);
    expect(citedVerdict(entry!, 'cats')).toBe(row.cats);
    expect(citedVerdict(entry!, 'dogs')).toBe(row.dogs);
  });

  it('each row resolves by its own name to a cited verdict', () => {
    for (const row of READ) {
      const entry = PET_TOXICITY.find((e) => e.slug === row.slug)!;
      const hit = lookupToxicity(entry.commonName, 5, 'cited').find((m) => m.slug === row.slug);
      expect(hit, `${row.slug}: not reachable by its common name`).toMatchObject({
        cats: row.cats,
        dogs: row.dogs,
      });
      expect(hit!.note, `${row.slug}: note withheld`).not.toBeNull();
    }
  });

  it('the toxic notes carry the signs the listing states', () => {
    const want: Record<string, RegExp[]> = {
      alocasia: [/calcium oxalates/i, /difficulty swallowing/i],
      'corn-plant': [/saponins/i, /dilated pupils in cats/i],
      begonia: [/soluble calcium oxalates/i, /underground/i],
      schefflera: [/calcium oxalate crystals/i, /difficulty swallowing/i],
    };
    for (const [slug, patterns] of Object.entries(want)) {
      const e = PET_TOXICITY.find((x) => x.slug === slug)!;
      for (const re of patterns) expect(e.note, `${slug}: ${re}`).toMatch(re);
      expect(e.note, `${slug}: hotline line`).toMatch(/call your vet or a poison hotline/);
    }
  });

  it('names that ASPCA lists as separate plants do not reach a new non-toxic row', () => {
    // Each of these is a different ASPCA listing, which this change did not
    // read. They must come back as "not in the checker", never as the
    // verdict of the row that happens to share a word.
    const nonToxicSlugs = READ.filter((r) => r.cats === 'non-toxic').map((r) => r.slug);
    for (const query of [
      'star jasmine',
      'cape jasmine',
      'confederate jasmine',
      'madagascar jasmine',
      'bottle palm',
      'cane palm',
      'copper rose',
      'wax rosette',
      'horses tail',
      'lambs tail',
    ]) {
      const slugs = lookupToxicity(query, 20).map((m) => m.slug);
      for (const slug of nonToxicSlugs) {
        expect(slugs, `"${query}" reached ${slug}`).not.toContain(slug);
      }
    }
  });

  it('negative control: with a row’s listing removed the verdict is not assessed', () => {
    for (const row of READ) {
      const index = PET_TOXICITY.findIndex((e) => e.slug === row.slug);
      expect(index, `${row.slug} missing`).toBeGreaterThanOrEqual(0);
      const original = PET_TOXICITY[index]!;
      const sabotaged: PetToxicityEntry = { ...original };
      delete sabotaged.aspcaListing;
      PET_TOXICITY[index] = sabotaged;
      try {
        // Prove the sabotage landed before reading anything.
        expect(
          PET_TOXICITY[index]!.aspcaListing,
          `${row.slug}: sabotage did not apply`
        ).toBeUndefined();
        expect(original.aspcaListing, `${row.slug}: the control must start cited`).toBeDefined();
        expect(citedVerdict(PET_TOXICITY[index]!, 'cats')).toBe('unknown');
        expect(citedVerdict(PET_TOXICITY[index]!, 'dogs')).toBe('unknown');
        const hit = lookupToxicity(original.commonName, 5, 'cited').find(
          (m) => m.slug === row.slug
        );
        expect(hit, `${row.slug}: not found`).toMatchObject({
          cats: 'unknown',
          dogs: 'unknown',
          note: null,
        });
      } finally {
        PET_TOXICITY[index] = original;
      }
      expect(PET_TOXICITY[index], `${row.slug}: not restored`).toBe(original);
    }
  });

  it('negative control: a listing that disagrees with the row is not assessed', () => {
    for (const row of READ) {
      const index = PET_TOXICITY.findIndex((e) => e.slug === row.slug);
      const original = PET_TOXICITY[index]!;
      const flipped = row.cats === 'toxic' ? 'non-toxic' : 'toxic';
      PET_TOXICITY[index] = {
        ...original,
        aspcaListing: { ...original.aspcaListing!, listed: { cats: flipped, dogs: row.dogs } },
      };
      try {
        expect(
          PET_TOXICITY[index]!.aspcaListing!.listed.cats,
          `${row.slug}: sabotage did not apply`
        ).toBe(flipped);
        expect(citedVerdict(PET_TOXICITY[index]!, 'cats')).toBe('unknown');
        expect(citedVerdict(PET_TOXICITY[index]!, 'dogs')).toBe(row.dogs);
      } finally {
        PET_TOXICITY[index] = original;
      }
    }
  });
});

/**
 * Listing details, horse verdicts and extension sources, read off the live
 * ASPCA listings and NC State Extension's Plant Toolbox on 2026-10-24 for the
 * eight /pet-safe pages with the most Search Console impressions, and re-read
 * on 2026-10-29, when the other names, family, advice line and poison parts
 * were added. The page
 * quotes these fields word for word, so this pins them: an edit here is a
 * re-read of the source, not a copy edit.
 */
describe('listing details read on 2026-10-29', () => {
  const ADVICE =
    'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.';
  const CAOX =
    'Oral irritation, intense burning and irritation of mouth, tongue and lips, excessive drooling, vomiting, difficulty swallowing.';
  const DETAILS: Record<
    string,
    {
      horses?: 'toxic' | 'non-toxic';
      toxicPrinciples?: string;
      clinicalSigns?: string;
      listingNote?: string;
      additionalCommonNames?: string;
      family: string;
      ncsuPath: string;
      poisonSeverity?: string;
      poisonPart?: string;
      tagged?: Array<'cats' | 'dogs' | 'horses'>;
    }
  > = {
    pothos: {
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns: CAOX,
      additionalCommonNames: "Pothos, Devil's Ivy, Taro Vine, Ivy Arum",
      family: 'Araceae',
      ncsuPath: 'epipremnum-aureum',
      poisonSeverity: 'Medium',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    monstera: {
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns: CAOX,
      additionalCommonNames: 'Cutleaf Philodendron, Hurricane Plant, Ceriman, Mexican Breadfruit',
      family: 'Araceae',
      ncsuPath: 'monstera-deliciosa',
      poisonSeverity: 'Low',
      poisonPart: 'Bark, Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    'snake-plant': {
      toxicPrinciples: 'Saponins',
      clinicalSigns: 'Nausea, vomiting, diarrhea.',
      additionalCommonNames: "Golden Bird's Nest, Mother-in-Law’s Tongue, Good Luck Plant",
      family: 'Agavaceae',
      ncsuPath: 'dracaena-trifasciata',
      poisonSeverity: 'Low',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Sap/Juice, Stems',
    },
    'spider-plant': {
      additionalCommonNames: 'Ribbon Plant, Anthericum, Spider Ivy',
      family: 'Asparagaceae',
      ncsuPath: 'chlorophytum-comosum',
      tagged: ['cats', 'dogs', 'horses'],
    },
    'peace-lily': {
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns: CAOX,
      additionalCommonNames: 'Mauna Loa Peace Lily',
      family: 'Araceae',
      ncsuPath: 'spathiphyllum',
      poisonSeverity: 'Medium',
      poisonPart: 'Leaves',
    },
    'aloe-vera': {
      horses: 'toxic',
      toxicPrinciples: 'Saponins, anthraquinones',
      clinicalSigns: 'Vomiting (not horses), lethargy, diarrhea. The gel is considered edible.',
      family: 'Liliaceae',
      ncsuPath: 'aloe-vera',
      poisonSeverity: 'Low',
      poisonPart: 'Leaves',
    },
    'christmas-cactus': {
      horses: 'non-toxic',
      additionalCommonNames: 'Easter Cactus',
      family: 'Cactaceae',
      ncsuPath: 'schlumbergera',
      tagged: ['cats', 'dogs'],
    },
    'bird-of-paradise': {
      horses: 'toxic',
      toxicPrinciples: 'GI irritants',
      clinicalSigns: 'Mild nausea, vomiting, drowsiness; caused mainly by fruit and seeds',
      listingNote:
        'Should not be confused with Caesalpinia or Poinciana gilliesii, which is also known as Bird of Paradise and is more toxic.',
      additionalCommonNames: "Crane Flower, Bird's Tongue Flower",
      family: 'Strelitziaceae',
      ncsuPath: 'strelitzia-reginae',
      poisonSeverity: 'Low',
    },
  };

  it('these eight entries record details read that day', () => {
    expect(
      PET_TOXICITY.filter((e) => e.aspcaListing?.detailsRead === '2026-10-29')
        .map((e) => e.slug)
        .sort()
    ).toEqual(Object.keys(DETAILS).sort());
  });

  it.each(Object.entries(DETAILS))('%s records what its sources say', (slug, row) => {
    const e = PET_TOXICITY.find((x) => x.slug === slug)!;
    const listing = e.aspcaListing!;
    expect(listing.detailsRead).toBe('2026-10-29');
    expect(listing.toxicPrinciples).toBe(row.toxicPrinciples);
    expect(listing.clinicalSigns).toBe(row.clinicalSigns);
    expect(listing.listingNote).toBe(row.listingNote);
    expect(listing.additionalCommonNames).toBe(row.additionalCommonNames);
    expect(listing.family).toBe(row.family);
    expect(listing.listed.horses).toBe(row.horses);
    expect(e.horses).toBe(row.horses);
    const ext = e.extensionSource!;
    expect(ext.url).toBe(`https://plants.ces.ncsu.edu/plants/${row.ncsuPath}/`);
    expect(ext.read).toBe('2026-10-29');
    expect(ext.poisonSeverity).toBe(row.poisonSeverity);
    expect(ext.poisonPart).toBe(row.poisonPart);
    expect(Object.keys(ext.tagged ?? {}).sort()).toEqual([...(row.tagged ?? [])].sort());
  });

  it('a toxic listing quotes its principles and signs; a non-toxic one quotes neither', () => {
    for (const slug of Object.keys(DETAILS)) {
      const e = PET_TOXICITY.find((x) => x.slug === slug)!;
      const toxic = e.cats === 'toxic' || e.dogs === 'toxic';
      expect(Boolean(e.aspcaListing!.toxicPrinciples), slug).toBe(toxic);
      expect(Boolean(e.aspcaListing!.clinicalSigns), slug).toBe(toxic);
      // The advice line is printed only on toxic listings, word for word.
      expect(e.aspcaListing!.listingAdvice, slug).toBe(toxic ? ADVICE : undefined);
      // Poison parts are never recorded on a plant the ASPCA calls non-toxic.
      if (!toxic) expect(e.extensionSource?.poisonPart, slug).toBeUndefined();
    }
  });

  it('no extension source tags "non-toxic" an animal the ASPCA listing calls toxic', () => {
    for (const e of PET_TOXICITY) {
      for (const [animal, tag] of Object.entries(e.extensionSource?.tagged ?? {})) {
        expect(tag).toBe('non-toxic');
        expect(
          e.aspcaListing?.listed[animal as 'cats' | 'dogs' | 'horses'],
          `${e.slug}.${animal}`
        ).not.toBe('toxic');
      }
    }
  });

  it('every alternative is an entry the ASPCA cites as non-toxic for cats and dogs', () => {
    for (const e of PET_TOXICITY) {
      for (const slug of e.alternatives ?? []) {
        const alt = PET_TOXICITY.find((x) => x.slug === slug);
        expect(alt, `${e.slug} -> ${slug}`).toBeDefined();
        expect(citedVerdict(alt!, 'cats'), `${e.slug} -> ${slug}`).toBe('non-toxic');
        expect(citedVerdict(alt!, 'dogs'), `${e.slug} -> ${slug}`).toBe('non-toxic');
      }
      for (const slug of e.related ?? []) {
        expect(
          PET_TOXICITY.find((x) => x.slug === slug)?.aspcaListing,
          `${e.slug} -> ${slug}`
        ).toBeDefined();
      }
    }
  });
});

/**
 * The next seven /pet-safe pages by Search Console impressions (90 days to
 * 2026-10-30: jade plant 73, money tree 68, calathea 54, anthurium 50, Boston
 * fern 36, Chinese evergreen 31, philodendron 23), read off the live
 * ASPCA listings and NC State Extension's Plant Toolbox on 2026-10-31. Pinned
 * the same way: an edit here is a re-read of the source, not a copy edit.
 */
describe('listing details read on 2026-10-31', () => {
  const ADVICE =
    'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.';
  const CAOX =
    'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting (not horses), difficulty swallowing';
  const DETAILS: Record<
    string,
    {
      horses?: 'toxic' | 'non-toxic';
      toxicPrinciples?: string;
      clinicalSigns?: string;
      additionalCommonNames?: string;
      family: string;
      ncsuPath?: string;
      poisonSeverity?: string;
      poisonPart?: string;
      tagged?: Array<'cats' | 'dogs' | 'horses'>;
    }
  > = {
    'jade-plant': {
      horses: 'toxic',
      toxicPrinciples: 'Unknown',
      clinicalSigns: 'Vomiting, depression, incoordination',
      additionalCommonNames:
        'Baby Jade, Dwarf rubber plant, Jade tree, Chinese rubber plant, Japanese rubber plant',
      family: 'Crassulaceae',
    },
    philodendron: {
      horses: 'toxic',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns: CAOX,
      additionalCommonNames: 'Cordatum, Sweetheart Plant',
      family: 'Araceae',
      ncsuPath: 'philodendron-hederaceum',
      poisonSeverity: 'Low',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Sap/Juice, Stems',
    },
    calathea: { horses: 'non-toxic', family: 'Marantaceae' },
    'boston-fern': {
      family: 'Dryopteridaceae',
      ncsuPath: 'nephrolepis-exaltata',
      tagged: ['cats', 'dogs', 'horses'],
    },
    anthurium: {
      horses: 'toxic',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns: CAOX,
      additionalCommonNames:
        "Flamingo Lily, Tail Flower, Oilcloth Flower, Pigtail Plant, Painter's Pallet",
      family: 'Araceae',
      ncsuPath: 'anthurium',
      poisonSeverity: 'Low',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    'chinese-evergreen': {
      horses: 'toxic',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns: CAOX,
      family: 'Araceae',
      ncsuPath: 'aglaonema',
      poisonSeverity: 'Low',
      poisonPart: 'Bark, Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    // The listing's other common name is "Money Plant"; it is deliberately not
    // quoted, because that name usually means pothos or jade, both toxic.
    'money-tree': { horses: 'non-toxic', family: 'Malvaceae' },
  };

  it('these seven entries record details read that day', () => {
    expect(
      PET_TOXICITY.filter((e) => e.aspcaListing?.detailsRead === '2026-10-31')
        .map((e) => e.slug)
        .sort()
    ).toEqual(Object.keys(DETAILS).sort());
  });

  it('no other entry records details', () => {
    expect(
      PET_TOXICITY.filter(
        (e) =>
          e.aspcaListing?.detailsRead !== undefined &&
          !['2026-10-29', '2026-10-31', '2026-11-05'].includes(e.aspcaListing.detailsRead)
      ).map((e) => e.slug)
    ).toEqual([]);
  });

  it.each(Object.entries(DETAILS))('%s records what its sources say', (slug, row) => {
    const e = PET_TOXICITY.find((x) => x.slug === slug)!;
    const listing = e.aspcaListing!;
    expect(listing.detailsRead).toBe('2026-10-31');
    expect(listing.toxicPrinciples).toBe(row.toxicPrinciples);
    expect(listing.clinicalSigns).toBe(row.clinicalSigns);
    expect(listing.listingNote).toBeUndefined();
    expect(listing.additionalCommonNames).toBe(row.additionalCommonNames);
    expect(listing.family).toBe(row.family);
    expect(listing.listed.horses).toBe(row.horses);
    expect(e.horses).toBe(row.horses);
    const toxic = e.cats === 'toxic' || e.dogs === 'toxic';
    expect(listing.listingAdvice).toBe(toxic ? ADVICE : undefined);
    if (!row.ncsuPath) {
      expect(e.extensionSource).toBeUndefined();
      return;
    }
    const ext = e.extensionSource!;
    expect(ext.url).toBe(`https://plants.ces.ncsu.edu/plants/${row.ncsuPath}/`);
    expect(ext.read).toBe('2026-10-31');
    expect(ext.poisonSeverity).toBe(row.poisonSeverity);
    expect(ext.poisonPart).toBe(row.poisonPart);
    if (!toxic) expect(ext.poisonPart).toBeUndefined();
    expect(Object.keys(ext.tagged ?? {}).sort()).toEqual([...(row.tagged ?? [])].sort());
  });

  it('never quotes "Money Plant" on the money tree page', () => {
    const e = PET_TOXICITY.find((x) => x.slug === 'money-tree')!;
    expect(JSON.stringify(e.aspcaListing)).not.toMatch(/money plant/i);
  });
});

/**
 * Seven ~350-word /pet-safe pages that Search Console URL Inspection found
 * not indexed on 2026-11-05 ("Unknown to Google" or "Discovered"), while the
 * detailed ~850-word pages are indexed: rubber plant, dieffenbachia, orchid,
 * alocasia, begonia, cast iron plant and haworthia. Read off the live ASPCA
 * listings and NC State Extension's Plant Toolbox on 2026-11-05 and pinned
 * the same way: an edit here is a re-read of the source, not a copy edit.
 *
 * Left out on purpose: begonia's "Over 1,000 species and 10,000 hybrids" and
 * haworthia's "Many cultivars" (not names), alocasia's "Elephant's Ear" (ASPCA
 * keeps separate listings for other plants sold under that name), and
 * haworthia's "Toxic Principles: Non-toxic" (a non-toxic page quotes none).
 */
describe('listing details read on 2026-11-05', () => {
  const ADVICE =
    'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.';
  const DETAILS: Record<
    string,
    {
      horses?: 'toxic' | 'non-toxic';
      toxicPrinciples?: string;
      clinicalSigns?: string;
      additionalCommonNames?: string;
      family: string;
      ncsuPath?: string;
      poisonSeverity?: string;
      poisonPart?: string;
      tagged?: Array<'cats' | 'dogs' | 'horses'>;
    }
  > = {
    // The Ficus genus listing (Weeping Fig) states no clinical signs.
    'rubber-plant': {
      horses: 'toxic',
      toxicPrinciples: 'Proteolytic enzyme (ficin), psoralen (ficusin)',
      additionalCommonNames: 'fig, indian rubber plant',
      family: 'Moraceae',
    },
    dieffenbachia: {
      toxicPrinciples: 'Insoluble calcium oxalates, proteolytic enzyme',
      clinicalSigns:
        'Oral irritation, intense burning and irritation of mouth , tongue and lips, excessive drooling, vomiting, difficulty swallowing',
      additionalCommonNames:
        'Charming Dieffenbachia, Giant Dumb Cane, Tropic Snow, Dumbcane, Exotica, Spotted Dumb Cane, Exotica Perfection',
      family: 'Araceae',
      ncsuPath: 'dieffenbachia-seguine',
      poisonSeverity: 'High',
      poisonPart: 'Leaves, Roots, Sap/Juice, Stems',
    },
    orchid: {
      horses: 'non-toxic',
      additionalCommonNames: 'Moth Orchid, Moon Orchid',
      family: 'Orchidaceae',
      ncsuPath: 'phalaenopsis',
      tagged: ['cats', 'dogs', 'horses'],
    },
    alocasia: {
      horses: 'toxic',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting (not horses), difficulty swallowing',
      family: 'Araceae',
      ncsuPath: 'alocasia',
      poisonSeverity: 'Medium',
      poisonPart: 'Bark, Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    begonia: {
      horses: 'toxic',
      toxicPrinciples: 'Soluble calcium oxalates',
      clinicalSigns:
        'Kidney failure (in grazing animals), vomiting, salivation in dogs/cats. Most toxic part is underground.',
      family: 'Begoniaceae',
      ncsuPath: 'begonia',
      poisonSeverity: 'Low',
      poisonPart: 'Roots, Sap/Juice',
    },
    'cast-iron-plant': {
      horses: 'non-toxic',
      additionalCommonNames: 'Bar Room Plant, Iron Plant, Variegated Cast Iron Plant',
      family: 'Liliaceae',
      ncsuPath: 'aspidistra-elatior',
      tagged: ['cats', 'dogs', 'horses'],
    },
    haworthia: { family: 'Liliaceae' },
  };

  it('these seven entries record details read that day', () => {
    expect(
      PET_TOXICITY.filter((e) => e.aspcaListing?.detailsRead === '2026-11-05')
        .map((e) => e.slug)
        .sort()
    ).toEqual(Object.keys(DETAILS).sort());
  });

  it.each(Object.entries(DETAILS))('%s records what its sources say', (slug, row) => {
    const e = PET_TOXICITY.find((x) => x.slug === slug)!;
    const listing = e.aspcaListing!;
    expect(listing.detailsRead).toBe('2026-11-05');
    expect(listing.toxicPrinciples).toBe(row.toxicPrinciples);
    expect(listing.clinicalSigns).toBe(row.clinicalSigns);
    expect(listing.listingNote).toBeUndefined();
    expect(listing.additionalCommonNames).toBe(row.additionalCommonNames);
    expect(listing.family).toBe(row.family);
    expect(listing.listed.horses).toBe(row.horses);
    expect(e.horses).toBe(row.horses);
    const toxic = e.cats === 'toxic' || e.dogs === 'toxic';
    expect(listing.listingAdvice).toBe(toxic ? ADVICE : undefined);
    if (!row.ncsuPath) {
      expect(e.extensionSource).toBeUndefined();
      return;
    }
    const ext = e.extensionSource!;
    expect(ext.url).toBe(`https://plants.ces.ncsu.edu/plants/${row.ncsuPath}/`);
    expect(ext.read).toBe('2026-11-05');
    expect(ext.poisonSeverity).toBe(row.poisonSeverity);
    expect(ext.poisonPart).toBe(row.poisonPart);
    if (!toxic) expect(ext.poisonPart).toBeUndefined();
    expect(Object.keys(ext.tagged ?? {}).sort()).toEqual([...(row.tagged ?? [])].sort());
  });

  it('never quotes "Elephant\'s Ear" on the alocasia page', () => {
    const e = PET_TOXICITY.find((x) => x.slug === 'alocasia')!;
    expect(JSON.stringify(e)).not.toMatch(/elephant/i);
  });
});
