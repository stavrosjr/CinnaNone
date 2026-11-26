import { ALLERGEN_PRESETS, classifyProductType, createDefaultProfile } from './allergenEngine';
import { normalizeRecipeCategory } from './recipeUtils';
import type {
  AiDietaryCheckResult,
  DietaryPreference,
  MeasurementUnitDefault,
  PantryMark,
  RecipeChecklistItem,
  RecipeIngredientItem,
  RecipeItemStorePrice,
  SavedRecipe,
  ScanHistoryItem,
  ShoppingListItem,
  UserProfile,
} from '../types/allergen';

const PROFILES_KEY = 'cinnanone_profiles_v2';
const ACTIVE_PROFILE_KEY = 'cinnanone_active_profile_v2';
const HISTORY_KEY = 'cinnanone_history_v2';
const PANTRY_KEY = 'cinnanone_pantry_v2';
const SHOPPING_LIST_KEY = 'cinnanone_shopping_list_v1';
const RECIPE_CHECKLIST_KEY = 'cinnanone_recipe_checklist_v1';
const RECIPE_SUPERMARKETS_KEY = 'cinnanone_recipe_supermarkets_v1';
const RECIPE_BOOK_KEY = 'cinnanone_recipe_book_v1';
const DEFAULT_MEASUREMENT_UNIT_KEY = 'cinnanone_default_measurement_unit_v1';
const RECIPE_VIEW_MODE_KEY = 'cinnanone_recipe_view_mode_v1';
const HISTORY_VIEW_MODE_KEY = 'cinnanone_history_view_mode_v1';
const SHARED_RECIPE_IDS_KEY = 'cinnanone_shared_recipe_ids_v1';
const RECIPE_DIETARY_FLAG_KEY = 'cinnanone_recipe_dietary_flag_v1';

export const MAIN_UK_SUPERMARKETS: Array<{ slug: string; name: string }> = [
  { slug: 'tesco', name: 'Tesco' },
  { slug: 'sainsburys', name: "Sainsbury's" },
  { slug: 'asda', name: 'Asda' },
  { slug: 'morrisons', name: 'Morrisons' },
  { slug: 'aldi', name: 'Aldi' },
  { slug: 'lidl', name: 'Lidl' },
  { slug: 'waitrose', name: 'Waitrose' },
  { slug: 'ocado', name: 'Ocado' },
];

const MAIN_SUPERMARKET_SLUG_SET = new Set(MAIN_UK_SUPERMARKETS.map((s) => s.slug));

export function loadSelectedRecipeSupermarkets(): string[] {
  try {
    const raw = localStorage.getItem(RECIPE_SUPERMARKETS_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (slug): slug is string => typeof slug === 'string' && MAIN_SUPERMARKET_SLUG_SET.has(slug)
    );
    return Array.from(new Set(valid));
  } catch {
    return [];
  }
}

export function saveSelectedRecipeSupermarkets(slugs: string[]): void {
  try {
    const valid = Array.from(
      new Set(slugs.filter((slug) => MAIN_SUPERMARKET_SLUG_SET.has(slug)))
    );
    localStorage.setItem(RECIPE_SUPERMARKETS_KEY, JSON.stringify(valid));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRecipeBook(): SavedRecipe[] {
  try {
    const raw = localStorage.getItem(RECIPE_BOOK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (r): r is SavedRecipe =>
          Boolean(r) &&
          typeof r.id === 'string' &&
          typeof r.title === 'string' &&
          r.title.trim().length > 0 &&
          Array.isArray(r.ingredients) &&
          Array.isArray(r.steps) &&
          (r.ingredients.length > 0 || r.steps.length > 0)
      )
      .map((r) => {
        const ingredients: RecipeIngredientItem[] = r.ingredients
          .filter((i): i is RecipeIngredientItem => Boolean(i) && typeof i.item === 'string')
          .map((i) => ({
            item: i.item.trim(),
            amount: typeof i.amount === 'string' ? i.amount.trim() : '',
            isPlantBased: Boolean(i.isPlantBased),
            vegetarianSwap: typeof i.vegetarianSwap === 'string' ? i.vegetarianSwap.trim() : '',
            veganSwap: typeof i.veganSwap === 'string' ? i.veganSwap.trim() : '',
            originalItem: typeof i.originalItem === 'string' ? i.originalItem.trim() : undefined,
            originalAmount:
              typeof i.originalAmount === 'string' ? i.originalAmount.trim() : undefined,
            ukEquivalentNote:
              typeof i.ukEquivalentNote === 'string' ? i.ukEquivalentNote.trim() : undefined,
            isUkConverted: Boolean(i.isUkConverted),
            section:
              typeof i.section === 'string' && i.section.trim() ? i.section.trim() : undefined,
            variation:
              i.variation === 'meat' || i.variation === 'veg' ? i.variation : 'all',
          }));

        const cleanSteps = r.steps.filter(
          (s): s is string => typeof s === 'string' && s.trim().length > 0
        );
        const rawStepVars = Array.isArray(r.stepVariations) ? r.stepVariations : [];
        const stepVariations =
          rawStepVars.length > 0
            ? cleanSteps.map((_, idx) =>
                rawStepVars[idx] === 'meat' || rawStepVars[idx] === 'veg'
                  ? rawStepVars[idx]
                  : ('all' as const)
              )
            : undefined;

        return {
          id: r.id,
          title: r.title.trim(),
          summary: typeof r.summary === 'string' ? r.summary.trim() : '',
          prepTimeMinutes:
            typeof r.prepTimeMinutes === 'number' && r.prepTimeMinutes >= 0
              ? Math.round(r.prepTimeMinutes)
              : 10,
          cookTimeMinutes:
            typeof r.cookTimeMinutes === 'number' && r.cookTimeMinutes >= 0
              ? Math.round(r.cookTimeMinutes)
              : 20,
          servings:
            typeof r.servings === 'number' && r.servings >= 1 ? Math.round(r.servings) : 2,
          matchedUserIngredients: Array.isArray(r.matchedUserIngredients)
            ? r.matchedUserIngredients.filter((s): s is string => typeof s === 'string')
            : [],
          ingredients,
          steps: cleanSteps,
          stepVariations,
          bookStatus: r.bookStatus === 'try_later' ? 'try_later' : 'favourite',
          category: normalizeRecipeCategory(r.category),
          source:
            r.source === 'custom' ||
            r.source === 'url' ||
            r.source === 'ocr' ||
            r.source === 'copycat'
              ? r.source
              : 'ai',
          sourceUrl: typeof r.sourceUrl === 'string' ? r.sourceUrl : undefined,
          hasNonUkOrigin: Boolean(r.hasNonUkOrigin),
          originalTemperatureNote:
            typeof r.originalTemperatureNote === 'string'
              ? r.originalTemperatureNote
              : undefined,
          originalSteps: Array.isArray(r.originalSteps)
            ? r.originalSteps.filter((s): s is string => typeof s === 'string')
            : undefined,
          notes: typeof r.notes === 'string' ? r.notes : undefined,
          savedAt: typeof r.savedAt === 'string' ? r.savedAt : new Date().toISOString(),
          updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString(),
        };
      });
  } catch {
    return [];
  }
}

export function saveRecipeBook(recipes: SavedRecipe[]): void {
  try {
    localStorage.setItem(RECIPE_BOOK_KEY, JSON.stringify(recipes));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDefaultMeasurementUnit(): MeasurementUnitDefault {
  try {
    const raw = localStorage.getItem(DEFAULT_MEASUREMENT_UNIT_KEY);
    return raw === 'original' ? 'original' : 'uk';
  } catch {
    return 'uk';
  }
}

export function saveDefaultMeasurementUnit(unit: MeasurementUnitDefault): void {
  try {
    localStorage.setItem(DEFAULT_MEASUREMENT_UNIT_KEY, unit);
  } catch {
    // Ignore storage errors
  }
}

export function loadRecipeViewMode(): 'list' | 'tiles' {
  try {
    const raw = localStorage.getItem(RECIPE_VIEW_MODE_KEY);
    return raw === 'tiles' ? 'tiles' : 'list';
  } catch {
    return 'list';
  }
}

export function saveRecipeViewMode(mode: 'list' | 'tiles'): void {
  try {
    localStorage.setItem(RECIPE_VIEW_MODE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function loadHistoryViewMode(): 'list' | 'tiles' {
  try {
    const raw = localStorage.getItem(HISTORY_VIEW_MODE_KEY);
    return raw === 'tiles' ? 'tiles' : 'list';
  } catch {
    return 'list';
  }
}

export function saveHistoryViewMode(mode: 'list' | 'tiles'): void {
  try {
    localStorage.setItem(HISTORY_VIEW_MODE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function loadSharedRecipeIdsMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SHARED_RECIPE_IDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSharedRecipeId(recipeId: string, shareId: string): void {
  try {
    const current = loadSharedRecipeIdsMap();
    current[recipeId] = shareId;
    localStorage.setItem(SHARED_RECIPE_IDS_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors
  }
}

export function removeSharedRecipeId(recipeId: string): void {
  try {
    const current = loadSharedRecipeIdsMap();
    delete current[recipeId];
    localStorage.setItem(SHARED_RECIPE_IDS_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors
  }
}

export function buildShoppingListItemId(params: {
  id?: string;
  barcode?: string;
  directProductUrl?: string;
  brand?: string;
  title: string;
}): string {
  const cleanBarcode = (params.barcode || '').replace(/[^0-9]/g, '');
  if (cleanBarcode.length >= 7 && cleanBarcode.length <= 14) {
    return `ean_${cleanBarcode}`;
  }
  if (params.directProductUrl) {
    const slug = params.directProductUrl
      .replace(/^https?:\/\/(www\.)?/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 110);
    if (slug.length >= 3) return `url_${slug}`.slice(0, 120);
  }
  if (params.id) {
    const cleanId = params.id.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 120);
    if (cleanId.length >= 3) return cleanId;
  }
  const combined = `${params.brand || ''} ${params.title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 110);
  return `item_${combined || Date.now()}`;
}

export function hydrateProfile(raw: Partial<UserProfile> & { triggers?: UserProfile['triggers'] }): UserProfile {
  const existingMap = new Map((raw.triggers || []).map((t) => [t.id, t]));
  const mergedPresets = ALLERGEN_PRESETS.map((preset) => {
    const saved = existingMap.get(preset.id);
    return {
      id: preset.id,
      name: preset.name,
      kind: saved?.kind ?? preset.defaultKind,
      isCustom: false,
      enabled: saved ? Boolean(saved.enabled) : preset.defaultEnabled,
      description: preset.description,
      directKeywords: [...preset.directKeywords],
      hiddenRiskKeywords: [...preset.hiddenRiskKeywords],
      offTags: [...preset.offTags],
      exclusions: preset.exclusions ? [...preset.exclusions] : [],
      customAliases: saved?.customAliases ?? [],
    };
  });

  const customTriggers = (raw.triggers || []).filter((t) => t.isCustom);

  return {
    id: raw.id || 'default-profile',
    name: raw.name || 'My Dietary Profile',
    dietaryPreference:
      raw.dietaryPreference === 'vegetarian' || raw.dietaryPreference === 'vegan'
        ? raw.dietaryPreference
        : 'none',
    flagMayContain: typeof raw.flagMayContain === 'boolean' ? raw.flagMayContain : true,
    flagHiddenRisks: typeof raw.flagHiddenRisks === 'boolean' ? raw.flagHiddenRisks : true,
    triggers: [...mergedPresets, ...customTriggers],
  };
}

export function loadProfiles(): UserProfile[] {
  try {
    const raw =
      localStorage.getItem(PROFILES_KEY) ||
      localStorage.getItem('labelguard_uk_profiles_v1');
    if (!raw) return [createDefaultProfile()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createDefaultProfile()];
    }
    return parsed.map(hydrateProfile);
  } catch {
    return [createDefaultProfile()];
  }
}

export function saveProfiles(profiles: UserProfile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore quota errors
  }
}

export function loadActiveProfileId(profiles: UserProfile[]): string {
  try {
    const saved =
      localStorage.getItem(ACTIVE_PROFILE_KEY) ||
      localStorage.getItem('labelguard_uk_active_profile_v1');
    if (saved && profiles.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return profiles[0]?.id || 'default-profile';
}

export function saveActiveProfileId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export function loadHistory(): ScanHistoryItem[] {
  try {
    const raw =
      localStorage.getItem(HISTORY_KEY) ||
      localStorage.getItem('labelguard_uk_history_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ({
      ...item,
      productType: item.productType || classifyProductType(item.product || { categories: '', name: item.productName || '' }),
      veganStatus: item.veganStatus || 'unknown',
      vegetarianStatus: item.vegetarianStatus || 'unknown',
    }));
  } catch {
    return [];
  }
}

export function saveHistory(items: ScanHistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPantryMarks(): Record<string, PantryMark> {
  try {
    const raw =
      localStorage.getItem(PANTRY_KEY) ||
      localStorage.getItem('labelguard_uk_pantry_v1');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePantryMarks(marks: Record<string, PantryMark>): void {
  try {
    localStorage.setItem(PANTRY_KEY, JSON.stringify(marks));
  } catch {
    // Ignore storage errors
  }
}

export function loadShoppingList(): ShoppingListItem[] {
  try {
    const raw = localStorage.getItem(SHOPPING_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string');
  } catch {
    return [];
  }
}

export function saveShoppingList(items: ShoppingListItem[]): void {
  try {
    localStorage.setItem(SHOPPING_LIST_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRecipeChecklist(): RecipeChecklistItem[] {
  try {
    const raw = localStorage.getItem(RECIPE_CHECKLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecipeChecklistItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          item.name.trim().length > 0
      )
      .map((item) => {
        const rawQuotes = Array.isArray(item.priceQuotes) ? item.priceQuotes : [];
        const priceQuotes: RecipeItemStorePrice[] = rawQuotes
          .filter(
            (q): q is RecipeItemStorePrice =>
              Boolean(q) &&
              typeof q.storeSlug === 'string' &&
              typeof q.storeName === 'string' &&
              typeof q.price === 'number' &&
              q.price > 0
          )
          .map((q) => ({
            storeSlug: q.storeSlug,
            storeName: q.storeName,
            price: Number(q.price.toFixed(2)),
            loyaltyPrice:
              typeof q.loyaltyPrice === 'number' && q.loyaltyPrice > 0
                ? Number(q.loyaltyPrice.toFixed(2))
                : null,
            loyaltyScheme: typeof q.loyaltyScheme === 'string' ? q.loyaltyScheme : null,
            unitPriceLabel: typeof q.unitPriceLabel === 'string' ? q.unitPriceLabel : null,
            matchedTitle: typeof q.matchedTitle === 'string' ? q.matchedTitle : undefined,
            packSize: typeof q.packSize === 'string' ? q.packSize : undefined,
            storeUrl: typeof q.storeUrl === 'string' ? q.storeUrl : undefined,
          }));
        const status: RecipeChecklistItem['priceStatus'] =
          item.priceStatus === 'loaded' || item.priceStatus === 'unavailable'
            ? item.priceStatus
            : priceQuotes.length > 0
              ? 'loaded'
              : 'idle';

        return {
          id: item.id,
          name: item.name.trim(),
          amount: typeof item.amount === 'string' ? item.amount.trim() : '',
          recipeTitle: typeof item.recipeTitle === 'string' ? item.recipeTitle.trim() : '',
          dietaryMode:
            item.dietaryMode === 'vegetarian' || item.dietaryMode === 'vegan'
              ? item.dietaryMode
              : 'standard',
          checked: Boolean(item.checked),
          addedAt: typeof item.addedAt === 'string' ? item.addedAt : new Date().toISOString(),
          priceQuotes: priceQuotes.length > 0 ? priceQuotes : undefined,
          priceCheckedAt:
            typeof item.priceCheckedAt === 'string' ? item.priceCheckedAt : undefined,
          priceStatus: status,
          matchedProductTitle:
            typeof item.matchedProductTitle === 'string' ? item.matchedProductTitle : undefined,
          matchedPackSize:
            typeof item.matchedPackSize === 'string' ? item.matchedPackSize : undefined,
        };
      });
  } catch {
    return [];
  }
}

export function saveRecipeChecklist(items: RecipeChecklistItem[]): void {
  try {
    localStorage.setItem(RECIPE_CHECKLIST_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

const HISTORY_DEDUPE_WINDOW_MS = 12 * 60 * 60 * 1000;
const MAX_PRICE_HISTORY_POINTS = 25;

export interface ShoppingListSnapshotPatch {
  bestStoreName: string;
  bestPrice: number | null;
  bestUnitPriceLabel?: string;
  bestLoyaltyScheme?: string;
  hasSpecialOffer?: boolean;
  offerSummary?: string;
  offerStoreName?: string;
  offerPrice?: number | null;
  exactCount: number;
  checkedAt: string;
}

export function buildInitialShoppingListItem(
  draft: Omit<ShoppingListItem, 'createdAt'>
): ShoppingListItem {
  const now = new Date().toISOString();
  const checkedAt = draft.lastCheckedAt || (typeof draft.bestPrice === 'number' && draft.bestPrice > 0 ? now : '');
  const initialHistory =
    Array.isArray(draft.priceHistory) && draft.priceHistory.length > 0
      ? draft.priceHistory.slice(-MAX_PRICE_HISTORY_POINTS)
      : typeof draft.bestPrice === 'number' && draft.bestPrice > 0
        ? [
            {
              price: Number(draft.bestPrice.toFixed(2)),
              storeName: draft.bestStoreName || 'Best price',
              isOffer: Boolean(draft.hasSpecialOffer || draft.bestLoyaltyScheme),
              loyaltyScheme: draft.bestLoyaltyScheme || draft.offerSummary || '',
              checkedAt: checkedAt || now,
            },
          ]
        : [];

  const lowestPriceSeen =
    typeof draft.lowestPriceSeen === 'number' && draft.lowestPriceSeen > 0
      ? Number(draft.lowestPriceSeen.toFixed(2))
      : typeof draft.bestPrice === 'number' && draft.bestPrice > 0
        ? Number(draft.bestPrice.toFixed(2))
        : null;

  return {
    ...draft,
    hasSpecialOffer: Boolean(draft.hasSpecialOffer),
    offerSummary: draft.offerSummary || '',
    offerStoreName: draft.offerStoreName || '',
    offerPrice: typeof draft.offerPrice === 'number' ? draft.offerPrice : null,
    lowestPriceSeen,
    lowestPriceStore:
      draft.lowestPriceStore ||
      (lowestPriceSeen !== null ? draft.bestStoreName || '' : ''),
    lowestPriceAt:
      draft.lowestPriceAt || (lowestPriceSeen !== null ? checkedAt || now : ''),
    priceHistory: initialHistory,
    lastCheckedAt: checkedAt,
    createdAt: now,
  };
}

export function mergePriceSnapshotIntoItem(
  item: ShoppingListItem,
  snapshot: ShoppingListSnapshotPatch
): ShoppingListItem {
  const checkedAt = snapshot.checkedAt || new Date().toISOString();
  const prevHistory = Array.isArray(item.priceHistory) ? [...item.priceHistory] : [];

  let nextHistory = prevHistory;
  if (typeof snapshot.bestPrice === 'number' && snapshot.bestPrice > 0) {
    const roundedPrice = Number(snapshot.bestPrice.toFixed(2));
    const storeName = snapshot.bestStoreName || 'Best price';
    const isOffer = Boolean(snapshot.hasSpecialOffer || snapshot.bestLoyaltyScheme);
    const loyaltyScheme = snapshot.bestLoyaltyScheme || snapshot.offerSummary || '';
    const newPoint = {
      price: roundedPrice,
      storeName,
      isOffer,
      loyaltyScheme,
      checkedAt,
    };

    const last = prevHistory[prevHistory.length - 1];
    if (!last) {
      nextHistory = [newPoint];
    } else {
      const lastMs = new Date(last.checkedAt).getTime();
      const curMs = new Date(checkedAt).getTime();
      const elapsedMs =
        Number.isFinite(lastMs) && Number.isFinite(curMs) ? curMs - lastMs : HISTORY_DEDUPE_WINDOW_MS;
      const changed =
        Math.abs(last.price - roundedPrice) >= 0.005 ||
        last.storeName !== storeName ||
        last.isOffer !== isOffer;

      if (changed || elapsedMs >= HISTORY_DEDUPE_WINDOW_MS) {
        nextHistory = [...prevHistory, newPoint].slice(-MAX_PRICE_HISTORY_POINTS);
      } else {
        nextHistory = [...prevHistory.slice(0, -1), newPoint];
      }
    }
  }

  let lowestPriceSeen =
    typeof item.lowestPriceSeen === 'number' && item.lowestPriceSeen > 0
      ? Number(item.lowestPriceSeen.toFixed(2))
      : null;
  let lowestPriceStore = item.lowestPriceStore || '';
  let lowestPriceAt = item.lowestPriceAt || '';

  for (const pt of nextHistory) {
    if (
      typeof pt.price === 'number' &&
      pt.price > 0 &&
      (lowestPriceSeen === null || pt.price < lowestPriceSeen)
    ) {
      lowestPriceSeen = Number(pt.price.toFixed(2));
      lowestPriceStore = pt.storeName;
      lowestPriceAt = pt.checkedAt;
    }
  }

  return {
    ...item,
    bestStoreName: snapshot.bestStoreName,
    bestPrice: snapshot.bestPrice,
    bestUnitPriceLabel: snapshot.bestUnitPriceLabel,
    bestLoyaltyScheme: snapshot.bestLoyaltyScheme,
    hasSpecialOffer: Boolean(snapshot.hasSpecialOffer),
    offerSummary: snapshot.offerSummary || '',
    offerStoreName: snapshot.offerStoreName || '',
    offerPrice: typeof snapshot.offerPrice === 'number' ? snapshot.offerPrice : null,
    lowestPriceSeen,
    lowestPriceStore,
    lowestPriceAt,
    priceHistory: nextHistory,
    exactCount: snapshot.exactCount,
    lastCheckedAt: checkedAt,
  };
}

const AI_DIETARY_CHECK_CACHE_KEY = 'cinnanone_ai_dietary_check_cache_v1';

export function buildAiDietaryCheckCacheKey(
  title: string,
  ingredients: string[],
  triggerNames: string[]
): string {
  const normTitle = title.trim().toLowerCase();
  const normIngs = ingredients.map((i) => i.trim().toLowerCase()).filter(Boolean).join('|');
  const normTriggers = [...triggerNames]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
  return `${normTitle}::${normIngs}::${normTriggers}`;
}

export function loadAiDietaryCheckCache(): Record<string, AiDietaryCheckResult> {
  try {
    const raw = localStorage.getItem(AI_DIETARY_CHECK_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, AiDietaryCheckResult>;
  } catch {
    return {};
  }
}

export function saveAiDietaryCheckResult(
  cacheKey: string,
  result: AiDietaryCheckResult
): Record<string, AiDietaryCheckResult> {
  const existing = loadAiDietaryCheckCache();
  const entries = Object.entries(existing).filter(([k]) => k !== cacheKey);
  entries.push([cacheKey, result]);
  const bounded = Object.fromEntries(entries.slice(-45));
  try {
    localStorage.setItem(AI_DIETARY_CHECK_CACHE_KEY, JSON.stringify(bounded));
  } catch {
    // Ignore storage quota errors
  }
  return bounded;
}

export function loadRecipeDietaryFlag(): DietaryPreference {
  try {
    const raw = localStorage.getItem(RECIPE_DIETARY_FLAG_KEY);
    if (raw === 'vegetarian' || raw === 'vegan') return raw;
    return 'none';
  } catch {
    return 'none';
  }
}

export function saveRecipeDietaryFlag(flag: DietaryPreference): void {
  try {
    localStorage.setItem(RECIPE_DIETARY_FLAG_KEY, flag);
  } catch {
    // Ignore storage quota errors
  }
}


