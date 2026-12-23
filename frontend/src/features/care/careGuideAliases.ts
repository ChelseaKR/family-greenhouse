/**
 * The names each published `/care/<slug>` guide answers to, without the
 * guide's content, and a matcher from a plant's species or name to a guide.
 *
 * The plant page links a household's plant to our own cited guide for it.
 * Importing `CARE_GUIDES` for that would pull every guide's text into the
 * plant page's chunk (see careGuideSlugs.ts), so the page reads this list
 * instead. careGuideAliases.test.ts fails if a name here drifts from
 * `CARE_GUIDES`.
 */
export interface CareGuideAlias {
  slug: string;
  commonName: string;
  scientificName: string;
  alsoKnownAs: readonly string[];
}

export const CARE_GUIDE_ALIASES: readonly CareGuideAlias[] = [
  {
    slug: 'pothos',
    commonName: 'Pothos',
    scientificName: 'Epipremnum aureum',
    alsoKnownAs: ['Devil’s Ivy', 'Golden Pothos', 'Money Plant'],
  },
  {
    slug: 'snake-plant',
    commonName: 'Snake Plant',
    scientificName: 'Dracaena trifasciata',
    alsoKnownAs: ['Sansevieria', 'Mother-in-Law’s Tongue'],
  },
  {
    slug: 'monstera',
    commonName: 'Monstera',
    scientificName: 'Monstera deliciosa',
    alsoKnownAs: ['Swiss Cheese Plant', 'Split-Leaf Philodendron'],
  },
  {
    slug: 'spider-plant',
    commonName: 'Spider Plant',
    scientificName: 'Chlorophytum comosum',
    alsoKnownAs: ['Airplane Plant', 'Ribbon Plant', 'Spider Ivy'],
  },
  {
    slug: 'peace-lily',
    commonName: 'Peace Lily',
    scientificName: 'Spathiphyllum',
    alsoKnownAs: ['Spath', 'Closet Plant', 'White Sail Plant'],
  },
  {
    slug: 'heartleaf-philodendron',
    commonName: 'Heartleaf Philodendron',
    scientificName: 'Philodendron hederaceum',
    alsoKnownAs: ['Sweetheart Plant', 'Philodendron', 'Philodendron scandens'],
  },
  {
    slug: 'zz-plant',
    commonName: 'ZZ Plant',
    scientificName: 'Zamioculcas zamiifolia',
    alsoKnownAs: ['Zanzibar Gem', 'Zamioculcas', 'Zuzu Plant'],
  },
  {
    slug: 'aloe-vera',
    commonName: 'Aloe Vera',
    scientificName: 'Aloe vera',
    alsoKnownAs: ['Medicine Plant', 'Burn Plant', 'Aloe'],
  },
  {
    slug: 'dieffenbachia',
    commonName: 'Dieffenbachia',
    scientificName: 'Dieffenbachia',
    alsoKnownAs: ['Dumb Cane', 'Leopard Lily'],
  },
  {
    slug: 'calathea',
    commonName: 'Calathea',
    scientificName: 'Goeppertia (formerly Calathea)',
    alsoKnownAs: ['Rattlesnake Plant', 'Peacock Plant', 'Goeppertia'],
  },
  {
    slug: 'thai-constellation-monstera',
    commonName: 'Thai Constellation',
    scientificName: 'Monstera deliciosa',
    alsoKnownAs: ['Monstera Thai Constellation'],
  },
  {
    slug: 'rattlesnake-plant',
    commonName: 'Rattlesnake Plant',
    scientificName: 'Goeppertia insignis',
    alsoKnownAs: ['Calathea lancifolia'],
  },
  {
    slug: 'peacock-plant',
    commonName: 'Peacock Plant',
    scientificName: 'Goeppertia makoyana',
    alsoKnownAs: ['Calathea makoyana'],
  },
  {
    slug: 'zebra-calathea',
    commonName: 'Zebra Calathea',
    scientificName: 'Goeppertia zebrina',
    alsoKnownAs: ['Calathea zebrina'],
  },
  {
    slug: 'calathea-orbifolia',
    commonName: 'Calathea Orbifolia',
    scientificName: 'Goeppertia orbifolia',
    alsoKnownAs: ['Calathea rotundifolia'],
  },
  {
    slug: 'fiddle-leaf-fig',
    commonName: 'Fiddle Leaf Fig',
    scientificName: 'Ficus lyrata',
    alsoKnownAs: ['Fiddle-Leaf Fig', 'Banjo Fig', 'Ficus lyrata'],
  },
  {
    slug: 'rubber-plant',
    commonName: 'Rubber Plant',
    scientificName: 'Ficus elastica',
    alsoKnownAs: ['Rubber Tree', 'Rubber Fig', 'Ficus elastica'],
  },
  {
    slug: 'bird-of-paradise',
    commonName: 'Bird of Paradise',
    scientificName: 'Strelitzia reginae',
    alsoKnownAs: ['Crane Flower', 'Strelitzia', 'Bird of Paradise Flower'],
  },
  {
    slug: 'anthurium',
    commonName: 'Anthurium',
    scientificName: 'Anthurium andraeanum',
    alsoKnownAs: ['Flamingo Flower', 'Flamingo Lily', 'Painter’s Palette', 'Tail Flower'],
  },
  {
    slug: 'chinese-evergreen',
    commonName: 'Chinese Evergreen',
    scientificName: 'Aglaonema',
    alsoKnownAs: ['Aglaonema', 'Silver Bay', 'Chinese Evergreen Plant'],
  },
  {
    slug: 'jade-plant',
    commonName: 'Jade Plant',
    scientificName: 'Crassula ovata',
    alsoKnownAs: ['Money Plant', 'Lucky Plant', 'Friendship Tree', 'Crassula'],
  },
  {
    slug: 'english-ivy',
    commonName: 'English Ivy',
    scientificName: 'Hedera helix',
    alsoKnownAs: ['Common Ivy', 'Hedera', 'Needlepoint Ivy', 'Glacier Ivy'],
  },
  {
    slug: 'boston-fern',
    commonName: 'Boston Fern',
    scientificName: 'Nephrolepis exaltata',
    alsoKnownAs: ['Sword Fern', 'Nephrolepis', 'Boston Sword Fern'],
  },
  {
    slug: 'money-tree',
    commonName: 'Money Tree',
    scientificName: 'Pachira aquatica',
    alsoKnownAs: ['Pachira', 'Guiana Chestnut', 'Malabar Chestnut', 'Braided Money Tree'],
  },
  {
    slug: 'christmas-cactus',
    commonName: 'Christmas Cactus',
    scientificName: 'Schlumbergera',
    alsoKnownAs: ['Holiday Cactus', 'Thanksgiving Cactus', 'Zygocactus', 'Schlumbergera'],
  },
  {
    slug: 'parlor-palm',
    commonName: 'Parlor Palm',
    scientificName: 'Chamaedorea elegans',
    alsoKnownAs: ['Parlour Palm', 'Neanthe Bella Palm', 'Good Luck Palm', 'Chamaedorea'],
  },
  {
    slug: 'orchid',
    commonName: 'Moth Orchid',
    scientificName: 'Phalaenopsis',
    alsoKnownAs: ['Phalaenopsis', 'Phal', 'Moon Orchid', 'Supermarket Orchid'],
  },
  {
    slug: 'hoya',
    commonName: 'Hoya',
    scientificName: 'Hoya carnosa',
    alsoKnownAs: ['Wax Plant', 'Porcelain Flower', 'Hindu Rope Plant', 'Wax Flower'],
  },
  {
    slug: 'nerve-plant',
    commonName: 'Nerve Plant',
    scientificName: 'Fittonia albivenis',
    alsoKnownAs: ['Fittonia', 'Mosaic Plant', 'Silver Nerve', 'Silver Threads'],
  },
  {
    slug: 'african-violet',
    commonName: 'African Violet',
    scientificName: 'Saintpaulia ionantha',
    alsoKnownAs: ['Saintpaulia', 'African violets'],
  },
  {
    slug: 'poinsettia',
    commonName: 'Poinsettia',
    scientificName: 'Euphorbia pulcherrima',
    alsoKnownAs: ['Christmas Flower', 'Christmas Star', 'Euphorbia'],
  },
  {
    slug: 'sago-palm',
    commonName: 'Sago Palm',
    scientificName: 'Cycas revoluta',
    alsoKnownAs: ['Cycad', 'Cycas', 'King Sago'],
  },
  {
    slug: 'asparagus-fern',
    commonName: 'Asparagus Fern',
    scientificName: 'Asparagus densiflorus',
    alsoKnownAs: ['Sprenger Fern', 'Emerald Fern', 'Foxtail Fern'],
  },
  {
    slug: 'haworthia',
    commonName: 'Haworthia',
    scientificName: 'Haworthia',
    alsoKnownAs: ['Haworthia species'],
  },
  {
    slug: 'burros-tail',
    commonName: 'Burro’s Tail',
    scientificName: 'Sedum morganianum',
    alsoKnownAs: ['Donkey’s Tail', 'Sedum morganianum'],
  },
  {
    slug: 'blue-echeveria',
    commonName: 'Blue Echeveria',
    scientificName: 'Echeveria glauca',
    alsoKnownAs: ['Echeveria glauca'],
  },
  {
    slug: 'begonia',
    commonName: 'Begonia',
    scientificName: 'Begonia',
    alsoKnownAs: ['Begonia spp.', 'Rex Begonia', 'Cane Begonia', 'Wax Begonia'],
  },
  {
    slug: 'lily',
    commonName: 'True Lily',
    scientificName: 'Lilium',
    alsoKnownAs: ['Easter Lily', 'Lilium longiflorum'],
  },
  {
    slug: 'string-of-pearls',
    commonName: 'String of Pearls',
    scientificName: 'Curio rowleyanus (formerly Senecio rowleyanus)',
    alsoKnownAs: ['String of Beads', 'Senecio rowleyanus'],
  },
  {
    slug: 'prayer-plant',
    commonName: 'Prayer Plant',
    scientificName: 'Maranta leuconeura',
    alsoKnownAs: ['Maranta', 'Red-Veined Prayer Plant', 'Herringbone Plant', 'Rabbit Tracks'],
  },
  {
    slug: 'croton',
    commonName: 'Croton',
    scientificName: 'Codiaeum variegatum',
    alsoKnownAs: ['Garden Croton', 'Joseph’s Coat', 'Fire Croton'],
  },
  {
    slug: 'chinese-money-plant',
    commonName: 'Chinese Money Plant',
    scientificName: 'Pilea peperomioides',
    alsoKnownAs: ['Pilea', 'Pancake Plant', 'UFO Plant', 'Coin Plant'],
  },
  {
    slug: 'peperomia',
    commonName: 'Peperomia',
    scientificName: 'Peperomia obtusifolia',
    alsoKnownAs: ['Baby Rubber Plant', 'American Rubber Plant', 'Pepper Face'],
  },
  {
    slug: 'alocasia',
    commonName: 'Alocasia',
    scientificName: 'Alocasia',
    alsoKnownAs: ['Elephant Ear', 'Elephant’s-Ear'],
  },
  {
    slug: 'cast-iron-plant',
    commonName: 'Cast Iron Plant',
    scientificName: 'Aspidistra elatior',
    alsoKnownAs: ['Aspidistra', 'Bar Room Plant', 'Iron Plant'],
  },
  {
    slug: 'corn-plant',
    commonName: 'Corn Plant',
    scientificName: 'Dracaena fragrans',
    alsoKnownAs: ['Dracaena Massangeana', 'Cornstalk Plant'],
  },
  {
    slug: 'amaryllis',
    commonName: 'Amaryllis',
    scientificName: 'Hippeastrum',
    alsoKnownAs: ['Hippeastrum', 'Dutch Amaryllis', 'Barbados Lily'],
  },
  {
    slug: 'norfolk-island-pine',
    commonName: 'Norfolk Island Pine',
    scientificName: 'Araucaria heterophylla',
    alsoKnownAs: ['Norfolk Pine', 'House Pine'],
  },
  {
    slug: 'cyclamen',
    commonName: 'Cyclamen',
    scientificName: 'Cyclamen persicum',
    alsoKnownAs: ['Florist’s Cyclamen', 'Persian Cyclamen'],
  },
  {
    slug: 'kalanchoe',
    commonName: 'Kalanchoe',
    scientificName: 'Kalanchoe blossfeldiana',
    alsoKnownAs: ['Florist Kalanchoe', 'Christmas Kalanchoe', 'Flaming Katy'],
  },
  {
    slug: 'air-plant',
    commonName: 'Air Plant',
    scientificName: 'Tillandsia',
    alsoKnownAs: ['Tillandsia'],
  },
  {
    slug: 'rosemary',
    commonName: 'Rosemary',
    scientificName: 'Salvia rosmarinus',
    alsoKnownAs: ['Rosemary Tree', 'Rosemary Topiary', 'Rosmarinus officinalis'],
  },
  {
    slug: 'ponytail-palm',
    commonName: 'Ponytail Palm',
    scientificName: 'Beaucarnea recurvata',
    alsoKnownAs: ['Elephant’s Foot Tree', 'Nolina recurvata'],
  },
  {
    slug: 'areca-palm',
    commonName: 'Areca Palm',
    scientificName: 'Dypsis lutescens',
    alsoKnownAs: ['Butterfly Palm', 'Golden Cane Palm', 'Chrysalidocarpus lutescens'],
  },
  {
    slug: 'schefflera',
    commonName: 'Schefflera',
    scientificName: 'Schefflera arboricola',
    alsoKnownAs: ['Dwarf Umbrella Tree', 'Umbrella Tree', 'Heptapleurum arboricola'],
  },
  {
    slug: 'satin-pothos',
    commonName: 'Satin Pothos',
    scientificName: 'Scindapsus pictus',
    alsoKnownAs: ['Silk Pothos', 'Silver Pothos', 'Scindapsus'],
  },
  {
    slug: 'dragon-tree',
    commonName: 'Dragon Tree',
    scientificName: 'Dracaena marginata',
    alsoKnownAs: [
      'Madagascar Dragon Tree',
      'Red-Edge Dracaena',
      'Dracaena reflexa var. angustifolia',
    ],
  },
  {
    slug: 'arrowhead-plant',
    commonName: 'Arrowhead Plant',
    scientificName: 'Syngonium podophyllum',
    alsoKnownAs: ['Arrowhead Vine', 'Nephthytis', 'Syngonium'],
  },
  {
    slug: 'weeping-fig',
    commonName: 'Weeping Fig',
    scientificName: 'Ficus benjamina',
    alsoKnownAs: ['Weeping Ficus', 'Benjamin Tree'],
  },
  {
    slug: 'polka-dot-plant',
    commonName: 'Polka Dot Plant',
    scientificName: 'Hypoestes phyllostachya',
    alsoKnownAs: ['Freckle Face', 'Measles Plant', 'Hypoestes'],
  },
  {
    slug: 'tradescantia',
    commonName: 'Tradescantia',
    scientificName: 'Tradescantia zebrina',
    alsoKnownAs: ['Inch Plant', 'Wandering Dude', 'Silver Inch Plant'],
  },
  {
    slug: 'jasmine',
    commonName: 'Jasmine',
    scientificName: 'Jasminum polyanthum',
    alsoKnownAs: ['Chinese Jasmine', 'Many-Flowered Jasmine', 'Jasminum'],
  },
  {
    slug: 'lucky-bamboo',
    commonName: 'Lucky Bamboo',
    scientificName: 'Dracaena sanderiana',
    alsoKnownAs: ['Friendship Bamboo', 'Chinese Water Bamboo', 'Water Bamboo'],
  },
  {
    slug: 'venus-flytrap',
    commonName: 'Venus Flytrap',
    scientificName: 'Dionaea muscipula',
    alsoKnownAs: ['Venus Fly Trap', 'Dionaea', 'Meadow Clams'],
  },
  {
    slug: 'majesty-palm',
    commonName: 'Majesty Palm',
    scientificName: 'Ravenea rivularis',
    alsoKnownAs: ['Majestic Palm', 'Ravenea'],
  },
  {
    slug: 'kentia-palm',
    commonName: 'Kentia Palm',
    scientificName: 'Howea forsteriana',
    alsoKnownAs: ['Paradise Palm', 'Thatch Palm', 'Forster Sentry Palm'],
  },
  {
    slug: 'paperwhite',
    commonName: 'Paperwhite',
    scientificName: 'Narcissus papyraceus',
    alsoKnownAs: ['Paperwhite Narcissus', 'Paper White', 'Paperwhites'],
  },
  {
    slug: 'birds-nest-fern',
    commonName: 'Bird’s Nest Fern',
    scientificName: 'Asplenium nidus',
    alsoKnownAs: ['Birds Nest Fern', 'Nest Fern', 'Asplenium'],
  },
  {
    slug: 'purple-shamrock',
    commonName: 'Purple Shamrock',
    scientificName: 'Oxalis triangularis',
    alsoKnownAs: ['False Shamrock', 'Purple Wood Sorrel', 'Oxalis'],
  },
];

/**
 * Genus or group names a guide lists as another name, but which also cover
 * plants the guide does not describe: "Jasmine" is the guide's name, and
 * "star jasmine" is not a jasmine at all; "Philodendron" is the heartleaf
 * guide's other name, and a "Philodendron Birkin" is a different plant. These
 * match only when they are the whole name the household typed, never as one
 * word inside a longer name.
 */
const WHOLE_NAME_ONLY: ReadonlySet<string> = new Set([
  'aloe',
  'asplenium',
  'chamaedorea',
  'crassula',
  'cycad',
  'cycas',
  'elephant ear',
  'hedera',
  'jasmine',
  'jasminum',
  'kalanchoe',
  'monstera',
  'oxalis',
  'peperomia',
  'philodendron',
  'pilea',
  'scindapsus',
  'strelitzia',
  'tradescantia',
]);

/**
 * Names never matched. "Euphorbia" is listed under poinsettia, but the genus
 * holds some 2,000 species, most of them succulents, so a plant called only
 * "Euphorbia" is not likely to be a poinsettia.
 */
const NEVER_MATCH: ReadonlySet<string> = new Set(['euphorbia']);

/**
 * Names more than one guide carries, and the one guide each should link.
 * "Monstera deliciosa" is the monstera guide's species and also the Thai
 * Constellation's, a cultivar of it; a plant recorded by species alone is
 * the monstera. "Rattlesnake Plant" and "Peacock Plant" are other names on
 * the genus-level calathea guide and the common names of their own guides.
 * Without this, the shared name would match two guides and link neither.
 */
const NAME_BELONGS_TO: ReadonlyMap<string, string> = new Map([
  ['monstera deliciosa', 'monstera'],
  ['rattlesnake plant', 'rattlesnake-plant'],
  ['peacock plant', 'peacock-plant'],
]);

/**
 * Plants whose name holds a guide's name but which are a different plant.
 * "Amaryllis belladonna" is the true amaryllis, an outdoor bulb from South
 * Africa, not the Hippeastrum the amaryllis guide describes. Each is matched
 * like a guide's name, so it outranks the shorter name inside it, and then
 * gives no link.
 */
const OTHER_PLANTS: readonly string[] = ['Amaryllis belladonna'];

/** The slug of an OTHER_PLANTS term: a match that is no guide. */
const NO_GUIDE = '';

/**
 * Lowercase, accents and apostrophes dropped, every other mark a space:
 * "Devil’s Ivy" and "devils ivy" read the same, "Fiddle-Leaf Fig" and
 * "fiddle leaf fig" too.
 */
export function normalizePlantName(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

interface Term {
  words: string[];
  text: string;
  slug: string;
}

/** Every name of every guide, as normalized word lists. */
function buildTerms(): Term[] {
  const terms: Term[] = [];
  for (const guide of CARE_GUIDE_ALIASES) {
    // "Goeppertia (formerly Calathea)": the parenthetical is a note, not a name.
    const scientific = guide.scientificName.replace(/\([^)]*\)/g, ' ');
    const names = [guide.commonName, scientific, ...guide.alsoKnownAs];
    for (const name of names) {
      const text = normalizePlantName(name);
      if (!text || NEVER_MATCH.has(text)) continue;
      const owner = NAME_BELONGS_TO.get(text);
      if (owner !== undefined && owner !== guide.slug) continue;
      terms.push({ words: text.split(' '), text, slug: guide.slug });
    }
  }
  for (const name of OTHER_PLANTS) {
    const text = normalizePlantName(name);
    terms.push({ words: text.split(' '), text, slug: NO_GUIDE });
  }
  return terms;
}

let TERMS: Term[] | null = null;

/**
 * The guide slug whose name appears in `text`, or null.
 *
 * The longest name wins: "Satin Pothos" is the satin-pothos guide, not the
 * pothos guide, and "Chinese Money Plant" is not the "Money Plant" that both
 * pothos and jade list. When what is left still points at more than one guide
 * ("Money Plant" alone, or "pothos and snake plant"), the answer is null:
 * no link is better than a link to the wrong plant.
 */
export function matchCareGuideSlug(text: string | null | undefined): string | null {
  if (!text) return null;
  const normalized = normalizePlantName(text);
  if (!normalized) return null;
  const words = normalized.split(' ');
  TERMS ??= buildTerms();

  const hits: { start: number; end: number; slug: string }[] = [];
  for (const term of TERMS) {
    if (WHOLE_NAME_ONLY.has(term.text)) {
      if (normalized === term.text) hits.push({ start: 0, end: words.length, slug: term.slug });
      continue;
    }
    const n = term.words.length;
    for (let i = 0; i + n <= words.length; i++) {
      if (term.words.every((w, j) => words[i + j] === w)) {
        hits.push({ start: i, end: i + n, slug: term.slug });
      }
    }
  }

  // Drop a hit that sits inside a longer one: "pothos" inside "satin pothos".
  const kept = hits.filter(
    (h) =>
      !hits.some(
        (o) => o !== h && o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start
      )
  );
  const slugs = new Set(kept.map((h) => h.slug));
  if (slugs.size !== 1 || slugs.has(NO_GUIDE)) return null;
  return [...slugs][0];
}

/**
 * The guide for a household's plant. The species decides when there is one:
 * a species we have no guide for is a plant we have no guide for, whatever
 * its nickname says. The plant's name is read only when no species is set.
 */
export function careGuideForPlant(plant: {
  species?: string | null;
  name?: string | null;
}): CareGuideAlias | null {
  const species = plant.species?.trim();
  const slug = species ? matchCareGuideSlug(species) : matchCareGuideSlug(plant.name);
  return slug ? (CARE_GUIDE_ALIASES.find((g) => g.slug === slug) ?? null) : null;
}
