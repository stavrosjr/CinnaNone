const UNICODE_FRACTION_MAP: Record<string, string> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅐': '1/7',
  '⅑': '1/9',
  '⅒': '1/10',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅕': '1/5',
  '⅖': '2/5',
  '⅗': '3/5',
  '⅘': '4/5',
  '⅙': '1/6',
  '⅚': '5/6',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

const DISPLAY_FRACTIONS: Array<{ value: number; symbol: string }> = [
  { value: 0.25, symbol: '¼' },
  { value: 1 / 3, symbol: '⅓' },
  { value: 0.5, symbol: '½' },
  { value: 2 / 3, symbol: '⅔' },
  { value: 0.75, symbol: '¾' },
];

function replaceUnicodeFractions(input: string): string {
  let out = input;
  for (const [sym, ascii] of Object.entries(UNICODE_FRACTION_MAP)) {
    // e.g. "1½" -> "1 1/2"
    out = out.replace(new RegExp(`(\\d)${sym}`, 'g'), `$1 ${ascii}`);
    out = out.replace(new RegExp(sym, 'g'), ascii);
  }
  return out;
}

function parseSingleNumber(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;

  // Mixed number e.g. "1 1/2"
  const mixed = clean.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const whole = parseInt(mixed[1], 10);
    const num = parseInt(mixed[2], 10);
    const den = parseInt(mixed[3], 10);
    if (den > 0) return whole + num / den;
  }

  // Simple fraction e.g. "3/4"
  const frac = clean.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const num = parseInt(frac[1], 10);
    const den = parseInt(frac[2], 10);
    if (den > 0) return num / den;
  }

  // Decimal or integer
  const dec = Number(clean);
  return Number.isFinite(dec) && dec > 0 ? dec : null;
}

function formatScaledValue(val: number, unitTail: string): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  const isMetricWeightOrVol = /^(?:g|kg|ml|cl|l|grams?|litres?|millilitres?)\b/i.test(
    unitTail.trim()
  );

  if (isMetricWeightOrVol) {
    if (val >= 10) {
      return String(Math.round(val));
    }
    const rounded = Math.round(val * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
  }

  const whole = Math.floor(val + 1e-6);
  const remainder = val - whole;

  if (remainder < 0.08) {
    return String(Math.max(whole, 0) || Math.round(val * 10) / 10);
  }
  if (remainder > 0.92) {
    return String(whole + 1);
  }

  for (const frac of DISPLAY_FRACTIONS) {
    if (Math.abs(remainder - frac.value) <= 0.07) {
      return whole > 0 ? `${whole}${frac.symbol}` : frac.symbol;
    }
  }

  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
}

const CONTAINER_PLURALS: Record<string, { singular: string; plural: string }> = {
  tin: { singular: 'tin', plural: 'tins' },
  tins: { singular: 'tin', plural: 'tins' },
  can: { singular: 'can', plural: 'cans' },
  cans: { singular: 'can', plural: 'cans' },
  jar: { singular: 'jar', plural: 'jars' },
  jars: { singular: 'jar', plural: 'jars' },
  pot: { singular: 'pot', plural: 'pots' },
  pots: { singular: 'pot', plural: 'pots' },
  pack: { singular: 'pack', plural: 'packs' },
  packs: { singular: 'pack', plural: 'packs' },
  packet: { singular: 'packet', plural: 'packets' },
  packets: { singular: 'packet', plural: 'packets' },
  pouch: { singular: 'pouch', plural: 'pouches' },
  pouches: { singular: 'pouch', plural: 'pouches' },
  carton: { singular: 'carton', plural: 'cartons' },
  cartons: { singular: 'carton', plural: 'cartons' },
  bottle: { singular: 'bottle', plural: 'bottles' },
  bottles: { singular: 'bottle', plural: 'bottles' },
  tub: { singular: 'tub', plural: 'tubs' },
  tubs: { singular: 'tub', plural: 'tubs' },
  sachet: { singular: 'sachet', plural: 'sachets' },
  sachets: { singular: 'sachet', plural: 'sachets' },
  box: { singular: 'box', plural: 'boxes' },
  boxes: { singular: 'box', plural: 'boxes' },
};

const CONTAINER_WORDS_PATTERN =
  'tin|tins|can|cans|jar|jars|pot|pots|pack|packs|packet|packets|pouch|pouches|carton|cartons|bottle|bottles|tub|tubs|sachet|sachets|box|boxes';

const WEIGHT_VOL_UNITS_PATTERN = 'kg|g|grams?|ml|cl|l|litres?|oz|lb';

function pluralizeContainer(rawContainer: string, count: number): string {
  const entry = CONTAINER_PLURALS[rawContainer.toLowerCase()];
  if (!entry) return rawContainer;
  return Math.abs(count - 1) < 1e-6 ? entry.singular : entry.plural;
}

function normalizeUnitLabel(unit: string): string {
  const lower = unit.toLowerCase();
  if (lower === 'gram' || lower === 'grams') return 'g';
  if (lower === 'litre' || lower === 'litres') return 'l';
  return lower;
}

function formatWeightedContainer(
  baseCount: number,
  unitVal: number,
  rawUnit: string,
  rawContainer: string,
  ratio: number,
  extraTail = ''
): string {
  const scaledCount = baseCount * ratio;
  const totalWeight = scaledCount * unitVal;
  const unitLabel = normalizeUnitLabel(rawUnit);
  const weightStr = `${formatScaledValue(totalWeight, unitLabel)}${unitLabel}`;
  const countStr = formatScaledValue(scaledCount, '');
  const containerStr = pluralizeContainer(rawContainer, scaledCount);
  const cleanedTail = extraTail.replace(/^\s*of\b/i, '').trim();
  const suffix = cleanedTail ? ` ${cleanedTail}` : '';
  return `${weightStr} (${countStr} ${containerStr})${suffix}`;
}

/**
 * Dynamically scales a recipe ingredient quantity (supporting fractions, mixed numbers,
 * decimals, ranges like "2-3", metric units, weighted containers like "400g tin" -> "1600g (4 tins)",
 * and weightless packs like "1 pack" -> "2 packs") for any target portion size.
 */
export function scaleIngredientAmount(
  amount: string,
  baseServings: number,
  targetServings: number
): string {
  const raw = (amount || '').trim();
  if (!raw) return '';

  const validRatio =
    Number.isFinite(baseServings) &&
    Number.isFinite(targetServings) &&
    baseServings > 0 &&
    targetServings > 0;
  const ratio = validRatio ? targetServings / baseServings : 1;

  const normalized = replaceUnicodeFractions(raw);

  // Weighted container pattern 1: "[count x] 400g tin [extra]" or "400g tin"
  const weightedContainerRe = new RegExp(
    `^(?:(\\d+(?:\\s+\\d+\\s*\\/\\s*\\d+|\\s*\\/\\s*\\d+|\\.\\d+)?)(?:\\s*[x×]\\s*|\\s+))?(\\d+(?:\\s+\\d+\\s*\\/\\s*\\d+|\\s*\\/\\s*\\d+|\\.\\d+)?)\\s*(${WEIGHT_VOL_UNITS_PATTERN})\\s+(${CONTAINER_WORDS_PATTERN})\\b(.*)$`,
    'i'
  );
  const weightedMatch = normalized.match(weightedContainerRe);
  if (weightedMatch) {
    const baseCount = weightedMatch[1] ? parseSingleNumber(weightedMatch[1]) : 1;
    const unitVal = parseSingleNumber(weightedMatch[2]);
    if (baseCount !== null && unitVal !== null) {
      return formatWeightedContainer(
        baseCount,
        unitVal,
        weightedMatch[3],
        weightedMatch[4],
        ratio,
        weightedMatch[5] || ''
      );
    }
  }

  // Weighted container pattern 2: "1 tin (400g)" or "2 tins (400g each)"
  const parenContainerRe = new RegExp(
    `^(\\d+(?:\\s+\\d+\\s*\\/\\s*\\d+|\\s*\\/\\s*\\d+|\\.\\d+)?)\\s*(?:[x×]\\s*)?(${CONTAINER_WORDS_PATTERN})\\s*\\(\\s*(\\d+(?:\\.\\d+)?)\\s*(${WEIGHT_VOL_UNITS_PATTERN})(?:\\s*each)?\\s*\\)(.*)$`,
    'i'
  );
  const parenMatch = normalized.match(parenContainerRe);
  if (parenMatch) {
    const baseCount = parseSingleNumber(parenMatch[1]);
    const unitVal = parseSingleNumber(parenMatch[3]);
    if (baseCount !== null && unitVal !== null) {
      return formatWeightedContainer(
        baseCount,
        unitVal,
        parenMatch[4],
        parenMatch[2],
        ratio,
        parenMatch[5] || ''
      );
    }
  }

  if (Math.abs(ratio - 1) < 1e-6) {
    return raw;
  }

  // Weightless container pattern: e.g. "1 pack", "2 tins", "1 packet" -> "2 packs"
  const countContainerRe = new RegExp(
    `^(\\d+(?:\\s+\\d+\\s*\\/\\s*\\d+|\\s*\\/\\s*\\d+|\\.\\d+)?)\\s*(?:[x×]\\s*)?(${CONTAINER_WORDS_PATTERN})\\b(.*)$`,
    'i'
  );
  const countContainerMatch = normalized.match(countContainerRe);
  if (countContainerMatch) {
    const baseCount = parseSingleNumber(countContainerMatch[1]);
    if (baseCount !== null) {
      const scaledCount = baseCount * ratio;
      const countStr = formatScaledValue(scaledCount, '');
      const containerStr = pluralizeContainer(countContainerMatch[2], scaledCount);
      return `${countStr} ${containerStr}${countContainerMatch[3] || ''}`;
    }
  }

  // Range pattern e.g. "2-3 tbsp" or "2 to 3 cloves"
  const rangeMatch = normalized.match(
    /^(\d+(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+|\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+|\.\d+)?)(.*)$/i
  );
  if (rangeMatch) {
    const low = parseSingleNumber(rangeMatch[1]);
    const high = parseSingleNumber(rangeMatch[2]);
    const tail = rangeMatch[3] || '';
    if (low !== null && high !== null) {
      const scaledLow = formatScaledValue(low * ratio, tail);
      const scaledHigh = formatScaledValue(high * ratio, tail);
      const sep = normalized.includes(' to ') ? ' to ' : '–';
      return `${scaledLow}${sep}${scaledHigh}${tail}`;
    }
  }

  // Multiplier pattern e.g. "2 x 150g fillets" -> scale the leading count
  const multiMatch = normalized.match(
    /^(\d+(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+|\.\d+)?)(\s*[x×]\s*.+)$/i
  );
  if (multiMatch) {
    const count = parseSingleNumber(multiMatch[1]);
    if (count !== null) {
      return `${formatScaledValue(count * ratio, '')}${multiMatch[2]}`;
    }
  }

  // Standard leading number/fraction + optional unit
  const leadMatch = normalized.match(
    /^(\d+(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+|\.\d+)?)(.*)$/
  );
  if (!leadMatch) {
    return raw;
  }

  const parsed = parseSingleNumber(leadMatch[1]);
  if (parsed === null) return raw;

  const tail = leadMatch[2] || '';
  return `${formatScaledValue(parsed * ratio, tail)}${tail}`;
}

/**
 * Scales both amount and item together so split formats like amount="400g" + item="tin of chopped tomatoes"
 * render as "1600g (4 tins)" + "chopped tomatoes", and weightless amount="1" + item="pack of halloumi"
 * render as "2 packs" + "halloumi".
 */
export function formatScaledIngredient(
  amount: string,
  item: string,
  baseServings: number,
  targetServings: number
): { amount: string; item: string } {
  const rawAmount = (amount || '').trim();
  const rawItem = (item || '').trim();
  if (!rawAmount) {
    return { amount: '', item: rawItem };
  }

  const validRatio =
    Number.isFinite(baseServings) &&
    Number.isFinite(targetServings) &&
    baseServings > 0 &&
    targetServings > 0;
  const ratio = validRatio ? targetServings / baseServings : 1;

  const normalizedAmount = replaceUnicodeFractions(rawAmount);

  // Check split weighted container: amount="400g" (or "2 x 400g") and item="tin of chopped tomatoes"
  const itemContainerRe = new RegExp(
    `^(${CONTAINER_WORDS_PATTERN})\\b(?:\\s+of\\b)?\\s+(.+)$`,
    'i'
  );
  const itemContainerMatch = rawItem.match(itemContainerRe);

  if (itemContainerMatch) {
    const pureWeightRe = new RegExp(
      `^(?:(\\d+(?:\\s+\\d+\\s*\\/\\s*\\d+|\\s*\\/\\s*\\d+|\\.\\d+)?)(?:\\s*[x×]\\s*|\\s+))?(\\d+(?:\\s+\\d+\\s*\\/\\s*\\d+|\\s*\\/\\s*\\d+|\\.\\d+)?)\\s*(${WEIGHT_VOL_UNITS_PATTERN})$`,
      'i'
    );
    const pureWeightMatch = normalizedAmount.match(pureWeightRe);
    if (pureWeightMatch) {
      const baseCount = pureWeightMatch[1] ? parseSingleNumber(pureWeightMatch[1]) : 1;
      const unitVal = parseSingleNumber(pureWeightMatch[2]);
      if (baseCount !== null && unitVal !== null) {
        return {
          amount: formatWeightedContainer(
            baseCount,
            unitVal,
            pureWeightMatch[3],
            itemContainerMatch[1],
            ratio
          ),
          item: itemContainerMatch[2].trim(),
        };
      }
    }

    // Split weightless container: amount="1" and item="pack of halloumi"
    const pureCountMatch = normalizedAmount.match(
      /^(\d+(?:\s+\d+\s*\/\s*\d+|\s*\/\s*\d+|\.\d+)?)$/
    );
    if (pureCountMatch) {
      const baseCount = parseSingleNumber(pureCountMatch[1]);
      if (baseCount !== null) {
        const scaledCount = baseCount * ratio;
        return {
          amount: `${formatScaledValue(scaledCount, '')} ${pluralizeContainer(
            itemContainerMatch[1],
            scaledCount
          )}`,
          item: itemContainerMatch[2].trim(),
        };
      }
    }
  }

  return {
    amount: scaleIngredientAmount(rawAmount, baseServings, targetServings),
    item: rawItem,
  };
}

