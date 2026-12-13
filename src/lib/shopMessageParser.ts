import { analyzeIngredientText, formatTriggerDisplayNames } from './allergenEngine';
import { fetchApiJson } from './apiClient';
import type { PreparedOcrImage } from './imageUtils';
import type { UserProfile } from '../types/allergen';

export interface ParsedShopImportItem {
  id: string;
  name: string;
  correctedFrom: string;
  quantityCount: number;
  packSize: string;
  note: string;
  matchedTriggers: string[];
  allergenWarning: string;
  selected: boolean;
}

export interface TypoCorrectionSummary {
  from: string;
  to: string;
}

export type ClipboardReadResult =
  | { kind: 'text'; text: string }
  | { kind: 'image'; file: File }
  | { kind: 'empty' }
  | { kind: 'blocked' };

const MAX_MESSAGE_CHARS = 4000;

const WHATSAPP_PREFIX_RE =
  /^\[?\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?,?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:am|pm))?\]?\s*[-–]?\s*[^:\n]{1,36}:\s*/i;
const WHATSAPP_TIME_FIRST_RE =
  /^\[?\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:am|pm))?(?:,?\s*[\d/.-]+)?\]?\s*[-–]?\s*[^:\n]{1,36}:\s*/i;
const BULLET_LINE_RE = /^\s*(?:[-*•·✓✔☑☐✅⬜▪▫]|\d+[.)]|\[[ xX]?\])\s+/;

/**
 * Phrase-level typo / UK chat shorthand dictionary checked before single-word fixes.
 * Only covers unambiguous spelling errors & common grocery shorthand — preserves real brands.
 */
const GROCERY_PHRASE_TYPOS: Array<[RegExp, string]> = [
  [/\bhot\s+cros(?:s)?\s+bun(?:s)?\b/gi, 'hot cross buns'],
  [/\bsemi[\s-]?skim(?:ed|d)?\s*(?:mlk|milk)?\b/gi, 'semi-skimmed milk'],
  [/\bwhole\s+mlk\b/gi, 'whole milk'],
  [/\boat\s+mlk(s)?\b/gi, 'oat milk'],
  [/\bsoy\s+mlk\b/gi, 'soya milk'],
  [/\bsoya\s+mlk\b/gi, 'soya milk'],
  [/\balmond\s+mlk\b/gi, 'almond milk'],
  [/\bchiken\s+brest(s)?\b/gi, 'chicken breast'],
  [/\bchickn\s+brest(s)?\b/gi, 'chicken breast'],
  [/\bchiken\s+thig(h)?(s)?\b/gi, 'chicken thighs'],
  [/\bminc\s+bef\b/gi, 'minced beef'],
  [/\bloo\s+rol(s)?\b/gi, 'toilet roll'],
  [/\btoilt\s+rol(l)?(s)?\b/gi, 'toilet roll'],
  [/\btoliet\s+rol(l)?(s)?\b/gi, 'toilet roll'],
  [/\bkitchn\s+rol(l)?(s)?\b/gi, 'kitchen roll'],
  [/\bwashng\s+up\s+liq(?:uid|ud)?\b/gi, 'washing up liquid'],
  [/\bdish\s+washr\s+tab(s)?\b/gi, 'dishwasher tablets'],
  [/\bdishwashr\s+tab(s)?\b/gi, 'dishwasher tablets'],
  [/\boliv\s+ol\b/gi, 'olive oil'],
  [/\bpeant\s+but(?:er|ter)\b/gi, 'peanut butter'],
  [/\bcrem\s+chese\b/gi, 'cream cheese'],
  [/\bgarlc\s+bred\b/gi, 'garlic bread'],
  [/\bice\s+crem\b/gi, 'ice cream'],
  [/\bsour\s+crem\b/gi, 'sour cream'],
  [/\bcrème\s+fraich\b/gi, 'crème fraîche'],
  [/\bcreme\s+fraich\b/gi, 'crème fraîche'],
  [/\btea\s+bgs\b/gi, 'tea bags'],
  [/\bbakd\s+bens\b/gi, 'baked beans'],
  [/\bchery\s+tom(?:s|atos|atoes)\b/gi, 'cherry tomatoes'],
  [/\bsweet\s+pot(?:s|atos|atoes)\b/gi, 'sweet potatoes'],
  [/\bspring\s+onons\b/gi, 'spring onions'],
  [/\bred\s+onon(s)?\b/gi, 'red onions'],
  [/\bginer\s+bred\b/gi, 'gingerbread'],
  [/\bginger\s+bred\b/gi, 'gingerbread'],
  [/\bminc\s+pis\b/gi, 'mince pies'],
  [/\boatmlk\b/gi, 'oat milk'],
  [/\balmondmlk\b/gi, 'almond milk'],
  [/\bsoyamilk\b/gi, 'soya milk'],
  [/\bsemiskim(?:med|ed)?\b/gi, 'semi-skimmed milk'],
  [/\btin\s+load\b/gi, 'tin loaf'],
  [/\bwhite\s+load\b/gi, 'white loaf'],
  [/\bwholemeal\s+load\b/gi, 'wholemeal loaf'],
  [/\bload\s+(?:of\s+)?bread\b/gi, 'loaf bread'],
];

const GROCERY_WORD_TYPOS: Record<string, string> = {
  mlk: 'milk',
  mlks: 'milks',
  mllk: 'milk',
  bred: 'bread',
  braed: 'bread',
  berd: 'bread',
  egss: 'eggs',
  eggg: 'eggs',
  egggs: 'eggs',
  buter: 'butter',
  buttr: 'butter',
  buuter: 'butter',
  chese: 'cheese',
  cheeze: 'cheese',
  chesee: 'cheese',
  chedar: 'cheddar',
  chedder: 'cheddar',
  mozarella: 'mozzarella',
  mozerella: 'mozzarella',
  parmasan: 'parmesan',
  yoghut: 'yoghurt',
  yoghrt: 'yoghurt',
  yogrt: 'yoghurt',
  yougurt: 'yoghurt',
  yogart: 'yoghurt',
  pasat: 'pasta',
  patas: 'pasta',
  psta: 'pasta',
  spag: 'spaghetti',
  spagetti: 'spaghetti',
  spagheti: 'spaghetti',
  noodls: 'noodles',
  noodels: 'noodles',
  bannas: 'bananas',
  banans: 'bananas',
  banna: 'banana',
  banannas: 'bananas',
  bannanas: 'bananas',
  aples: 'apples',
  appel: 'apple',
  appels: 'apples',
  orangs: 'oranges',
  ornges: 'oranges',
  strawdberries: 'strawberries',
  strawberies: 'strawberries',
  strawberys: 'strawberries',
  bluberries: 'blueberries',
  blueberies: 'blueberries',
  rasberries: 'raspberries',
  raspberies: 'raspberries',
  avacado: 'avocado',
  avacados: 'avocados',
  avocdo: 'avocado',
  avocdos: 'avocados',
  lemns: 'lemons',
  lemn: 'lemon',
  tomatos: 'tomatoes',
  tomatoe: 'tomato',
  tomtoes: 'tomatoes',
  toms: 'tomatoes',
  potatos: 'potatoes',
  potatoe: 'potato',
  potatoss: 'potatoes',
  spuds: 'potatoes',
  onons: 'onions',
  onionn: 'onion',
  oinions: 'onions',
  garlc: 'garlic',
  garlik: 'garlic',
  brocoli: 'broccoli',
  brocolli: 'broccoli',
  broccolli: 'broccoli',
  cauliflwer: 'cauliflower',
  carots: 'carrots',
  carotts: 'carrots',
  cucmber: 'cucumber',
  cucumb: 'cucumber',
  letuce: 'lettuce',
  lettus: 'lettuce',
  spinich: 'spinach',
  spinch: 'spinach',
  mushrms: 'mushrooms',
  mushroms: 'mushrooms',
  mushrroms: 'mushrooms',
  courgete: 'courgette',
  courgetes: 'courgettes',
  aubergne: 'aubergine',
  pepers: 'peppers',
  peper: 'pepper',
  corriander: 'coriander',
  coriandr: 'coriander',
  chiken: 'chicken',
  chickn: 'chicken',
  chikcen: 'chicken',
  sausges: 'sausages',
  sausags: 'sausages',
  sasuages: 'sausages',
  bacn: 'bacon',
  bcon: 'bacon',
  salmn: 'salmon',
  samon: 'salmon',
  cofffe: 'coffee',
  coffe: 'coffee',
  cofee: 'coffee',
  teabgs: 'tea bags',
  sugr: 'sugar',
  shugar: 'sugar',
  flr: 'flour',
  ceral: 'cereal',
  cerial: 'cereal',
  poridge: 'porridge',
  porrige: 'porridge',
  biscuts: 'biscuits',
  bisuits: 'biscuits',
  biskits: 'biscuits',
  crispss: 'crisps',
  choclate: 'chocolate',
  chocolat: 'chocolate',
  choc: 'chocolate',
  humus: 'hummus',
  houmus: 'hummus',
  mayonaise: 'mayonnaise',
  mayo: 'mayonnaise',
  ketcup: 'ketchup',
  kechup: 'ketchup',
  vineger: 'vinegar',
  tortilas: 'tortillas',
  bagles: 'bagels',
  bagls: 'bagels',
  croisants: 'croissants',
  crosisants: 'croissants',
  cinamon: 'cinnamon',
  cinnimon: 'cinnamon',
  cinnmon: 'cinnamon',
  cinnamn: 'cinnamon',
  toilt: 'toilet',
  toliet: 'toilet',
  shampo: 'shampoo',
  shampooo: 'shampoo',
  conditoner: 'conditioner',
  tootpaste: 'toothpaste',
  toothpast: 'toothpaste',
  deoderant: 'deodorant',
  deodrant: 'deodorant',
  detergnt: 'detergent',
  strewbery: 'strawberry',
  strewberry: 'strawberry',
  strewberys: 'strawberries',
  strewberries: 'strawberries',
  rasberry: 'raspberry',
  bluberry: 'blueberry',
  bannana: 'banana',
  chciken: 'chicken',
  sausge: 'sausage',
  broccli: 'broccoli',
  pototoes: 'potatoes',
  tomotoes: 'tomatoes',
  onoin: 'onion',
  onoins: 'onions',
  cucmbers: 'cucumbers',
  granloa: 'granola',
  museli: 'muesli',
  crumpits: 'crumpets',
  hummous: 'hummus',
  guacomole: 'guacamole',
  turmic: 'turmeric',
  paprka: 'paprika',
  cummin: 'cumin',
  napies: 'nappies',
  nappys: 'nappies',
};

function capitalizeFirst(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Fixes unambiguous everyday grocery misspellings & UK chat shorthand offline.
 * Returns `correctedFrom` only when the word(s) genuinely changed (ignoring case).
 */
export function fixCommonGroceryTypos(rawName: string): {
  fixed: string;
  correctedFrom: string;
} {
  const original = rawName.trim();
  if (!original) return { fixed: '', correctedFrom: '' };

  let updated = original;
  for (const [pattern, replacement] of GROCERY_PHRASE_TYPOS) {
    updated = updated.replace(pattern, replacement);
  }

  updated = updated.replace(/\b[a-zA-Z]{2,20}\b/g, (word) => {
    const lower = word.toLowerCase();
    const mapped = GROCERY_WORD_TYPOS[lower];
    return mapped || word;
  });

  updated = updated.replace(/\s+/g, ' ').trim();
  const formatted = capitalizeFirst(updated);
  const changed = formatted.toLowerCase() !== original.replace(/\s+/g, ' ').toLowerCase();
  return {
    fixed: formatted,
    correctedFrom: changed ? original : '',
  };
}

const COMMON_HIDDEN_ALLERGEN_FOODS: Array<{
  triggerMatch: RegExp;
  foodMatch: RegExp;
  reason: string;
}> = [
  {
    triggerMatch: /\bcinnamon\b/i,
    foodMatch:
      /\b(hot cross buns?|gingerbread|mince pies?|biscoff|speculoos|chai|garam masala|mixed spice|pumpkin spice|stollen|lebkuchen|mulled wine|churros?|apple strudel|cinnamon)\b/i,
    reason: 'Commonly contains cinnamon / mixed spice — check packaging.',
  },
  {
    triggerMatch: /\bpeanut/i,
    foodMatch: /\b(satay|snickers|reese'?s?|peanut)\b/i,
    reason: 'Commonly contains peanuts — check packaging.',
  },
  {
    triggerMatch: /\b(tree\s*nut|nuts?|almond|hazelnut|walnut|cashew|pistachio)\b/i,
    foodMatch: /\b(pesto|marzipan|praline|nutella|frangipane|baklava|amaretti|nougat)\b/i,
    reason: 'Commonly contains nuts — check packaging.',
  },
  {
    triggerMatch: /\bsoy/i,
    foodMatch: /\b(tofu|edamame|miso|tempeh|teriyaki|soy sauce)\b/i,
    reason: 'Commonly contains soya — check packaging.',
  },
  {
    triggerMatch: /\b(sesame)\b/i,
    foodMatch: /\b(tahini|hummus|houmous|halva|baba ganoush)\b/i,
    reason: 'Commonly contains sesame — check packaging.',
  },
];

export function checkLocalItemAllergens(
  name: string,
  note: string,
  profile: UserProfile
): { matchedTriggers: string[]; warning: string } {
  const combined = [name, note].filter(Boolean).join(', ').trim();
  if (!combined) return { matchedTriggers: [], warning: '' };

  const analysis = analyzeIngredientText(combined, profile);
  const matchedSet = new Set<string>(
    analysis.matches.length > 0 ? formatTriggerDisplayNames(analysis.matches) : []
  );
  let fallbackWarning = '';

  const enabledTriggers = profile.triggers.filter((t) => t.enabled);
  for (const rule of COMMON_HIDDEN_ALLERGEN_FOODS) {
    if (!rule.foodMatch.test(combined)) continue;
    for (const trigger of enabledTriggers) {
      if (rule.triggerMatch.test(trigger.name)) {
        matchedSet.add(trigger.name);
        if (!fallbackWarning) fallbackWarning = rule.reason;
      }
    }
  }

  const names = [...matchedSet];
  if (names.length === 0) {
    return { matchedTriggers: [], warning: '' };
  }

  if (analysis.matches.length > 0) {
    const terms = [
      ...new Set(analysis.matches.flatMap((m) => m.matchedTerms || []).filter(Boolean)),
    ].slice(0, 3);
    const hasDirect = analysis.matches.some((m) => m.severity === 'direct');
    return {
      matchedTriggers: names,
      warning: hasDirect
        ? `Matches ${names.join(', ')}${terms.length > 0 ? ` (${terms.join(', ')})` : ''}.`
        : `May contain ${names.join(', ')} — check packaging.`,
    };
  }

  return {
    matchedTriggers: names,
    warning: fallbackWarning || `May contain ${names.join(', ')} — check packaging.`,
  };
}

/**
 * Returns true only when input is an unstructured conversational sentence lacking
 * newlines, commas, semicolons, or bullet prefixes so local splitting cannot separate items.
 */
export function needsAiSplitting(raw: string): boolean {
  const trimmed = raw.replace(/\r\n/g, '\n').trim();
  if (trimmed.length < 48) return false;
  const nonEmptyLines = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (nonEmptyLines.length >= 2) return false;
  if (trimmed.includes(',') || trimmed.includes(';')) return false;
  if (BULLET_LINE_RE.test(trimmed)) return false;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 8) return false;

  return /\b(and|also|plus|maybe|could you|can you|pick up|grab|forget|tonight|dinner|shops?)\b/i.test(
    trimmed
  );
}

/**
 * Loose character-level similarity check used to ensure background AI typo updates
 * map cleanly onto the exact same grocery item without shifting or corrupting names.
 */
export function areLikelySameGroceryItem(localName: string, aiName: string): boolean {
  const a = localName.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  const b = aiName.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;

  const tokensA = a.split(' ');
  const tokensB = b.split(' ');
  if (tokensA.some((t) => t.length >= 3 && tokensB.includes(t))) return true;

  // Compact Levenshtein distance for single/short typo words (e.g. "bannas" vs "bananas")
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > Math.max(4, Math.ceil(Math.max(m, n) * 0.45))) return false;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  const similarity = 1 - dp[n] / Math.max(m, n);
  return similarity >= 0.48;
}

/**
 * Detects whether pasted clipboard text looks like a shopping list / WhatsApp message
 * rather than a single short product search term.
 */
export function looksLikeShoppingListPaste(raw: string): boolean {
  const trimmed = raw.replace(/\r\n/g, '\n').trim();
  if (trimmed.length < 3) return false;
  // Ignore plain URLs (e.g. a recipe or store link)
  if (/^https?:\/\/\S+$/i.test(trimmed)) return false;

  const lines = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= 2) return true;
  if (WHATSAPP_PREFIX_RE.test(trimmed) || WHATSAPP_TIME_FIRST_RE.test(trimmed)) return true;
  if (BULLET_LINE_RE.test(trimmed)) return true;

  const commaParts = trimmed
    .split(/[;,]+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
  if (commaParts.length >= 3) return true;

  if (trimmed.length > 90) return true;

  return false;
}

/**
 * Quick non-cryptographic fingerprint used solely to avoid re-prompting
 * the same dismissed or imported clipboard text during this session.
 */
export function fingerprintClipboardText(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim().slice(0, 1000);
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${normalized.length}:${(hash >>> 0).toString(36)}`;
}

/**
 * Counts approximate entries typed in Quick List for a quiet live indicator.
 */
export function estimateQuickListItemCount(raw: string): number {
  const trimmed = raw.replace(/\r\n/g, '\n').trim();
  if (!trimmed) return 0;
  let count = 0;
  for (const rawLine of trimmed.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    // Skip clearly crossed-out WhatsApp lines like ~milk~
    if (/^~{1,2}[^~]+~{1,2}$/.test(line)) continue;
    if (line.includes(',') || line.includes(';')) {
      const parts = line
        .split(/[;,]+/)
        .map((p) => p.trim())
        .filter((p) => p.length >= 2);
      count += parts.length;
    } else if (line.length >= 2) {
      count += 1;
    }
  }
  return count;
}

/**
 * Local offline message / quick-list parser with WhatsApp timestamp stripping,
 * UK grocery typo fixes, duplicate merging, and local allergen checks.
 */
export function parseMessageLocally(raw: string, profile: UserProfile): ParsedShopImportItem[] {
  const cleanedLines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((rawLine) => {
      let line = rawLine.trim();
      if (!line) return '';
      line = line
        .replace(WHATSAPP_PREFIX_RE, '')
        .replace(WHATSAPP_TIME_FIRST_RE, '')
        .trim();
      // Skip clearly crossed-out WhatsApp items (~milk~ or ~~milk~~) or already-checked boxes
      if (/^~{1,2}[^~]+~{1,2}$/.test(line) || /^\s*(?:✓|✔|☑|✅|\[[xX]\])\s+/.test(line)) {
        return '';
      }
      // Strip bullet / unchecked box / numbering prefixes
      return line.replace(/^\s*(?:[-*•·☐⬜▪▫]|\d+[.)]|\[\s?\])\s*/g, '').trim();
    })
    .filter(Boolean);

  const rawChunks: string[] = [];
  for (const line of cleanedLines) {
    if (line.includes(',') || line.includes(';')) {
      for (const part of line.split(/[;,]+/)) {
        const p = part.trim();
        if (p) rawChunks.push(p);
      }
    } else {
      rawChunks.push(line);
    }
  }

  const ignorePattern =
    /^(hi|hey|hello|thanks|thank you|thx|ta|cheers|please|pls|ok|okay|shopping list|shopping|list|groceries|love|xx+|can you grab|could you get|we need|need from shops?)[:!\s.,]*$/i;

  const mergedByKey = new Map<string, ParsedShopImportItem>();
  const ordered: ParsedShopImportItem[] = [];

  for (let i = 0; i < rawChunks.length && ordered.length < 50; i++) {
    let chunk = rawChunks[i]
      .replace(
        /^(?:hey|hi|please|can you (?:please )?(?:grab|get|pick up)|could you (?:please )?(?:grab|get|pick up)|we need|don'?t forget|also|and)\s+/i,
        ''
      )
      .replace(/\s*(?:please|pls|thanks|thank you|thx|cheers|xx+)[!.\s]*$/i, '')
      .trim();
    if (!chunk || chunk.length < 2 || ignorePattern.test(chunk)) continue;
    if (/^~{1,2}[^~]+~{1,2}$/.test(chunk)) continue;

    // Extract inline note in parentheses
    let note = '';
    const parenMatch = chunk.match(/\(([^)]{1,100})\)/);
    if (parenMatch) {
      note = parenMatch[1].trim();
      chunk = chunk.replace(parenMatch[0], '').replace(/\s+/g, ' ').trim();
    }

    // Extract leading/trailing quantity like "2 oat milks", "x3", "3x"
    let quantityCount = 1;
    const leadQty = chunk.match(/^(\d{1,2})\s*(?:x|×)?\s+(.+)$/i);
    const trailQty = chunk.match(/^(.+?)\s*(?:x|×)\s*(\d{1,2})$/i);
    if (leadQty && !/^(g|kg|ml|l|cl|oz|lb|pt|pints?|litres?|pack|packs)\b/i.test(leadQty[2])) {
      quantityCount = Math.min(99, Math.max(1, Number(leadQty[1])));
      chunk = leadQty[2].trim();
    } else if (trailQty) {
      quantityCount = Math.min(99, Math.max(1, Number(trailQty[2])));
      chunk = trailQty[1].trim();
    }

    // Extract simple pack size like 500g / 1L / 6 pack / 4 pints
    let packSize = '';
    const sizeMatch = chunk.match(
      /\b(\d+(?:\.\d+)?\s*(?:kg|g|ml|l|cl|oz|lb|pints?|litres?|pack|pk))\b/i
    );
    if (sizeMatch) {
      packSize = sizeMatch[1].replace(/\s+/g, ' ').trim();
      chunk = chunk.replace(sizeMatch[0], '').replace(/\s+/g, ' ').trim();
    }

    // Strip dangling trailing punctuation
    chunk = chunk.replace(/^[–—:-]+\s*|\s*[.!?]+$/g, '').trim();
    if (!chunk || chunk.length < 2) continue;

    const { fixed, correctedFrom } = fixCommonGroceryTypos(chunk);
    if (!fixed) continue;

    const dedupeKey = `${fixed.toLowerCase()}|${packSize.toLowerCase()}`;
    const existing = mergedByKey.get(dedupeKey);
    if (existing) {
      existing.quantityCount = Math.min(99, existing.quantityCount + quantityCount);
      if (note && !existing.note.toLowerCase().includes(note.toLowerCase())) {
        existing.note = [existing.note, note].filter(Boolean).join(', ');
      }
      continue;
    }

    const localCheck = checkLocalItemAllergens(fixed, note, profile);
    const entry: ParsedShopImportItem = {
      id: `imp_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      name: fixed,
      correctedFrom,
      quantityCount,
      packSize,
      note,
      matchedTriggers: localCheck.matchedTriggers,
      allergenWarning: localCheck.warning,
      selected: true,
    };
    mergedByKey.set(dedupeKey, entry);
    ordered.push(entry);
  }

  return ordered;
}

export function buildActiveTriggerPayload(profile: UserProfile) {
  return profile.triggers
    .filter((t) => t.enabled)
    .map((t) => ({
      name: t.name,
      kind: t.kind,
      keywords: [
        ...t.directKeywords,
        ...(t.hiddenRiskKeywords || []).slice(0, 5),
        ...(t.customAliases || []),
      ].slice(0, 12),
    }));
}

interface RawServerParsedItem {
  name: string;
  correctedFrom?: string;
  quantityCount: number;
  packSize?: string;
  note?: string;
  matchedTriggers?: string[];
  allergenWarning?: string;
}

function hydrateServerItems(
  rawItems: RawServerParsedItem[],
  profile: UserProfile,
  idPrefix: 'ai' | 'img'
): ParsedShopImportItem[] {
  return rawItems
    .map((item, idx) => {
      const name = String(item.name || '').trim();
      const note = String(item.note || '').trim();
      const rawCorrected = String(item.correctedFrom || '').trim();
      const correctedFrom =
        rawCorrected && rawCorrected.toLowerCase() !== name.toLowerCase() ? rawCorrected : '';
      const localCheck = checkLocalItemAllergens(name, note, profile);
      const aiTriggers = Array.isArray(item.matchedTriggers) ? item.matchedTriggers : [];
      const combinedTriggers = [...new Set([...aiTriggers, ...localCheck.matchedTriggers])];
      const warning =
        String(item.allergenWarning || '').trim() ||
        localCheck.warning ||
        (combinedTriggers.length > 0
          ? `May contain ${combinedTriggers.join(', ')} — check packaging.`
          : '');
      return {
        id: `${idPrefix}_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        name,
        correctedFrom,
        quantityCount: Math.min(99, Math.max(1, Math.round(Number(item.quantityCount) || 1))),
        packSize: String(item.packSize || '').trim(),
        note,
        matchedTriggers: combinedTriggers,
        allergenWarning: warning,
        selected: true,
      };
    })
    .filter((item) => item.name.length > 0);
}

export async function requestAiMessageParse(
  rawText: string,
  profile: UserProfile,
  signal?: AbortSignal
): Promise<ParsedShopImportItem[]> {
  const trimmed = rawText.trim().slice(0, MAX_MESSAGE_CHARS);
  const { res, data } = await fetchApiJson<{
    items?: RawServerParsedItem[];
    error?: string;
  }>('/api/shop/parse-message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: trimmed,
      triggers: buildActiveTriggerPayload(profile),
    }),
    signal,
    fallbackError: 'Could not reach AI parser right now.',
  });

  if (!res.ok || !Array.isArray(data.items)) {
    throw new Error(data.error || 'AI parser unavailable');
  }

  return hydrateServerItems(data.items, profile, 'ai');
}

export async function requestAiScreenshotParse(
  images: PreparedOcrImage[],
  profile: UserProfile,
  signal?: AbortSignal
): Promise<ParsedShopImportItem[]> {
  const { res, data } = await fetchApiJson<{
    items?: RawServerParsedItem[];
    error?: string;
  }>('/api/shop/parse-screenshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      images: images.slice(0, 3).map((img) => ({
        imageBase64: img.imageBase64,
        mimeType: img.mimeType,
      })),
      triggers: buildActiveTriggerPayload(profile),
    }),
    signal,
    fallbackError: 'Could not read that screenshot right now.',
  });

  if (!res.ok || !Array.isArray(data.items)) {
    throw new Error(data.error || 'Could not extract items from screenshot.');
  }

  return hydrateServerItems(data.items, profile, 'img');
}

export function collectTypoFixes(items: ParsedShopImportItem[]): TypoCorrectionSummary[] {
  const seen = new Set<string>();
  const fixes: TypoCorrectionSummary[] = [];
  for (const item of items) {
    const from = item.correctedFrom.trim();
    const to = item.name.trim();
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) continue;
    const key = `${from.toLowerCase()}->${to.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fixes.push({ from, to });
  }
  return fixes;
}

/**
 * Reads text or a copied screenshot image from the browser clipboard strictly inside
 * a user gesture. Works gracefully across Android Chrome, iPhone Safari/PWA, and desktop.
 */
export async function readClipboardContent(): Promise<ClipboardReadResult> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { kind: 'blocked' };
  }

  // Prefer clipboard.read() when available so copied screenshots are also caught
  if (typeof navigator.clipboard.read === 'function') {
    try {
      const items = await navigator.clipboard.read();
      for (const clipItem of items) {
        const imageType = clipItem.types.find((t) =>
          /^image\/(?:png|jpeg|jpg|webp)$/i.test(t)
        );
        if (imageType) {
          const blob = await clipItem.getType(imageType);
          if (blob && blob.size > 0) {
            const ext = imageType.includes('png')
              ? 'png'
              : imageType.includes('webp')
                ? 'webp'
                : 'jpg';
            return {
              kind: 'image',
              file: new File([blob], `clipboard-screenshot.${ext}`, { type: imageType }),
            };
          }
        }
      }
      for (const clipItem of items) {
        if (clipItem.types.includes('text/plain')) {
          const blob = await clipItem.getType('text/plain');
          const text = (await blob.text()).trim();
          if (text) {
            return { kind: 'text', text: text.slice(0, MAX_MESSAGE_CHARS) };
          }
        }
      }
      // If clipboard.read succeeded but yielded nothing readable, try readText as a backup
    } catch {
      // Fall through to readText (some browsers/iOS allow readText when read() rejects)
    }
  }

  if (typeof navigator.clipboard.readText === 'function') {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return { kind: 'empty' };
      return { kind: 'text', text: text.slice(0, MAX_MESSAGE_CHARS) };
    } catch {
      return { kind: 'blocked' };
    }
  }

  return { kind: 'blocked' };
}

/**
 * Silently peeks at clipboard text ONLY when the Permissions API reports
 * `clipboard-read` is already `granted`. Never triggers an OS prompt.
 */
export async function peekClipboardTextIfGranted(): Promise<string | null> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return null;
  if (!navigator.permissions?.query) return null;
  try {
    const status = await navigator.permissions.query({
      name: 'clipboard-read' as PermissionName,
    });
    if (status.state !== 'granted') return null;
    const text = (await navigator.clipboard.readText()).trim();
    return text ? text.slice(0, MAX_MESSAGE_CHARS) : null;
  } catch {
    return null;
  }
}
