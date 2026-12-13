import { isNonFoodProduct } from './allergenEngine';
import { sanitizeRecipePhotoUrl } from './imageUtils';
import {
  RECIPE_CATEGORIES,
  type ProductData,
  type RecipeCategory,
  type RecipeIngredientItem,
  type RecipeSuggestion,
  type RecipeVariationOption,
} from '../types/allergen';

const CATEGORY_SET = new Set<string>(RECIPE_CATEGORIES);

export function normalizeRecipeCategory(raw: unknown): RecipeCategory | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (CATEGORY_SET.has(trimmed)) return trimmed as RecipeCategory;
  const lower = trimmed.toLowerCase();
  if (lower === 'copycat' || lower === 'copycat recipe' || lower === 'copycat recipes') {
    return 'Copycat Recipes';
  }
  for (const cat of RECIPE_CATEGORIES) {
    if (cat.toLowerCase() === lower) return cat;
  }
  return undefined;
}

export function classifyRecipeCategory(
  recipe: Pick<RecipeSuggestion, 'title' | 'summary' | 'ingredients' | 'category'>
): RecipeCategory {
  const explicit = normalizeRecipeCategory(recipe.category);
  if (explicit) return explicit;

  const title = (recipe.title || '').toLowerCase();
  const summary = (recipe.summary || '').toLowerCase();
  const ingText = (recipe.ingredients || [])
    .map((i) => i.item || '')
    .join(' ')
    .toLowerCase();
  const hay = `${title} ${summary}`;

  if (
    /\b(smoothie|milkshake|latte|chai|juice|cocktail|mocktail|lemonade|hot chocolate|iced tea|frappe|shake)\b/.test(
      hay
    )
  ) {
    return 'Drinks & Smoothies';
  }

  if (
    /\b(cake|cupcake|brownie|cookie|biscuit|shortbread|tart|pie|crumble|pudding|mousse|tiramisu|cheesecake|muffin|scone|flapjack|fudge|truffle|icing|frosting|dessert|sweet|pavlova|meringue|doughnut|donut|loaf cake|banana bread)\b/.test(
      hay
    )
  ) {
    return 'Baking & Desserts';
  }

  if (
    /\b(pancake|waffle|porridge|overnight oats|granola|omelette|frittata|scrambled|poached egg|shakshuka|breakfast|brunch|toast|benedict|bagel|crepe|smoothie bowl)\b/.test(
      hay
    )
  ) {
    return 'Breakfast & Brunch';
  }

  if (
    /\b(soup|broth|chowder|bisque|gazpacho|minestrone|salad|slaw|coleslaw|tabbouleh|fattoush|caesar)\b/.test(
      hay
    )
  ) {
    return 'Soups & Salads';
  }

  if (
    /\b(spaghetti|bolognese|pasta|penne|fusilli|rigatoni|tagliatelle|fettuccine|lasagne|lasagna|macaroni|mac and cheese|ravioli|gnocchi|risotto|paella|biryani|fried rice|pilaf|noodle|ramen|udon|pad thai|couscous|orzo)\b/.test(
      hay
    )
  ) {
    return 'Pasta & Rice';
  }

  if (
    /\b(sauce|gravy|pesto|salsa|chutney|relish|marinade|dressing|vinaigrette|dip|hummus|guacamole|mayo|mayonnaise|stock|roux|compote|jam|curd)\b/.test(
      title
    )
  ) {
    return 'Sauces & Basics';
  }

  if (
    /\b(starter|side|fries|chips|wedges|roast potatoes|garlic bread|bruschetta|crostini|snack|sandwich|wrap|panini|toastie|quesadilla|taco|tapas|finger food|appetiser|appetizer)\b/.test(
      hay
    )
  ) {
    return 'Light Bites & Sides';
  }

  if (
    /\b(curry|stew|casserole|roast|pie|bake|chili|chilli|burger|meatball|fajita|enchilada|stir-?fry|shepherd|cottage pie|salmon|cod|steak|chicken|pork|lamb|beef|tofu|lentil|chickpea|dinner|supper|main)\b/.test(
      `${hay} ${ingText}`
    )
  ) {
    return 'Mains & Dinners';
  }

  return 'Mains & Dinners';
}

function cleanSwapLabel(rawSwap: string): string {
  return rawSwap
    .trim()
    .replace(/^use\s+/i, '')
    .replace(/^swap\s+(?:for|with)\s+/i, '')
    .replace(/^try\s+/i, '')
    .replace(/^replace\s+with\s+/i, '')
    .trim();
}

export function isGenericPlaceholderSwap(swap: string): boolean {
  const lower = cleanSwapLabel(swap).toLowerCase();
  return (
    !lower ||
    lower === 'already veggie' ||
    lower === 'already vegetarian' ||
    lower === 'already vegan' ||
    lower === 'none' ||
    lower === 'n/a' ||
    lower === 'veggie alternative' ||
    lower === 'vegetarian alternative' ||
    lower === 'plant-based alternative'
  );
}

const UNICODE_FRACTION_MAP: Record<string, string> = {
  '½': '1/2',
  '¼': '1/4',
  '¾': '3/4',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

export function normalizeConversionCompareText(raw?: string): string {
  if (typeof raw !== 'string') return '';
  let text = raw.trim().toLowerCase();
  if (!text) return '';
  text = text.replace(/[½¼¾⅓⅔⅛⅜⅝⅞]/g, (ch) => ` ${UNICODE_FRACTION_MAP[ch] || ch} `);
  return text
    .replace(/×/g, 'x')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:!?]+$/g, '')
    .trim();
}

export function isGlossOnlyConversionNote(note?: string): boolean {
  const cleaned = normalizeConversionCompareText(note);
  if (!cleaned) return false;
  return (
    /^(?:uk\s+|british\s+)?(?:term|word|name)\s+for\b/i.test(cleaned) ||
    /\bis\s+(?:the\s+)?(?:uk|british)\s+(?:term|word|name|spelling)\s+for\b/i.test(cleaned) ||
    /^(?:already\s+(?:uk|metric)|same\s+(?:as|in\s+uk))\b/i.test(cleaned)
  );
}

export function isMeaningfulIngredientConversion(
  ing: Pick<
    RecipeIngredientItem,
    'item' | 'amount' | 'originalItem' | 'originalAmount' | 'ukEquivalentNote' | 'isUkConverted'
  >
): boolean {
  if (!ing.isUkConverted) return false;

  const curItem = normalizeConversionCompareText(ing.item);
  const origItem = normalizeConversionCompareText(ing.originalItem);
  const curAmount = normalizeConversionCompareText(ing.amount);
  const origAmount = normalizeConversionCompareText(ing.originalAmount);

  const hasItemDiff = Boolean(origItem) && origItem !== curItem;
  const hasAmountDiff = Boolean(origAmount) && origAmount !== curAmount;

  // When original text is present and neither item nor amount actually changed, suppress false-positive note
  if ((origItem || origAmount) && !hasItemDiff && !hasAmountDiff) {
    return false;
  }

  // If the note is purely explaining a British synonym ("UK term for cornstarch") without an actual item rename or unit change, suppress it
  if (isGlossOnlyConversionNote(ing.ukEquivalentNote) && !hasItemDiff && !hasAmountDiff) {
    return false;
  }

  return true;
}

export function hasMeaningfulRecipeConversion(recipe: {
  ingredients: RecipeIngredientItem[];
  steps?: string[];
  originalSteps?: string[];
  originalTemperatureNote?: string;
}): boolean {
  if (recipe.ingredients.some((i) => isMeaningfulIngredientConversion(i))) {
    return true;
  }
  if (
    recipe.originalTemperatureNote &&
    /\b\d+\s*°?\s*F\b/i.test(recipe.originalTemperatureNote)
  ) {
    return true;
  }
  const curSteps = (recipe.steps || []).map((s) => normalizeConversionCompareText(s)).filter(Boolean);
  const origSteps = (recipe.originalSteps || [])
    .map((s) => normalizeConversionCompareText(s))
    .filter(Boolean);
  if (origSteps.length === 0) return false;
  if (origSteps.length !== curSteps.length) return true;
  return origSteps.some((step, idx) => step !== curSteps[idx]);
}

const VEGETARIAN_SUBSTITUTE_PHRASE =
  /\b(?:meat-?free|vegetarian|vegan|plant-?based|veggie|gelatine?-?free|gelatin\s+free|gelatine\s+free|quorn|soy|soya|tofu|jackfruit|seitan|mushroom|lentil)\s+(?:mince|beef|chicken|pork|lamb|bacon|lardons|rashers|sausages?|burgers?|ham|duck|turkey|fish|prawns?|marshmallows?|pieces|fillets?|chunks?|stock)\b/gi;

function isAmbiguousMeatOrVegIngredient(rawText: string): boolean {
  const text = (rawText || '').trim();
  if (!text) return false;
  return (
    /\bmince of choice\b/i.test(text) ||
    /\b(?:meat|beef|chicken|pork|lamb)\s*(?:or|\/)\s*(?:a\s+)?(?:veg(?:etarian)?|meat-?free|plant-?based|veggie)\b/i.test(
      text
    ) ||
    /\b(?:veg(?:etarian)?|meat-?free|plant-?based|veggie)\s*(?:or|\/)\s*(?:meat|beef|chicken|pork|lamb)\b/i.test(
      text
    ) ||
    /\b(?:beef|chicken)\s*(?:or|\/)\s*veg(?:etable)?\s+stock\b/i.test(text) ||
    /\bveg(?:etable)?\s*(?:or|\/)\s*(?:beef|chicken)\s+stock\b/i.test(text)
  );
}

export function isNaturallyMeatOrFishIngredient(rawText: string): boolean {
  const cleaned = (rawText || '')
    .toLowerCase()
    .replace(VEGETARIAN_SUBSTITUTE_PHRASE, ' ')
    .replace(/\bmini\s+(?:meat-?free|vegetarian|vegan|plant-?based|veggie|gelatine?-?free)\s+marshmallows?\b/gi, ' ')
    .replace(/\bmarshmallow\s+root\b/gi, ' ')
    .replace(/\b(?:vegan|vegetarian|agar|pectin|mint|red\s*currant|cranberry|apple|crab\s+apple|quince|royal|petroleum)\s+jelly\b/gi, ' ')
    .replace(/\bjelly\s+beans?\b/gi, ' ')
    .replace(/\b(?:vegan|vegetarian)\s+(?:gumm(?:y|ies)|wine\s+gums|prawn\s+crackers|caesar(?:\s+salad)?\s+dressing)\b/gi, ' ')
    .replace(/\bvegetable\s+stock(?:\s+cubes?)?\b/gi, ' ')
    .replace(/\bveg\s+stock(?:\s+cubes?)?\b/gi, ' ')
    .replace(/\beggplants?\b/gi, ' ');

  return /\b(beef|pork|lamb|mutton|veal|venison|chicken|turkey|duck|goose|bacon|gammon|ham|prosciutto|pancetta|chorizo|salami|pepperoni|sausage|sausages|mince|steak|brisket|ribs|fish|salmon|cod|haddock|tuna|mackerel|sardine|sardines|anchovy|anchovies|trout|prawn|prawns|shrimp|crab|lobster|mussel|mussels|clam|clams|squid|calamari|octopus|oyster|oysters|gelatin|gelatine|marshmallows?|gummy\s+bears?|gummy\s+sweets?|wine\s+gums|jelly\s+babies|haribo|prawn\s+crackers|caesar\s+(?:salad\s+)?dressing|jelly\s+cubes?|lard|suet|tallow|dripping|duck\s+fat|goose\s+fat|beef\s+fat|pork\s+fat|chicken\s+fat|lamb\s+fat|isinglass|cochineal|carmine|bone\s+char|worcestershire\s+sauce|fish\s+sauce|oyster\s+sauce|beef\s+stock|chicken\s+stock|lamb\s+stock|bone\s+broth|chicken\s+broth|beef\s+broth|rennet|parmesan|parmigiano)\b/i.test(
    cleaned
  );
}

export function isNaturallyVeganIngredient(rawText: string): boolean {
  const text = (rawText || '').trim();
  if (!text) return false;
  if (isAmbiguousMeatOrVegIngredient(text)) return false;
  if (isNaturallyMeatOrFishIngredient(text)) return false;

  const cleaned = text
    .toLowerCase()
    .replace(
      /\b(?:oat|soy|soya|almond|coconut|rice|cashew|hemp|pea|plant|dairy-?free|vegan)\s+(?:milk|cream|butter|cheese|yogurt|yoghurt|mayo|mayonnaise|cheddar|mozzarella)\b/gi,
      ' '
    )
    .replace(/\b(?:peanut|almond|cashew|hazelnut|cocoa|shea|apple|pumpkin)\s+butter\b/gi, ' ')
    .replace(/\bbutternut\b/gi, ' ')
    .replace(/\beggplants?\b/gi, ' ')
    .replace(/\bcream\s+of\s+tartar\b/gi, ' ');

  return !/\b(milk|buttermilk|butter|ghee|cream|cheese|cheddar|mozzarella|feta|halloumi|brie|camembert|ricotta|mascarpone|paneer|yogurt|yoghurt|egg|eggs|honey|mayo|mayonnaise|whey|casein|custard)\b/i.test(
    cleaned
  );
}

export function isIngredientAlreadyVegetarian(
  ing: Pick<RecipeIngredientItem, 'item' | 'isPlantBased' | 'variation'>
): boolean {
  if (ing.variation === 'veg') return true;
  if (ing.variation === 'meat') return false;
  if (isAmbiguousMeatOrVegIngredient(ing.item)) return false;
  if (isNaturallyMeatOrFishIngredient(ing.item)) return false;
  if (ing.isPlantBased) return true;
  // Dairy/eggs/vegan ingredients without meat, poultry, fish, gelatine, or animal stock are already vegetarian
  return ing.item.trim().length > 0;
}

export function normalizeVegetarianSwapDisplay(rawSwap: string): string {
  const trimmed = (rawSwap || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/\bplant-based\b/gi, 'vegetarian')
    .replace(/\bvegan\b/gi, 'vegetarian')
    .replace(/\bveggie\b/gi, 'vegetarian');
}

type ReplacementValue = string | ((match: string) => string);

function applyWordReplacements(
  text: string,
  pairs: Array<[RegExp, ReplacementValue]>
): string {
  let out = text;
  for (const [pattern, replacement] of pairs) {
    out =
      typeof replacement === 'function'
        ? out.replace(pattern, (m) => replacement(m))
        : out.replace(pattern, replacement);
  }
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

const MEAT_INGREDIENT_REPLACEMENTS: Array<[RegExp, ReplacementValue]> = [
  [/\bmince of choice\s*\([^)]*\)/gi, 'beef mince'],
  [/\bmince of choice\b/gi, 'beef mince'],
  [/\b(?:meat|beef)\s*(?:or|\/)\s*(?:a\s+)?(?:veg(?:etarian)?|meat-?free|plant-?based|veggie)(?:\s+(?:mince|alternative))?\b/gi, 'beef mince'],
  [/\b(?:veg(?:etarian)?|meat-?free)\s*(?:or|\/)\s*meat mince\b/gi, 'beef mince'],
  [/\bmeat mince\b/gi, 'beef mince'],
  [/\bbeef\s*(?:or|\/)\s*veg(?:etable)?\s+stock\s+cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'beef stock cubes' : 'beef stock cube')],
  [/\bveg(?:etable)?\s*(?:or|\/)\s*beef\s+stock\s+cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'beef stock cubes' : 'beef stock cube')],
  [/\bchicken\s*(?:or|\/)\s*veg(?:etable)?\s+stock\s+cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'chicken stock cubes' : 'chicken stock cube')],
  [/\b(?:if\s+using\s+)?(?:a\s+)?veg(?:etarian)?\s+alternative[:\s-]*/gi, ''],
  [/\(\s*(?:or|for)\s+(?:veg(?:etarian)?|vegan|meat-?free)[^)]*\)/gi, ''],
  [/\(\s*if\s+desired\s*\)/gi, ''],
];

const VEG_INGREDIENT_REPLACEMENTS: Array<[RegExp, ReplacementValue]> = [
  [/\bmince of choice\s*\([^)]*\)/gi, 'vegetarian mince'],
  [/\bmince of choice\b/gi, 'vegetarian mince'],
  [/\b(?:meat|beef)\s*(?:or|\/)\s*(?:a\s+)?(?:veg(?:etarian)?|meat-?free|plant-?based|veggie)(?:\s+(?:mince|alternative))?\b/gi, 'vegetarian mince'],
  [/\b(?:meat|beef|pork|lamb)\s+mince\b/gi, 'vegetarian mince'],
  [/\bground\s+beef\b/gi, 'vegetarian mince'],
  [/\bbeef\s*(?:or|\/)\s*veg(?:etable)?\s+stock\s+cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'vegetable stock cubes' : 'vegetable stock cube')],
  [/\bveg(?:etable)?\s*(?:or|\/)\s*beef\s+stock\s+cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'vegetable stock cubes' : 'vegetable stock cube')],
  [/\bchicken\s*(?:or|\/)\s*veg(?:etable)?\s+stock\s+cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'vegetable stock cubes' : 'vegetable stock cube')],
  [/\bbeef stock cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'vegetable stock cubes' : 'vegetable stock cube')],
  [/\bchicken stock cubes?\b/gi, (m: string) => (/cubes/i.test(m) ? 'vegetable stock cubes' : 'vegetable stock cube')],
  [/\bbeef stock\b/gi, 'vegetable stock'],
  [/\bchicken stock\b/gi, 'vegetable stock'],
  [/\bworcestershire sauce\b/gi, "Henderson's Relish"],
  [/\(\s*(?:or|if\s+using)\s+meat[^)]*\)/gi, ''],
  [/\(\s*meat\s+or\s+vegetarian[^)]*\)/gi, ''],
];

export function resolveIngredientTextForVariation(
  rawText: string,
  variation: RecipeVariationOption,
  ing?: Pick<RecipeIngredientItem, 'isPlantBased' | 'vegetarianSwap' | 'variation'>
): string {
  const text = (rawText || '').trim();
  if (!text || variation === 'all') return text;

  if (variation === 'meat') {
    return applyWordReplacements(text, MEAT_INGREDIENT_REPLACEMENTS);
  }

  // variation === 'veg' (Vegetarian): never replace ingredients that are already vegan or already vegetarian
  if (
    ing?.variation !== 'meat' &&
    !isAmbiguousMeatOrVegIngredient(text) &&
    !isNaturallyMeatOrFishIngredient(text)
  ) {
    return text;
  }

  if (
    ing &&
    !ing.isPlantBased &&
    ing.vegetarianSwap &&
    !isGenericPlaceholderSwap(ing.vegetarianSwap)
  ) {
    const cleanedSwap = normalizeVegetarianSwapDisplay(cleanSwapLabel(ing.vegetarianSwap));
    // Avoid replacing with redundant full instructions or "omit"
    if (cleanedSwap.length > 0 && cleanedSwap.length <= 80 && !/^omit\b/i.test(cleanedSwap)) {
      return cleanedSwap;
    }
  }

  const replaced = applyWordReplacements(text, VEG_INGREDIENT_REPLACEMENTS);
  if (replaced !== text) return replaced;

  // Common single-meat / gelatine fallbacks when no explicit vegetarian swap text was provided
  const fallbackSwaps: Array<[RegExp, string]> = [
    [/\bchicken breasts?\b/gi, 'vegetarian chicken pieces'],
    [/\bchicken thighs?\b/gi, 'vegetarian chicken pieces'],
    [/\bbacon(?:\s+rashers|\s+lardons)?\b/gi, 'smoky vegetarian bacon'],
    [/\bpork\s+sausages?\b/gi, 'vegetarian sausages'],
    [/\bsausages?\b/gi, 'vegetarian sausages'],
    [/\bmini\s+marshmallows?\b/gi, 'vegetarian mini marshmallows (gelatine-free)'],
    [/\bmarshmallows?\b/gi, 'vegetarian marshmallows (gelatine-free)'],
    [/\bgelatine?\s+(?:leaves|leaf|sheets?)\b/gi, 'agar-agar or vegetarian gelatine'],
    [/\b(?:powdered\s+)?gelatine?\b/gi, 'agar-agar or vegetarian gelatine'],
    [/\b(?:pork\s+)?suet\b/gi, 'vegetarian suet'],
    [/\bcaesar\s+(?:salad\s+)?dressing\b/gi, 'vegetarian Caesar dressing (anchovy-free)'],
    [/\bprawn\s+crackers\b/gi, 'vegetarian prawn crackers'],
    [/\bparmesan\b|\bparmigiano\b/gi, 'vegetarian hard Italian-style cheese'],
  ];
  return applyWordReplacements(text, fallbackSwaps);
}

const MEAT_STEP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^\s*if\s+using\s+meat(?:\s+mince)?\s*[:,-]\s*/i, ''],
  [/^\s*meat(?:\s+option|\s+version)?\s*[:,-]\s*/i, ''],
  [/\bmince of choice\s*\([^)]*\)/gi, 'beef mince'],
  [/\bmince of choice\b/gi, 'beef mince'],
  [/\b(?:meat|beef)\s*(?:or|\/)\s*(?:a\s+)?(?:veg(?:etarian)?|meat-?free|veggie)\s+(?:mince|alternative)\b/gi, 'beef mince'],
  [/\bmeat mince\b/gi, 'beef mince'],
  [/\bbeef\s*(?:or|\/)\s*veg(?:etable)?\s+stock(?:\s+cubes?)?\b/gi, 'beef stock'],
  [/\bworcestershire sauce\s*\(\s*or\s+henderson'?s\s+relish[^)]*\)/gi, 'Worcestershire sauce'],
  [/\bhenderson'?s\s+relish\s*\(\s*or\s+worcestershire\s+sauce[^)]*\)/gi, 'Worcestershire sauce'],
  [/\(\s*(?:or|if\s+using)\s+(?:a\s+)?veg(?:etarian)?[^)]*\)/gi, ''],
];

const VEG_STEP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^\s*if\s+using\s+(?:a\s+)?veg(?:etarian)?(?:\s+alternative|\s+mince)?\s*[:,-]\s*/i, ''],
  [/^\s*veg(?:etarian)?(?:\s+option|\s+version)?\s*[:,-]\s*/i, ''],
  [/\bmince of choice\s*\([^)]*\)/gi, 'vegetarian mince'],
  [/\bmince of choice\b/gi, 'vegetarian mince'],
  [/\b(?:meat|beef)\s*(?:or|\/)\s*(?:a\s+)?(?:veg(?:etarian)?|meat-?free|veggie)\s+(?:mince|alternative)\b/gi, 'vegetarian mince'],
  [/\b(?:meat|beef|pork|lamb)\s+mince\b/gi, 'vegetarian mince'],
  [/\bbeef\s*(?:or|\/)\s*veg(?:etable)?\s+stock(?:\s+cubes?)?\b/gi, 'vegetable stock'],
  [/\bbeef\s+stock\b/gi, 'vegetable stock'],
  [/\bchicken\s+stock\b/gi, 'vegetable stock'],
  [/\bworcestershire sauce\b/gi, "Henderson's Relish"],
  [/(?<!(?:vegetarian|vegan|veggie|plant-based|gelatine-free|gelatin-free)\s)\bmini\s+marshmallows?\b/gi, 'vegetarian mini marshmallows'],
  [/(?<!(?:vegetarian|vegan|veggie|plant-based|gelatine-free|gelatin-free|mini)\s)\bmarshmallows?\b/gi, 'vegetarian marshmallows'],
  [/\(\s*(?:or|if\s+using)\s+meat[^)]*\)/gi, ''],
];

function capitalizeSentenceStart(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function resolveStepEntriesForVariation(
  steps: string[],
  stepVariations: RecipeVariationOption[] | undefined,
  activeVariation: RecipeVariationOption
): Array<{ stepText: string; variation: RecipeVariationOption }> {
  const result: Array<{ stepText: string; variation: RecipeVariationOption }> = [];

  for (let idx = 0; idx < steps.length; idx++) {
    const rawStep = (steps[idx] || '').trim();
    if (!rawStep) continue;
    const tag: RecipeVariationOption = stepVariations?.[idx] || 'all';

    if (activeVariation !== 'all' && tag !== 'all' && tag !== activeVariation) {
      continue;
    }

    if (activeVariation === 'all') {
      result.push({ stepText: rawStep, variation: tag });
      continue;
    }

    // Handle compound steps that contain BOTH "If using Meat..." and "If using a Vegetarian..." in one block
    const hasMeatMarker = /\b(?:if\s+using\s+meat|meat\s+option\s*:)/i.test(rawStep);
    const hasVegMarker = /\b(?:if\s+using\s+(?:a\s+)?veg(?:etarian)?|vegetarian\s+option\s*:)/i.test(
      rawStep
    );

    if (hasMeatMarker && hasVegMarker) {
      const meatIdx = rawStep.search(/\b(?:if\s+using\s+meat|meat\s+option\s*:)/i);
      const vegIdx = rawStep.search(
        /\b(?:if\s+using\s+(?:a\s+)?veg(?:etarian)?|vegetarian\s+option\s*:)/i
      );

      let chosenSlice = rawStep;
      const prefix = rawStep.slice(0, Math.min(meatIdx, vegIdx)).trim();

      if (meatIdx < vegIdx) {
        chosenSlice =
          activeVariation === 'meat'
            ? rawStep.slice(meatIdx, vegIdx).trim()
            : rawStep.slice(vegIdx).trim();
      } else {
        chosenSlice =
          activeVariation === 'veg'
            ? rawStep.slice(vegIdx, meatIdx).trim()
            : rawStep.slice(meatIdx).trim();
      }

      const combined = [prefix, chosenSlice].filter(Boolean).join(' ');
      const cleaned = capitalizeSentenceStart(
        applyWordReplacements(
          combined,
          activeVariation === 'meat' ? MEAT_STEP_REPLACEMENTS : VEG_STEP_REPLACEMENTS
        )
      );
      if (cleaned) {
        result.push({ stepText: cleaned, variation: activeVariation });
      }
      continue;
    }

    // If an untagged step explicitly belongs only to the opposite track
    if (tag === 'all') {
      if (activeVariation === 'meat' && hasVegMarker && !hasMeatMarker) continue;
      if (activeVariation === 'veg' && hasMeatMarker && !hasVegMarker) continue;
    }

    const transformed = capitalizeSentenceStart(
      applyWordReplacements(
        rawStep,
        activeVariation === 'meat' ? MEAT_STEP_REPLACEMENTS : VEG_STEP_REPLACEMENTS
      )
    );
    if (transformed) {
      result.push({ stepText: transformed, variation: tag });
    }
  }

  return result;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64Url: string): Uint8Array {
  const padded = b64Url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(b64Url.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizeHttpsRecipePhotoUrl(raw: unknown): string | undefined {
  const safe = sanitizeRecipePhotoUrl(raw);
  if (!safe || !safe.startsWith('https://')) return undefined;
  return safe;
}

export function encodeSharedRecipeUrlParam(
  recipe: RecipeSuggestion & {
    category?: RecipeCategory;
    hasNonUkOrigin?: boolean;
    originalTemperatureNote?: string;
    originalSteps?: string[];
    notes?: string;
    photoUrl?: string;
  },
  options?: { includePhoto?: boolean }
): string {
  const safeHttpsPhoto =
    options?.includePhoto !== false ? sanitizeHttpsRecipePhotoUrl(recipe.photoUrl) : undefined;
  const compact = {
    t: recipe.title.trim().slice(0, 120),
    s: (recipe.summary || '').trim().slice(0, 240),
    c: classifyRecipeCategory(recipe),
    p: Math.min(360, Math.max(0, Math.round(recipe.prepTimeMinutes || 0))),
    k: Math.min(480, Math.max(0, Math.round(recipe.cookTimeMinutes || 0))),
    v: Math.min(24, Math.max(1, Math.round(recipe.servings || 2))),
    uk: Boolean(recipe.hasNonUkOrigin),
    tn: (recipe.originalTemperatureNote || '').trim().slice(0, 140),
    nt: (recipe.notes || '').trim().slice(0, 400),
    ph: safeHttpsPhoto,
    ing: (recipe.ingredients || []).slice(0, 35).map((i) => ({
      i: i.item.trim().slice(0, 180),
      a: (i.amount || '').trim().slice(0, 60),
      pb: Boolean(i.isPlantBased),
      vs: (i.vegetarianSwap || '').trim().slice(0, 140),
      vg: (i.veganSwap || '').trim().slice(0, 140),
      oi: (i.originalItem || '').trim().slice(0, 180),
      oa: (i.originalAmount || '').trim().slice(0, 60),
      un: (i.ukEquivalentNote || '').trim().slice(0, 140),
      uc: Boolean(i.isUkConverted),
      sc: (i.section || '').trim().slice(0, 80),
      vr: i.variation === 'meat' || i.variation === 'veg' ? i.variation : 'all',
    })),
    st: (recipe.steps || []).slice(0, 30).map((s) => s.trim().slice(0, 800)),
    sv: Array.isArray(recipe.stepVariations)
      ? recipe.stepVariations.slice(0, 30).map((v) => (v === 'meat' || v === 'veg' ? v : 'all'))
      : undefined,
    ost: Array.isArray(recipe.originalSteps)
      ? recipe.originalSteps.slice(0, 30).map((s) => s.trim().slice(0, 800))
      : undefined,
  };
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

export function decodeSharedRecipeUrlParam(raw: string): (RecipeSuggestion & {
  category: RecipeCategory;
  hasNonUkOrigin?: boolean;
  originalTemperatureNote?: string;
  originalSteps?: string[];
  notes?: string;
  photoUrl?: string;
}) | null {
  try {
    if (!raw || raw.length > 24000) return null;
    const bytes = base64UrlToBytes(raw.trim());
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.t !== 'string' || !parsed.t.trim()) {
      return null;
    }

    const rawIngs = Array.isArray(parsed.ing) ? parsed.ing : [];
    const ingredients: RecipeIngredientItem[] = rawIngs
      .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && typeof (r as Record<string, unknown>).i === 'string')
      .slice(0, 35)
      .map((r) => ({
        item: String(r.i).trim().slice(0, 180),
        amount: typeof r.a === 'string' ? r.a.trim().slice(0, 60) : '',
        isPlantBased: Boolean(r.pb),
        vegetarianSwap: typeof r.vs === 'string' ? r.vs.trim().slice(0, 140) : '',
        veganSwap: typeof r.vg === 'string' ? r.vg.trim().slice(0, 140) : '',
        originalItem: typeof r.oi === 'string' && r.oi.trim() ? r.oi.trim().slice(0, 180) : undefined,
        originalAmount: typeof r.oa === 'string' && r.oa.trim() ? r.oa.trim().slice(0, 60) : undefined,
        ukEquivalentNote: typeof r.un === 'string' && r.un.trim() ? r.un.trim().slice(0, 140) : undefined,
        isUkConverted: Boolean(r.uc),
        section: typeof r.sc === 'string' && r.sc.trim() ? r.sc.trim().slice(0, 80) : undefined,
        variation: (r.vr === 'meat' || r.vr === 'veg' ? r.vr : 'all') as RecipeVariationOption,
      }));

    const steps = Array.isArray(parsed.st)
      ? parsed.st.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 30)
      : [];

    if (ingredients.length === 0 && steps.length === 0) return null;

    const rawStepVars = Array.isArray(parsed.sv) ? parsed.sv : [];
    const stepVariations: RecipeVariationOption[] | undefined =
      rawStepVars.length > 0
        ? steps.map((_, idx) =>
            rawStepVars[idx] === 'meat' || rawStepVars[idx] === 'veg'
              ? (rawStepVars[idx] as RecipeVariationOption)
              : 'all'
          )
        : undefined;

    const originalSteps = Array.isArray(parsed.ost)
      ? parsed.ost.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 30)
      : undefined;

    const title = String(parsed.t).trim().slice(0, 120);
    const summary = typeof parsed.s === 'string' ? parsed.s.trim().slice(0, 240) : '';
    const category = normalizeRecipeCategory(parsed.c) || classifyRecipeCategory({ title, summary, ingredients });

    return {
      id: `shared_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      summary,
      category,
      prepTimeMinutes: typeof parsed.p === 'number' && parsed.p >= 0 ? Math.min(360, Math.round(parsed.p)) : 10,
      cookTimeMinutes: typeof parsed.k === 'number' && parsed.k >= 0 ? Math.min(480, Math.round(parsed.k)) : 20,
      servings: typeof parsed.v === 'number' && parsed.v >= 1 ? Math.min(24, Math.round(parsed.v)) : 2,
      matchedUserIngredients: [],
      ingredients,
      steps,
      stepVariations,
      originalSteps: originalSteps && originalSteps.length > 0 ? originalSteps : undefined,
      hasNonUkOrigin: Boolean(parsed.uk),
      originalTemperatureNote:
        typeof parsed.tn === 'string' && parsed.tn.trim() ? parsed.tn.trim().slice(0, 140) : undefined,
      notes: typeof parsed.nt === 'string' && parsed.nt.trim() ? parsed.nt.trim().slice(0, 400) : undefined,
      photoUrl: typeof parsed.ph === 'string' ? sanitizeHttpsRecipePhotoUrl(parsed.ph) : undefined,
    };
  } catch {
    return null;
  }
}

export function formatRecipeAsPlainText(
  recipe: RecipeSuggestion & {
    category?: RecipeCategory;
    originalSteps?: string[];
    notes?: string;
  },
  options: {
    servings?: number;
    variation?: RecipeVariationOption;
    unitView?: 'uk' | 'original';
    scaleAmount?: (amount: string, item: string, baseServings: number, targetServings: number) => { amount: string; item: string };
  } = {}
): string {
  const baseServings = Math.max(1, recipe.servings || 2);
  const targetServings = Math.max(1, options.servings || baseServings);
  const variation = options.variation || 'all';
  const showOriginal = options.unitView === 'original';

  const visibleIngs = (recipe.ingredients || []).filter(
    (ing) => variation === 'all' || !ing.variation || ing.variation === 'all' || ing.variation === variation
  );

  const rawSteps =
    showOriginal && recipe.originalSteps && recipe.originalSteps.length > 0
      ? recipe.originalSteps
      : recipe.steps || [];

  const resolvedSteps = resolveStepEntriesForVariation(rawSteps, recipe.stepVariations, variation);

  const lines: string[] = [];
  lines.push(recipe.title);
  if (recipe.summary) lines.push(recipe.summary);
  const metaParts = [
    `Prep: ${recipe.prepTimeMinutes}m`,
    `Cook: ${recipe.cookTimeMinutes}m`,
    `Serves: ${targetServings}`,
  ];
  if (variation === 'meat') metaParts.push('Version: Meat');
  if (variation === 'veg') metaParts.push('Version: Vegetarian');
  lines.push(metaParts.join(' · '));
  lines.push('');
  lines.push('INGREDIENTS');

  let lastSection = '';
  for (const ing of visibleIngs) {
    const sec = ing.section?.trim() || '';
    if (sec && sec !== lastSection) {
      lines.push(`[${sec}]`);
      lastSection = sec;
    }
    const baseAmt = showOriginal && ing.originalAmount ? ing.originalAmount : ing.amount;
    const rawName = showOriginal && ing.originalItem ? ing.originalItem : ing.item;
    const resolvedName = resolveIngredientTextForVariation(rawName, variation, ing);
    const scaled = options.scaleAmount
      ? options.scaleAmount(baseAmt, resolvedName, baseServings, targetServings)
      : { amount: baseAmt, item: resolvedName };
    lines.push(`- ${[scaled.amount, scaled.item].filter(Boolean).join(' ')}`);
  }

  lines.push('');
  lines.push('METHOD');
  resolvedSteps.forEach((step, idx) => {
    lines.push(`${idx + 1}. ${step.stepText}`);
  });

  if (recipe.notes) {
    lines.push('');
    lines.push(`Notes: ${recipe.notes}`);
  }

  return lines.join('\n');
}

export function isCopycatFeasible(product: ProductData): {
  feasible: boolean;
  reason?: string;
} {
  if (isNonFoodProduct(product)) {
    return {
      feasible: false,
      reason: 'Copycat recipes are only available for food and drink products.',
    };
  }

  const name = (product.name || '').trim();
  if (!name || /^(unknown product|scanned item|product)$/i.test(name)) {
    return {
      feasible: false,
      reason: 'Add a product name first to create a homemade copycat recipe.',
    };
  }

  const lowerName = name.toLowerCase();
  const lowerCategories = (product.categories || '').toLowerCase();
  const lowerIng = (product.ingredientsText || '').toLowerCase().trim();

  if (/\b(infant formula|follow-?on milk|first infant milk|baby formula)\b/i.test(`${lowerName} ${lowerCategories}`)) {
    return {
      feasible: false,
      reason: 'Infant formula cannot be safely recreated at home.',
    };
  }

  if (
    /\b(mineral water|spring water|sparkling water|still water|bottled water|purified water|distilled water)\b/i.test(
      lowerName
    ) &&
    !/\b(flavoured|flavored|cordial|squash|lemon|lime|peach|berry|ginger|coconut|vitamin|tonic)\b/i.test(
      lowerName
    )
  ) {
    return {
      feasible: false,
      reason: 'Plain water does not need a homemade copycat recipe.',
    };
  }

  if (
    /^(table salt|sea salt|rock salt|kosher salt|himalayan pink salt|salt|granulated sugar|caster sugar|icing sugar|white sugar|baking soda|bicarbonate of soda|plain water|water|ice cubes)$/i.test(
      lowerName
    )
  ) {
    return {
      feasible: false,
      reason: 'Single-ingredient pantry staples do not need a copycat recipe.',
    };
  }

  if (
    lowerIng &&
    /^(water|natural mineral water|spring water|carbonated water|salt|sea salt)\.?$/i.test(lowerIng)
  ) {
    return {
      feasible: false,
      reason: 'Single-ingredient water or salt does not need a copycat recipe.',
    };
  }

  return { feasible: true };
}

export function isCopycatRecipe(recipe: {
  source?: string;
  category?: string;
  title?: string;
}): boolean {
  return (
    recipe.source === 'copycat' ||
    recipe.category === 'Copycat Recipes' ||
    /\bcopycat\b/i.test(recipe.title || '')
  );
}

export function formatCopycatTitle(rawTitle: string): string {
  const trimmed = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';

  const base = trimmed
    .replace(
      /^(?:(?:homemade|diy)\s+)?copycat(?:\s+(?:recipe|version))?(?:\s+of|\s*[:\-–—])?\s+/i,
      ''
    )
    .replace(/\s*\((?:(?:homemade|diy)\s+)?copycat(?:\s+(?:recipe|version))?\)\s*$/i, '')
    .replace(/\s*(?:[-–—:]\s*)?(?:(?:homemade|diy)\s+)?copycat(?:\s+(?:recipe|version))?\s*$/i, '')
    .trim();

  if (!base) return trimmed.slice(0, 120);

  const suffix = ' (Copycat)';
  const maxBaseLen = 120 - suffix.length;
  const boundedBase = base.length > maxBaseLen ? base.slice(0, maxBaseLen).trim() : base;
  return `${boundedBase}${suffix}`;
}


