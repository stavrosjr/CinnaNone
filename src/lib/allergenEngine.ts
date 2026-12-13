import type {
  AllergenTrigger,
  AnalysisResult,
  DietaryReasonItem,
  DietarySuitability,
  HighlightSegment,
  MatchSeverity,
  OpenFactsDatabase,
  ProductData,
  ProductType,
  ScanVerdict,
  TriggerKind,
  TriggerMatch,
  UserProfile,
  VeganStatus,
  VegetarianStatus,
} from '../types/allergen';

export const NON_FOOD_PRODUCT_TYPES: ProductType[] = [
  'Toiletries & Skincare',
  'Oral Care & Lip Balm',
  'Medicines & Supplements',
];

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
  'Toiletries & Skincare',
  'Oral Care & Lip Balm',
  'Medicines & Supplements',
  'Other',
];

export const FOOD_PRODUCT_TYPES: ProductType[] = PRODUCT_TYPES.filter(
  (t) => !NON_FOOD_PRODUCT_TYPES.includes(t)
);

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
      'Flags cinnamon, cassia, and spice blends (mixed spice, five spice, chai, "spices").',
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
      'cinnamyl',
      'cinnamyl alcohol',
      'benzyl cinnamate',
      'methyl cinnamate',
      'cinnamomum cassia leaf oil',
      'cinnamomum zeylanicum bark oil',
      'cinnamomum camphora',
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
      'chai latte',
      'garam masala',
      'ras el hanout',
      'baharat',
      'berbere',
      'advieh',
      'quatre epices',
      'jamaican jerk',
      'jerk seasoning',
      'speculoos',
      'speculaas',
      'biscoff',
      'lotus biscoff',
      'lebkuchen',
      'pfeffernusse',
      'stollen',
      'hot cross bun',
      'hot cross buns',
      'spiced bun',
      'spiced buns',
      'mince pie',
      'mince pies',
      'mincemeat',
      'fruit mincemeat',
      'gingerbread',
      'gingerbread spice',
      'snickerdoodle',
      'churros',
      'apple strudel',
      'carrot cake',
      'pumpkin pie',
      'cinnamon roll',
      'cinnamon swirl',
      'spiced apple',
      'spiced fruit',
      'mulled spice',
      'mulled wine',
      'mulled cider',
      'spiced rum',
      'spices',
      'ground spices',
      'spice blend',
      'spice extract',
      'spice extracts',
      'spice oil',
      'spice oils',
      'cinnamon flavouring',
      'natural cinnamon flavouring',
      'spice flavouring',
      'spice flavourings',
      'natural spice flavouring',
      'natural spice flavourings',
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
      'Flags wheat, barley, rye, spelt, semolina, malt, couscous, non-gluten-free oats, and cosmetic INCI wheat/oat extracts.',
    directKeywords: [
      'gluten',
      'wheat',
      'wheat flour',
      'wholemeal wheat',
      'triticum vulgare',
      'triticum vulgare germ oil',
      'wheat germ oil',
      'hydrolyzed wheat protein',
      'hydrolysed wheat protein',
      'barley',
      'hordeum vulgare',
      'barley malt',
      'malt extract',
      'malted barley',
      'rye',
      'secale cereale',
      'spelt',
      'triticum spelta',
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
      'rusk',
      'breadcrumbs',
      'seitan',
      'orzo',
    ],
    hiddenRiskKeywords: [
      'oats',
      'oat',
      'oatmeal',
      'oat flour',
      'avena sativa',
      'avena sativa kernel flour',
      'avena sativa kernel oil',
      'yeast extract',
    ],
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
      'lac',
      'lactis proteinum',
      'lactis lipida',
      'caprae lac',
      'asinae lac',
      'colostrum',
      'hydrolyzed milk protein',
      'hydrolysed milk protein',
      'whey protein',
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
      'lactic acid',
      'sodium lactate',
      'calcium lactate',
      'potassium lactate',
      'lactate',
    ],
  },
  {
    id: 'tree_nuts',
    name: 'Tree Nuts',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description:
      'Flags almonds, hazelnuts, walnuts, cashews, pecans, pistachios, Brazil nuts, macadamia, pine nuts, marzipan, praline, and INCI nut oils.',
    directKeywords: [
      'almond',
      'almonds',
      'prunus amygdalus dulcis',
      'prunus amygdalus dulcis oil',
      'sweet almond oil',
      'hazelnut',
      'hazelnuts',
      'corylus avellana',
      'walnut',
      'walnuts',
      'juglans regia',
      'cashew',
      'cashews',
      'anacardium occidentale',
      'pecan',
      'pecans',
      'brazil nut',
      'brazil nuts',
      'bertholletia excelsa',
      'pistachio',
      'pistachios',
      'pistacia vera',
      'macadamia',
      'macadamia integrifolia',
      'macadamia ternifolia',
      'queensland nut',
      'pine nut',
      'pine nuts',
      'chestnut',
      'chestnuts',
      'argania spinosa',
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
      'cocos nucifera',
      'butternut',
      'water chestnut',
      'chestnut mushroom',
      'donut',
      'doughnut',
      'shea nut',
      'shea butter',
      'butyrospermum parkii',
      'peanut',
      'peanuts',
    ],
  },
  {
    id: 'peanuts',
    name: 'Peanuts',
    defaultKind: 'allergy',
    defaultEnabled: false,
    description: 'Flags peanuts, groundnuts, monkey nuts, and arachis oil (Arachis Hypogaea).',
    directKeywords: [
      'peanut',
      'peanuts',
      'groundnut',
      'groundnuts',
      'monkey nut',
      'monkey nuts',
      'arachis',
      'arachis oil',
      'arachis hypogaea',
      'arachis hypogaea oil',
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
    description: 'Flags whole egg, egg white, egg yolk, albumin, lysozyme, ovum, and lecithin/proteins from egg.',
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
      'ovum',
      'ovum oil',
      'egg oil',
      'egg lecithin',
      'hydrolyzed egg protein',
      'hydrolysed egg protein',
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
    description: 'Flags soya beans, soya lecithin, tofu, tempeh, edamame, miso, and INCI Glycine Soja derivatives.',
    directKeywords: [
      'soya',
      'soy',
      'soybean',
      'soybeans',
      'soya bean',
      'soya beans',
      'soybean oil',
      'glycine soja',
      'glycine soja oil',
      'glycine max',
      'soya lecithin',
      'soy lecithin',
      'soya flour',
      'soy flour',
      'soya protein',
      'soy protein',
      'hydrolyzed soy protein',
      'hydrolysed soy protein',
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
    description: 'Flags sesame seeds, sesame oil (Sesamum Indicum), tahini, and halva.',
    directKeywords: [
      'sesame',
      'sesame seed',
      'sesame seeds',
      'sesame oil',
      'sesamum indicum',
      'sesamum indicum seed oil',
      'tahini',
      'halva',
      'gomashio',
    ],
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
      'sodium sulfite',
      'sodium sulphite',
      'sodium metabisulfite',
      'sodium metabisulphite',
      'potassium metabisulfite',
      'potassium metabisulphite',
      'sodium bisulfite',
      'ammonium bisulfite',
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
    hiddenRiskKeywords: ['spices', 'vegetable extract', 'garlic flavouring', 'onion flavouring'],
    offTags: [],
    exclusions: ['garlic free', 'onion free'],
  },
  {
    id: 'fragrance_allergens',
    name: 'Fragrance & Essential Oils',
    defaultKind: 'intolerance',
    defaultEnabled: false,
    description:
      'Flags parfum/fragrance and EU-declarable INCI fragrance allergens in skincare, toiletries, and lip balms.',
    directKeywords: [
      'parfum',
      'fragrance',
      'aroma',
      'linalool',
      'limonene',
      'citronellol',
      'geraniol',
      'eugenol',
      'isoeugenol',
      'citral',
      'coumarin',
      'farnesol',
      'benzyl alcohol',
      'benzyl benzoate',
      'benzyl salicylate',
      'benzyl cinnamate',
      'cinnamal',
      'cinnamyl alcohol',
      'hexyl cinnamal',
      'amyl cinnamal',
      'hydroxycitronellal',
      'alpha-isomethyl ionone',
      'evernia prunastri',
      'oakmoss',
      'balsam of peru',
      'myroxylon pereirae',
    ],
    hiddenRiskKeywords: ['essential oil', 'essential oils', 'botanical extract'],
    offTags: [],
    exclusions: ['fragrance free', 'fragrance-free', 'unscented', 'parfum free', 'parfum-free'],
  },
  {
    id: 'cosmetic_sensitizers',
    name: 'Cosmetic & Oral Sensitizers',
    defaultKind: 'intolerance',
    defaultEnabled: false,
    description:
      'Flags SLS/SLES, cocamidopropyl betaine, MI/MCI preservatives, parabens, lanolin, menthol, and rosin in toiletries & oral care.',
    directKeywords: [
      'sodium lauryl sulfate',
      'sodium lauryl sulphate',
      'sls',
      'sodium laureth sulfate',
      'sodium laureth sulphate',
      'sles',
      'cocamidopropyl betaine',
      'methylisothiazolinone',
      'methylchloroisothiazolinone',
      'methylparaben',
      'propylparaben',
      'butylparaben',
      'ethylparaben',
      'lanolin',
      'adeps lanae',
      'menthol',
      'peppermint oil',
      'mentha piperita',
      'colophonium',
      'rosin',
      'propylene glycol',
      'triclosan',
    ],
    hiddenRiskKeywords: ['parabens', 'sulfates', 'sulphates'],
    offTags: [],
    exclusions: ['sls free', 'sls-free', 'paraben free', 'paraben-free', 'lanolin free', 'lanolin-free'],
  },
];

const NON_VEGETARIAN_KEYWORDS = [
  'gelatine',
  'gelatin',
  'marshmallow',
  'marshmallows',
  'mini marshmallow',
  'mini marshmallows',
  'beef',
  'pork',
  'chicken',
  'turkey',
  'lamb',
  'mutton',
  'veal',
  'venison',
  'duck',
  'goose',
  'bacon',
  'gammon',
  'ham',
  'prosciutto',
  'pancetta',
  'chorizo',
  'salami',
  'pepperoni',
  'lard',
  'suet',
  'tallow',
  'dripping',
  'duck fat',
  'goose fat',
  'beef fat',
  'pork fat',
  'chicken fat',
  'lamb fat',
  'cochineal',
  'carmine',
  'e120',
  'isinglass',
  'animal rennet',
  'rennet',
  'anchovy',
  'anchovies',
  'anchovy paste',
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
  'mussel',
  'mussels',
  'clam',
  'clams',
  'squid',
  'calamari',
  'octopus',
  'oyster',
  'oysters',
  'shellfish',
  'oyster sauce',
  'fish sauce',
  'worcestershire sauce',
  'pepsin',
  'bone char',
  'tallowate',
  'sodium tallowate',
  'keratin',
  'hydrolyzed keratin',
  'hydrolysed keratin',
  'silk',
  'sericin',
  'fibroin',
  'collagen',
  'hydrolyzed collagen',
  'hydrolysed collagen',
  'elastin',
  'squalene',
  'guanine',
  'snail secretion',
  'mucin',
  'emu oil',
];

const NON_VEGETARIAN_EXCLUSIONS = [
  'vegetarian rennet',
  'microbial rennet',
  'non-animal rennet',
  'vegan worcestershire',
  'vegetarian worcestershire',
  'vegetarian gelatine',
  'vegetarian gelatin',
  'vegan gelatine',
  'vegan gelatin',
  'vegan marshmallow',
  'vegan marshmallows',
  'vegan mini marshmallow',
  'vegan mini marshmallows',
  'vegetarian marshmallow',
  'vegetarian marshmallows',
  'vegetarian mini marshmallow',
  'vegetarian mini marshmallows',
  'veggie marshmallow',
  'veggie marshmallows',
  'veggie mini marshmallow',
  'veggie mini marshmallows',
  'plant-based marshmallow',
  'plant-based marshmallows',
  'plant-based mini marshmallow',
  'plant-based mini marshmallows',
  'gelatine-free marshmallow',
  'gelatine-free marshmallows',
  'gelatine-free mini marshmallow',
  'gelatine-free mini marshmallows',
  'gelatin-free marshmallow',
  'gelatin-free marshmallows',
  'gelatin-free mini marshmallow',
  'gelatin-free mini marshmallows',
  'gelatine free marshmallow',
  'gelatine free marshmallows',
  'gelatin free marshmallow',
  'gelatin free marshmallows',
  'marshmallow root',
  'vegan bacon',
  'vegetarian bacon',
  'meat-free bacon',
  'vegan mince',
  'vegetarian mince',
  'meat-free mince',
  'vegan chicken',
  'vegetarian chicken',
  'meat-free chicken',
  'vegan sausage',
  'vegan sausages',
  'vegetarian sausage',
  'vegetarian sausages',
  'meat-free sausage',
  'meat-free sausages',
  'vegan chorizo',
  'vegetarian chorizo',
  'vegan pepperoni',
  'vegetarian pepperoni',
  'vegan salami',
  'vegetarian salami',
  'vegan ham',
  'vegetarian ham',
  'vegan duck',
  'vegetarian duck',
  'vegetarian suet',
  'vegetable suet',
  'vegetarian oyster sauce',
  'vegan oyster sauce',
  'mushroom oyster sauce',
  'vegan fish sauce',
  'agar',
  'beef tomato',
  'beefsteak tomato',
  'corn silk',
  'vegan collagen',
  'plant collagen',
  'vegan keratin',
  'plant keratin',
  'olive squalane',
  'squalane',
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
  'cera alba',
  'cera flava',
  'mel',
  'lac',
  'lactis proteinum',
  'lactis lipida',
  'caprae lac',
  'colostrum',
  'royal jelly',
  'propolis',
  'e901',
  'shellac',
  'e904',
  'lanolin',
  'adeps lanae',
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
  'vegan meringue',
  'vegan marshmallow',
  'vegan marshmallows',
  'vegan mini marshmallow',
  'vegan mini marshmallows',
  'plant-based marshmallow',
  'plant-based marshmallows',
  'plant-based mini marshmallow',
  'plant-based mini marshmallows',
  'gelatine-free marshmallow',
  'gelatine-free marshmallows',
  'gelatine-free mini marshmallow',
  'gelatine-free mini marshmallows',
  'gelatin-free marshmallow',
  'gelatin-free marshmallows',
  'gelatin-free mini marshmallow',
  'gelatin-free mini marshmallows',
  'marshmallow root',
  'cocoa butter',
  'shea butter',
  'butyrospermum parkii butter',
  'mango butter',
  'murumuru butter',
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
  'candelilla wax',
  'candelilla cera',
  'carnauba wax',
  'copernicia cerifera cera',
  'rice bran wax',
  'sunflower wax',
  'lactic acid',
  'sodium lactate',
  'calcium lactate',
  'potassium lactate',
];

const DIETARY_AMBIGUOUS_KEYWORDS = [
  'e471',
  'mono- and diglycerides',
  'mono and diglycerides',
  'glycerides',
  'vitamin d3',
];

interface CulinaryDietaryRule {
  keywords: string[];
  exclusions: string[];
  scope: 'vegetarian' | 'vegan' | 'both';
  reason: string;
}

const CULINARY_DEFINITE_NON_VEG_RULES: CulinaryDietaryRule[] = [
  {
    keywords: ['marshmallow', 'marshmallows', 'mini marshmallow', 'mini marshmallows'],
    exclusions: [
      'vegan marshmallow',
      'vegan marshmallows',
      'vegan mini marshmallow',
      'vegan mini marshmallows',
      'vegetarian marshmallow',
      'vegetarian marshmallows',
      'vegetarian mini marshmallow',
      'vegetarian mini marshmallows',
      'veggie marshmallow',
      'veggie marshmallows',
      'plant-based marshmallow',
      'plant-based marshmallows',
      'gelatine-free marshmallow',
      'gelatine-free marshmallows',
      'gelatin-free marshmallow',
      'gelatin-free marshmallows',
      'marshmallow root',
    ],
    scope: 'vegetarian',
    reason: 'Standard marshmallows typically contain pork or beef gelatine unless labelled vegetarian.',
  },
  {
    keywords: [
      'jelly',
      'jelly cubes',
      'strawberry jelly',
      'raspberry jelly',
      'orange jelly',
      'lime jelly',
      'blackcurrant jelly',
      'gelatine dessert',
    ],
    exclusions: [
      'vegan jelly',
      'vegetarian jelly',
      'agar jelly',
      'pectin jelly',
      'mint jelly',
      'redcurrant jelly',
      'red currant jelly',
      'cranberry jelly',
      'apple jelly',
      'crab apple jelly',
      'quince jelly',
      'royal jelly',
      'jelly bean',
      'jelly beans',
      'petroleum jelly',
    ],
    scope: 'vegetarian',
    reason: 'Packet or dessert jelly normally contains animal gelatine unless labelled vegetarian.',
  },
  {
    keywords: ['gummy bears', 'gummy sweets', 'gummies', 'wine gums', 'jelly babies', 'haribo', 'fruit pastilles'],
    exclusions: ['vegan gummy', 'vegetarian gummy', 'vegan gummies', 'vegetarian gummies', 'vegan wine gums'],
    scope: 'vegetarian',
    reason: 'Standard gummy sweets normally contain pork or beef gelatine.',
  },
  {
    keywords: ['prawn crackers'],
    exclusions: ['vegan prawn crackers', 'vegetarian prawn crackers'],
    scope: 'vegetarian',
    reason: 'Prawn crackers contain shrimp/prawn seafood.',
  },
  {
    keywords: ['caesar dressing', 'caesar salad dressing'],
    exclusions: ['vegan caesar', 'vegetarian caesar'],
    scope: 'vegetarian',
    reason: 'Traditional Caesar dressing contains anchovies (fish), egg, and Parmesan.',
  },
  {
    keywords: ['worcestershire sauce', 'worcester sauce'],
    exclusions: ['vegan worcestershire', 'vegetarian worcestershire'],
    scope: 'vegetarian',
    reason: 'Traditional Worcestershire sauce contains anchovies (fish).',
  },
  {
    keywords: ['oyster sauce', 'fish sauce', 'shrimp paste', 'belacan', 'nam pla'],
    exclusions: ['vegetarian oyster sauce', 'vegan oyster sauce', 'mushroom oyster sauce', 'vegan fish sauce'],
    scope: 'vegetarian',
    reason: 'Made with fish or shellfish extract.',
  },
  {
    keywords: ['suet', 'lard', 'tallow', 'dripping', 'duck fat', 'goose fat', 'beef fat', 'pork fat', 'isinglass', 'cochineal', 'carmine', 'e120', 'gelatine', 'gelatin'],
    exclusions: ['vegetarian suet', 'vegetable suet', 'vegetarian gelatine', 'vegetarian gelatin', 'vegan gelatine', 'vegan gelatin'],
    scope: 'vegetarian',
    reason: 'Animal-derived fat, gelatine, fining agent, or colouring.',
  },
];

const CULINARY_DEFINITE_NON_VEGAN_RULES: CulinaryDietaryRule[] = [
  {
    keywords: ['hollandaise', 'bearnaise', 'béarnaise', 'aioli', 'mayonnaise', 'lemon curd', 'lime curd', 'custard', 'meringue', 'marshmallow fluff', 'egg noodles'],
    exclusions: ['vegan mayonnaise', 'vegan mayo', 'vegan meringue', 'vegan custard', 'egg-free', 'egg free', 'dairy-free', 'dairy free'],
    scope: 'vegan',
    reason: 'Traditionally made with egg or dairy butter/cream.',
  },
  {
    keywords: ['milk chocolate', 'white chocolate', 'brioche', 'croissant', 'croissants', 'paneer', 'ghee', 'halloumi', 'feta', 'ricotta', 'mascarpone', 'brie', 'camembert', 'mozzarella', 'honey', 'royal jelly'],
    exclusions: ['vegan milk chocolate', 'vegan white chocolate', 'vegan brioche', 'vegan croissant', 'dairy-free', 'dairy free', 'vegan feta', 'vegan halloumi', 'vegan mozzarella'],
    scope: 'vegan',
    reason: 'Contains dairy or bee-derived ingredients (not vegan).',
  },
];

const CULINARY_AMBIGUOUS_RULES: CulinaryDietaryRule[] = [
  {
    keywords: ['pesto', 'basil pesto', 'green pesto', 'red pesto'],
    exclusions: ['vegan pesto', 'vegetarian pesto', 'dairy-free pesto'],
    scope: 'both',
    reason: 'Pesto often contains Parmesan/Pecorino made with animal rennet unless labelled vegetarian.',
  },
  {
    keywords: ['parmesan', 'parmigiano', 'parmigiano reggiano', 'grana padano', 'pecorino', 'pecorino romano'],
    exclusions: ['vegan parmesan', 'vegetarian parmesan', 'dairy-free parmesan'],
    scope: 'vegetarian',
    reason: 'Traditional aged Italian hard cheeses use animal calf rennet unless labelled vegetarian.',
  },
  {
    keywords: ['cheese', 'cheddar', 'red leicester', 'double gloucester', 'stilton', 'gorgonzola', 'gruyere', 'gruyère', 'emmental', 'manchego'],
    exclusions: [
      'vegan cheese',
      'vegetarian cheese',
      'vegan cheddar',
      'vegetarian cheddar',
      'dairy-free cheese',
      'plant-based cheese',
      'cream cheese',
      'cottage cheese',
      'parmesan',
      'parmigiano',
    ],
    scope: 'vegetarian',
    reason: 'Check pack for vegetarian/microbial rennet, as some traditional cheeses use animal rennet.',
  },
  {
    keywords: ['curry paste', 'thai curry paste', 'red curry paste', 'green curry paste', 'yellow curry paste', 'massaman paste', 'laksa paste', 'pad thai sauce'],
    exclusions: ['vegan curry paste', 'vegetarian curry paste'],
    scope: 'both',
    reason: 'Many curry pastes contain shrimp paste or fish sauce depending on the brand.',
  },
  {
    keywords: ['puff pastry', 'shortcrust pastry', 'filo pastry', 'phyllo pastry', 'pastry'],
    exclusions: ['vegan pastry', 'vegan puff pastry', 'vegan shortcrust pastry', 'dairy-free pastry', 'vegetarian pastry'],
    scope: 'both',
    reason: 'Some commercial or homemade pastries use butter, lard, suet, or egg glaze.',
  },
  {
    keywords: ['stock cube', 'stock cubes', 'stock pot', 'stock pots', 'bouillon', 'gravy', 'gravy granules'],
    exclusions: ['vegetable stock', 'veg stock', 'vegetable bouillon', 'veg bouillon', 'vegan gravy', 'vegetarian gravy', 'mushroom stock'],
    scope: 'both',
    reason: 'May contain meat extract or dairy unless specifically vegetable-based.',
  },
  {
    keywords: ['wine', 'red wine', 'white wine', 'rosé wine', 'rose wine', 'prosecco', 'champagne', 'beer', 'lager', 'ale', 'stout', 'cider'],
    exclusions: ['vegan wine', 'vegan beer', 'vegan cider', 'rice wine', 'shaoxing wine', 'mirin', 'non-alcoholic wine'],
    scope: 'both',
    reason: 'Some wines, beers, and ciders are fined with fish isinglass, gelatine, egg white, or casein.',
  },
  {
    keywords: ['miso', 'miso paste', 'miso soup'],
    exclusions: ['vegan miso', 'vegetarian miso'],
    scope: 'vegetarian',
    reason: 'Some miso pastes or soup bases contain dashi (fish/bonito stock).',
  },
  {
    keywords: ['kimchi'],
    exclusions: ['vegan kimchi', 'vegetarian kimchi'],
    scope: 'both',
    reason: 'Traditional kimchi often contains fish sauce or salted shrimp unless labelled vegan/vegetarian.',
  },
  {
    keywords: ['refried beans'],
    exclusions: ['vegan refried beans', 'vegetarian refried beans', 'fat-free refried beans'],
    scope: 'both',
    reason: 'Traditional refried beans can be cooked with pork lard depending on the brand.',
  },
  {
    keywords: ['dark chocolate', 'plain chocolate', 'chocolate chips', 'chocolate chunks'],
    exclusions: ['vegan chocolate', 'vegan dark chocolate', 'vegan chocolate chips', 'dairy-free chocolate', 'dairy-free dark chocolate'],
    scope: 'vegan',
    reason: 'Dark chocolate and chocolate chips can contain milk fat or butteroil depending on the brand.',
  },
  {
    keywords: ['fresh pasta', 'tagliatelle', 'fettuccine', 'pappardelle', 'ravioli', 'tortellini', 'gnocchi'],
    exclusions: ['vegan pasta', 'egg-free pasta', 'vegan gnocchi', 'vegan ravioli', 'vegan tortellini'],
    scope: 'vegan',
    reason: 'Fresh or filled pasta often contains egg or dairy cheese.',
  },
  {
    keywords: ['hoisin sauce', 'teriyaki sauce', 'bbq sauce', 'barbecue sauce', 'brown sauce', 'steak sauce'],
    exclusions: ['vegan bbq sauce', 'vegan hoisin'],
    scope: 'both',
    reason: 'Some bottled sauces contain anchovies, Worcestershire sauce, or honey.',
  },
  {
    keywords: ['e471', 'mono- and diglycerides', 'mono and diglycerides', 'glycerides', 'vitamin d3', 'natural flavouring', 'flavourings'],
    exclusions: [],
    scope: 'both',
    reason: 'Can be derived from either plant or animal sources depending on the manufacturer.',
  },
];

export interface AnalyzeDietaryOptions {
  includeCulinaryAmbiguity?: boolean;
}

const ORAL_CARE_PATTERN =
  /\b(toothpaste|tooth\s?paste|mouthwash|mouth\s?wash|lip\s?balm|lip\s?salve|lip\s?gloss|lip\s?butter|chapstick|dental\s?floss|oral\s?care|oral\s?rinse|oral\s?gel|dentifrice|teeth\s?whitening)\b/i;

const TOILETRIES_SKINCARE_PATTERN =
  /\b(shampoo|conditioner|body\s?wash|shower\s?gel|face\s?wash|cleanser|moisturis(?:er|ing)|moisturiz(?:er|ing)|body\s?lotion|body\s?butter|hand\s?cream|face\s?cream|sunscreen|sun\s?cream|sun\s?lotion|spf\s?\d+|deodorant|antiperspirant|toiletries|skincare|skin\s?care|cosmetics|soap\s?bar|liquid\s?soap|hand\s?soap|hand\s?wash|bath\s?bomb|bath\s?salts|facial\s?serum|hair\s?serum|serum|toner|mascara|foundation|concealer|blusher|eyeshadow|lipstick|perfume|eau\s?de\s?toilette|fragrance|aftershave|shaving\s?foam|shaving\s?gel|hair\s?dye|hair\s?gel|hair\s?spray|nail\s?polish|micellar)\b/i;

const MEDICINES_SUPPLEMENTS_PATTERN =
  /\b(paracetamol|ibuprofen|aspirin|antihistamine|cough\s?syrup|throat\s?lozenges|cold\s?and\s?flu|nasal\s?spray|multivitamin|multi-vitamin|vitamin\s+[a-z0-9]+|vitamins|dietary\s?supplements|food\s?supplements|supplements|probiotics?|omega-?3|cod\s?liver\s?oil|fish\s?oil\s?capsules|magnesium\s?(?:tablets|capsules|citrate|glycinate)|zinc\s?(?:tablets|capsules|lozenges)|iron\s?(?:tablets|capsules|syrup)|melatonin|lozenges|antacid|laxative|pain\s?relief|softgels|caplets|(?:vitamin|supplement|herbal|turmeric|collagen|biotin|calcium|electrolyte)\s*(?:tablets|capsules))\b/i;

export function classifyProductType(
  product: Pick<ProductData, 'categories' | 'categoriesTags' | 'name' | 'customProductType'> & {
    openFactsDatabase?: OpenFactsDatabase;
  }
): ProductType {
  if (product.customProductType && PRODUCT_TYPES.includes(product.customProductType)) {
    return product.customProductType;
  }

  const haystack = [
    product.categories || '',
    ...(product.categoriesTags || []),
    product.name || '',
  ]
    .join(' ')
    .toLowerCase();

  if (ORAL_CARE_PATTERN.test(haystack)) {
    return 'Oral Care & Lip Balm';
  }
  if (MEDICINES_SUPPLEMENTS_PATTERN.test(haystack)) {
    return 'Medicines & Supplements';
  }
  if (TOILETRIES_SKINCARE_PATTERN.test(haystack)) {
    return 'Toiletries & Skincare';
  }
  if (product.openFactsDatabase === 'openbeautyfacts') {
    return 'Toiletries & Skincare';
  }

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

export function isNonFoodProduct(
  product?: Partial<
    Pick<
      ProductData,
      'customProductType' | 'categories' | 'categoriesTags' | 'name' | 'openFactsDatabase' | 'isNonFood'
    >
  > | null
): boolean {
  if (!product) return false;
  if (product.customProductType) {
    return NON_FOOD_PRODUCT_TYPES.includes(product.customProductType);
  }
  if (product.isNonFood === true) return true;
  if (
    product.openFactsDatabase === 'openbeautyfacts' ||
    product.openFactsDatabase === 'openproductsfacts'
  ) {
    return true;
  }
  const detected = classifyProductType({
    categories: product.categories || '',
    categoriesTags: product.categoriesTags || [],
    name: product.name || '',
    customProductType: product.customProductType,
    openFactsDatabase: product.openFactsDatabase,
  });
  return NON_FOOD_PRODUCT_TYPES.includes(detected);
}

export function isNonFoodTermOrTitle(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (/\b(coffee|espresso|nespresso|tassimo|dolce\s?gusto)\b/i.test(clean)) {
    return false;
  }
  return (
    ORAL_CARE_PATTERN.test(clean) ||
    TOILETRIES_SKINCARE_PATTERN.test(clean) ||
    MEDICINES_SUPPLEMENTS_PATTERN.test(clean)
  );
}

export function resolveOpenFactsDatabase(
  product?: Partial<
    Pick<
      ProductData,
      'customProductType' | 'categories' | 'categoriesTags' | 'name' | 'openFactsDatabase' | 'isNonFood'
    >
  > | null
): OpenFactsDatabase {
  if (
    product?.openFactsDatabase === 'openbeautyfacts' ||
    product?.openFactsDatabase === 'openproductsfacts'
  ) {
    return product.openFactsDatabase;
  }
  const type = classifyProductType({
    categories: product?.categories || '',
    categoriesTags: product?.categoriesTags || [],
    name: product?.name || '',
    customProductType: product?.customProductType,
    openFactsDatabase: product?.openFactsDatabase,
  });
  if (type === 'Toiletries & Skincare' || type === 'Oral Care & Lip Balm') {
    return 'openbeautyfacts';
  }
  if (type === 'Medicines & Supplements') {
    return 'openproductsfacts';
  }
  return 'openfoodfacts';
}

export function getOpenFactsDatabaseInfo(
  database: OpenFactsDatabase,
  barcode?: string
): { label: string; host: string; productUrl?: string } {
  const host =
    database === 'openbeautyfacts'
      ? 'world.openbeautyfacts.org'
      : database === 'openproductsfacts'
        ? 'world.openproductsfacts.org'
        : 'uk.openfoodfacts.org';
  const label =
    database === 'openbeautyfacts'
      ? 'Open Beauty Facts'
      : database === 'openproductsfacts'
        ? 'Open Products Facts'
        : 'Open Food Facts';
  const cleanBarcode = barcode ? barcode.trim() : '';
  return {
    label,
    host,
    productUrl: cleanBarcode
      ? `https://${host}/product/${encodeURIComponent(cleanBarcode)}`
      : undefined,
  };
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

interface CustomSynonymEntry {
  terms: string[];
  aliases: string[];
}

const CUSTOM_INGREDIENT_SYNONYMS: CustomSynonymEntry[] = [
  {
    terms: ['msg', 'monosodium glutamate', 'glutamate', 'e621'],
    aliases: [
      'monosodium glutamate',
      'e621',
      'msg',
      'glutamate',
      'glutamic acid',
      'hydrolysed vegetable protein',
      'hydrolyzed vegetable protein',
      'yeast extract',
      'autolysed yeast',
    ],
  },
  {
    terms: ['corn', 'maize', 'cornflour', 'cornstarch'],
    aliases: [
      'maize',
      'cornflour',
      'cornstarch',
      'corn starch',
      'modified maize starch',
      'corn syrup',
      'glucose-fructose syrup',
      'dextrose',
      'maltodextrin',
      'polenta',
      'cornmeal',
      'corn oil',
      'zea mays',
    ],
  },
  {
    terms: ['yeast'],
    aliases: [
      "baker's yeast",
      "brewer's yeast",
      'nutritional yeast',
      'yeast extract',
      'autolysed yeast',
      'hydrolysed yeast',
      'saccharomyces',
    ],
  },
  {
    terms: ['coconut'],
    aliases: [
      'coconut milk',
      'coconut cream',
      'creamed coconut',
      'desiccated coconut',
      'coconut oil',
      'coconut butter',
      'coconut water',
      'coconut flour',
      'copra',
    ],
  },
  {
    terms: ['coriander', 'cilantro'],
    aliases: [
      'cilantro',
      'coriander seed',
      'coriander seeds',
      'ground coriander',
      'coriander leaf',
      'dhania',
    ],
  },
  {
    terms: ['nutmeg', 'mace'],
    aliases: ['mace', 'ground nutmeg', 'myristica'],
  },
  {
    terms: ['chilli', 'chili', 'chillies', 'cayenne'],
    aliases: [
      'chili',
      'chilli',
      'chillies',
      'chilis',
      'chilli powder',
      'chili powder',
      'cayenne',
      'cayenne pepper',
      'jalapeno',
      'jalapeño',
      'habanero',
      'chipotle',
      'piri piri',
      'capsicum',
      'paprika',
    ],
  },
  {
    terms: ['paprika'],
    aliases: [
      'smoked paprika',
      'sweet paprika',
      'paprika extract',
      'e160c',
      'capsanthin',
      'capsorubin',
      'capsicum',
    ],
  },
  {
    terms: ['ginger'],
    aliases: ['ground ginger', 'stem ginger', 'ginger root', 'ginger puree', 'ginger extract', 'zingiber'],
  },
  {
    terms: ['turmeric', 'curcumin'],
    aliases: ['curcumin', 'e100', 'curcuma', 'haldi'],
  },
  {
    terms: ['cumin'],
    aliases: ['ground cumin', 'cumin seed', 'cumin seeds', 'jeera'],
  },
  {
    terms: ['cardamom', 'cardamon'],
    aliases: ['cardamon', 'green cardamom', 'black cardamom', 'elaichi'],
  },
  {
    terms: ['clove', 'cloves'],
    aliases: ['cloves', 'ground cloves', 'clove oil', 'eugenol'],
  },
  {
    terms: ['pepper', 'black pepper', 'white pepper'],
    aliases: ['black pepper', 'white pepper', 'green peppercorn', 'peppercorn', 'peppercorns', 'piperine'],
  },
  {
    terms: ['tomato', 'tomatoes'],
    aliases: ['tomatoes', 'tomato puree', 'tomato purée', 'tomato paste', 'passata', 'sun dried tomato', 'lycopene', 'e160d'],
  },
  {
    terms: ['potato', 'potatoes'],
    aliases: ['potatoes', 'potato starch', 'modified potato starch', 'potato flour', 'potato flakes', 'dried potato'],
  },
  {
    terms: ['nightshade', 'nightshades'],
    aliases: [
      'potato',
      'potatoes',
      'tomato',
      'tomatoes',
      'aubergine',
      'eggplant',
      'bell pepper',
      'red pepper',
      'green pepper',
      'capsicum',
      'paprika',
      'chilli',
      'chili',
      'cayenne',
      'goji',
    ],
  },
  {
    terms: ['chickpea', 'chickpeas'],
    aliases: ['chickpeas', 'gram flour', 'besan', 'garbanzo', 'chana', 'hummus', 'houmous'],
  },
  {
    terms: ['pea', 'peas', 'pea protein'],
    aliases: ['peas', 'pea protein', 'pea flour', 'pea fibre', 'pea fiber', 'split peas', 'mushy peas', 'chickpea'],
  },
  {
    terms: ['lentil', 'lentils'],
    aliases: ['lentils', 'red lentils', 'green lentils', 'puy lentils', 'lentil flour'],
  },
  {
    terms: ['rice'],
    aliases: ['rice flour', 'ground rice', 'brown rice', 'basmati', 'rice starch', 'rice syrup', 'rice bran', 'puffed rice'],
  },
  {
    terms: ['oat', 'oats'],
    aliases: ['oats', 'oat', 'rolled oats', 'porridge oats', 'oatmeal', 'oat flour', 'oat milk', 'oat fibre', 'avena'],
  },
  {
    terms: ['strawberry', 'strawberries'],
    aliases: ['strawberries', 'strawberry puree', 'strawberry purée', 'strawberry juice', 'fragaria'],
  },
  {
    terms: ['kiwi', 'kiwifruit'],
    aliases: ['kiwifruit', 'kiwi fruit', 'actinidia'],
  },
  {
    terms: ['avocado'],
    aliases: ['avocados', 'avocado oil', 'guacamole', 'persea'],
  },
  {
    terms: ['banana', 'bananas'],
    aliases: ['bananas', 'banana puree', 'banana purée', 'plantain'],
  },
  {
    terms: ['apple', 'apples'],
    aliases: ['apples', 'apple puree', 'apple purée', 'apple juice', 'cider', 'cider vinegar', 'pectin', 'malic acid'],
  },
  {
    terms: ['citrus'],
    aliases: [
      'lemon',
      'lime',
      'orange',
      'grapefruit',
      'mandarin',
      'tangerine',
      'clementine',
      'satsuma',
      'bergamot',
      'citrus peel',
      'citrus fibre',
      'citric acid',
      'e330',
    ],
  },
  {
    terms: ['lemon'],
    aliases: ['lemons', 'lemon juice', 'lemon zest', 'lemon peel', 'lemon oil', 'citric acid', 'e330'],
  },
  {
    terms: ['orange'],
    aliases: ['oranges', 'orange juice', 'orange peel', 'orange zest', 'orange oil', 'mandarin', 'tangerine'],
  },
  {
    terms: ['cocoa', 'chocolate', 'cacao'],
    aliases: ['cacao', 'cocoa butter', 'cocoa mass', 'cocoa powder', 'cocoa solids', 'chocolate', 'theobromine'],
  },
  {
    terms: ['caffeine', 'coffee'],
    aliases: ['coffee', 'coffee extract', 'espresso', 'guarana', 'green tea extract', 'yerba mate', 'kola nut'],
  },
  {
    terms: ['alcohol', 'ethanol'],
    aliases: [
      'ethanol',
      'ethyl alcohol',
      'wine',
      'red wine',
      'white wine',
      'beer',
      'ale',
      'cider',
      'brandy',
      'rum',
      'whisky',
      'whiskey',
      'vodka',
      'gin',
      'sherry',
      'port',
      'mirin',
      'liqueur',
      'spirit',
    ],
  },
  {
    terms: ['honey'],
    aliases: ['manuka', 'blossom honey', 'clear honey', 'royal jelly', 'propolis', 'beeswax'],
  },
  {
    terms: ['gelatine', 'gelatin'],
    aliases: ['gelatin', 'gelatine', 'pork gelatine', 'beef gelatine', 'e441', 'collagen', 'isinglass'],
  },
  {
    terms: ['carrageenan', 'e407'],
    aliases: ['e407', 'e407a', 'irish moss', 'chondrus'],
  },
  {
    terms: ['aspartame', 'e951'],
    aliases: ['e951', 'acesulfame k', 'acesulfame', 'e950', 'phenylalanine', 'nutrasweet'],
  },
  {
    terms: ['sweetener', 'sweeteners', 'artificial sweetener'],
    aliases: [
      'aspartame',
      'e951',
      'acesulfame k',
      'e950',
      'sucralose',
      'e955',
      'saccharin',
      'e954',
      'stevia',
      'steviol glycosides',
      'e960',
      'sorbitol',
      'e420',
      'xylitol',
      'e967',
      'erythritol',
      'e968',
      'maltitol',
      'e965',
    ],
  },
  {
    terms: ['sorbitol', 'e420'],
    aliases: ['e420', 'glucitol', 'sorbitol syrup'],
  },
  {
    terms: ['benzoate', 'benzoates', 'sodium benzoate', 'e211'],
    aliases: ['benzoic acid', 'e210', 'sodium benzoate', 'e211', 'potassium benzoate', 'e212', 'calcium benzoate', 'e213'],
  },
  {
    terms: ['nitrate', 'nitrates', 'nitrite', 'nitrites'],
    aliases: ['potassium nitrite', 'e249', 'sodium nitrite', 'e250', 'sodium nitrate', 'e251', 'potassium nitrate', 'e252'],
  },
  {
    terms: ['palm oil', 'palm'],
    aliases: ['palm fat', 'palm kernel oil', 'palm kernel', 'palm stearin', 'palmitate'],
  },
  {
    terms: ['rapeseed', 'rapeseed oil', 'canola'],
    aliases: ['rapeseed oil', 'canola', 'canola oil', 'colza', 'colza oil'],
  },
  {
    terms: ['sunflower', 'sunflower oil'],
    aliases: ['sunflower oil', 'sunflower seeds', 'sunflower seed', 'sunflower lecithin', 'helianthus'],
  },
  {
    terms: ['poppy', 'poppy seed', 'poppy seeds'],
    aliases: ['poppy seed', 'poppy seeds', 'papaver'],
  },
  {
    terms: ['flax', 'flaxseed', 'linseed'],
    aliases: ['flaxseed', 'flaxseeds', 'flax seed', 'linseed', 'linseeds', 'linum'],
  },
  {
    terms: ['chia', 'chia seed', 'chia seeds'],
    aliases: ['chia seed', 'chia seeds', 'salvia hispanica'],
  },
  {
    terms: ['lactose'],
    aliases: [
      'milk',
      'whey',
      'whey powder',
      'butter',
      'buttermilk',
      'cream',
      'cheese',
      'yoghurt',
      'yogurt',
      'skimmed milk',
      'milk powder',
      'milk solids',
    ],
  },
  {
    terms: ['fructose'],
    aliases: ['glucose-fructose syrup', 'high fructose', 'fructose syrup', 'fruit sugar', 'honey', 'agave'],
  },
  {
    terms: ['histamine'],
    aliases: [
      'yeast extract',
      'vinegar',
      'wine',
      'aged cheese',
      'parmesan',
      'cheddar',
      'spinach',
      'tomato',
      'tomatoes',
      'aubergine',
      'avocado',
      'sauerkraut',
      'soy sauce',
    ],
  },
  {
    terms: ['salicylate', 'salicylates'],
    aliases: [
      'mint',
      'peppermint',
      'menthol',
      'curry',
      'paprika',
      'turmeric',
      'cumin',
      'almonds',
      'honey',
      'worcestershire sauce',
    ],
  },
  {
    terms: ['carmine', 'cochineal', 'e120'],
    aliases: ['cochineal', 'e120', 'carminic acid', 'crimson lake', 'natural red 4'],
  },
  {
    terms: ['annatto', 'e160b'],
    aliases: ['e160b', 'bixin', 'norbixin', 'achiote', 'roucou'],
  },
  {
    terms: ['shellac', 'e904'],
    aliases: ['e904', 'confectioner glaze', 'resinous glaze', 'lac resin'],
  },
  {
    terms: ['vanilla', 'vanillin'],
    aliases: ['vanillin', 'ethyl vanillin', 'vanilla extract', 'vanilla bean', 'bourbon vanilla'],
  },
  {
    terms: ['anise', 'aniseed', 'star anise'],
    aliases: ['aniseed', 'star anise', 'illicium verum', 'pimpinella anisum', 'anethole', 'fennel'],
  },
  {
    terms: ['fennel'],
    aliases: ['fennel seed', 'foeniculum vulgare', 'anise', 'anethole'],
  },
  {
    terms: ['fenugreek', 'methi'],
    aliases: ['methi', 'trigonella', 'fenugreek seed', 'curry powder'],
  },
  {
    terms: ['liquorice', 'licorice'],
    aliases: ['licorice', 'glycyrrhiza', 'liquorice root', 'aniseed'],
  },
  {
    terms: ['xanthan', 'xanthan gum', 'e415'],
    aliases: ['xanthan gum', 'e415', 'polysaccharide gum'],
  },
  {
    terms: ['guar', 'guar gum', 'e412'],
    aliases: ['guar gum', 'e412', 'guaran', 'cluster bean'],
  },
  {
    terms: ['lecithin', 'e322'],
    aliases: ['e322', 'soya lecithin', 'soy lecithin', 'sunflower lecithin', 'rapeseed lecithin'],
  },
  {
    terms: ['pectin', 'e440'],
    aliases: ['e440', 'e440a', 'fruit pectin', 'apple pectin', 'citrus pectin'],
  },
  {
    terms: ['buckwheat'],
    aliases: ['kasha', 'soba', 'fagopyrum', 'buckwheat flour'],
  },
  {
    terms: ['citric acid', 'e330'],
    aliases: ['e330', 'sodium citrate', 'e331', 'potassium citrate', 'e332'],
  },
  {
    terms: ['ascorbic acid', 'e300', 'vitamin c'],
    aliases: ['e300', 'vitamin c', 'sodium ascorbate', 'e301', 'calcium ascorbate'],
  },
];

function isTrivialPluralOrSingular(candidateLower: string, baseLower: string): boolean {
  if (candidateLower === baseLower) return true;
  if (candidateLower === `${baseLower}s` || candidateLower === `${baseLower}es`) return true;
  if (baseLower.endsWith('y') && candidateLower === `${baseLower.slice(0, -1)}ies`) return true;
  if (baseLower.endsWith('s') && candidateLower === baseLower.slice(0, -1)) return true;
  if (baseLower.endsWith('es') && candidateLower === baseLower.slice(0, -2)) return true;
  if (baseLower.endsWith('ies') && candidateLower === `${baseLower.slice(0, -3)}y`) return true;
  return false;
}

export function getSuggestedAliasesForIngredient(rawName: string): string[] {
  const lower = rawName.trim().toLowerCase();
  if (lower.length < 2) return [];

  const suggestions = new Set<string>();

  // Genuine British / American spelling variants (not dummy pluralisations)
  if (lower.includes('chilli')) suggestions.add(lower.replace(/chilli/g, 'chili'));
  if (lower.includes('chili')) suggestions.add(lower.replace(/chili/g, 'chilli'));
  if (lower.includes('gelatine')) suggestions.add(lower.replace(/gelatine/g, 'gelatin'));
  if (lower.includes('gelatin') && !lower.includes('gelatine')) {
    suggestions.add(lower.replace(/gelatin/g, 'gelatine'));
  }
  if (lower.includes('sulph')) suggestions.add(lower.replace(/sulph/g, 'sulf'));
  if (lower.includes('sulf')) suggestions.add(lower.replace(/sulf/g, 'sulph'));

  // Preset allergen/intolerance direct & hidden terms (botanical names, derivatives, blends)
  for (const preset of ALLERGEN_PRESETS) {
    const presetNameLower = preset.name.toLowerCase();
    const matchesPreset =
      preset.id === lower ||
      presetNameLower === lower ||
      presetNameLower.includes(lower) ||
      preset.directKeywords.some((kw) => kw.toLowerCase() === lower);

    if (matchesPreset) {
      for (const kw of preset.directKeywords) {
        const clean = kw.trim().toLowerCase();
        if (!isTrivialPluralOrSingular(clean, lower)) {
          suggestions.add(clean);
        }
      }
      for (const hkw of preset.hiddenRiskKeywords.slice(0, 5)) {
        const clean = hkw.trim().toLowerCase();
        if (!isTrivialPluralOrSingular(clean, lower)) {
          suggestions.add(clean);
        }
      }
    }
  }

  // Custom dictionary matches (derivatives, foreign terms, E-numbers, related ingredients)
  for (const entry of CUSTOM_INGREDIENT_SYNONYMS) {
    const matchesEntry = entry.terms.some(
      (t) =>
        t === lower ||
        (lower.length >= 3 && (t.includes(lower) || lower.includes(t)))
    );
    if (matchesEntry) {
      for (const alias of entry.aliases) {
        const clean = alias.trim().toLowerCase();
        if (!isTrivialPluralOrSingular(clean, lower)) {
          suggestions.add(clean);
        }
      }
    }
  }

  suggestions.delete(lower);
  return Array.from(suggestions).slice(0, 14);
}

export function createCustomTrigger(
  name: string,
  kind: TriggerKind,
  aliasesText = '',
  selectedSuggestions?: string[]
): AllergenTrigger {
  const cleanName = name.trim();
  const lower = cleanName.toLowerCase();
  const generatedKeywords = new Set<string>([lower]);

  const suggestionsToUse =
    selectedSuggestions !== undefined
      ? selectedSuggestions
      : getSuggestedAliasesForIngredient(cleanName);

  for (const suggested of suggestionsToUse) {
    const s = suggested.trim().toLowerCase();
    if (s) generatedKeywords.add(s);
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
    customAliases: Array.from(
      new Set([...suggestionsToUse.map((s) => s.trim().toLowerCase()).filter(Boolean), ...aliases])
    ),
  };
}

function cleanIngredientsDisplay(raw: string): string {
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

function extractFollowingBracketBreakdown(text: string, endIndex: number): string | null {
  let cursor = endIndex;
  while (cursor < text.length && /[\s:\-]/.test(text[cursor])) {
    cursor++;
  }
  const openChar = text[cursor];
  if (openChar !== '(' && openChar !== '[') {
    return null;
  }
  const closeChar = openChar === '(' ? ')' : ']';
  let depth = 1;
  let i = cursor + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === openChar) depth++;
    else if (ch === closeChar) depth--;
    i++;
  }
  if (depth !== 0) {
    return null;
  }
  return text.slice(cursor + 1, i - 1).trim();
}

function hasExplicitIngredientBreakdown(innerText: string | null): boolean {
  if (!innerText) return false;
  const cleaned = innerText.trim();
  if (!cleaned) return false;

  // Ignore purely numeric/percentage brackets like "Spices (2%)"
  if (!/[a-z]{2,}/i.test(cleaned)) return false;

  // Ignore origin-only notes like "Spices (EU)" or "Spices (EU and non-EU)"
  if (/^(?:eu|uk|non[\s\-]?eu|and|or|\d+(?:[.,]\d+)?%?|\s|,)+$/i.test(cleaned)) {
    return false;
  }

  // Phrases like "(including Mustard)" or "(contains ...)" are partial lists, not full breakdowns
  if (/\b(including|includes|contain|contains|such as)\b/i.test(cleaned)) {
    return false;
  }

  // Vague catch-alls inside the brackets still leave unknown spices possible
  if (
    /\b(other\s+spices?|spices?|mixed\s+spice|spice\s+blend|spice\s+extracts?|etc\.?)\b/i.test(
      cleaned
    )
  ) {
    return false;
  }

  return true;
}

const MAX_COMPILED_REGEX_CACHE = 2500;
const compiledBoundaryRegexCache = new Map<string, RegExp>();
const sortedKeywordsCache = new WeakMap<readonly string[], string[]>();

function getCompiledBoundaryRegex(termLower: string): RegExp {
  let re = compiledBoundaryRegexCache.get(termLower);
  if (!re) {
    if (compiledBoundaryRegexCache.size >= MAX_COMPILED_REGEX_CACHE) {
      compiledBoundaryRegexCache.clear();
    }
    re = new RegExp(`(?<![a-z0-9])${escapeRegExp(termLower)}(?![a-z0-9])`, 'gi');
    compiledBoundaryRegexCache.set(termLower, re);
  }
  re.lastIndex = 0;
  return re;
}

function getSortedNormalizedKeywords(keywords: string[]): string[] {
  const cached = sortedKeywordsCache.get(keywords);
  if (cached) return cached;
  const sorted = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );
  sortedKeywordsCache.set(keywords, sorted);
  return sorted;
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
    const exRegex = getCompiledBoundaryRegex(cleanEx);
    let m: RegExpExecArray | null;
    while ((m = exRegex.exec(lower)) !== null) {
      excludedRanges.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  const spans: RawSpan[] = [];
  const sorted = getSortedNormalizedKeywords(keywords);

  for (const kw of sorted) {
    const kwRegex = getCompiledBoundaryRegex(kw);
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

      // If a vague hidden-risk term like "Spices" is immediately followed by an explicit
      // bracketed breakdown (e.g. "Spices (Paprika, Cumin, Coriander)") without vague catch-alls,
      // skip flagging the outer word and let the actual bracketed ingredients be checked directly.
      if (effectiveSeverity === 'hidden_risk') {
        const bracketBreakdown = extractFollowingBracketBreakdown(text, end);
        if (hasExplicitIngredientBreakdown(bracketBreakdown)) {
          continue;
        }
      }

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

function analyzeDietarySuitability(
  product: ProductData,
  options?: AnalyzeDietaryOptions
): DietarySuitability {
  const includeCulinary = Boolean(options?.includeCulinaryAmbiguity);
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

  const definiteReasons: DietaryReasonItem[] = [];
  const ambiguousReasons: DietaryReasonItem[] = [];
  const seenDefinite = new Set<string>();
  const seenAmbiguous = new Set<string>();

  if (includeCulinary && directIngredientText.length > 0) {
    for (const rule of CULINARY_DEFINITE_NON_VEG_RULES) {
      const hits = findKeywordMatches(
        directIngredientText,
        rule.keywords,
        rule.exclusions,
        'direct',
        { id: 'culinary-non-veg', name: 'Non-Vegetarian', kind: 'dietary' },
        -1
      );
      for (const hit of hits) {
        if (!nonVegetarianTerms.some((t) => t.toLowerCase() === hit.term.toLowerCase())) {
          nonVegetarianTerms.push(hit.term);
        }
        const key = `${hit.term.toLowerCase()}:${rule.scope}`;
        if (!seenDefinite.has(key)) {
          seenDefinite.add(key);
          definiteReasons.push({ term: hit.term, scope: rule.scope, reason: rule.reason });
        }
      }
    }

    for (const rule of CULINARY_DEFINITE_NON_VEGAN_RULES) {
      const hits = findKeywordMatches(
        directIngredientText,
        rule.keywords,
        rule.exclusions,
        'direct',
        { id: 'culinary-non-vegan', name: 'Non-Vegan', kind: 'dietary' },
        -1
      );
      for (const hit of hits) {
        if (!nonVeganOnlyTerms.some((t) => t.toLowerCase() === hit.term.toLowerCase())) {
          nonVeganOnlyTerms.push(hit.term);
        }
        const key = `${hit.term.toLowerCase()}:${rule.scope}`;
        if (!seenDefinite.has(key)) {
          seenDefinite.add(key);
          definiteReasons.push({ term: hit.term, scope: rule.scope, reason: rule.reason });
        }
      }
    }

    for (const rule of CULINARY_AMBIGUOUS_RULES) {
      const hits = findKeywordMatches(
        directIngredientText,
        rule.keywords,
        rule.exclusions,
        'hidden_risk',
        { id: 'culinary-ambiguous', name: 'Check Origin', kind: 'dietary' },
        -1
      );
      for (const hit of hits) {
        // Do not downgrade to ambiguous if already flagged as definite non-vegetarian
        if (nonVegetarianTerms.some((t) => t.toLowerCase() === hit.term.toLowerCase())) {
          continue;
        }
        if (!ambiguousTerms.some((t) => t.toLowerCase() === hit.term.toLowerCase())) {
          ambiguousTerms.push(hit.term);
        }
        const key = `${hit.term.toLowerCase()}:${rule.scope}`;
        if (!seenAmbiguous.has(key)) {
          seenAmbiguous.add(key);
          ambiguousReasons.push({ term: hit.term, scope: rule.scope, reason: rule.reason });
        }
      }
    }
  }

  const hasDairyOrEggAllergenTag = allergenTags.some(
    (t) => t === 'en:milk' || t === 'en:eggs' || t === 'en:lactose'
  );
  const hasMeatOrFishAllergenTag = allergenTags.some(
    (t) => t === 'en:fish' || t === 'en:crustaceans' || t === 'en:molluscs'
  );

  const hasVegAmbiguity = ambiguousReasons.some(
    (r) => r.scope === 'vegetarian' || r.scope === 'both'
  );

  // Determine Vegetarian Status
  let vegetarianStatus: VegetarianStatus = 'unknown';
  if (nonVegetarianTerms.length > 0 || hasMeatOrFishAllergenTag || analysisTags.includes('en:non-vegetarian')) {
    vegetarianStatus = 'non_vegetarian';
  } else if (hasVegAmbiguity) {
    vegetarianStatus = 'maybe_vegetarian';
  } else if (labelsTags.includes('en:vegetarian') || labelsTags.includes('en:vegan')) {
    vegetarianStatus = 'vegetarian';
  } else if (analysisTags.includes('en:vegetarian') || analysisTags.includes('en:vegan')) {
    vegetarianStatus = 'vegetarian';
  } else if (cleanedText.length > 0) {
    vegetarianStatus = 'vegetarian';
  } else if (analysisTags.includes('en:maybe-vegetarian')) {
    vegetarianStatus = 'maybe_vegetarian';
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
  } else if (ambiguousReasons.length > 0) {
    veganStatus = 'maybe_vegan';
  } else if (labelsTags.includes('en:vegan') || analysisTags.includes('en:vegan')) {
    veganStatus = 'vegan';
  } else if (cleanedText.length > 0) {
    veganStatus = 'vegan';
  } else if (analysisTags.includes('en:maybe-vegan')) {
    veganStatus = 'maybe_vegan';
  }

  const isNonFood = isNonFoodProduct(product);
  let summary = 'Ingredients not available to confirm vegetarian or vegan status.';
  if (veganStatus === 'vegan') {
    summary = isNonFood
      ? 'No animal-derived ingredients listed (suitable for vegan use).'
      : 'No animal ingredients listed — suitable for vegetarians and vegans.';
  } else if (vegetarianStatus === 'non_vegetarian') {
    summary = isNonFood
      ? `Contains animal-derived ingredients${
          nonVegetarianTerms.length > 0 ? ` (${nonVegetarianTerms.join(', ')})` : ''
        }.`
      : `Not vegetarian or vegan${
          nonVegetarianTerms.length > 0 ? ` (contains ${nonVegetarianTerms.join(', ')})` : ''
        }.`;
  } else if (vegetarianStatus === 'maybe_vegetarian') {
    const vegAmbTerms = ambiguousReasons
      .filter((r) => r.scope === 'vegetarian' || r.scope === 'both')
      .map((r) => r.term);
    summary =
      cleanedText.length === 0 && vegAmbTerms.length === 0
        ? 'Dietary tags unconfirmed and no ingredient list available yet.'
        : `May not be vegetarian${vegAmbTerms.length > 0 ? ` — check ${vegAmbTerms.join(', ')}` : ''}.`;
  } else if (veganStatus === 'non_vegan' && vegetarianStatus === 'vegetarian') {
    summary = isNonFood
      ? `Contains animal-derived ingredients such as beeswax, lanolin, milk, or honey${
          nonVeganOnlyTerms.length > 0 ? ` (${nonVeganOnlyTerms.join(', ')})` : ''
        }.`
      : `Suitable for vegetarians, not vegan${
          nonVeganOnlyTerms.length > 0 ? ` (contains ${nonVeganOnlyTerms.join(', ')})` : ''
        }.`;
  } else if (veganStatus === 'maybe_vegan') {
    const ambList = ambiguousReasons.map((r) => r.term);
    summary =
      cleanedText.length === 0 && ambList.length === 0
        ? 'Dietary tags unconfirmed and no ingredient list available yet.'
        : `Vegetarian, but may not be vegan${ambList.length > 0 ? ` — check ${ambList.join(', ')}` : ''}.`;
  }

  return {
    veganStatus,
    vegetarianStatus,
    nonVegetarianTerms,
    nonVeganOnlyTerms,
    ambiguousTerms,
    definiteReasons: definiteReasons.length > 0 ? definiteReasons : undefined,
    ambiguousReasons: ambiguousReasons.length > 0 ? ambiguousReasons : undefined,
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

export function analyzeProduct(
  product: ProductData,
  profile: UserProfile,
  options?: AnalyzeDietaryOptions
): AnalysisResult {
  const activeTriggers = profile.triggers.filter((t) => t.enabled);
  const cleanedText = cleanIngredientsDisplay(product.ingredientsText || '');
  const hasIngredients = cleanedText.length > 0;
  const mayContainBoundary = findMayContainStartIndex(cleanedText);
  const productType = classifyProductType(product);
  const dietarySuitability = analyzeDietarySuitability(product, options);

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
            ? 'Small spice blends can be listed simply as "Spices" or "Mixed Spice".'
            : 'General ingredient term that may hide this item.'
        );
      }
    }

    for (const tag of product.allergensTags || []) {
      if (trigger.offTags.includes(tag)) {
        const readableTag = tag.replace(/^en:/, '').replace(/-/g, ' ');
        recordMatch(meta, 'direct', readableTag, 'allergen_tag', 'Listed in product allergens.');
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
        recordMatch(meta, 'may_contain', span.term, 'traces', 'Listed under "May contain" warnings.');
      }

      for (const tag of product.tracesTags || []) {
        if (trigger.offTags.includes(tag)) {
          const readableTag = tag.replace(/^en:/, '').replace(/-/g, ' ');
          recordMatch(meta, 'may_contain', readableTag, 'traces', 'Listed in trace warnings.');
        }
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
    isNonFood: isNonFoodProduct(product),
    dietarySuitability,
  };
}

export function formatTriggerDisplayNames(matches: TriggerMatch[]): string[] {
  const severityByTrigger = new Map<string, MatchSeverity>();
  const order: string[] = [];

  for (const m of matches) {
    if (!severityByTrigger.has(m.triggerName)) {
      order.push(m.triggerName);
      severityByTrigger.set(m.triggerName, m.severity);
    } else {
      const prev = severityByTrigger.get(m.triggerName)!;
      if (SEVERITY_RANK[m.severity] > SEVERITY_RANK[prev]) {
        severityByTrigger.set(m.triggerName, m.severity);
      }
    }
  }

  return order.map((name) => {
    const sev = severityByTrigger.get(name);
    if (sev === 'direct') return name;
    if (matches.some((m) => m.triggerName === name && m.triggerKind === 'dietary')) {
      return name;
    }
    return `Possible ${name}`;
  });
}

export function formatFlaggedSummary(matches: TriggerMatch[]): string {
  const names = formatTriggerDisplayNames(matches);
  return names.length > 0 ? `Flagged: ${names.join(', ')}` : '';
}

export function analyzeIngredientText(
  rawText: string,
  profile: UserProfile,
  options?: AnalyzeDietaryOptions
): AnalysisResult {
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

  return analyzeProduct(syntheticProduct, profile, options);
}
