import type {
  NutritionBasis,
  NutritionMetrics,
  ProductData,
  ProductNutrition,
} from '../types/allergen';

export type TrafficLightColor = 'green' | 'amber' | 'red';

export type TrafficLightKey = 'fat' | 'saturatedFat' | 'sugars' | 'salt';

export interface ParsedPackQuantity {
  basis: NutritionBasis;
  unit: 'g' | 'ml';
  totalAmount: number;
  packCount: number | null;
  perItemAmount: number | null;
  label: string;
  perItemLabel: string | null;
}

export interface TrafficLightItem {
  key: TrafficLightKey;
  label: string;
  shortLabel: string;
  per100Value: number | null;
  perServingValue: number | null;
  color: TrafficLightColor | null;
  ratingLabel: 'Low' | 'Medium' | 'High' | null;
  shortRatingLabel: 'Low' | 'Med' | 'High' | null;
  exceededServingCap: boolean;
}

export interface PositiveNutrientClaim {
  nutrient: 'protein' | 'fibre';
  level: 'high' | 'source';
  label: string;
}

export interface NutritionBreakdownRow {
  key: keyof NutritionMetrics;
  label: string;
  unit: 'kcal' | 'g';
  indent?: boolean;
  per100Value: number | null;
  per100SecondaryKj?: number | null;
  perServingValue: number | null;
  perServingSecondaryKj?: number | null;
  fullPackValue: number | null;
  fullPackSecondaryKj?: number | null;
  trafficLight?: TrafficLightItem;
  positiveClaim?: PositiveNutrientClaim | null;
}

export interface EvaluatedNutrition {
  hasNutrition: boolean;
  effectiveBasis: NutritionBasis;
  isDrink: boolean;
  servingSize: string;
  parsedPack: ParsedPackQuantity | null;
  fullPackEnergy: {
    kcal: number | null;
    kj: number | null;
    packLabel: string;
    perItemKcal: number | null;
    perItemKj: number | null;
    perItemLabel: string | null;
  } | null;
  per100Energy: {
    kcal: number | null;
    kj: number | null;
  };
  perServingEnergy: {
    kcal: number | null;
    kj: number | null;
  } | null;
  trafficLights: TrafficLightItem[];
  positiveClaims: PositiveNutrientClaim[];
  hasPerServingColumn: boolean;
  hasFullPackColumn: boolean;
  rows: NutritionBreakdownRow[];
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return null;
}

function convertToBaseAmount(
  amount: number,
  rawUnit: string
): { amount: number; unit: 'g' | 'ml'; basis: NutritionBasis } | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const u = rawUnit.toLowerCase();
  if (u === 'kg') {
    return { amount: amount * 1000, unit: 'g', basis: '100g' };
  }
  if (u === 'g') {
    return { amount, unit: 'g', basis: '100g' };
  }
  if (u === 'l' || u === 'litre' || u === 'litres') {
    return { amount: amount * 1000, unit: 'ml', basis: '100ml' };
  }
  if (u === 'cl') {
    return { amount: amount * 10, unit: 'ml', basis: '100ml' };
  }
  if (u === 'ml') {
    return { amount, unit: 'ml', basis: '100ml' };
  }
  return null;
}

function formatAmountLabel(amount: number, unit: 'g' | 'ml'): string {
  const rounded = Math.round(amount * 10) / 10;
  if (unit === 'g' && rounded >= 1000) {
    const kg = Math.round((rounded / 1000) * 100) / 100;
    return `${kg}kg`;
  }
  if (unit === 'ml' && rounded >= 1000) {
    const l = Math.round((rounded / 1000) * 100) / 100;
    return `${l}L`;
  }
  return `${rounded}${unit}`;
}

/**
 * Parses product net weight or volume from `product.quantity` (e.g. "45g", "1.5kg", "500ml", "1L", "4 x 125g").
 */
export function parseQuantityForNutrition(raw?: string | null): ParsedPackQuantity | null {
  if (!raw || typeof raw !== 'string') return null;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;

  const multipackMatch = normalized.match(
    /\b(\d{1,3})\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|litres?|l)\b/i
  );
  if (multipackMatch) {
    const count = Number.parseInt(multipackMatch[1], 10);
    const eachRaw = Number.parseFloat(multipackMatch[2].replace(',', '.'));
    const converted = convertToBaseAmount(eachRaw, multipackMatch[3]);
    if (converted && count >= 1 && count <= 100) {
      const totalAmount = converted.amount * count;
      if (totalAmount > 0 && totalAmount <= 100000) {
        const perItemLabel = formatAmountLabel(converted.amount, converted.unit);
        const totalLabel = formatAmountLabel(totalAmount, converted.unit);
        return {
          basis: converted.basis,
          unit: converted.unit,
          totalAmount,
          packCount: count,
          perItemAmount: converted.amount,
          label: `${count} × ${perItemLabel} (${totalLabel})`,
          perItemLabel,
        };
      }
    }
  }

  const singleMatch = normalized.match(
    /(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|litres?|l)\b/i
  );
  if (singleMatch) {
    const val = Number.parseFloat(singleMatch[1].replace(',', '.'));
    const converted = convertToBaseAmount(val, singleMatch[2]);
    if (converted && converted.amount > 0 && converted.amount <= 100000) {
      return {
        basis: converted.basis,
        unit: converted.unit,
        totalAmount: converted.amount,
        packCount: null,
        perItemAmount: null,
        label: formatAmountLabel(converted.amount, converted.unit),
        perItemLabel: null,
      };
    }
  }

  return null;
}

export function parseServingSizeGramsOrMl(
  servingSize?: string | null
): { amount: number; basis: NutritionBasis } | null {
  if (!servingSize || typeof servingSize !== 'string') return null;
  const match = servingSize
    .replace(/\s+/g, ' ')
    .match(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|litres?|l)\b/i);
  if (!match) return null;
  const val = Number.parseFloat(match[1].replace(',', '.'));
  const converted = convertToBaseAmount(val, match[2]);
  if (!converted) return null;
  return { amount: converted.amount, basis: converted.basis };
}

function isLikelyDrinkProduct(product: ProductData, nutrition: ProductNutrition, parsedPack: ParsedPackQuantity | null): boolean {
  if (nutrition.basis === '100ml') return true;
  const catHay = `${product.categories || ''} ${(product.categoriesTags || []).join(' ')}`.toLowerCase();
  const drinkCategoryHit =
    /\b(beverage|beverages|drink|drinks|juice|juices|smoothie|smoothies|soda|sodas|soft-drinks|carbonated|cola|lemonade|water|waters|tea|teas|coffee|coffees|milk|milks|plant-milk|milkshake|squash|cordial|beer|lager|cider|wine)\b/.test(
      catHay
    );
  if (parsedPack?.basis === '100ml' && drinkCategoryHit) {
    return true;
  }
  const servingParsed = parseServingSizeGramsOrMl(nutrition.servingSize);
  if (servingParsed?.basis === '100ml' && drinkCategoryHit) {
    return true;
  }
  return false;
}

interface Cutoffs {
  lowMax: number;
  medMax: number;
  portionRedMinAmount: number;
  portionRedOver: number;
}

const FOOD_CUTOFFS: Record<TrafficLightKey, Cutoffs> = {
  fat: { lowMax: 3.0, medMax: 17.5, portionRedMinAmount: 100, portionRedOver: 21.0 },
  saturatedFat: { lowMax: 1.5, medMax: 5.0, portionRedMinAmount: 100, portionRedOver: 6.0 },
  sugars: { lowMax: 5.0, medMax: 22.5, portionRedMinAmount: 100, portionRedOver: 27.0 },
  salt: { lowMax: 0.3, medMax: 1.5, portionRedMinAmount: 100, portionRedOver: 1.8 },
};

const DRINK_CUTOFFS: Record<TrafficLightKey, Cutoffs> = {
  fat: { lowMax: 1.5, medMax: 8.75, portionRedMinAmount: 150, portionRedOver: 10.5 },
  saturatedFat: { lowMax: 0.75, medMax: 2.5, portionRedMinAmount: 150, portionRedOver: 3.0 },
  sugars: { lowMax: 2.5, medMax: 11.25, portionRedMinAmount: 150, portionRedOver: 13.5 },
  salt: { lowMax: 0.3, medMax: 0.75, portionRedMinAmount: 150, portionRedOver: 0.9 },
};

function classifyTrafficLight(
  key: TrafficLightKey,
  label: string,
  shortLabel: string,
  per100Val: number | null,
  perServingVal: number | null,
  servingAmount: number | null,
  isDrink: boolean
): TrafficLightItem {
  if (per100Val === null) {
    return {
      key,
      label,
      shortLabel,
      per100Value: null,
      perServingValue: perServingVal,
      color: null,
      ratingLabel: null,
      shortRatingLabel: null,
      exceededServingCap: false,
    };
  }

  const cutoffs = isDrink ? DRINK_CUTOFFS[key] : FOOD_CUTOFFS[key];
  let color: TrafficLightColor =
    per100Val <= cutoffs.lowMax
      ? 'green'
      : per100Val <= cutoffs.medMax
        ? 'amber'
        : 'red';

  let exceededServingCap = false;
  if (
    color !== 'red' &&
    perServingVal !== null &&
    servingAmount !== null &&
    servingAmount > cutoffs.portionRedMinAmount &&
    perServingVal > cutoffs.portionRedOver
  ) {
    color = 'red';
    exceededServingCap = true;
  }

  const ratingLabel = color === 'green' ? 'Low' : color === 'amber' ? 'Medium' : 'High';
  const shortRatingLabel = color === 'green' ? 'Low' : color === 'amber' ? 'Med' : 'High';

  return {
    key,
    label,
    shortLabel,
    per100Value: per100Val,
    perServingValue: perServingVal,
    color,
    ratingLabel,
    shortRatingLabel,
    exceededServingCap,
  };
}

function evaluatePositiveClaims(per100: NutritionMetrics): PositiveNutrientClaim[] {
  const claims: PositiveNutrientClaim[] = [];
  const kcal = toFiniteNumber(per100.energyKcal);
  const protein = toFiniteNumber(per100.protein);
  const fibre = toFiniteNumber(per100.fibre);

  if (protein !== null && protein >= 1.0) {
    const pctFromProtein = kcal !== null && kcal > 0 ? (protein * 4) / kcal : null;
    if (
      (pctFromProtein !== null && pctFromProtein >= 0.2) ||
      ((kcal === null || kcal === 0) && protein >= 10)
    ) {
      claims.push({ nutrient: 'protein', level: 'high', label: 'High Protein' });
    } else if (
      (pctFromProtein !== null && pctFromProtein >= 0.12) ||
      ((kcal === null || kcal === 0) && protein >= 6)
    ) {
      claims.push({ nutrient: 'protein', level: 'source', label: 'Source of Protein' });
    }
  }

  if (fibre !== null && fibre >= 1.5) {
    const per100Kcal = kcal !== null && kcal > 0 ? (fibre / kcal) * 100 : null;
    if (fibre >= 6 || (per100Kcal !== null && per100Kcal >= 3)) {
      claims.push({ nutrient: 'fibre', level: 'high', label: 'High Fibre' });
    } else if (fibre >= 3 || (per100Kcal !== null && per100Kcal >= 1.5)) {
      claims.push({ nutrient: 'fibre', level: 'source', label: 'Source of Fibre' });
    }
  }

  return claims;
}

function roundNutrient(value: number, decimals = 1): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function scaleForPack(valuePer100: number | null, totalAmount: number | null, decimals = 1): number | null {
  if (valuePer100 === null || totalAmount === null) return null;
  return roundNutrient((valuePer100 * totalAmount) / 100, decimals);
}

export function hasAnyNutritionMetric(metrics?: NutritionMetrics | null): boolean {
  if (!metrics) return false;
  return (
    toFiniteNumber(metrics.energyKcal) !== null ||
    toFiniteNumber(metrics.energyKj) !== null ||
    toFiniteNumber(metrics.fat) !== null ||
    toFiniteNumber(metrics.saturatedFat) !== null ||
    toFiniteNumber(metrics.carbohydrates) !== null ||
    toFiniteNumber(metrics.sugars) !== null ||
    toFiniteNumber(metrics.fibre) !== null ||
    toFiniteNumber(metrics.protein) !== null ||
    toFiniteNumber(metrics.salt) !== null
  );
}

export function formatNutrientGrams(value: number | null, decimals = 1): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.1 && decimals === 1) {
    return `${roundNutrient(value, 2)}g`;
  }
  return `${roundNutrient(value, decimals)}g`;
}

export function evaluateNutrition(product: ProductData): EvaluatedNutrition {
  const parsedPack = parseQuantityForNutrition(product.quantity);
  const nutrition = product.nutrition;

  if (!nutrition || !hasAnyNutritionMetric(nutrition.per100)) {
    const fallbackBasis: NutritionBasis = parsedPack?.basis || '100g';
    return {
      hasNutrition: false,
      effectiveBasis: fallbackBasis,
      isDrink: fallbackBasis === '100ml',
      servingSize: '',
      parsedPack,
      fullPackEnergy: null,
      per100Energy: { kcal: null, kj: null },
      perServingEnergy: null,
      trafficLights: [],
      positiveClaims: [],
      hasPerServingColumn: false,
      hasFullPackColumn: false,
      rows: [],
    };
  }

  const isDrink = isLikelyDrinkProduct(product, nutrition, parsedPack);
  const effectiveBasis: NutritionBasis = isDrink ? '100ml' : nutrition.basis;
  const per100 = nutrition.per100;
  const perServing = hasAnyNutritionMetric(nutrition.perServing) ? nutrition.perServing! : null;
  const servingParsed = parseServingSizeGramsOrMl(nutrition.servingSize);
  const servingAmount =
    servingParsed && servingParsed.basis === effectiveBasis ? servingParsed.amount : null;

  const packMatchesBasis = Boolean(parsedPack && parsedPack.basis === effectiveBasis);
  const packAmount = packMatchesBasis && parsedPack ? parsedPack.totalAmount : null;

  const per100Kcal = toFiniteNumber(per100.energyKcal);
  const per100Kj =
    toFiniteNumber(per100.energyKj) ??
    (per100Kcal !== null ? Math.round(per100Kcal * 4.184) : null);

  const perServingKcal = perServing ? toFiniteNumber(perServing.energyKcal) : null;
  const perServingKj = perServing
    ? toFiniteNumber(perServing.energyKj) ??
      (perServingKcal !== null ? Math.round(perServingKcal * 4.184) : null)
    : null;

  const fullPackKcal =
    packAmount !== null && per100Kcal !== null
      ? Math.round((per100Kcal * packAmount) / 100)
      : null;
  const fullPackKj =
    packAmount !== null && per100Kj !== null
      ? Math.round((per100Kj * packAmount) / 100)
      : null;

  const perItemKcal =
    packMatchesBasis &&
    parsedPack?.packCount &&
    parsedPack.packCount > 1 &&
    parsedPack.perItemAmount &&
    per100Kcal !== null
      ? Math.round((per100Kcal * parsedPack.perItemAmount) / 100)
      : null;
  const perItemKj =
    packMatchesBasis &&
    parsedPack?.packCount &&
    parsedPack.packCount > 1 &&
    parsedPack.perItemAmount &&
    per100Kj !== null
      ? Math.round((per100Kj * parsedPack.perItemAmount) / 100)
      : null;

  const fullPackEnergy =
    packMatchesBasis && parsedPack && (fullPackKcal !== null || fullPackKj !== null)
      ? {
          kcal: fullPackKcal,
          kj: fullPackKj,
          packLabel: parsedPack.label,
          perItemKcal,
          perItemKj,
          perItemLabel: parsedPack.perItemLabel,
        }
      : null;

  const trafficLights: TrafficLightItem[] = [
    classifyTrafficLight(
      'fat',
      'Fat',
      'Fat',
      toFiniteNumber(per100.fat),
      perServing ? toFiniteNumber(perServing.fat) : null,
      servingAmount,
      isDrink
    ),
    classifyTrafficLight(
      'saturatedFat',
      'Saturates',
      'Sat Fat',
      toFiniteNumber(per100.saturatedFat),
      perServing ? toFiniteNumber(perServing.saturatedFat) : null,
      servingAmount,
      isDrink
    ),
    classifyTrafficLight(
      'sugars',
      'Sugars',
      'Sugars',
      toFiniteNumber(per100.sugars),
      perServing ? toFiniteNumber(perServing.sugars) : null,
      servingAmount,
      isDrink
    ),
    classifyTrafficLight(
      'salt',
      'Salt',
      'Salt',
      toFiniteNumber(per100.salt),
      perServing ? toFiniteNumber(perServing.salt) : null,
      servingAmount,
      isDrink
    ),
  ];

  const positiveClaims = evaluatePositiveClaims(per100);
  const tlMap = new Map(trafficLights.map((t) => [t.key, t]));
  const proteinClaim = positiveClaims.find((c) => c.nutrient === 'protein') || null;
  const fibreClaim = positiveClaims.find((c) => c.nutrient === 'fibre') || null;

  const hasPerServingColumn = Boolean(perServing);
  const hasFullPackColumn = Boolean(packMatchesBasis && packAmount !== null);

  const rows: NutritionBreakdownRow[] = [
    {
      key: 'energyKcal',
      label: 'Energy',
      unit: 'kcal',
      per100Value: per100Kcal !== null ? Math.round(per100Kcal) : null,
      per100SecondaryKj: per100Kj !== null ? Math.round(per100Kj) : null,
      perServingValue: perServingKcal !== null ? Math.round(perServingKcal) : null,
      perServingSecondaryKj: perServingKj !== null ? Math.round(perServingKj) : null,
      fullPackValue: fullPackKcal,
      fullPackSecondaryKj: fullPackKj,
    },
    {
      key: 'fat',
      label: 'Fat',
      unit: 'g',
      per100Value: toFiniteNumber(per100.fat),
      perServingValue: perServing ? toFiniteNumber(perServing.fat) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.fat), packAmount, 1),
      trafficLight: tlMap.get('fat'),
    },
    {
      key: 'saturatedFat',
      label: 'of which Saturates',
      unit: 'g',
      indent: true,
      per100Value: toFiniteNumber(per100.saturatedFat),
      perServingValue: perServing ? toFiniteNumber(perServing.saturatedFat) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.saturatedFat), packAmount, 1),
      trafficLight: tlMap.get('saturatedFat'),
    },
    {
      key: 'carbohydrates',
      label: 'Carbohydrate',
      unit: 'g',
      per100Value: toFiniteNumber(per100.carbohydrates),
      perServingValue: perServing ? toFiniteNumber(perServing.carbohydrates) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.carbohydrates), packAmount, 1),
    },
    {
      key: 'sugars',
      label: 'of which Sugars',
      unit: 'g',
      indent: true,
      per100Value: toFiniteNumber(per100.sugars),
      perServingValue: perServing ? toFiniteNumber(per100.sugars) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.sugars), packAmount, 1),
      trafficLight: tlMap.get('sugars'),
    },
    {
      key: 'fibre',
      label: 'Fibre',
      unit: 'g',
      per100Value: toFiniteNumber(per100.fibre),
      perServingValue: perServing ? toFiniteNumber(perServing.fibre) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.fibre), packAmount, 1),
      positiveClaim: fibreClaim,
    },
    {
      key: 'protein',
      label: 'Protein',
      unit: 'g',
      per100Value: toFiniteNumber(per100.protein),
      perServingValue: perServing ? toFiniteNumber(perServing.protein) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.protein), packAmount, 1),
      positiveClaim: proteinClaim,
    },
    {
      key: 'salt',
      label: 'Salt',
      unit: 'g',
      per100Value: toFiniteNumber(per100.salt),
      perServingValue: perServing ? toFiniteNumber(perServing.salt) : null,
      fullPackValue: scaleForPack(toFiniteNumber(per100.salt), packAmount, 2),
      trafficLight: tlMap.get('salt'),
    },
  ];

  return {
    hasNutrition: true,
    effectiveBasis,
    isDrink,
    servingSize: (nutrition.servingSize || '').trim(),
    parsedPack,
    fullPackEnergy,
    per100Energy: { kcal: per100Kcal !== null ? Math.round(per100Kcal) : null, kj: per100Kj !== null ? Math.round(per100Kj) : null },
    perServingEnergy: perServing ? { kcal: perServingKcal !== null ? Math.round(perServingKcal) : null, kj: perServingKj !== null ? Math.round(perServingKj) : null } : null,
    trafficLights,
    positiveClaims,
    hasPerServingColumn,
    hasFullPackColumn,
    rows,
  };
}
