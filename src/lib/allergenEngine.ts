import type {
  AllergenTrigger,
  AnalysisResult,
  DietarySuitability,
  HighlightSegment,
  MatchSeverity,
  ProductData,
  ProductType,
  ScanVerdict,
  TriggerKind,
  TriggerMatch,
  UserProfile,
  VeganStatus,
  VegetarianStatus,
} from '../types/allergen';

export const PRODUCT_TYPES: ProductType[] = [
  'Biscuits & Cakes',
  'Bread & Bakery',
  'Cereals & Breakfast',
  'Chocolate & Confectionery',
  'Sauces & Condiments',
  'Dairy & Alternatives',
  'Snacks & Crisps',
  'Drinks & Teas',
  'Meals & Ready Foods',
  'Baking & Pantry',
  'Other',
];

export interface PresetDefinition {
  id: string;
  name: string;
  defaultKind: TriggerKind;
  defaultEnabled: boolean;
  description: string;
  directKeywords: string[];
  hiddenRiskKeywords: string[];
  offTags: string[];
  exclusions?: string[];
}

export const ALLERGEN_PRESETS: PresetDefinition[] = [
  {
    id: 'cinnamon',
    name: 'Cinnamon',
    defaultKind: 'intolerance',
    defaultEnabled: true,
    description:
      'Detects cinnamon, cassia, cinnamaldehyde, and UK spice blends (mixed spice, five spice, chai, generic "spices").',
    directKeywords: [
      'cinnamon',
      'cassia',
      'cassia bark',
      'ceylon cinnamon',
      'cinnamomum',
      'cinnamomum verum',
      'cinnamomum cassia',
      'cinnamomum zeylanicum',
      'cinnamomum burmannii',
      'cinnamomum loureiroi',
      'cinnamon oil',
      'cinnamon extract',
      'cinnamon bark',
      'ground cinnamon',
      'cinnamal',
      'cinnamaldehyde',
      'cinnamic aldehyde',
      'cinnamyl alcohol',
      'zimt',
      'cannelle',
      'kanel',
      'canela',
    ],
    hiddenRiskKeywords: [
      'mixed spice',
      'mixed spices',
      'pumpkin spice',
      'apple pie spice',
      'christmas spice',
      'festive spice',
      'chinese five spice',
      'five spice',
      'five-spice',
      'chai spice',
      'chai',
      'garam masala',
      'ras el hanout',
      'baharat',
      'speculoos',
      'speculaas',
      'lebkuchen',
      'mulled spice',
      'gingerbread spice',
      'spices',
      'ground spices',
      'spice blend',
      'spice extract',
      'spice extracts',
      'spice oil',
      'spice oils',
      'natural flavouring',
      'natural flavourings',
      'flavouring',
      'flavourings',
    ],
    offTags: ['en:cinnamon', 'en:cassia'],
    exclusions: ['cinnamon free', 'cinnamon-free', 'no cinnamon', 'without cinnamon'],
  },
  {
    id: 'gluten',
    name: 'Gluten & Wheat',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description:
      'Flags wheat, barley, rye, spelt, semolina, malt, couscous, and non-gluten-free oats.',
    directKeywords: [
      'gluten',
      'wheat',
      'wheat flour',
      'wholemeal wheat',
      'barley',
      'barley malt',
      'malt extract',
      'malted barley',
      'rye',
      'spelt',
      'kamut',
      'khorasan',
      'triticale',
      'semolina',
      'durum',
      'couscous',
      'bulgur',
      'farro',
      'einkorn',
      'emmer',
      'wheat starch',
      'vital wheat gluten',
      'hydrolysed wheat protein',
      'rusk',
      'breadcrumbs',
      'seitan',
      'orzo',
    ],
    hiddenRiskKeywords: ['oats', 'oat', 'oatmeal', 'oat flour', 'yeast extract'],
    offTags: ['en:gluten', 'en:wheat', 'en:barley', 'en:rye', 'en:oats', 'en:spelt'],
    exclusions: [
      'gluten free',
      'gluten-free',
      'wheat free',
      'wheat-free',
      'buckwheat',
      'gluten free oats',
      'gluten-free oats',
      'gluten free wheat starch',
    ],
  },
  {
    id: 'dairy',
    name: 'Dairy & Milk',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description:
      'Flags milk, lactose, butter, cheese, cream, whey, casein, ghee, and milk solids while ignoring plant milks & cocoa butter.',
    directKeywords: [
      'milk',
      'dairy',
      'lactose',
      'butter',
      'buttermilk',
      'cream',
      'double cream',
      'single cream',
      'clotted cream',
      'cheese',
      'cheddar',
      'mozzarella',
      'parmesan',
      'yoghurt',
      'yogurt',
      'whey',
      'whey powder',
      'casein',
      'caseinate',
      'sodium caseinate',
      'calcium caseinate',
      'skimmed milk',
      'whole milk',
      'milk powder',
      'milk solids',
      'lactalbumin',
      'lactoglobulin',
      'ghee',
      'curd',
      'kefir',
      'creme fraiche',
      'crème fraîche',
      'mascarpone',
      'ricotta',
      'fromage frais',
      'condensed milk',
      'evaporated milk',
    ],
    hiddenRiskKeywords: ['margarine', 'natural butter flavouring', 'butter flavouring'],
    offTags: ['en:milk', 'en:lactose'],
    exclusions: [
      'dairy free',
      'dairy-free',
      'milk free',
      'milk-free',
      'lactose free',
      'lactose-free',
      'cocoa butter',
      'shea butter',
      'peanut butter',
      'almond butter',
      'cashew butter',
      'hazelnut butter',
      'seed butter',
      'butternut',
      'coconut milk',
      'oat milk',
      'almond milk',
      'soya milk',
      'soy milk',
      'rice milk',
      'hemp milk',
      'cashew milk',
      'hazelnut milk',
      'pea milk',
      'coconut cream',
      'cream of tartar',
      'salad cream',
      'vegan cheese',
      'vegan butter',
    ],
  },
  {
    id: 'tree_nuts',
    name: 'Tree Nuts',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description:
      'Flags almonds, hazelnuts, walnuts, cashews, pecans, pistachios, Brazil nuts, macadamia, pine nuts, marzipan, and praline.',
    directKeywords: [
      'almond',
      'almonds',
      'hazelnut',
      'hazelnuts',
      'walnut',
      'walnuts',
      'cashew',
      'cashews',
      'pecan',
      'pecans',
      'brazil nut',
      'brazil nuts',
      'pistachio',
      'pistachios',
      'macadamia',
      'queensland nut',
      'pine nut',
      'pine nuts',
      'chestnut',
      'chestnuts',
      'praline',
      'marzipan',
      'frangipane',
      'gianduja',
      'ground almonds',
      'almond flour',
      'almond milk',
      'almond butter',
      'cashew butter',
      'hazelnut oil',
      'walnut oil',
      'tree nuts',
      'nuts',
    ],
    hiddenRiskKeywords: ['nut oil', 'nut extract', 'nut butter'],
    offTags: [
      'en:nuts',
      'en:almonds',
      'en:hazelnuts',
      'en:walnuts',
      'en:cashews',
      'en:pecans',
      'en:pistachios',
      'en:brazil-nuts',
      'en:macadamia-nuts',
    ],
    exclusions: [
      'nut free',
      'nut-free',
      'nutmeg',
      'coconut',
      'butternut',
      'water chestnut',
      'chestnut mushroom',
      'donut',
      'doughnut',
      'shea nut',
      'peanut',
      'peanuts',
    ],
  },
  {
    id: 'peanuts',
    name: 'Peanuts',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags peanuts, groundnuts, monkey nuts, and arachis oil.',
    directKeywords: [
      'peanut',
      'peanuts',
      'groundnut',
      'groundnuts',
      'monkey nut',
      'monkey nuts',
      'arachis',
      'arachis oil',
      'peanut butter',
      'peanut flour',
      'peanut oil',
    ],
    hiddenRiskKeywords: [],
    offTags: ['en:peanuts'],
    exclusions: ['peanut free', 'peanut-free'],
  },
  {
    id: 'eggs',
    name: 'Eggs',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags whole egg, egg white, egg yolk, albumin, lysozyme, and meringue.',
    directKeywords: [
      'egg',
      'eggs',
      'egg white',
      'egg yolk',
      'whole egg',
      'dried egg',
      'pasteurised egg',
      'albumin',
      'albumen',
      'ovalbumin',
      'ovomucoid',
      'lysozyme',
      'meringue',
      'mayonnaise',
    ],
    hiddenRiskKeywords: [],
    offTags: ['en:eggs'],
    exclusions: ['egg free', 'egg-free', 'eggplant', 'vegan mayonnaise'],
  },
  {
    id: 'soya',
    name: 'Soya / Soy',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags soya beans, soya lecithin, soya flour, tofu, tempeh, edamame, miso, and tamari.',
    directKeywords: [
      'soya',
      'soy',
      'soybean',
      'soybeans',
      'soya bean',
      'soya beans',
      'soya lecithin',
      'soy lecithin',
      'soya flour',
      'soy flour',
      'soya protein',
      'soy protein',
      'tofu',
      'tempeh',
      'edamame',
      'miso',
      'tamari',
      'shoyu',
      'textured vegetable protein',
    ],
    hiddenRiskKeywords: ['vegetable protein', 'lecithin'],
    offTags: ['en:soybeans'],
    exclusions: ['soya free', 'soya-free', 'soy free', 'soy-free', 'sunflower lecithin', 'rapeseed lecithin'],
  },
  {
    id: 'sesame',
    name: 'Sesame',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags sesame seeds, sesame oil, tahini, and halva.',
    directKeywords: ['sesame', 'sesame seed', 'sesame seeds', 'sesame oil', 'tahini', 'halva', 'gomashio'],
    hiddenRiskKeywords: [],
    offTags: ['en:sesame-seeds'],
    exclusions: ['sesame free', 'sesame-free'],
  },
  {
    id: 'fish',
    name: 'Fish',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags fish species, anchovies, fish sauce, and Worcestershire sauce.',
    directKeywords: [
      'fish',
      'cod',
      'haddock',
      'salmon',
      'tuna',
      'anchovy',
      'anchovies',
      'sardine',
      'sardines',
      'mackerel',
      'trout',
      'pollock',
      'hake',
      'plaice',
      'fish sauce',
      'fish oil',
      'isinglass',
    ],
    hiddenRiskKeywords: ['worcestershire sauce', 'worcester sauce'],
    offTags: ['en:fish'],
    exclusions: ['fish free', 'fish-free', 'shellfish'],
  },
  {
    id: 'shellfish',
    name: 'Crustaceans & Molluscs',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags prawns, shrimp, crab, lobster, mussels, oysters, squid, and scallops.',
    directKeywords: [
      'prawn',
      'prawns',
      'shrimp',
      'crab',
      'lobster',
      'crayfish',
      'langoustine',
      'scampi',
      'mussel',
      'mussels',
      'oyster',
      'oysters',
      'squid',
      'calamari',
      'octopus',
      'clam',
      'clams',
      'scallop',
      'scallops',
      'crustacean',
      'crustaceans',
      'mollusc',
      'molluscs',
    ],
    hiddenRiskKeywords: ['shrimp paste', 'oyster sauce'],
    offTags: ['en:crustaceans', 'en:molluscs'],
    exclusions: [],
  },
  {
    id: 'mustard',
    name: 'Mustard',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags mustard seeds, mustard powder, Dijon, and wholegrain mustard.',
    directKeywords: ['mustard', 'mustard seed', 'mustard seeds', 'mustard powder', 'mustard flour', 'dijon'],
    hiddenRiskKeywords: ['curry powder', 'spices'],
    offTags: ['en:mustard'],
    exclusions: ['mustard free', 'mustard-free'],
  },
  {
    id: 'celery',
    name: 'Celery & Celeriac',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags celery, celeriac, celery salt, celery seed, and lovage.',
    directKeywords: ['celery', 'celeriac', 'celery salt', 'celery seed', 'celery extract', 'lovage'],
    hiddenRiskKeywords: ['vegetable stock', 'stock cube'],
    offTags: ['en:celery'],
    exclusions: ['celery free', 'celery-free'],
  },
  {
    id: 'sulphites',
    name: 'Sulphites / SO₂',
    defaultKind: 'intolerance',
    defaultEnabled: false,
    description: 'Flags sulphur dioxide, metabisulphites, and E220–E228 preservatives.',
    directKeywords: [
      'sulphite',
      'sulphites',
      'sulfite',
      'sulfites',
      'sulphur dioxide',
      'sulfur dioxide',
      'metabisulphite',
      'metabisulphites',
      'metabisulfite',
      'e220',
      'e221',
      'e222',
      'e223',
      'e224',
      'e225',
      'e226',
      'e227',
      'e228',
    ],
    hiddenRiskKeywords: [],
    offTags: ['en:sulphur-dioxide-and-sulphites'],
    exclusions: ['sulphite free', 'sulfite free'],
  },
  {
    id: 'lupin',
    name: 'Lupin',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags lupin flour and lupin seeds often used in baked goods and pastry.',
    directKeywords: ['lupin', 'lupine', 'lupin flour', 'lupin seed'],
    hiddenRiskKeywords: [],
    offTags: ['en:lupin'],
    exclusions: [],
  },
  {
    id: 'alliums',
    name: 'Garlic & Onion',
    defaultKind: 'intolerance',
    defaultEnabled: false,
    description: 'Flags garlic, onion, shallots, leeks, chives, and onion/garlic powders.',
    directKeywords: [
      'garlic',
      'garlic powder',
      'garlic puree',
      'garlic extract',
      'onion',
      'onion powder',
      'red onion',
      'spring onion',
      'shallot',
      'shallots',
      'chives',
      'leek',
      'leeks',
    ],
    hiddenRiskKeywords: ['spices', 'vegetable extract', 'natural flavouring', 'natural flavourings'],
    offTags: [],
    exclusions: ['garlic free', 'onion free'],
  },
];

const NON_VEGETARIAN_KEYWORDS = [
  'gelatine',
  'gelatin',
  'beef',
  'pork',
  'chicken',
  'turkey',
  'lamb',
  'duck',
  'bacon',
  'ham',
  'lard',
  'suet',
  'tallow',
  'dripping',
  'cochineal',
  'carmine',
  'e120',
  'isinglass',
  'animal rennet',
  'rennet',
  'anchovy',
  'anchovies',
  'fish',
  'cod',
  'haddock',
  'salmon',
  'tuna',
  'prawn',
  'prawns',
  'shrimp',
  'crab',
  'lobster',
  'shellfish',
  'oyster sauce',
  'fish sauce',
  'worcestershire sauce',
  'pepsin',
  'bone char',
];

const NON_VEGETARIAN_EXCLUSIONS = [
  'vegetarian rennet',
  'microbial rennet',
  'non-animal rennet',
  'vegan worcestershire',
  'vegetarian gelatine',
  'agar',
  'beef tomato',
  'beefsteak tomato',
];

const NON_VEGAN_ANIMAL_KEYWORDS = [
  'milk',
  'dairy',
  'lactose',
  'butter',
  'buttermilk',
  'cream',
  'cheese',
  'cheddar',
  'mozzarella',
  'parmesan',
  'yoghurt',
  'yogurt',
  'whey',
  'casein',
  'caseinate',
  'ghee',
  'egg',
  'eggs',
  'egg white',
  'egg yolk',
  'albumin',
  'albumen',
  'honey',
  'beeswax',
  'e901',
  'shellac',
  'e904',
  'lanolin',
  'creme fraiche',
  'crème fraîche',
  'mayonnaise',
  'meringue',
];

const NON_VEGAN_EXCLUSIONS = [
  'dairy free',
  'dairy-free',
  'milk free',
  'milk-free',
  'egg free',
  'egg-free',
  'vegan cheese',
  'vegan butter',
  'vegan mayonnaise',
  'cocoa butter',
  'shea butter',
  'peanut butter',
  'almond butter',
  'cashew butter',
  'hazelnut butter',
  'seed butter',
  'butternut',
  'coconut milk',
  'oat milk',
  'almond milk',
  'soya milk',
  'soy milk',
  'rice milk',
  'hemp milk',
  'cashew milk',
  'hazelnut milk',
  'pea milk',
  'coconut cream',
  'cream of tartar',
  'salad cream',
  'eggplant',
];

const DIETARY_AMBIGUOUS_KEYWORDS = [
  'e471',
  'mono- and diglycerides',
  'mono and diglycerides',
  'glycerides',
  'vitamin d3',
  'natural flavouring',
  'natural flavourings',
  'flavouring',
  'flavourings',
  'e160a',
];

export function classifyProductType(product: Pick<ProductData, 'categories' | 'categoriesTags' | 'name'>): ProductType {
  const haystack = [
    product.categories || '',
    ...(product.categoriesTags || []),
    product.name || '',
  ]
    .join(' ')
    .toLowerCase();

  if (/(biscuit|cookie|cake|shortbread|speculoos|brownie|flapjack|pastry|pastries|tart|pie|wafer|muffin)/.test(haystack)) {
    return 'Biscuits & Cakes';
  }
  if (/(bread|bun|roll|bagel|croissant|brioche|bakery|crumpet|wrap|tortilla|loaf|sourdough)/.test(haystack)) {
    return 'Bread & Bakery';
  }
  if (/(cereal|muesli|granola|porridge|oat|cornflake|weetabix|breakfast)/.test(haystack)) {
    return 'Cereals & Breakfast';
  }
  if (/(chocolate|confectionery|candy|sweet|fudge|toffee|caramel|mint|truffle|bar)/.test(haystack)) {
    return 'Chocolate & Confectionery';
  }
  if (/(sauce|ketchup|mayonnaise|mustard|condiment|chutney|pickle|gravy|dressing|pesto|spread|jam|marmalade|beanz|beans in)/.test(haystack)) {
    return 'Sauces & Condiments';
  }
  if (/(dairy|milk|cheese|yoghurt|yogurt|butter|cream|kefir|plant-based milk|dairy substitute)/.test(haystack)) {
    return 'Dairy & Alternatives';
  }
  if (/(crisp|chip|snack|popcorn|pretzel|cracker|rice cake|nut|trail mix)/.test(haystack)) {
    return 'Snacks & Crisps';
  }
  if (/(beverage|drink|tea|coffee|juice|soda|cola|smoothie|squashes|kombucha|chai|latte)/.test(haystack)) {
    return 'Drinks & Teas';
  }
  if (/(meal|soup|pizza|pasta|curry|ready meal|sandwich|pie|noodle|rice)/.test(haystack)) {
    return 'Meals & Ready Foods';
  }
  if (/(flour|baking|sugar|spice|herb|yeast|syrup|oil|vinegar|honey|stock|seasoning)/.test(haystack)) {
    return 'Baking & Pantry';
  }
  return 'Other';
}

export function createDefaultProfile(name = 'My Dietary Profile'): UserProfile {
  return {
    id: 'default-profile',
    name,
    dietaryPreference: 'none',
    flagMayContain: true,
    flagHiddenRisks: true,
    triggers: ALLERGEN_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      kind: preset.defaultKind,
      isCustom: false,
      enabled: preset.defaultEnabled,
      description: preset.description,
      directKeywords: [...preset.directKeywords],
      hiddenRiskKeywords: [...preset.hiddenRiskKeywords],
      offTags: [...preset.offTags],
      exclusions: preset.exclusions ? [...preset.exclusions] : [],
      customAliases: [],
    })),
  };
}

export function createCustomTrigger(
  name: string,
  kind: TriggerKind,
  aliasesText = ''
): AllergenTrigger {
  const cleanName = name.trim();
  const lower = cleanName.toLowerCase();
  const generatedKeywords = new Set<string>([lower]);

  if (lower.endsWith('y') && lower.length > 3) {
    generatedKeywords.add(`${lower.slice(0, -1)}ies`);
  } else if (!lower.endsWith('s')) {
    generatedKeywords.add(`${lower}s`);
  } else if (lower.length > 3) {
    generatedKeywords.add(lower.slice(0, -1));
  }

  const aliases = aliasesText
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const alias of aliases) {
    generatedKeywords.add(alias);
  }

  return {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    kind,
    isCustom: true,
    enabled: true,
    description: `Custom ${kind} trigger checking for ${Array.from(generatedKeywords).join(', ')}.`,
    directKeywords: Array.from(generatedKeywords),
    hiddenRiskKeywords: [],
    offTags: [],
    exclusions: [`${lower} free`, `${lower}-free`, `no ${lower}`],
    customAliases: aliases,
  };
}

export function cleanIngredientsDisplay(raw: string): string {
  return raw
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/(^|[\s(,;])_([^_]+)_(?=[\s).,;:]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const MAY_CONTAIN_MARKERS = [
  'may contain',
  'may also contain',
  'produced in a factory that handles',
  'made in a factory that handles',
  'prepared in a facility that handles',
  'not suitable for',
  'cannot guarantee',
];

function findMayContainStartIndex(text: string): number {
  const lower = text.toLowerCase();
  let earliest = -1;
  for (const marker of MAY_CONTAIN_MARKERS) {
    const idx = lower.indexOf(marker);
    if (idx !== -1 && (earliest === -1 || idx < earliest)) {
      earliest = idx;
    }
  }
  return earliest;
}

interface RawSpan {
  start: number;
  end: number;
  term: string;
  severity: MatchSeverity;
  triggerName: string;
  triggerId: string;
  triggerKind: TriggerKind | 'dietary';
}

function findKeywordMatches(
  text: string,
  keywords: string[],
  exclusions: string[],
  severity: MatchSeverity,
  triggerMeta: { id: string; name: string; kind: TriggerKind | 'dietary' },
  mayContainBoundary: number
): RawSpan[] {
  if (!text || keywords.length === 0) return [];
  const lower = text.toLowerCase();

  const excludedRanges: Array<{ start: number; end: number }> = [];
  for (const ex of exclusions) {
    const cleanEx = ex.trim().toLowerCase();
    if (!cleanEx) continue;
    const exRegex = new RegExp(`(?<![a-z0-9])${escapeRegExp(cleanEx)}(?![a-z0-9])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = exRegex.exec(lower)) !== null) {
      excludedRanges.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  const spans: RawSpan[] = [];
  const sorted = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );

  for (const kw of sorted) {
    const kwRegex = new RegExp(`(?<![a-z0-9])${escapeRegExp(kw)}(?![a-z0-9])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = kwRegex.exec(lower)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const isExcluded = excludedRanges.some((ex) => start >= ex.start && end <= ex.end);
      if (isExcluded) continue;

      const effectiveSeverity: MatchSeverity =
        mayContainBoundary !== -1 && start >= mayContainBoundary && severity === 'direct'
          ? 'may_contain'
          : severity;

      spans.push({
        start,
        end,
        term: text.slice(start, end),
        severity: effectiveSeverity,
        triggerId: triggerMeta.id,
        triggerName: triggerMeta.name,
        triggerKind: triggerMeta.kind,
      });
    }
  }

  return spans;
}

export function analyzeDietarySuitability(product: ProductData): DietarySuitability {
  const cleanedText = cleanIngredientsDisplay(product.ingredientsText || '');
  const mayContainBoundary = findMayContainStartIndex(cleanedText);
  const analysisTags = product.ingredientsAnalysisTags || [];
  const labelsTags = product.labelsTags || [];
  const allergenTags = product.allergensTags || [];

  const directIngredientText =
    mayContainBoundary !== -1 ? cleanedText.slice(0, mayContainBoundary) : cleanedText;

  const nonVegSpans = findKeywordMatches(
    directIngredientText,
    NON_VEGETARIAN_KEYWORDS,
    NON_VEGETARIAN_EXCLUSIONS,
    'direct',
    { id: 'dietary-veg', name: 'Non-Vegetarian', kind: 'dietary' },
    -1
  );

  const nonVeganAnimalSpans = findKeywordMatches(
    directIngredientText,
    NON_VEGAN_ANIMAL_KEYWORDS,
    NON_VEGAN_EXCLUSIONS,
    'direct',
    { id: 'dietary-vegan', name: 'Non-Vegan', kind: 'dietary' },
    -1
  );

  const ambiguousSpans = findKeywordMatches(
    directIngredientText,
    DIETARY_AMBIGUOUS_KEYWORDS,
    [],
    'hidden_risk',
    { id: 'dietary-ambiguous', name: 'Ambiguous Origin', kind: 'dietary' },
    -1
  );

  const nonVegetarianTerms = Array.from(new Set(nonVegSpans.map((s) => s.term)));
  const nonVeganOnlyTerms = Array.from(new Set(nonVeganAnimalSpans.map((s) => s.term)));
  const ambiguousTerms = Array.from(new Set(ambiguousSpans.map((s) => s.term)));

  const hasDairyOrEggAllergenTag = allergenTags.some(
    (t) => t === 'en:milk' || t === 'en:eggs' || t === 'en:lactose'
  );
  const hasMeatOrFishAllergenTag = allergenTags.some(
    (t) => t === 'en:fish' || t === 'en:crustaceans' || t === 'en:molluscs'
  );

  // Determine Vegetarian Status
  let vegetarianStatus: VegetarianStatus = 'unknown';
  if (nonVegetarianTerms.length > 0 || hasMeatOrFishAllergenTag || analysisTags.includes('en:non-vegetarian')) {
    vegetarianStatus = 'non_vegetarian';
  } else if (labelsTags.includes('en:vegetarian') || labelsTags.includes('en:vegan')) {
    vegetarianStatus = 'vegetarian';
  } else if (analysisTags.includes('en:vegetarian') || analysisTags.includes('en:vegan')) {
    vegetarianStatus = 'vegetarian';
  } else if (analysisTags.includes('en:maybe-vegetarian') || (cleanedText && ambiguousTerms.length > 0)) {
    vegetarianStatus = 'maybe_vegetarian';
  } else if (cleanedText.length > 0) {
    vegetarianStatus = 'vegetarian';
  }

  // Determine Vegan Status
  let veganStatus: VeganStatus = 'unknown';
  if (
    vegetarianStatus === 'non_vegetarian' ||
    nonVeganOnlyTerms.length > 0 ||
    hasDairyOrEggAllergenTag ||
    analysisTags.includes('en:non-vegan')
  ) {
    veganStatus = 'non_vegan';
  } else if (labelsTags.includes('en:vegan') || analysisTags.includes('en:vegan')) {
    veganStatus = 'vegan';
  } else if (
    analysisTags.includes('en:maybe-vegan') ||
    (cleanedText.length > 0 && ambiguousTerms.length > 0)
  ) {
    veganStatus = 'maybe_vegan';
  } else if (cleanedText.length > 0) {
    veganStatus = 'vegan';
  }

  let summary = 'Ingredients not available to verify vegetarian/vegan status.';
  if (veganStatus === 'vegan') {
    summary = 'Suitable for Vegans and Vegetarians based on listed ingredients.';
  } else if (veganStatus === 'non_vegan' && vegetarianStatus === 'vegetarian') {
    summary = `Vegetarian, but NOT Vegan${
      nonVeganOnlyTerms.length > 0 ? ` (contains ${nonVeganOnlyTerms.join(', ')})` : ''
    }.`;
  } else if (vegetarianStatus === 'non_vegetarian') {
    summary = `NOT Vegetarian or Vegan${
      nonVegetarianTerms.length > 0 ? ` (contains ${nonVegetarianTerms.join(', ')})` : ''
    }.`;
  } else if (veganStatus === 'maybe_vegan' || vegetarianStatus === 'maybe_vegetarian') {
    summary = `Check packaging — ambiguous ingredients${
      ambiguousTerms.length > 0 ? ` (${ambiguousTerms.join(', ')})` : ''
    } may be animal- or plant-derived.`;
  }

  return {
    veganStatus,
    vegetarianStatus,
    nonVegetarianTerms,
    nonVeganOnlyTerms,
    ambiguousTerms,
    summary,
  };
}

const SEVERITY_RANK: Record<MatchSeverity, number> = {
  direct: 3,
  hidden_risk: 2,
  may_contain: 1,
};

function buildHighlightedSegments(text: string, spans: RawSpan[]): HighlightSegment[] {
  if (!text) return [];
  if (spans.length === 0) return [{ text, severity: null, triggerNames: [] }];

  const points = new Set<number>([0, text.length]);
  for (const span of spans) {
    points.add(span.start);
    points.add(span.end);
  }
  const sortedPoints = Array.from(points).sort((a, b) => a - b);

  const segments: HighlightSegment[] = [];
  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const segStart = sortedPoints[i];
    const segEnd = sortedPoints[i + 1];
    if (segStart === segEnd) continue;

    const covering = spans.filter((s) => s.start <= segStart && s.end >= segEnd);
    let bestSeverity: MatchSeverity | null = null;
    const triggerNames = new Set<string>();

    for (const s of covering) {
      triggerNames.add(s.triggerName);
      if (!bestSeverity || SEVERITY_RANK[s.severity] > SEVERITY_RANK[bestSeverity]) {
        bestSeverity = s.severity;
      }
    }

    const piece = text.slice(segStart, segEnd);
    const prev = segments[segments.length - 1];
    if (
      prev &&
      prev.severity === bestSeverity &&
      prev.triggerNames.join('|') === Array.from(triggerNames).join('|')
    ) {
      prev.text += piece;
    } else {
      segments.push({
        text: piece,
        severity: bestSeverity,
        triggerNames: Array.from(triggerNames),
      });
    }
  }

  return segments;
}

export function analyzeProduct(product: ProductData, profile: UserProfile): AnalysisResult {
  const activeTriggers = profile.triggers.filter((t) => t.enabled);
  const cleanedText = cleanIngredientsDisplay(product.ingredientsText || '');
  const hasIngredients = cleanedText.length > 0;
  const mayContainBoundary = findMayContainStartIndex(cleanedText);
  const productType = classifyProductType(product);
  const dietarySuitability = analyzeDietarySuitability(product);

  const allSpans: RawSpan[] = [];
  const matchesMap = new Map<string, TriggerMatch>();

  const recordMatch = (
    meta: { id: string; name: string; kind: TriggerKind | 'dietary' },
    severity: MatchSeverity,
    term: string,
    source: TriggerMatch['source'],
    note?: string
  ) => {
    const key = `${meta.id}:${severity}:${source}`;
    const existing = matchesMap.get(key);
    if (existing) {
      if (!existing.matchedTerms.some((t) => t.toLowerCase() === term.toLowerCase())) {
        existing.matchedTerms.push(term);
      }
    } else {
      matchesMap.set(key, {
        triggerId: meta.id,
        triggerName: meta.name,
        triggerKind: meta.kind,
        severity,
        matchedTerms: [term],
        source,
        note,
      });
    }
  };

  for (const trigger of activeTriggers) {
    const exclusions = trigger.exclusions || [];
    const meta = { id: trigger.id, name: trigger.name, kind: trigger.kind };

    const directSpans = findKeywordMatches(
      cleanedText,
      trigger.directKeywords,
      exclusions,
      'direct',
      meta,
      mayContainBoundary
    );

    for (const span of directSpans) {
      if (span.severity === 'may_contain' && !profile.flagMayContain) {
        continue;
      }
      allSpans.push(span);
      recordMatch(
        meta,
        span.severity,
        span.term,
        span.severity === 'may_contain' ? 'traces' : 'ingredients'
      );
    }

    if (profile.flagHiddenRisks && trigger.hiddenRiskKeywords.length > 0) {
      const hiddenSpans = findKeywordMatches(
        cleanedText,
        trigger.hiddenRiskKeywords,
        exclusions,
        'hidden_risk',
        meta,
        mayContainBoundary
      );
      for (const span of hiddenSpans) {
        if (mayContainBoundary !== -1 && span.start >= mayContainBoundary) continue;
        allSpans.push(span);
        recordMatch(
          meta,
          'hidden_risk',
          span.term,
          'ingredients',
          trigger.id === 'cinnamon'
            ? 'UK law allows spice blends under 2% to be listed simply as "Spices" or "Mixed Spice".'
            : 'Ambiguous ingredient term that can hide this trigger.'
        );
      }
    }

    for (const tag of product.allergensTags) {
      if (trigger.offTags.includes(tag)) {
        const readableTag = tag.replace(/^en:/, '').replace(/-/g, ' ');
        recordMatch(meta, 'direct', readableTag, 'allergen_tag', 'Declared in product allergen metadata.');
      }
    }

    if (profile.flagMayContain) {
      const traceText = cleanIngredientsDisplay(product.tracesText || '');
      const traceSpans = findKeywordMatches(
        traceText,
        trigger.directKeywords,
        exclusions,
        'may_contain',
        meta,
        -1
      );
      for (const span of traceSpans) {
        recordMatch(meta, 'may_contain', span.term, 'traces', 'Listed under "May contain" / trace warnings.');
      }

      for (const tag of product.tracesTags) {
        if (trigger.offTags.includes(tag)) {
          const readableTag = tag.replace(/^en:/, '').replace(/-/g, ' ');
          recordMatch(meta, 'may_contain', readableTag, 'traces', 'Listed in product trace metadata.');
        }
      }
    }
  }

  // Integrate Vegetarian / Vegan profile preference into active flagging
  if (profile.dietaryPreference === 'vegetarian' || profile.dietaryPreference === 'vegan') {
    const directTextSlice =
      mayContainBoundary !== -1 ? cleanedText.slice(0, mayContainBoundary) : cleanedText;

    const nonVegSpans = findKeywordMatches(
      directTextSlice,
      NON_VEGETARIAN_KEYWORDS,
      NON_VEGETARIAN_EXCLUSIONS,
      'direct',
      { id: 'diet-vegetarian', name: 'Not Vegetarian', kind: 'dietary' },
      -1
    );
    for (const span of nonVegSpans) {
      allSpans.push(span);
      recordMatch(
        { id: 'diet-vegetarian', name: 'Not Vegetarian', kind: 'dietary' },
        'direct',
        span.term,
        'dietary_analysis',
        'Contains animal-derived ingredient incompatible with a vegetarian diet.'
      );
    }

    if (nonVegSpans.length === 0 && dietarySuitability.vegetarianStatus === 'non_vegetarian') {
      recordMatch(
        { id: 'diet-vegetarian', name: 'Not Vegetarian', kind: 'dietary' },
        'direct',
        'non-vegetarian classification',
        'dietary_analysis',
        dietarySuitability.summary
      );
    }
  }

  if (profile.dietaryPreference === 'vegan') {
    const directTextSlice =
      mayContainBoundary !== -1 ? cleanedText.slice(0, mayContainBoundary) : cleanedText;

    const nonVeganSpans = findKeywordMatches(
      directTextSlice,
      NON_VEGAN_ANIMAL_KEYWORDS,
      NON_VEGAN_EXCLUSIONS,
      'direct',
      { id: 'diet-vegan', name: 'Not Vegan', kind: 'dietary' },
      -1
    );
    for (const span of nonVeganSpans) {
      allSpans.push(span);
      recordMatch(
        { id: 'diet-vegan', name: 'Not Vegan', kind: 'dietary' },
        'direct',
        span.term,
        'dietary_analysis',
        'Contains dairy, egg, honey, or animal derivative incompatible with a vegan diet.'
      );
    }

    if (nonVeganSpans.length === 0 && dietarySuitability.veganStatus === 'non_vegan') {
      recordMatch(
        { id: 'diet-vegan', name: 'Not Vegan', kind: 'dietary' },
        'direct',
        'non-vegan classification',
        'dietary_analysis',
        dietarySuitability.summary
      );
    }

    if (profile.flagHiddenRisks && dietarySuitability.ambiguousTerms.length > 0) {
      const ambSpans = findKeywordMatches(
        directTextSlice,
        DIETARY_AMBIGUOUS_KEYWORDS,
        [],
        'hidden_risk',
        { id: 'diet-ambiguous', name: 'Vegan Origin Check', kind: 'dietary' },
        -1
      );
      for (const span of ambSpans) {
        allSpans.push(span);
        recordMatch(
          { id: 'diet-ambiguous', name: 'Vegan Origin Check', kind: 'dietary' },
          'hidden_risk',
          span.term,
          'dietary_analysis',
          'Ingredient may be plant- or animal-derived; check for a Vegan label on pack.'
        );
      }
    }
  }

  const matches = Array.from(matchesMap.values()).sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]
  );

  let verdict: ScanVerdict = 'safe';
  if (matches.some((m) => m.severity === 'direct')) {
    verdict = 'avoid';
  } else if (matches.some((m) => m.severity === 'hidden_risk')) {
    verdict = 'hidden_risk';
  } else if (matches.some((m) => m.severity === 'may_contain')) {
    verdict = 'may_contain';
  } else if (!hasIngredients) {
    verdict = 'unknown';
  } else {
    verdict = 'safe';
  }

  return {
    verdict,
    cleanedIngredientsText: cleanedText,
    matches,
    segments: buildHighlightedSegments(cleanedText, allSpans),
    hasIngredients,
    profileName: profile.name,
    activeTriggerCount: activeTriggers.length,
    productType,
    dietarySuitability,
  };
}

export function analyzeIngredientText(rawText: string, profile: UserProfile): AnalysisResult {
  const syntheticProduct: ProductData = {
    barcode: 'MANUAL-TEXT',
    name: 'Pasted Ingredient List',
    brand: '',
    quantity: '',
    imageUrl: null,
    thumbnailUrl: null,
    ingredientsText: rawText,
    allergensText: '',
    allergensTags: [],
    tracesText: '',
    tracesTags: [],
    ingredientsAnalysisTags: [],
    labelsTags: [],
    categories: '',
    categoriesTags: [],
    stores: '',
    isUkListed: true,
    openFoodFactsUrl: 'https://uk.openfoodfacts.org',
  };

  return analyzeProduct(syntheticProduct, profile);
}
