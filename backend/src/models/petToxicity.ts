/**
 * Curated pet-toxicity catalog for the public "is this plant safe for pets?"
 * lookup (GET /species/toxicity).
 *
 * Why a hand-curated table rather than the Perenual enrichment cache: the
 * lookup is PUBLIC and unauthenticated, so it must never hit the metered
 * Perenual API on an anonymous request (cost + abuse surface). Perenual also
 * only exposes a coarse `poisonous_to_pets` boolean, which can't distinguish
 * "toxic to cats but not dogs" or carry the plain-language caveat a worried
 * pet owner actually needs. These entries are GROUNDED in the ASPCA toxic /
 * non-toxic plant database (the reference vets point people to); the prose is
 * original.
 *
 * ⚠️ The `cats`/`dogs` verdicts are the field a wrong answer does real harm
 * on — a pet owner trusts this line. Verify every entry against the ASPCA
 * listing before adding or editing it, and keep `note` honest about
 * uncertainty rather than guessing.
 */

export type ToxicityVerdict = 'toxic' | 'non-toxic';

/**
 * Where an ASPCA listing path is rooted. `aspcaListing.path` is appended to it.
 */
export const ASPCA_ANIMAL_POISON_CONTROL_URL =
  'https://www.aspca.org/pet-care/animal-poison-control';

/**
 * The plant's OWN ASPCA listing, recorded when its verdicts were read off it.
 *
 * This used to live in a comment above each entry, where nothing could read
 * it. It is data now because the public per-plant pages (`/pet-safe/<slug>`)
 * print a verdict only next to the source that supports it: an entry with no
 * listing, or whose listing does not state a verdict for an animal, or states
 * a different one, renders that animal as "not assessed". So recording a
 * listing is what publishes a page — verify it against the live listing first.
 */
export interface AspcaListing {
  /** The listing's title, as ASPCA shows it. */
  title: string;
  /** The species that listing names, which can be narrower than this entry's. */
  scientificName: string;
  /** Path under ASPCA_ANIMAL_POISON_CONTROL_URL. */
  path: string;
  /** What the listing states, per animal. An animal it does not state is left out. */
  listed: Partial<Record<'cats' | 'dogs' | 'horses', ToxicityVerdict>>;
  /**
   * The listing's "Additional Common Names" and "Family" fields, verbatim
   * (only whitespace normalized), as read on `detailsRead`. Shown on the page
   * with the other quoted fields; they make no toxicity claim, so a non-toxic
   * listing may carry them too.
   */
  additionalCommonNames?: string;
  family?: string;
  /**
   * The listing's own fields, copied VERBATIM (only whitespace normalized) on
   * the date in `detailsRead`. The `/pet-safe/<slug>` page quotes them beside
   * the listing, so they are never paraphrased here: a rewording is a claim
   * the source did not make. Absent when the listing has no such field (a
   * non-toxic listing gives neither).
   */
  toxicPrinciples?: string;
  clinicalSigns?: string;
  /** A further line the listing prints under the signs, verbatim. */
  listingNote?: string;
  /**
   * The line a toxic listing prints last, telling a reader what to do if a pet
   * may have eaten some, verbatim. The page's hotline aside still comes first.
   */
  listingAdvice?: string;
  /**
   * ISO date the fields above (and `listed.horses`) were read off the live
   * listing. Its presence is what turns on the page's detail sections and its
   * FAQ: a page without it keeps the short form.
   */
  detailsRead?: string;
}

/**
 * Where a university extension source may live. Each origin is a plant
 * database run by a land-grant university extension service; the page links
 * nothing else as a second source.
 */
export const EXTENSION_SOURCE_ORIGINS = ['https://plants.ces.ncsu.edu/plants/'] as const;

/**
 * A university extension's own page for the plant: a second, independent
 * source the page quotes beside the ASPCA one. Fields are VERBATIM from that
 * page (whitespace normalized), as read on `read`.
 *
 * It never decides a verdict. `tagged` records the source's "non-toxic for
 * <animal>" tags, and the page shows one only where the ASPCA listing already
 * gives the same "non-toxic" verdict for that animal, so a second source can
 * corroborate safety but never assert it alone.
 */
export interface ExtensionSource {
  /** The extension service, e.g. "NC State Extension". */
  publisher: string;
  /** The page's title: the plant as that database names it. */
  title: string;
  /** The database's name, e.g. "North Carolina Extension Gardener Plant Toolbox". */
  database: string;
  /** Full URL, under one of EXTENSION_SOURCE_ORIGINS. */
  url: string;
  /** ISO date the fields were read off the page. */
  read: string;
  /** The page's "Poison Severity" value, verbatim (e.g. "Low", "Medium"). */
  poisonSeverity?: string;
  /** The page's "Poison Symptoms" value, verbatim. */
  poisonSymptoms?: string;
  /** The page's "Poison Toxic Principle" value, verbatim. */
  poisonToxicPrinciple?: string;
  /**
   * The page's "Poison Part" values, verbatim and in its order, joined with
   * ", " (the page prints them one per line).
   */
  poisonPart?: string;
  /** The page's "#non-toxic for <animal>" tags. */
  tagged?: Partial<Record<'cats' | 'dogs' | 'horses', 'non-toxic'>>;
}

export interface PetToxicityEntry {
  /** Stable lookup slug (kebab-case, unique). */
  slug: string;
  commonName: string;
  scientificName: string;
  /** Other names people search by — folded into the match index. */
  aliases: string[];
  cats: ToxicityVerdict;
  dogs: ToxicityVerdict;
  /** One plain, warm sentence: what happens, and the honest caveat. */
  note: string;
  /** The per-plant source for `cats`/`dogs`. Absent: no page makes a claim. */
  aspcaListing?: AspcaListing;
  /**
   * Horses, recorded only where the plant's own ASPCA listing states a
   * verdict for them. The same double-entry rule as cats and dogs applies:
   * the page shows a horse verdict only when this field and
   * `aspcaListing.listed.horses` agree. The lookup and the assistant answer
   * for cats and dogs only and do not read it.
   */
  horses?: ToxicityVerdict;
  /** A university extension page for the same plant. See ExtensionSource. */
  extensionSource?: ExtensionSource;
  /**
   * Slugs of other entries, hand-picked for a similar look or the same kind
   * of spot, whose pages give a cited "non-toxic" for both cats and dogs.
   * The page lists one only when that still holds (the build gate checks).
   */
  alternatives?: string[];
  /**
   * Slugs of other published entries a reader of this one is likely to
   * confuse it with or look up next (same family, a similar name). Each is
   * shown with that entry's own cited verdicts, whatever they are.
   */
  related?: string[];
  /**
   * Opt-in, one page at a time: lead the `/pet-safe/<slug>` page and its
   * `<title>` with this animal's cited verdict, ahead of the hotline aside.
   * Set where Search Console shows a searched question for one animal that
   * the page already answers lower down. The lead is that animal's FAQ answer
   * verbatim, so it appears only on a detailed page whose listing cites the
   * animal; otherwise the page keeps its usual opening and title.
   */
  leadAnimal?: 'cats' | 'dogs';
  /**
   * Animals people search this plant for that its ASPCA listing has no entry
   * for. A detailed page answers each in its FAQ with "we can't say" and the
   * exotic-vet route, never a verdict. Dropped for any animal the listing
   * does state, or one ASKED_ABOUT_ANIMALS does not name.
   */
  askedAbout?: AskedAboutAnimal[];
}

/** Animals a page may be asked about beyond cats, dogs and horses. */
export const ASKED_ABOUT_ANIMALS = ['rats'] as const;
export type AskedAboutAnimal = (typeof ASKED_ABOUT_ANIMALS)[number];

/**
 * The ASPCA plant list's index page, cited for the one sentence it prints
 * about every plant (read 2026-10-24): "be advised that the consumption of
 * any plant material may cause vomiting and gastrointestinal upset for dogs
 * and cats."
 */
export const ASPCA_PLANT_LIST_URL =
  'https://www.aspca.org/pet-care/aspca-poison-control/toxic-and-non-toxic-plants';

export const PET_TOXICITY: PetToxicityEntry[] = [
  {
    slug: 'pothos',
    commonName: 'Pothos',
    scientificName: 'Epipremnum aureum',
    aspcaListing: {
      title: 'Golden Pothos',
      scientificName: 'Epipremnum aureum',
      path: '/toxic-and-non-toxic-plants/golden-pothos',
      listed: { cats: 'toxic', dogs: 'toxic' },
      additionalCommonNames: "Pothos, Devil's Ivy, Taro Vine, Ivy Arum",
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, intense burning and irritation of mouth, tongue and lips, excessive drooling, vomiting, difficulty swallowing.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Epipremnum aureum',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/epipremnum-aureum/',
      read: '2026-10-29',
      poisonSeverity: 'Medium',
      poisonSymptoms:
        'Oral irritation, pain and swelling of mouth, tongue, and lips, excessive drooling, vomiting (not horses), difficulty swallowing, skin irritation, diarrhea',
      poisonToxicPrinciple: 'Calcium oxalate crystals',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    alternatives: ['hoya', 'spider-plant', 'boston-fern'],
    related: ['philodendron', 'monstera'],
    aliases: ['devil’s ivy', 'devils ivy', 'golden pothos', 'money plant', 'epipremnum'],
    // US Search Console 2026-08-14 to 11-11: dog questions sit at position 46 against 69 for cats; "are pothos toxic to dogs" is the top one at 41.
    leadAnimal: 'dogs',
    cats: 'toxic',
    dogs: 'toxic',
    note: 'The sap carries insoluble calcium oxalate crystals, so a chewed leaf causes mouth pain, drooling and vomiting. Rarely life-threatening, but unpleasant — keep it up high or out of a determined pet’s reach.',
  },
  {
    slug: 'monstera',
    commonName: 'Monstera',
    scientificName: 'Monstera deliciosa',
    aspcaListing: {
      title: 'Swiss Cheese Plant',
      scientificName: 'Monstera deliciosa',
      path: '/toxic-and-non-toxic-plants/swiss-cheese-plant',
      listed: { cats: 'toxic', dogs: 'toxic' },
      additionalCommonNames: 'Cutleaf Philodendron, Hurricane Plant, Ceriman, Mexican Breadfruit',
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, intense burning and irritation of mouth, tongue and lips, excessive drooling, vomiting, difficulty swallowing.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Monstera deliciosa',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/monstera-deliciosa/',
      read: '2026-10-29',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'Intense burning of mouth, tongue, and throat; nausea, vomiting, difficulty swallowing, drooling, and diarrhea may also occur; contact with cell sap may cause skin irritation. Only if eaten in large quantities.',
      poisonToxicPrinciple:
        'Needle-like calcium oxalate crystals; possibly other unidentified toxins',
      poisonPart: 'Bark, Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    alternatives: ['areca-palm', 'money-tree', 'calathea'],
    related: ['philodendron', 'pothos'],
    aliases: ['swiss cheese plant', 'split-leaf philodendron', 'split leaf philodendron'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Same calcium oxalate crystals as pothos — chewing irritates the mouth and stomach. Mild for a nibble, but worth keeping out of reach of a cat that likes to taste-test.',
  },
  {
    slug: 'snake-plant',
    commonName: 'Snake plant',
    scientificName: 'Dracaena trifasciata',
    aspcaListing: {
      title: 'Snake Plant',
      scientificName: 'Sansevieria trifasciata',
      path: '/toxic-and-non-toxic-plants/snake-plant',
      listed: { cats: 'toxic', dogs: 'toxic' },
      additionalCommonNames: "Golden Bird's Nest, Mother-in-Law’s Tongue, Good Luck Plant",
      family: 'Agavaceae',
      toxicPrinciples: 'Saponins',
      clinicalSigns: 'Nausea, vomiting, diarrhea.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Dracaena trifasciata',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/dracaena-trifasciata/',
      read: '2026-10-29',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'Toxic if ingested: vomiting (occasionally with blood), depression, nausea, diarrhea, anorexia, hypersalivation, dilated pupils (cats). The sap can cause skin irritation.',
      poisonToxicPrinciple: 'Saponins',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Sap/Juice, Stems',
    },
    alternatives: ['cast-iron-plant', 'ponytail-palm', 'parlor-palm'],
    related: ['corn-plant', 'aloe-vera'],
    aliases: ['mother-in-law’s tongue', 'mother in laws tongue', 'sansevieria', 'dracaena'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Contains saponins, which cause nausea, vomiting and diarrhea if eaten. Mildly toxic rather than dangerous — most pets feel rotten for a while and recover.',
  },
  {
    slug: 'spider-plant',
    commonName: 'Spider plant',
    scientificName: 'Chlorophytum comosum',
    aspcaListing: {
      title: 'Spider Plant',
      scientificName: 'Chlorophytum comosum',
      path: '/toxic-and-non-toxic-plants/spider-plant',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
      additionalCommonNames: 'Ribbon Plant, Anthericum, Spider Ivy',
      family: 'Asparagaceae',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Chlorophytum comosum',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/chlorophytum-comosum/',
      read: '2026-10-29',
      tagged: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
    },
    alternatives: ['boston-fern', 'parlor-palm', 'hoya'],
    related: ['pothos', 'english-ivy'],
    // "is spider plant safe for rats" (US, 2026-08 to 11). The listing has no rat entry.
    askedAbout: ['rats'],
    aliases: ['airplane plant', 'ribbon plant', 'chlorophytum'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — one of the safest leafy plants you can own. Cats are oddly drawn to chewing it; a big mouthful can still cause a mild tummy upset, but there’s nothing poisonous in it.',
  },
  {
    slug: 'peace-lily',
    commonName: 'Peace lily',
    scientificName: 'Spathiphyllum',
    aspcaListing: {
      title: 'Peace Lily',
      scientificName: 'Spathiphyllum',
      path: '/toxic-and-non-toxic-plants/peace-lily',
      listed: { cats: 'toxic', dogs: 'toxic' },
      additionalCommonNames: 'Mauna Loa Peace Lily',
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, intense burning and irritation of mouth, tongue and lips, excessive drooling, vomiting, difficulty swallowing.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Spathiphyllum',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/spathiphyllum/',
      read: '2026-10-29',
      poisonSeverity: 'Medium',
      poisonSymptoms:
        'The leaves of the Peace Lily can be poisonous if eaten in large quantities. Symptoms include severe pain in the mouth and a burning sensation to the lips, tongue, and throat, excessive drooling, vomiting (not horses), difficulty swallowing',
      poisonToxicPrinciple: 'Calcium oxalate crystals',
      poisonPart: 'Leaves',
    },
    alternatives: ['calathea', 'cast-iron-plant', 'orchid'],
    related: ['lily', 'anthurium'],
    aliases: ['spathiphyllum', 'closet plant'],
    // US Search Console 2026-08-14 to 11-11: 114 of 180 impressions ask about dogs; "are peace lilies poisonous to dogs" sits at position 28.6.
    leadAnimal: 'dogs',
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Calcium oxalate crystals cause intense mouth and throat irritation, drooling and trouble swallowing. Despite the name it is NOT a true lily, so it won’t cause the kidney failure true lilies do — but it’s still one to keep away from pets.',
  },
  {
    slug: 'aloe-vera',
    commonName: 'Aloe vera',
    scientificName: 'Aloe vera',
    aspcaListing: {
      title: 'Aloe',
      scientificName: 'Aloe vera',
      path: '/toxic-and-non-toxic-plants/aloe',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      family: 'Liliaceae',
      toxicPrinciples: 'Saponins, anthraquinones',
      clinicalSigns: 'Vomiting (not horses), lethargy, diarrhea. The gel is considered edible.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Aloe vera',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/aloe-vera/',
      read: '2026-10-29',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'Poisonous through ingestion or dermatitis. Symptoms may include: Abdominal cramping, diarrhea, red urine; skin irritation from latex.',
      poisonToxicPrinciple: 'Anthraquinone glycoside',
      poisonPart: 'Leaves',
    },
    horses: 'toxic',
    alternatives: ['haworthia', 'blue-echeveria', 'burros-tail'],
    related: ['jade-plant', 'snake-plant'],
    aliases: ['aloe', 'medicine plant', 'burn plant'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'The ASPCA lists aloe as toxic to both cats and dogs, naming saponins and anthraquinones as the toxic principles and vomiting, lethargy and diarrhea as the signs. Its listing also calls the gel edible, but the plant itself is still listed as toxic, so a pet chewing the leaves is not a harmless nibble. Keep the plant out of reach even though aloe gel is a common household burn remedy, and call your vet or a poison hotline if your pet has eaten some.',
  },
  {
    slug: 'jade-plant',
    commonName: 'Jade plant',
    scientificName: 'Crassula ovata',
    aspcaListing: {
      title: 'Jade Plant',
      scientificName: 'Crassula argentea',
      path: '/toxic-and-non-toxic-plants/jade-plant',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      additionalCommonNames:
        'Baby Jade, Dwarf rubber plant, Jade tree, Chinese rubber plant, Japanese rubber plant',
      family: 'Crassulaceae',
      toxicPrinciples: 'Unknown',
      clinicalSigns: 'Vomiting, depression, incoordination',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-31',
    },
    aliases: ['lucky plant', 'crassula', 'friendship tree'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to both, though exactly why isn’t fully understood — eating it causes vomiting, depression (lethargy) and incoordination. Worth a vet call if a pet has had a real mouthful.',
    horses: 'toxic',
    alternatives: ['haworthia', 'blue-echeveria', 'burros-tail'],
    related: ['aloe-vera', 'money-tree'],
  },
  {
    slug: 'philodendron',
    commonName: 'Philodendron',
    scientificName: 'Philodendron',
    aspcaListing: {
      title: 'Heartleaf Philodendron',
      scientificName: 'Philodendron hederaceum',
      path: '/toxic-and-non-toxic-plants/heartleaf-philodendron',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      additionalCommonNames: 'Cordatum, Sweetheart Plant',
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting (not horses), difficulty swallowing',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-31',
    },
    aliases: ['heartleaf philodendron', 'philodendron hederaceum'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'The whole genus carries calcium oxalate crystals — chewing burns the mouth and causes drooling and vomiting. A common, easy houseplant, so a popular one to site well out of reach.',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Philodendron hederaceum',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/philodendron-hederaceum/',
      read: '2026-10-31',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting, and difficulty swallowing',
      poisonToxicPrinciple: 'Calcium oxalate crystals',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Sap/Juice, Stems',
    },
    horses: 'toxic',
    alternatives: ['hoya', 'spider-plant', 'boston-fern'],
    related: ['pothos', 'monstera'],
  },
  {
    slug: 'zz-plant',
    commonName: 'ZZ plant',
    scientificName: 'Zamioculcas zamiifolia',
    aliases: ['zanzibar gem', 'zamioculcas', 'zz'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Calcium oxalate crystals again — chewing irritates the mouth and stomach. Its reputation as “toxic” overstates it; a nibble means an unhappy pet, not an emergency, but the sap can also irritate skin so wash hands after handling.',
  },
  {
    slug: 'fiddle-leaf-fig',
    commonName: 'Fiddle-leaf fig',
    scientificName: 'Ficus lyrata',
    aspcaListing: {
      title: 'Weeping Fig',
      scientificName: 'Ficus sp.',
      path: '/toxic-and-non-toxic-plants/weeping-fig',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['fiddle leaf fig', 'ficus', 'fig'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'The ASPCA lists the Ficus genus as toxic: the milky sap carries ficin and ficusin, which irritate the stomach and the skin. Expect vomiting or drooling if leaves are eaten, and a possible rash where sap touches skin.',
  },
  {
    slug: 'rubber-plant',
    commonName: 'Rubber plant',
    scientificName: 'Ficus elastica',
    aspcaListing: {
      title: 'Weeping Fig',
      scientificName: 'Ficus sp.',
      path: '/toxic-and-non-toxic-plants/weeping-fig',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      additionalCommonNames: 'fig, indian rubber plant',
      family: 'Moraceae',
      toxicPrinciples: 'Proteolytic enzyme (ficin), psoralen (ficusin)',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-11-05',
    },
    aliases: ['rubber tree', 'rubber fig', 'ficus elastica'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'A Ficus, which the ASPCA lists as toxic: the milky sap carries ficin and ficusin, which irritate the gut and the skin. Keep curious chewers away and wipe up any sap from broken leaves.',
    horses: 'toxic',
    alternatives: ['parlor-palm', 'areca-palm', 'money-tree'],
    related: ['fiddle-leaf-fig', 'jade-plant'],
  },
  {
    slug: 'dieffenbachia',
    commonName: 'Dieffenbachia',
    scientificName: 'Dieffenbachia',
    aspcaListing: {
      title: 'Dieffenbachia',
      scientificName: 'Dieffenbachia',
      path: '/toxic-and-non-toxic-plants/dieffenbachia',
      listed: { cats: 'toxic', dogs: 'toxic' },
      additionalCommonNames:
        'Charming Dieffenbachia, Giant Dumb Cane, Tropic Snow, Dumbcane, Exotica, Spotted Dumb Cane, Exotica Perfection',
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates, proteolytic enzyme',
      clinicalSigns:
        'Oral irritation, intense burning and irritation of mouth , tongue and lips, excessive drooling, vomiting, difficulty swallowing',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-11-05',
    },
    aliases: ['dumb cane', 'dumbcane', 'leopard lily'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Among the harsher of the calcium-oxalate plants — chewing causes intense burning of the mouth, tongue and lips, drooling, vomiting and difficulty swallowing. One to keep firmly out of reach.',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Dieffenbachia seguine',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/dieffenbachia-seguine/',
      read: '2026-11-05',
      poisonSeverity: 'High',
      poisonSymptoms:
        'Burning and swelling of the lips, tongue, and throat due to needle-like crystals becoming embedded in the mouth and throat. Difficulty in speaking and swallowing; nausea, vomiting, and diarrhea may also occur. Skin irritation if exposed to cell sap. Sap exposure to the eyes can result in damage to the cornea. It may be fatal to pets and livestock.',
      poisonToxicPrinciple: 'Calcium oxalate crystals, oxalic acid',
      poisonPart: 'Leaves, Roots, Sap/Juice, Stems',
    },
    alternatives: ['calathea', 'cast-iron-plant', 'parlor-palm'],
    related: ['chinese-evergreen', 'peace-lily'],
  },
  {
    slug: 'calathea',
    commonName: 'Calathea',
    scientificName: 'Calathea',
    aspcaListing: {
      title: 'Calathea',
      scientificName: 'Calathea spp.',
      path: '/toxic-and-non-toxic-plants/calathea',
      listed: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
      family: 'Marantaceae',
      detailsRead: '2026-10-31',
    },
    // No 'prayer plant' or 'maranta' alias: those names belong to Maranta
    // leuconeura, which has its own care guide and no ASPCA listing that names
    // it, so a search for either must not answer with this row's verdict
    // (owner decision, 2026-11-03).
    aliases: ['goeppertia', 'rattlesnake plant'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — a genuinely pet-safe choice if you want something showy. A big mouthful might cause a mild upset like any plant, but nothing poisonous.',
    horses: 'non-toxic',
    alternatives: ['parlor-palm', 'nerve-plant', 'boston-fern'],
    related: ['peace-lily', 'chinese-evergreen'],
  },
  {
    slug: 'boston-fern',
    commonName: 'Boston fern',
    scientificName: 'Nephrolepis exaltata',
    aspcaListing: {
      title: 'Boston Fern',
      scientificName: 'Nephrolepis exalta bostoniensis',
      path: '/toxic-and-non-toxic-plants/boston-fern',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
      family: 'Dryopteridaceae',
      detailsRead: '2026-10-31',
    },
    // Deliberately NO bare 'fern' alias — the mirror of the note on
    // asparagus-fern below. A bare 'fern' here put this NON-TOXIC row in the
    // exact-match tier for the query "fern", which outranks every later tier
    // and so led with a green "Boston fern is pet-safe" card above the
    // genuinely toxic asparagus fern. "fern" still matches this row through
    // the substring tier via "Boston fern", so nothing is lost but the
    // undeserved top billing.
    aliases: ['sword fern', 'nephrolepis', 'nephrolepis exaltata'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — true ferns are a reliably safe group. Pets sometimes bat at the fronds; no harm done beyond a bit of mess.',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Nephrolepis exaltata',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/nephrolepis-exaltata/',
      read: '2026-10-31',
      tagged: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
    },
    alternatives: ['parlor-palm', 'spider-plant', 'calathea'],
    related: ['asparagus-fern'],
  },
  {
    slug: 'asparagus-fern',
    commonName: 'Asparagus fern',
    scientificName: 'Asparagus densiflorus',
    aspcaListing: {
      title: 'Emerald Feather',
      scientificName: 'Asparagus densiflorus',
      path: '/toxic-and-non-toxic-plants/emerald-feather',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // Despite the name, this is NOT a true fern (it's in the asparagus/lily
    // family) — critically, it does NOT belong in the "true ferns are safe"
    // group above. Deliberately no bare "fern" alias: that would collide
    // with boston-fern's "fern" alias in the word-overlap matching tier and
    // reintroduce the exact false-negative this entry exists to close.
    aliases: ['sprenger fern', 'emerald fern', 'foxtail fern', 'asparagus densiflorus'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA — eating the berries can cause vomiting, abdominal pain or diarrhea, and repeated skin contact can cause allergic dermatitis. Keep it well out of reach.',
  },
  {
    slug: 'african-violet',
    commonName: 'African violet',
    scientificName: 'Saintpaulia',
    aspcaListing: {
      title: 'African Violet',
      scientificName: 'Saintpaulia spp.',
      path: '/toxic-and-non-toxic-plants/african-violet',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['saintpaulia', 'violet'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — safe to keep on a windowsill within reach. (Don’t confuse it with true violets or other flowering “violets”, which differ.)',
  },
  {
    slug: 'orchid',
    commonName: 'Orchid (Phalaenopsis)',
    scientificName: 'Phalaenopsis',
    aspcaListing: {
      title: 'Phalaenopsis Orchid',
      scientificName: 'Phalaenopsis sp.',
      path: '/toxic-and-non-toxic-plants/phalaenopsis-orchid',
      listed: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
      additionalCommonNames: 'Moth Orchid, Moon Orchid',
      family: 'Orchidaceae',
      detailsRead: '2026-11-05',
    },
    aliases: ['phalaenopsis', 'moth orchid', 'orchids'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'The common moth orchid is non-toxic to cats and dogs per the ASPCA. Eating a flower or leaf might cause a mild stomach upset, but there’s nothing poisonous in it.',
    horses: 'non-toxic',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Phalaenopsis',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/phalaenopsis/',
      read: '2026-11-05',
      tagged: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
    },
    alternatives: ['african-violet', 'christmas-cactus', 'hoya'],
    related: ['anthurium', 'peace-lily'],
  },
  {
    slug: 'lily',
    commonName: 'True lily',
    scientificName: 'Lilium',
    aspcaListing: {
      title: 'Lily',
      scientificName: 'Lilium species',
      path: '/toxic-and-non-toxic-plants/lily',
      listed: { cats: 'toxic', dogs: 'non-toxic' },
    },
    aliases: [
      'lilium',
      'easter lily',
      'tiger lily',
      'stargazer lily',
      'asiatic lily',
      'daylily',
      'hemerocallis',
    ],
    cats: 'toxic',
    dogs: 'non-toxic',
    note: 'This is the dangerous one. True lilies (Lilium) and daylilies (Hemerocallis) cause sudden kidney failure in cats — even pollen, vase water or a single leaf can be fatal. If a cat has had ANY contact, treat it as an emergency and call a vet immediately. The ASPCA lists true lilies as non-toxic to dogs; the danger is to cats.',
  },
  {
    slug: 'sago-palm',
    commonName: 'Sago palm',
    scientificName: 'Cycas revoluta',
    aspcaListing: {
      title: 'Sago Palm',
      scientificName: 'Cycas revoluta, zamia species',
      path: '/toxic-and-non-toxic-plants/sago-palm',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['cycad', 'cycas', 'king sago'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Severely toxic — every part, especially the seeds, can cause liver failure and is often fatal even with treatment. If a pet has eaten any of it, this is a vet emergency, not a wait-and-see.',
  },
  {
    slug: 'poinsettia',
    commonName: 'Poinsettia',
    scientificName: 'Euphorbia pulcherrima',
    aspcaListing: {
      title: 'Poinsettia',
      scientificName: 'Euphorbia pulcherrima',
      path: '/toxic-and-non-toxic-plants/poinsettia',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['euphorbia', 'christmas flower', 'christmas star'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Its reputation is far worse than the reality — the milky sap irritates the mouth and stomach, causing drooling and mild vomiting, but it is rarely serious. Keep it out of reach, but don’t panic over a stray nibble.',
  },
  // ---------------------------------------------------------------------
  // Added to cover the /care/<plant> guides shipped in #384. Every verdict
  // below was read off that plant's own ASPCA entry page (recorded per entry
  // as `aspcaListing`), not inferred from the slug or from the care guide's
  // prose. The entries above this line had no per-plant listing until
  // 2026-10-02, when the fourteen that have a /care guide were read off their
  // own live ASPCA pages too (fiddle-leaf fig and rubber plant cite ASPCA's
  // genus-level Ficus listing, "Weeping Fig", Ficus sp.). The rest above this
  // line still carry none, so no `/pet-safe/<slug>` page is generated for
  // them. The remaining five (African violet, asparagus fern, true lily, sago
  // palm, poinsettia) were read off their live ASPCA pages the same day, when
  // the checker started answering "unknown" for uncited rows. True lily was
  // corrected to non-toxic for dogs, as its listing states; asparagus fern
  // cites ASPCA's species-level "Emerald Feather" listing. ZZ plant has no
  // ASPCA listing at all and is the one row left uncited.
  // ---------------------------------------------------------------------
  {
    slug: 'bird-of-paradise',
    commonName: 'Bird of paradise',
    scientificName: 'Strelitzia reginae',
    aspcaListing: {
      title: 'Bird of Paradise Flower',
      scientificName: 'Strelitzia reginae',
      path: '/toxic-and-non-toxic-plants/bird-paradise-flower',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      additionalCommonNames: "Crane Flower, Bird's Tongue Flower",
      family: 'Strelitziaceae',
      toxicPrinciples: 'GI irritants',
      clinicalSigns: 'Mild nausea, vomiting, drowsiness; caused mainly by fruit and seeds',
      listingNote:
        'Should not be confused with Caesalpinia or Poinciana gilliesii, which is also known as Bird of Paradise and is more toxic.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Strelitzia reginae',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/strelitzia-reginae/',
      read: '2026-10-29',
      poisonSeverity: 'Low',
      poisonSymptoms: 'Mild nausea, vomiting, drowsiness; caused mainly by fruit and seeds',
      poisonToxicPrinciple: 'GI irritants',
    },
    horses: 'toxic',
    alternatives: ['areca-palm', 'parlor-palm', 'ponytail-palm'],
    //
    // ⚠️ TWO different plants are sold as "bird of paradise". ASPCA's entry
    // titled plain "Bird of Paradise" is Caesalpinia gilliesii — a DIFFERENT,
    // more toxic shrub, also toxic to cats and dogs, whose own listing warns
    // not to confuse it with Strelitzia. Deliberately no Caesalpinia common
    // names ('peacock flower', 'pride of barbados', 'poinciana') as aliases
    // here: routing that plant's searches to this row would answer a question
    // about the harsher species using the milder one's note. Both are toxic,
    // so an ambiguous query is never told "safe" — but keep them separate.
    aliases: ['strelitzia', 'strelitzia reginae', 'bird of paradise flower', 'crane flower'],
    // US Search Console 2026-08-14 to 11-11: 19 of 39 impressions ask about dogs; dog questions sit at positions 10 to 45.
    leadAnimal: 'dogs',
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names GI irritants and lists mild nausea, vomiting and drowsiness, caused mainly by the fruit and seeds. Indoor plants rarely fruit, but the listing still applies to the plant, so keep it out of reach. A very different shrub (Caesalpinia gilliesii) is also sold as “bird of paradise” and is harsher, so check which one you have. If your pet has eaten some, call your vet or a poison hotline.',
  },
  {
    slug: 'anthurium',
    commonName: 'Anthurium',
    scientificName: 'Anthurium',
    aspcaListing: {
      title: 'Flamingo Flower',
      scientificName: 'Anthurium scherzeranum',
      path: '/toxic-and-non-toxic-plants/flamingo-flower',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      additionalCommonNames:
        "Flamingo Lily, Tail Flower, Oilcloth Flower, Pigtail Plant, Painter's Pallet",
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting (not horses), difficulty swallowing',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-31',
    },
    // Kept at genus level because the care guide covers A. andraeanum while
    // ASPCA lists A. scherzeranum; the insoluble-calcium-oxalate toxicity is
    // an Araceae family trait shared across the genus, so the verdict holds
    // either way and naming a single species here would overstate precision.
    aliases: [
      'flamingo flower',
      'flamingo lily',
      'tail flower',
      'painters palette',
      'pigtail plant',
      'anthurium andraeanum',
      'anthurium scherzeranum',
    ],
    // US Search Console 2026-08-14 to 11-11: 15 of 21 impressions ask about cats; "anthurium toxic to cats" sits at position 16.
    leadAnimal: 'cats',
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names insoluble calcium oxalates and lists oral irritation, pain and swelling of the mouth, tongue and lips, excessive drooling, vomiting and difficulty swallowing. Peace lily and dieffenbachia carry the same crystals. Despite the “flamingo lily” nickname it is not a true lily, so it will not cause the kidney failure true lilies do. If your pet has chewed it, call your vet or a poison hotline.',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Anthurium',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/anthurium/',
      read: '2026-10-31',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'If ingested, chewing and biting this plant will release toxins and cause symptoms that include drooling, oral pain, mouth, lip, and tongue swelling, difficulty swallowing, decreased appetite, and vomiting. Contact with the sap can cause Irritation of skin and eyes resulting in redness and stinging.',
      poisonToxicPrinciple: 'Calcium oxalate crystals',
      poisonPart: 'Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    horses: 'toxic',
    alternatives: ['orchid', 'african-violet', 'christmas-cactus'],
    related: ['peace-lily', 'lily'],
  },
  {
    slug: 'chinese-evergreen',
    commonName: 'Chinese evergreen',
    scientificName: 'Aglaonema',
    aspcaListing: {
      title: 'Chinese Evergreen',
      scientificName: 'Aglaonema modestum',
      path: '/toxic-and-non-toxic-plants/chinese-evergreen',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting (not horses), difficulty swallowing',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-10-31',
    },
    aliases: ['aglaonema', 'aglaonema modestum', 'silver queen'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA — insoluble calcium oxalate crystals cause oral pain, a swollen mouth and tongue, drooling and vomiting. Mild for a nibble rather than an emergency, but a popular floor plant, so put it up out of a chewer’s reach.',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Aglaonema',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/aglaonema/',
      read: '2026-10-31',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'This plant contains calcium oxalate crystals, which are toxic if ingested or if the juice/sap is touched (dermatitis).',
      poisonToxicPrinciple: 'Calcium oxalate crystals',
      poisonPart: 'Bark, Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    horses: 'toxic',
    alternatives: ['calathea', 'parlor-palm', 'cast-iron-plant'],
    related: ['dieffenbachia', 'philodendron'],
  },
  {
    slug: 'english-ivy',
    commonName: 'English ivy',
    scientificName: 'Hedera helix',
    aspcaListing: {
      title: 'English Ivy',
      scientificName: 'Hedera helix',
      path: '/toxic-and-non-toxic-plants/english-ivy',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // The bare 'ivy' alias is safe here in a way a bare 'fern' or 'palm'
    // alias would not be: every ivy-named row in this table (this one and
    // pothos's "devil's ivy") is toxic, so an ambiguous "ivy" query cannot
    // be answered "pet-safe". Re-check that if a non-toxic ivy (e.g. Swedish
    // ivy, Plectranthus) is ever added.
    aliases: [
      'hedera helix',
      'hedera',
      'ivy',
      'common ivy',
      'california ivy',
      'branching ivy',
      'glacier ivy',
      'needlepoint ivy',
      'sweetheart ivy',
    ],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA — the triterpenoid saponins cause vomiting, drooling, belly pain and diarrhea. The leaves are more dangerous than the berries, and it is a trailing vine a cat will happily bat at, so hang it well out of reach.',
  },
  {
    slug: 'money-tree',
    commonName: 'Money tree',
    scientificName: 'Pachira aquatica',
    aspcaListing: {
      title: 'Money Tree',
      scientificName: 'Pachira aquatica',
      path: '/toxic-and-non-toxic-plants/money-tree',
      listed: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
      // The listing's "Additional Common Names" is "Money Plant", deliberately
      // not quoted here for the same reason the alias is left out below: that
      // name usually means pothos or jade, both toxic.
      family: 'Malvaceae',
      detailsRead: '2026-10-31',
    },
    //
    // ⚠️ DELIBERATELY NO 'money plant' ALIAS — this is the highest-stakes
    // alias trap in the table. ASPCA does list "Money Plant" as an additional
    // common name for Pachira, but in ordinary use "money plant" far more
    // often means pothos (Epipremnum aureum) or jade (Crassula ovata), BOTH
    // OF WHICH ARE TOXIC and both of which are already in this table. Adding
    // it here would hand a worried pothos or jade owner a green "pet-safe"
    // card for a plant that is not. 'money plant' stays pointed at pothos
    // (toxic) — the conservative of the three readings. Guarded by tests.
    aliases: ['pachira', 'pachira aquatica', 'guiana chestnut', 'malabar chestnut', 'saba nut'],
    // US Search Console 2026-08-14 to 11-11: 34 of 55 impressions ask about cats; cat questions sit at positions 10 to 26.
    leadAnimal: 'cats',
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — the braided-trunk Pachira is genuinely safe. Careful with the name though: “money plant” usually means pothos or jade instead, and both of those ARE toxic, so make sure yours is the braided Pachira.',
    horses: 'non-toxic',
    alternatives: ['parlor-palm', 'areca-palm', 'calathea'],
    related: ['jade-plant', 'pothos'],
  },
  {
    slug: 'christmas-cactus',
    commonName: 'Christmas cactus',
    scientificName: 'Schlumbergera',
    aspcaListing: {
      title: 'Christmas Cactus',
      scientificName: 'Schlumbergera bridgesii',
      path: '/toxic-and-non-toxic-plants/christmas-cactus',
      listed: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
      additionalCommonNames: 'Easter Cactus',
      family: 'Cactaceae',
      detailsRead: '2026-10-29',
    },
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Schlumbergera',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/schlumbergera/',
      read: '2026-10-29',
      tagged: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    horses: 'non-toxic',
    alternatives: ['orchid', 'african-violet', 'hoya'],
    related: ['poinsettia'],
    // "are christmas cactus toxic to cats" ranks on page one (US, 2026-08 to 11).
    leadAnimal: 'cats',
    // No bare 'christmas' alias: poinsettia (toxic) is the other Christmas
    // plant in this table and must not be out-ranked by a non-toxic row on a
    // generic seasonal query.
    aliases: [
      'schlumbergera bridgesii',
      'holiday cactus',
      'thanksgiving cactus',
      'zygocactus',
      'crab cactus',
    ],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — a safe choice for a house with pets at Christmas, unlike the poinsettia it usually sits next to. A big mouthful of it can still cause a mild tummy upset, as any plant can.',
  },
  {
    slug: 'parlor-palm',
    commonName: 'Parlor palm',
    scientificName: 'Chamaedorea elegans',
    aspcaListing: {
      title: 'Parlor Palm',
      scientificName: 'Chamaedorea elegans',
      path: '/toxic-and-non-toxic-plants/parlor-palm',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    //
    // ⚠️ DELIBERATELY NO BARE 'palm' ALIAS, for the same reason asparagus
    // fern carries no bare 'fern' alias — only far more serious. The sago
    // palm in this table is severely toxic (liver failure, often fatal even
    // with treatment). A bare 'palm' alias here would put a non-toxic row in
    // the exact-match tier for the query "palm" and lead a worried owner with
    // a green "pet-safe" card. Guarded by tests.
    aliases: [
      'chamaedorea',
      'chamaedorea elegans',
      'parlour palm',
      'neanthe bella palm',
      'neanthe bella',
      'good luck palm',
    ],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — a genuinely pet-safe palm. Do not let that generalise to other palms: the sago palm, sold alongside it, is severely toxic and can be fatal, so check the specific plant rather than the word “palm”.',
  },
  {
    slug: 'hoya',
    commonName: 'Hoya',
    scientificName: 'Hoya carnosa',
    aspcaListing: {
      title: 'Wax Plant',
      scientificName: "Hoya carnosa 'krinkle kurl'",
      path: '/toxic-and-non-toxic-plants/wax-plant',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['hoya carnosa', 'wax plant', 'porcelain flower', 'hindu rope plant', 'hindu rope'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — safe to hang where a cat can reach it. The waxy leaves are tough enough that most pets lose interest quickly anyway.',
  },
  {
    slug: 'nerve-plant',
    commonName: 'Nerve plant',
    scientificName: 'Fittonia albivenis',
    // Listed under Fittonia verschaffeltii, a synonym of the accepted F. albivenis.
    aspcaListing: {
      title: 'Nerve Plant',
      scientificName: 'Fittonia verschaffeltii',
      path: '/toxic-and-non-toxic-plants/nerve-plant',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['fittonia', 'fittonia albivenis', 'fittonia verschaffeltii', 'mosaic plant'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA — a good pick for a low shelf or a terrarium within reach of a curious pet. Nothing poisonous in it, though a big mouthful can upset a stomach like any plant.',
  },
  // ── Read off the live ASPCA listings on 2026-10-21 (one request per plant) ──
  // Each row below records the listing's own verdicts for cats and dogs. The
  // listings also state a verdict for horses; this table records cats and dogs.
  {
    slug: 'alocasia',
    commonName: 'Alocasia',
    scientificName: 'Alocasia',
    aspcaListing: {
      title: 'Alocasia',
      scientificName: 'Alocasia spp.',
      path: '/toxic-and-non-toxic-plants/alocasia',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      family: 'Araceae',
      toxicPrinciples: 'Insoluble calcium oxalates',
      clinicalSigns:
        'Oral irritation, pain and swelling of mouth, tongue and lips, excessive drooling, vomiting (not horses), difficulty swallowing',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-11-05',
    },
    // No 'elephant ear' alias: ASPCA keeps separate listings for other plants
    // sold under that name (Colocasia, Caladium), and this row cites only the
    // Alocasia one.
    aliases: ['alocasia spp'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names insoluble calcium oxalates and lists oral irritation, pain and swelling of the mouth, tongue and lips, excessive drooling, vomiting and difficulty swallowing. Peace lily and dieffenbachia carry the same crystals. If your pet has chewed it, call your vet or a poison hotline.',
    horses: 'toxic',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Alocasia',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/alocasia/',
      read: '2026-11-05',
      poisonSeverity: 'Medium',
      poisonSymptoms:
        'Poisonous by ingestion, dermatitis, and eye injury. Symptoms may include painful irritation of lips, mouth, tongue, and throat after chewing; difficulty of speaking; nausea and diarrhea, vomiting, delirium, and death. People with a tendency to rheumatism, arthritis, gout, kidney stones, and hyperacidity should be especially cautious.',
      poisonToxicPrinciple: 'Calcium oxalate crystals',
      poisonPart: 'Bark, Flowers, Fruits, Leaves, Roots, Seeds, Stems',
    },
    alternatives: ['calathea', 'cast-iron-plant', 'boston-fern'],
    related: ['peace-lily', 'dieffenbachia'],
  },
  {
    slug: 'areca-palm',
    commonName: 'Areca palm',
    scientificName: 'Dypsis lutescens',
    aspcaListing: {
      title: 'Areca Palm',
      scientificName: 'Dypsis lutescens',
      path: '/toxic-and-non-toxic-plants/areca-palm',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    //
    // ⚠️ DELIBERATELY NO BARE 'palm' ALIAS, and no 'cane palm' (a name used for
    // other palms), for the same reason as the parlor palm row: the sago palm
    // in this table is severely toxic.
    aliases: ['dypsis lutescens', 'golden butterfly palm', 'golden feather palm', 'yellow palm'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Do not let that generalise to other palms: the sago palm, sold alongside it, is severely toxic and can be fatal, so check the specific plant rather than the word “palm”.',
  },
  {
    slug: 'corn-plant',
    commonName: 'Corn plant',
    scientificName: 'Dracaena fragrans',
    aspcaListing: {
      title: 'Corn Plant',
      scientificName: 'Dracaena fragrans',
      path: '/toxic-and-non-toxic-plants/corn-plant',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // The listing also uses 'Dracaena' and 'Ribbon Plant' as names. Neither is
    // an alias here: 'dracaena' already routes to the snake plant row (also
    // toxic) and 'ribbon plant' to the spider plant row (non-toxic), and a
    // name must not point at two different plants.
    aliases: ['dracaena fragrans'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names saponins and lists vomiting (occasionally with blood), depression, loss of appetite and drooling, plus dilated pupils in cats. If your pet has eaten some, call your vet or a poison hotline.',
  },
  {
    slug: 'ponytail-palm',
    commonName: 'Ponytail palm',
    scientificName: 'Beaucarnea recurvata',
    aspcaListing: {
      title: 'Pony Tail',
      scientificName: 'Beaucarnea recurvata',
      path: '/toxic-and-non-toxic-plants/pony-tail',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // No 'bottle palm' alias: that name is used for other plants.
    aliases: [
      'beaucarnea recurvata',
      'beaucarnea',
      'pony tail',
      'pony tail plant',
      'ponytail plant',
    ],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Despite the name it is not a true palm, and the verdict does not carry over to palms: the sago palm is severely toxic, so check the specific plant.',
  },
  {
    slug: 'begonia',
    commonName: 'Begonia',
    scientificName: 'Begonia',
    aspcaListing: {
      title: 'Begonia',
      scientificName: 'Begonia spp.',
      path: '/toxic-and-non-toxic-plants/begonia',
      listed: { cats: 'toxic', dogs: 'toxic', horses: 'toxic' },
      family: 'Begoniaceae',
      toxicPrinciples: 'Soluble calcium oxalates',
      clinicalSigns:
        'Kidney failure (in grazing animals), vomiting, salivation in dogs/cats. Most toxic part is underground.',
      listingAdvice:
        'If you suspect your pet may have ingested a potentially toxic substance, call the ASPCA Poison Control at (888) 426-4435 or contact your local veterinarian as soon as possible.',
      detailsRead: '2026-11-05',
    },
    aliases: ['begonia spp'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names soluble calcium oxalates and lists vomiting and drooling in dogs and cats. It adds that the most toxic part is underground. If your pet has eaten some, call your vet or a poison hotline.',
    horses: 'toxic',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Begonia',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/begonia/',
      read: '2026-11-05',
      poisonSeverity: 'Low',
      poisonSymptoms:
        'If ingested, Kidney failure (in grazing animals), vomiting, and salivation in dogs/cats. The most toxic part is the underground roots. Sap can cause skin irritation.',
      poisonToxicPrinciple: 'Soluble calcium oxalates',
      poisonPart: 'Roots, Sap/Juice',
    },
    alternatives: ['african-violet', 'peperomia', 'christmas-cactus'],
    related: ['kalanchoe', 'cyclamen'],
  },
  {
    slug: 'cast-iron-plant',
    commonName: 'Cast iron plant',
    scientificName: 'Aspidistra elatior',
    aspcaListing: {
      title: 'Cast Iron Plant',
      scientificName: 'Aspidistra elatior',
      path: '/toxic-and-non-toxic-plants/cast-iron-plant',
      listed: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
      additionalCommonNames: 'Bar Room Plant, Iron Plant, Variegated Cast Iron Plant',
      family: 'Liliaceae',
      detailsRead: '2026-11-05',
    },
    aliases: ['aspidistra', 'aspidistra elatior', 'bar room plant', 'barroom plant', 'iron plant'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA.',
    horses: 'non-toxic',
    extensionSource: {
      publisher: 'NC State Extension',
      title: 'Aspidistra elatior',
      database: 'North Carolina Extension Gardener Plant Toolbox',
      url: 'https://plants.ces.ncsu.edu/plants/aspidistra-elatior/',
      read: '2026-11-05',
      tagged: { cats: 'non-toxic', dogs: 'non-toxic', horses: 'non-toxic' },
    },
    alternatives: ['parlor-palm', 'calathea', 'spider-plant'],
    related: ['chinese-evergreen', 'dieffenbachia'],
  },
  {
    slug: 'peperomia',
    commonName: 'Peperomia',
    scientificName: 'Peperomia obtusifolia',
    // Read off the live listing on 2026-11-03. ASPCA has no genus-level
    // Peperomia listing; this one names P. obtusifolia only. Other peperomias
    // (watermelon, ripple and more) have listings of their own, so no other
    // species is an alias here.
    aspcaListing: {
      title: 'Baby Rubber Plant',
      scientificName: 'Peperomia obtusifolia',
      path: '/toxic-and-non-toxic-plants/baby-rubber-plant',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['peperomia obtusifolia', 'baby rubber plant', 'american rubber plant', 'pepper face'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA, whose listing covers Peperomia obtusifolia, the baby rubber plant. Other peperomias have their own listings, so check your species.',
  },
  {
    slug: 'jasmine',
    commonName: 'Jasmine',
    scientificName: 'Jasminum',
    aspcaListing: {
      title: 'Jasmine',
      scientificName: 'Jasminum species',
      path: '/toxic-and-non-toxic-plants/jasmine',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    //
    // ⚠️ "Jasmine" is a name shared by unrelated plants. ASPCA keeps separate
    // listings for cape jasmine, confederate jasmine, star jasmine, Madagascar
    // jasmine and Paraguayan jasmine, and this row cites only the Jasminum
    // one. Deliberately no alias for any of those: routing their searches here
    // would answer a question about a different plant with this plant's
    // verdict. Guarded by tests.
    aliases: ['jasminum', 'jasminum species'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA, for plants in the genus Jasminum. Careful with the name: several unrelated plants are also sold as “jasmine” (cape, star, confederate, Madagascar) and the ASPCA lists each of them separately, so make sure yours is a true Jasminum.',
  },
  {
    slug: 'blue-echeveria',
    commonName: 'Blue echeveria',
    scientificName: 'Echeveria glauca',
    aspcaListing: {
      title: 'Blue Echeveria',
      scientificName: 'Echeveria glauca',
      path: '/toxic-and-non-toxic-plants/blue-echeveria',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // The listing names this one species, so the row does too. The listing's
    // other names (copper rose, wax rosette, maroon chenille plant) each have
    // a separate ASPCA listing and are not aliases here.
    aliases: ['echeveria glauca'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA, which lists this one species, Echeveria glauca. Other succulents are not covered by it: jade plant and aloe, sold alongside it, are toxic to both.',
  },
  {
    slug: 'haworthia',
    commonName: 'Haworthia',
    scientificName: 'Haworthia',
    aspcaListing: {
      title: 'Haworthia',
      scientificName: 'Haworthia species',
      path: '/toxic-and-non-toxic-plants/haworthia',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
      family: 'Liliaceae',
      detailsRead: '2026-11-05',
    },
    aliases: ['haworthia species'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. It looks a lot like a small aloe, and aloe IS toxic to both, so make sure you know which one you have.',
    alternatives: ['blue-echeveria', 'burros-tail', 'christmas-cactus'],
    related: ['aloe-vera', 'jade-plant'],
  },
  {
    slug: 'burros-tail',
    commonName: 'Burro’s tail',
    scientificName: 'Sedum morganianum',
    aspcaListing: {
      title: 'Burro’s Tail',
      scientificName: 'Sedum morganianum',
      path: '/toxic-and-non-toxic-plants/burros-tail',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // No 'horse's tail' or 'lamb's tail' alias: both names are used for other
    // plants.
    aliases: ['burro tail', 'burros tail', 'donkey tail', 'donkeys tail', 'sedum morganianum'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Jade plant, another common succulent, is toxic to both, so check the specific plant rather than the word “succulent”.',
  },
  {
    slug: 'schefflera',
    commonName: 'Schefflera',
    scientificName: 'Schefflera',
    aspcaListing: {
      title: 'Schefflera',
      scientificName: 'Schefflera',
      path: '/toxic-and-non-toxic-plants/schefflera',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // 'umbrella tree' is a listed name but ASPCA also keeps separate
    // 'Umbrella Tree' and 'Texas Umbrella Tree' listings, so it is not an alias.
    aliases: ['australian ivy palm', 'octopus tree', 'starleaf'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names calcium oxalate crystals and lists intense burning and irritation of the mouth, lips and tongue, excessive drooling, vomiting and difficulty swallowing. If your pet has chewed it, call your vet or a poison hotline.',
  },
  // ---------------------------------------------------------------------
  // The four holiday-plant care guides of 2026-11-04. Each verdict was read
  // off that plant's own live ASPCA listing on 2026-11-04.
  {
    slug: 'amaryllis',
    commonName: 'Amaryllis',
    scientificName: 'Hippeastrum',
    // The holiday amaryllis is Hippeastrum, which ASPCA lists as "Barbados
    // Lily" (Amaryllis, Fire Lily, Lily of the Palace, Ridderstjerne). ASPCA's
    // separate "Amaryllis" listing names Amaryllis spp., the belladonna lily,
    // a different genus, so it is not this row's source. Both are toxic.
    aspcaListing: {
      title: 'Barbados Lily',
      scientificName: 'Hippeastrum spp.',
      path: '/toxic-and-non-toxic-plants/barbados-lily',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // 'fire lily' and 'lily of the palace' are listed names but not aliases:
    // "fire lily" more often means Gloriosa, a different plant, and a name
    // must not point at two plants.
    aliases: ['hippeastrum', 'barbados lily', 'dutch amaryllis'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names lycorine and other alkaloids and lists vomiting, drooling and diarrhea, with tremors and heart rhythm problems after large amounts. The bulb is the most poisonous part. If your pet has eaten some, call your vet or a poison hotline.',
  },
  {
    slug: 'norfolk-island-pine',
    // 'Norfolk pine', not 'Norfolk Island pine': the longer name pushes the
    // /pet-safe page's description to 156 characters, over the 155 limit.
    commonName: 'Norfolk pine',
    scientificName: 'Araucaria heterophylla',
    // ASPCA lists it as "Australian Pine" (Norfolk Pine, House Pine, Norfolk
    // Island Pine). 'australian pine' is not an alias: in ordinary US use it
    // more often means Casuarina, a different tree.
    aspcaListing: {
      title: 'Australian Pine',
      scientificName: 'Araucaria heterophylla',
      path: '/toxic-and-non-toxic-plants/australian-pine',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['norfolk island pine', 'araucaria heterophylla', 'house pine'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA, which lists it as Australian pine. Non-toxic is not the same as safe to eat in quantity.',
  },
  {
    slug: 'cyclamen',
    commonName: 'Cyclamen',
    scientificName: 'Cyclamen persicum',
    // A genus-level listing (Cyclamen spp); florist's cyclamen is C. persicum.
    aspcaListing: {
      title: 'Cyclamen',
      scientificName: 'Cyclamen spp',
      path: '/toxic-and-non-toxic-plants/cyclamen',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['florists cyclamen', 'persian cyclamen', 'sowbread', 'cyclamen persicum'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names terpenoid saponins and lists drooling, vomiting and diarrhea, with heart rhythm problems and seizures after large amounts of the tuber. If your pet has eaten some, call your vet or a poison hotline.',
  },
  {
    slug: 'kalanchoe',
    commonName: 'Kalanchoe',
    scientificName: 'Kalanchoe blossfeldiana',
    // A genus-level listing (Kalanchoe spp); the florist kalanchoe is
    // K. blossfeldiana. The listing's other names (mother-in-law plant,
    // devil's backbone, chandelier plant, mother of millions) are other
    // species or collide with other rows, so they are not aliases.
    aspcaListing: {
      title: 'Kalanchoe',
      scientificName: 'Kalanchoe spp',
      path: '/toxic-and-non-toxic-plants/kalanchoe',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['kalanchoe blossfeldiana', 'flaming katy', 'florist kalanchoe'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names bufadienolides and lists vomiting and diarrhea, with an abnormal heart rhythm in rare cases. If your pet has eaten some, call your vet or a poison hotline.',
  },
  // ---------------------------------------------------------------------
  // The rosemary care guide of 2026-11-05 (the holiday rosemary tree). The
  // verdict was read off ASPCA's own "Rosemary" listing that day. Short form,
  // like the 2026-11-03 and 2026-11-04 rows: no detail fields.
  {
    slug: 'rosemary',
    commonName: 'Rosemary',
    // The current name; ASPCA's listing still uses Rosmarinus officinalis,
    // which is kept as an alias so a plant saved under either name matches.
    scientificName: 'Salvia rosmarinus',
    aspcaListing: {
      title: 'Rosemary',
      scientificName: 'Rosmarinus officinalis',
      path: '/toxic-and-non-toxic-plants/rosemary',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // 'anthos', the listing's other name, is left out: nobody searches it,
    // and it is not a name on the plant's tag.
    aliases: ['rosmarinus officinalis', 'rosemary tree', 'rosemary topiary'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Non-toxic is not the same as safe to eat in quantity.',
  },
  // ---------------------------------------------------------------------
  // The fifth batch of care guides, 2026-11-05 (fg-next-guides-plan-2026-11-05,
  // PR 2). Each verdict was read off that plant's own live ASPCA listing that
  // day. Short form, like the 2026-11-03 and 2026-11-04 rows: no detail
  // fields. The tradescantia guide in the same batch has no row: ASPCA lists
  // the inch plant only as Tradescantia fluminensis, a different species from
  // the T. zebrina the guide covers, so its pet line reads "Unknown".
  {
    slug: 'satin-pothos',
    commonName: 'Satin pothos',
    scientificName: 'Scindapsus pictus',
    aspcaListing: {
      title: 'Satin Pothos',
      scientificName: 'Scindapsus pictus',
      path: '/toxic-and-non-toxic-plants/satin-pothos',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // Never the bare 'pothos', which is the Epipremnum row. 'silver pothos'
    // is NC State's name for this plant, not ASPCA's, and names no other.
    aliases: ['silk pothos', 'silver pothos', 'scindapsus'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names insoluble calcium oxalates and lists mouth pain and swelling, drooling, vomiting and difficulty swallowing. It is not a true pothos, but the verdict is the same. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'dragon-tree',
    commonName: 'Dragon tree',
    // NC State now files it as Dracaena reflexa var. angustifolia; ASPCA and
    // the plant tag still say Dracaena marginata.
    scientificName: 'Dracaena marginata',
    aspcaListing: {
      title: 'Madagascar Dragon Tree',
      scientificName: 'Dracaena marginata',
      path: '/toxic-and-non-toxic-plants/madagascar-dragon-tree',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // No bare 'dracaena': it already routes to the snake plant row.
    aliases: ['madagascar dragon tree', 'red edge dracaena'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names saponins and lists vomiting (sometimes with blood), depression, loss of appetite and drooling, with dilated pupils in cats. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'arrowhead-plant',
    commonName: 'Arrowhead plant',
    scientificName: 'Syngonium podophyllum',
    // ASPCA also lists it as "Nephthytis"; this row cites the "Arrow-Head
    // Vine" listing only, and 'nephthytis' is an alias.
    aspcaListing: {
      title: 'Arrow-Head Vine',
      scientificName: 'Syngonium podophyllum',
      path: '/toxic-and-non-toxic-plants/arrow-head-vine',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['arrowhead vine', 'arrow head vine', 'nephthytis', 'syngonium', 'trileaf wonder'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names insoluble calcium oxalates and lists mouth pain and swelling, drooling, vomiting and difficulty swallowing. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'weeping-fig',
    commonName: 'Weeping fig',
    scientificName: 'Ficus benjamina',
    // The genus-level listing the fiddle-leaf fig and rubber plant rows also
    // cite. 'ficus' and 'fig' stay on the fiddle-leaf fig row, and the
    // listing's 'indian rubber plant' is left out as too close to the rubber
    // plant.
    aspcaListing: {
      title: 'Weeping Fig',
      scientificName: 'Ficus sp.',
      path: '/toxic-and-non-toxic-plants/weeping-fig',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['weeping ficus', 'benjamin fig', 'ficus benjamina'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, whose genus-level Ficus listing names two compounds in the plant, ficin and ficusin. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'polka-dot-plant',
    commonName: 'Polka dot plant',
    scientificName: 'Hypoestes phyllostachya',
    aspcaListing: {
      title: 'Polka Dot Plant',
      scientificName: 'Hypoestes phyllostachya',
      path: '/toxic-and-non-toxic-plants/polka-dot-plant',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // Not 'baby's tears', a listed name that also belongs to Soleirolia.
    aliases: ['hypoestes', 'freckle face', 'measles plant', 'pink polka dot plant'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA, which still lists mild vomiting and diarrhea if some is eaten. Non-toxic is not the same as safe to eat in quantity.',
  },
  // ---------------------------------------------------------------------
  // Watering guides batch 2, 2026-11-07. Each verdict was read off that
  // plant's own live ASPCA listing that day (robots.txt checked, 10-second
  // crawl delay kept). Short form, like the earlier guide rows: no detail
  // fields. The jasmine guide in the same batch reads the existing `jasmine`
  // row. The bird's nest fern (Asplenium nidus) has no row: the ASPCA has no
  // listing for it, and its "Golden Bird's Nest" is a Sansevieria, so the
  // guide's pet line reads "Unknown".
  {
    slug: 'lucky-bamboo',
    commonName: 'Lucky bamboo',
    scientificName: 'Dracaena sanderiana',
    // Genus-level, like the Weeping Fig (Ficus sp.) listing: ASPCA titles its
    // Dracaena spp. listing "Ribbon Plant", a name NC State also gives D.
    // sanderiana. No 'ribbon plant' alias (it routes to the spider plant row),
    // no bare 'dracaena' (snake plant row), and no bare 'bamboo': ASPCA's
    // "Bamboo" listing is a true bamboo, a different plant.
    aspcaListing: {
      title: 'Ribbon Plant',
      scientificName: 'Dracaena spp.',
      path: '/toxic-and-non-toxic-plants/ribbon-plant',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['dracaena sanderiana', 'friendship bamboo', 'chinese water bamboo'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, whose genus-level Dracaena listing names saponins and lists vomiting (sometimes with blood), depression, loss of appetite and drooling, with dilated pupils in cats. Despite the name it is not a bamboo. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'venus-flytrap',
    commonName: 'Venus flytrap',
    scientificName: 'Dionaea muscipula',
    aspcaListing: {
      title: 'Venus Fly Trap',
      scientificName: 'Dionaea muscipula',
      path: '/toxic-and-non-toxic-plants/venus-fly-trap',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['venus fly trap', 'dionaea', 'flytrap'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Non-toxic is not the same as safe to eat in quantity.',
  },
  {
    slug: 'majesty-palm',
    commonName: 'Majesty palm',
    scientificName: 'Ravenea rivularis',
    aspcaListing: {
      title: 'Majesty Palm',
      scientificName: 'Ravenea rivularis',
      path: '/toxic-and-non-toxic-plants/majesty-palm',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // No bare 'palm': the sago palm is severely toxic.
    aliases: ['majestic palm', 'ravenea'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Do not let that carry over to other palms: the sago palm is severely toxic, so check the specific plant rather than the word “palm”. Non-toxic is not the same as safe to eat in quantity.',
  },
  {
    slug: 'kentia-palm',
    commonName: 'Kentia palm',
    scientificName: 'Howea forsteriana',
    // ASPCA also lists the same species as "Paradise Palm"; this row cites the
    // "Kentia Palm" listing only. No 'sentry palm' alias: the Belmore sentry
    // palm (Howea belmoreana) has its own listing, so no bare 'howea' either.
    aspcaListing: {
      title: 'Kentia Palm',
      scientificName: 'Howea forsteriana',
      path: '/toxic-and-non-toxic-plants/kentia-palm',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['paradise palm', 'thatch palm', 'forster sentry palm'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Do not let that carry over to other palms: the sago palm is severely toxic, so check the specific plant rather than the word “palm”. Non-toxic is not the same as safe to eat in quantity.',
  },
  {
    slug: 'paperwhite',
    commonName: 'Paperwhite',
    scientificName: 'Narcissus papyraceus',
    // The "Paper White" listing names Narcissus spp., the same verdict as the
    // ASPCA "Narcissus" listing. No 'daffodil' or bare 'narcissus' alias: this
    // row and its page are about the forced paperwhite.
    aspcaListing: {
      title: 'Paper White',
      scientificName: 'Narcissus spp',
      path: '/toxic-and-non-toxic-plants/paper-white',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['paper white', 'paperwhites', 'paperwhite narcissus'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which names lycorine and other alkaloids and lists vomiting, drooling and diarrhea, with convulsions, low blood pressure, tremors and heart rhythm problems after large amounts. It says the bulbs are the most poisonous part. If your pet has chewed one, call your vet or a poison hotline.',
  },
  {
    slug: 'purple-shamrock',
    commonName: 'Purple shamrock',
    scientificName: 'Oxalis triangularis',
    // Genus-level: ASPCA's "Shamrock Plant" listing is Oxalis spp. Not its
    // "Good Luck Plant" (ASPCA gives that name to the snake plant too) or
    // "Sorrel".
    aspcaListing: {
      title: 'Shamrock Plant',
      scientificName: 'Oxalis spp.',
      path: '/toxic-and-non-toxic-plants/shamrock-plant',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: ['shamrock plant', 'false shamrock', 'oxalis', 'purple wood sorrel'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, whose genus-level Oxalis listing names soluble calcium oxalates and lists tremors and drooling, with kidney failure rare in dogs and cats. If your pet has chewed it, call your vet or a poison hotline.',
  }, // ---------------------------------------------------------------------
  // Care guides batch 7, 2026-12-19 (careGuidesBatch7.ts). Each verdict was
  // read off that plant's own live ASPCA listing that day. Short form, like
  // the 2026-11-05 rows: no detail fields.
  {
    slug: 'yucca',
    commonName: 'Yucca',
    // The houseplant yucca. ASPCA's listing is genus-level (Yucca spp.), so it
    // covers this species and the outdoor yuccas alike.
    scientificName: 'Yucca gigantea',
    aspcaListing: {
      title: 'Yucca',
      scientificName: 'Yucca spp.',
      path: '/toxic-and-non-toxic-plants/yucca',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    aliases: [
      'spineless yucca',
      'giant yucca',
      'yucca cane',
      'yucca gigantea',
      'yucca elephantipes',
    ],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, whose genus-level Yucca listing names saponins and lists vomiting. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'lady-palm',
    commonName: 'Lady palm',
    // ASPCA's listing uses Rhapis flabelliformis (spelled "flabelliformus"
    // there), an older name for Rhapis excelsa.
    scientificName: 'Rhapis excelsa',
    aspcaListing: {
      title: 'Lady Palm',
      scientificName: 'Rhapis flabelliformus',
      path: '/toxic-and-non-toxic-plants/lady-palm',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // Never 'bamboo palm': NC State gives that name to Rhapis excelsa, but
    // ASPCA's "Bamboo Palm" listing is Chamaedorea elegans, the parlor palm.
    aliases: ['broadleaf lady palm', 'rhapis', 'rhapis excelsa', 'rhapis flabelliformis'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Non-toxic is not the same as safe to eat in quantity.',
  },
  {
    slug: 'staghorn-fern',
    commonName: 'Staghorn fern',
    scientificName: 'Platycerium bifurcatum',
    aspcaListing: {
      title: 'Common Staghorn Fern',
      scientificName: 'Platycerium bifurcatum',
      path: '/toxic-and-non-toxic-plants/common-staghorn-fern',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    aliases: ['common staghorn fern', 'elkhorn fern', 'platycerium', 'platycerium bifurcatum'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Non-toxic is not the same as safe to eat in quantity.',
  },
  {
    slug: 'gardenia',
    commonName: 'Gardenia',
    scientificName: 'Gardenia jasminoides',
    aspcaListing: {
      title: 'Gardenia',
      scientificName: 'Gardenia jasminoides',
      path: '/toxic-and-non-toxic-plants/gardenia',
      listed: { cats: 'toxic', dogs: 'toxic' },
    },
    // 'cape jasmine' is the listing's own other name. It is not a Jasminum,
    // so it must route here and never to the non-toxic jasmine row.
    aliases: ['cape jasmine', 'gardenia jasminoides'],
    cats: 'toxic',
    dogs: 'toxic',
    note: 'Toxic to cats and dogs per the ASPCA, which lists mild vomiting or diarrhea and hives. It is sometimes sold as cape jasmine but is not a true jasmine. If your pet has chewed it, call your vet or a poison hotline.',
  },
  {
    slug: 'basil',
    commonName: 'Basil',
    scientificName: 'Ocimum basilicum',
    aspcaListing: {
      title: 'Basil',
      scientificName: 'Ocimum basilicum',
      path: '/toxic-and-non-toxic-plants/basil',
      listed: { cats: 'non-toxic', dogs: 'non-toxic' },
    },
    // 'thai basil' is one of the listing's own other names.
    aliases: ['sweet basil', 'thai basil', 'ocimum basilicum'],
    cats: 'non-toxic',
    dogs: 'non-toxic',
    note: 'Non-toxic to cats and dogs per the ASPCA. Non-toxic is not the same as safe to eat in quantity.',
  },
];

/** Normalize a query/name for fuzzy matching: lowercase, strip punctuation,
 *  collapse whitespace. Keeps the matcher forgiving of "snake plant" vs
 *  "snake-plant" vs "Snake Plant!". */
export function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * What the product may tell a person about one animal. `unknown` means the
 * table cannot cite a verdict for it: there is no per-plant ASPCA listing, or
 * the listing is silent or disagrees with the recorded verdict.
 */
export type ReportedVerdict = ToxicityVerdict | 'unknown';

export const PET_ANIMALS = ['cats', 'dogs'] as const;
export type PetAnimal = (typeof PET_ANIMALS)[number];

const LISTING_PATH = /^\/toxic-and-non-toxic-plants\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isText = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

/**
 * The citation rule, the same one the /care and /pet-safe pages apply
 * (`claimFor` in frontend/src/features/petsafe/plantSafetyPages.ts; a
 * frontend test holds the two to the same answer for every row). A verdict is
 * reported only when the entry records exactly `toxic` or `non-toxic` AND
 * its own ASPCA listing states that same verdict for the animal. Anything
 * else, including a blank or unexpected field, is `unknown`, never safe.
 * Written against loose input because it is the last line between a data
 * mistake and a pet owner.
 */
export function citedVerdict(
  entry: { [K in keyof PetToxicityEntry]?: unknown },
  animal: PetAnimal
): ReportedVerdict {
  const recorded = entry[animal];
  if (recorded !== 'toxic' && recorded !== 'non-toxic') return 'unknown';
  const listing = entry.aspcaListing as Partial<AspcaListing> | undefined | null;
  if (!listing || typeof listing !== 'object') return 'unknown';
  if (!isText(listing.title) || !isText(listing.scientificName)) return 'unknown';
  if (typeof listing.path !== 'string' || !LISTING_PATH.test(listing.path)) return 'unknown';
  const listed: unknown = listing.listed;
  if (!listed || typeof listed !== 'object') return 'unknown';
  if ((listed as Record<string, unknown>)[animal] !== recorded) return 'unknown';
  return recorded;
}

/**
 * How a lookup reports verdicts.
 *
 * - `cited`: each animal is `citedVerdict`, so an uncited row says `unknown`,
 *   and the row's note is withheld unless both animals are cited (the note is
 *   the table's own prose, and on an uncited row nothing sources it).
 * - `legacy`: for clients that predate `unknown`. Their bundles, including
 *   native app builds that web deploys cannot update, render anything other
 *   than `toxic` as "Non-toxic", so they must never receive `unknown` or an
 *   uncited `non-toxic`. A cited verdict passes through; an uncited animal
 *   recorded `toxic` stays `toxic` (what these clients have always been
 *   told); and a row with an uncited animal recorded `non-toxic` is left out
 *   of the results entirely, because the only words those clients have for it
 *   are "Non-toxic" (unsupported) or "Toxic" (false).
 *
 * New clients opt in to `cited` with `?unknown=1` (see the species and
 * sitter-brief handlers). The assistant's tool always uses `cited`.
 */
export type VerdictMode = 'cited' | 'legacy';

/**
 * The opt-in a client sends to receive `cited` verdicts: `?unknown=1`. A
 * query parameter rather than a header so it needs no CORS change and is part
 * of the URL every HTTP cache keys on: a cached `cited` answer can never be
 * served to a client that did not ask for it.
 */
export function verdictModeFromQuery(
  params: Record<string, string | undefined> | null | undefined
): VerdictMode {
  return params?.unknown === '1' ? 'cited' : 'legacy';
}

export interface PetToxicityMatch {
  slug: string;
  commonName: string;
  scientificName: string;
  cats: ReportedVerdict;
  dogs: ReportedVerdict;
  /** The table's note; null in `cited` mode when any animal is unknown. */
  note: string | null;
}

function toMatch(entry: PetToxicityEntry, mode: VerdictMode): PetToxicityMatch | null {
  const base = {
    slug: entry.slug,
    commonName: entry.commonName,
    scientificName: entry.scientificName,
  };
  const cats = citedVerdict(entry, 'cats');
  const dogs = citedVerdict(entry, 'dogs');
  if (mode === 'cited') {
    const bothCited = cats !== 'unknown' && dogs !== 'unknown';
    return { ...base, cats, dogs, note: bothCited ? entry.note : null };
  }
  const legacy = (animal: PetAnimal, cited: ReportedVerdict): ToxicityVerdict | null => {
    if (cited !== 'unknown') return cited;
    return entry[animal] === 'toxic' ? 'toxic' : null;
  };
  const legacyCats = legacy('cats', cats);
  const legacyDogs = legacy('dogs', dogs);
  if (legacyCats === null || legacyDogs === null) return null;
  return { ...base, cats: legacyCats, dogs: legacyDogs, note: entry.note };
}

/** True when an entry is toxic to either species. */
function isToxic(entry: PetToxicityEntry): boolean {
  return entry.cats === 'toxic' || entry.dogs === 'toxic';
}

/**
 * Stable partition of one matching tier: toxic entries first, each group
 * keeping its original catalog order.
 *
 * Several common names are genuinely ambiguous across species — "fern"
 * (Boston, non-toxic / asparagus, toxic), "palm" (parlor, non-toxic / sago,
 * severely toxic), "christmas" (cactus, non-toxic / poinsettia, toxic),
 * "lily" (peace lily vs the true lily that kills cats). The page renders
 * every match as a card, but the FIRST card is the one a hurried, worried
 * reader acts on, and a green "…is pet-safe" banner above a toxic sibling is
 * the wrong way round. When a tier is ambiguous, lead with the dangerous
 * answer.
 *
 * This re-orders WITHIN a tier only — exact still beats prefix beats
 * substring beats word-overlap — and never adds or removes a result, so it
 * cannot turn a non-match into a match or otherwise loosen matching.
 */
function toxicFirst(bucket: PetToxicityEntry[]): PetToxicityEntry[] {
  return [...bucket.filter(isToxic), ...bucket.filter((e) => !isToxic(e))];
}

/**
 * Resolve a free-text plant name to at most `limit` toxicity entries, best
 * match first. Pure + deterministic (no I/O), so it's safe to call from the
 * public, cache-friendly handler. Matching tiers, in priority order:
 *   1. exact name/alias hit
 *   2. query is a prefix of a name/alias (typeahead)
 *   3. any name/alias contains the query (substring)
 *   4. every query word (individually) is a whole word of some name/alias
 *      (loose word overlap) — deliberately requires ALL words, not just one: a
 *      single generic alias word (e.g. Boston fern's bare "fern" alias)
 *      must not alone satisfy a multi-word query like "asparagus fern" and
 *      hand back an unrelated species' (possibly wrong) toxicity verdict.
 *      Whole words, not substrings: "air plant" (Tillandsia, no ASPCA
 *      listing) used to match the spider plant's "airplane plant" alias,
 *      because "air" sits inside "airplane", and came back non-toxic.
 * Ties inside a tier are broken toxic-first — see `toxicFirst`.
 */
export function lookupToxicity(
  query: string,
  limit = 5,
  mode: VerdictMode = 'cited'
): PetToxicityMatch[] {
  const q = normalizeName(query);
  if (q.length < 2) return [];

  const indexed = PET_TOXICITY.map((entry) => ({
    entry,
    names: [entry.commonName, entry.scientificName, ...entry.aliases].map(normalizeName),
  }));

  const exact: PetToxicityEntry[] = [];
  const prefix: PetToxicityEntry[] = [];
  const substring: PetToxicityEntry[] = [];
  const word: PetToxicityEntry[] = [];
  const qWords = q.split(' ').filter((w) => w.length >= 3);

  for (const { entry, names } of indexed) {
    const words = new Set(names.flatMap((n) => n.split(' ')));
    if (names.some((n) => n === q)) {
      exact.push(entry);
    } else if (names.some((n) => n.startsWith(q))) {
      prefix.push(entry);
    } else if (names.some((n) => n.includes(q))) {
      substring.push(entry);
    } else if (qWords.length > 0 && qWords.every((w) => words.has(w))) {
      word.push(entry);
    }
  }

  const ordered: PetToxicityEntry[] = [];
  for (const bucket of [exact, prefix, substring, word]) {
    for (const e of toxicFirst(bucket)) {
      if (!ordered.includes(e)) ordered.push(e);
    }
  }
  // Map before slicing: legacy mode can drop a row, and the caller still
  // asked for up to `limit` answers.
  return ordered
    .map((entry) => toMatch(entry, mode))
    .filter((match): match is PetToxicityMatch => match !== null)
    .slice(0, limit);
}
