import { ALLERGEN_PRESETS, classifyProductType, createDefaultProfile } from './allergenEngine';
import { sanitizeRecipePhotoUrl } from './imageUtils';
import { normalizeRecipeCategory } from './recipeUtils';
import type {
  AiDietaryCheckResult,
  DietaryPreference,
  HouseholdMemberTag,
  MeasurementUnitDefault,
  PantryMark,
  RecipeChecklistItem,
  RecipeIngredientItem,
  RecipeItemStorePrice,
  RestockItem,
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
const RECIPE_SORT_ORDER_KEY = 'cinnanone_recipe_sort_order_v1';
const HISTORY_VIEW_MODE_KEY = 'cinnanone_history_view_mode_v1';
const SHARED_RECIPE_IDS_KEY = 'cinnanone_shared_recipe_ids_v1';
const RECIPE_DIETARY_FLAG_KEY = 'cinnanone_recipe_dietary_flag_v1';
const RESTOCK_LIST_KEY = 'cinnanone_restock_list_v1';
const RESTOCK_SUPERMARKETS_KEY = 'cinnanone_restock_supermarkets_v1';
const UNSYNCED_SCANS_KEY = 'cinnanone_unsynced_scans_v1';
const SYNC_STATE_META_KEY = 'cinnanone_sync_meta_v1';

export type CloudSyncKind =
  | 'prefs'
  | 'profile'
  | 'scan'
  | 'pantry'
  | 'shopping'
  | 'restock'
  | 'recipe';

export interface CloudSyncTombstone {
  kind: CloudSyncKind;
  deletedAtMs: number;
}

export interface SyncStateMeta {
  dirtyIds: string[];
  tombstones: Record<string, CloudSyncTombstone>;
  profileUpdatedAt: Record<string, number>;
  prefsUpdatedAt: number;
  legacyImportedByUid: Record<string, boolean>;
}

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
          bookStatus:
            r.bookStatus === 'favourite'
              ? 'favourite'
              : r.bookStatus === 'try_later'
                ? 'try_later'
                : 'saved',
          rating:
            typeof r.rating === 'number' &&
            Number.isFinite(r.rating) &&
            Math.round(r.rating) >= 1 &&
            Math.round(r.rating) <= 5
              ? Math.round(r.rating)
              : undefined,
          category: normalizeRecipeCategory(r.category),
          source:
            r.source === 'custom' ||
            r.source === 'url' ||
            r.source === 'ocr' ||
            r.source === 'copycat'
              ? r.source
              : 'ai',
          sourceUrl: typeof r.sourceUrl === 'string' ? r.sourceUrl : undefined,
          photoUrl: sanitizeRecipePhotoUrl(r.photoUrl),
          hasNonUkOrigin: Boolean(r.hasNonUkOrigin),
          originalTemperatureNote:
            typeof r.originalTemperatureNote === 'string'
              ? r.originalTemperatureNote
              : undefined,
          originalSteps: Array.isArray(r.originalSteps)
            ? r.originalSteps.filter((s): s is string => typeof s === 'string')
            : undefined,
          notes: typeof r.notes === 'string' ? r.notes : undefined,
          taggedMembers: Array.isArray(r.taggedMembers)
            ? (r.taggedMembers as unknown[])
                .filter(
                  (tm): tm is HouseholdMemberTag =>
                    Boolean(tm) &&
                    typeof (tm as HouseholdMemberTag).memberId === 'string' &&
                    typeof (tm as HouseholdMemberTag).name === 'string' &&
                    (tm as HouseholdMemberTag).memberId.trim().length > 0 &&
                    (tm as HouseholdMemberTag).name.trim().length > 0
                )
                .slice(0, 20)
                .map((tm) => ({
                  memberId: tm.memberId.trim().slice(0, 128),
                  name: tm.name.trim().slice(0, 60),
                }))
            : undefined,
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

export type RecipeBookViewMode = 'list' | 'tiles' | 'categories';

export function loadRecipeViewMode(): RecipeBookViewMode {
  try {
    const raw = localStorage.getItem(RECIPE_VIEW_MODE_KEY);
    if (raw === 'tiles' || raw === 'categories') return raw;
    return 'list';
  } catch {
    return 'list';
  }
}

export function saveRecipeViewMode(mode: RecipeBookViewMode): void {
  try {
    localStorage.setItem(RECIPE_VIEW_MODE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export type RecipeBookSortOrder =
  | 'newest'
  | 'oldest'
  | 'highest_rated'
  | 'title_asc'
  | 'title_desc'
  | 'time_asc'
  | 'time_desc';

const VALID_RECIPE_BOOK_SORTS: ReadonlySet<string> = new Set([
  'newest',
  'oldest',
  'highest_rated',
  'title_asc',
  'title_desc',
  'time_asc',
  'time_desc',
]);

export function loadRecipeSortOrder(): RecipeBookSortOrder {
  try {
    const raw = localStorage.getItem(RECIPE_SORT_ORDER_KEY);
    return raw && VALID_RECIPE_BOOK_SORTS.has(raw) ? (raw as RecipeBookSortOrder) : 'newest';
  } catch {
    return 'newest';
  }
}

export function saveRecipeSortOrder(order: RecipeBookSortOrder): void {
  try {
    localStorage.setItem(RECIPE_SORT_ORDER_KEY, order);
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

function hydrateProfile(raw: Partial<UserProfile> & { triggers?: UserProfile['triggers'] }): UserProfile {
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

export function sortHistoryNewestFirst(items: ScanHistoryItem[]): ScanHistoryItem[] {
  return items
    .map((item, idx) => {
      const ms = item.scannedAt ? Date.parse(item.scannedAt) : NaN;
      return {
        item,
        idx,
        ms: Number.isFinite(ms) ? ms : 0,
      };
    })
    .sort((a, b) => {
      if (b.ms !== a.ms) return b.ms - a.ms;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export function loadHistory(): ScanHistoryItem[] {
  try {
    const raw =
      localStorage.getItem(HISTORY_KEY) ||
      localStorage.getItem('labelguard_uk_history_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized: ScanHistoryItem[] = parsed.map((item) => ({
      ...item,
      scannedAt:
        typeof item.scannedAt === 'string' && item.scannedAt.trim()
          ? item.scannedAt
          : '1970-01-01T00:00:00.000Z',
      productType:
        item.productType ||
        classifyProductType(item.product || { categories: '', name: item.productName || '' }),
      veganStatus: item.veganStatus || 'unknown',
      vegetarianStatus: item.vegetarianStatus || 'unknown',
    }));
    return sortHistoryNewestFirst(normalized);
  } catch {
    return [];
  }
}

export function saveHistory(items: ScanHistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    try {
      const compacted = items.map((item, idx) => ({
        ...item,
        product: {
          ...item.product,
          ingredientsText: (item.product?.ingredientsText || '').slice(0, 2000),
          nutrition: idx < 40 ? item.product?.nutrition : null,
        },
      }));
      localStorage.setItem(HISTORY_KEY, JSON.stringify(compacted));
    } catch {
      try {
        const trimmed = items.slice(0, 150).map((item) => ({
          ...item,
          product: {
            ...item.product,
            ingredientsText: (item.product?.ingredientsText || '').slice(0, 1000),
            nutrition: null,
          },
        }));
        localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
      } catch {
        // Ignore unrecoverable storage errors
      }
    }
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

export function loadUnsyncedScanBarcodes(): string[] {
  try {
    const raw = localStorage.getItem(UNSYNCED_SCANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim())
      )
    );
  } catch {
    return [];
  }
}

export function saveUnsyncedScanBarcodes(barcodes: string[]): void {
  try {
    const unique = Array.from(
      new Set(
        barcodes
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim())
      )
    );
    if (unique.length === 0) {
      localStorage.removeItem(UNSYNCED_SCANS_KEY);
    } else {
      localStorage.setItem(UNSYNCED_SCANS_KEY, JSON.stringify(unique));
    }
  } catch {
    // Ignore storage errors
  }
}

const VALID_CLOUD_SYNC_KINDS = new Set<CloudSyncKind>([
  'prefs',
  'profile',
  'scan',
  'pantry',
  'shopping',
  'restock',
  'recipe',
]);

export function loadSyncStateMeta(): SyncStateMeta {
  const empty: SyncStateMeta = {
    dirtyIds: [],
    tombstones: {},
    profileUpdatedAt: {},
    prefsUpdatedAt: 0,
    legacyImportedByUid: {},
  };
  try {
    const raw = localStorage.getItem(SYNC_STATE_META_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<SyncStateMeta> | null;
    if (!parsed || typeof parsed !== 'object') return empty;

    const dirtyIds = Array.isArray(parsed.dirtyIds)
      ? Array.from(
          new Set(
            parsed.dirtyIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => id.trim())
          )
        )
      : [];

    const tombstones: Record<string, CloudSyncTombstone> = {};
    if (parsed.tombstones && typeof parsed.tombstones === 'object' && !Array.isArray(parsed.tombstones)) {
      for (const [id, entry] of Object.entries(parsed.tombstones)) {
        if (
          id.trim() &&
          entry &&
          typeof entry === 'object' &&
          VALID_CLOUD_SYNC_KINDS.has((entry as CloudSyncTombstone).kind) &&
          typeof (entry as CloudSyncTombstone).deletedAtMs === 'number' &&
          Number.isFinite((entry as CloudSyncTombstone).deletedAtMs) &&
          (entry as CloudSyncTombstone).deletedAtMs >= 0
        ) {
          tombstones[id.trim()] = {
            kind: (entry as CloudSyncTombstone).kind,
            deletedAtMs: Math.round((entry as CloudSyncTombstone).deletedAtMs),
          };
        }
      }
    }

    const profileUpdatedAt: Record<string, number> = {};
    if (
      parsed.profileUpdatedAt &&
      typeof parsed.profileUpdatedAt === 'object' &&
      !Array.isArray(parsed.profileUpdatedAt)
    ) {
      for (const [pid, ts] of Object.entries(parsed.profileUpdatedAt)) {
        if (pid.trim() && typeof ts === 'number' && Number.isFinite(ts) && ts >= 0) {
          profileUpdatedAt[pid.trim()] = Math.round(ts);
        }
      }
    }

    const prefsUpdatedAt =
      typeof parsed.prefsUpdatedAt === 'number' &&
      Number.isFinite(parsed.prefsUpdatedAt) &&
      parsed.prefsUpdatedAt >= 0
        ? Math.round(parsed.prefsUpdatedAt)
        : 0;

    const legacyImportedByUid: Record<string, boolean> = {};
    if (
      parsed.legacyImportedByUid &&
      typeof parsed.legacyImportedByUid === 'object' &&
      !Array.isArray(parsed.legacyImportedByUid)
    ) {
      for (const [uid, val] of Object.entries(parsed.legacyImportedByUid)) {
        if (uid.trim() && val === true) {
          legacyImportedByUid[uid.trim()] = true;
        }
      }
    }

    return {
      dirtyIds,
      tombstones,
      profileUpdatedAt,
      prefsUpdatedAt,
      legacyImportedByUid,
    };
  } catch {
    return empty;
  }
}

export function saveSyncStateMeta(meta: SyncStateMeta): void {
  try {
    const sortedTombstones = Object.entries(meta.tombstones)
      .sort((a, b) => b[1].deletedAtMs - a[1].deletedAtMs)
      .slice(0, 400);
    const compacted: SyncStateMeta = {
      dirtyIds: Array.from(new Set(meta.dirtyIds.filter((id) => typeof id === 'string' && id.trim()))),
      tombstones: Object.fromEntries(sortedTombstones),
      profileUpdatedAt: meta.profileUpdatedAt,
      prefsUpdatedAt:
        typeof meta.prefsUpdatedAt === 'number' && Number.isFinite(meta.prefsUpdatedAt)
          ? Math.max(0, Math.round(meta.prefsUpdatedAt))
          : 0,
      legacyImportedByUid: meta.legacyImportedByUid,
    };
    localStorage.setItem(SYNC_STATE_META_KEY, JSON.stringify(compacted));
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
          forMemberId:
            typeof item.forMemberId === 'string' && item.forMemberId.trim()
              ? item.forMemberId.trim().slice(0, 128)
              : undefined,
          forMemberName:
            typeof item.forMemberName === 'string' && item.forMemberName.trim()
              ? item.forMemberName.trim().slice(0, 60)
              : undefined,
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

const AI_DIETARY_CHECK_CACHE_KEY = 'cinnanone_ai_dietary_check_cache_v2';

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

export function buildRestockItemId(params: {
  id?: string;
  barcode?: string;
  directProductUrl?: string;
  brand?: string;
  name: string;
}): string {
  const cleanBarcode = (params.barcode || '').replace(/[^0-9]/g, '');
  if (cleanBarcode.length >= 7 && cleanBarcode.length <= 14) {
    return `restock_ean_${cleanBarcode}`;
  }
  if (params.directProductUrl) {
    const slug = params.directProductUrl
      .replace(/^https?:\/\/(www\.)?/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 100);
    if (slug.length >= 3) return `restock_url_${slug}`.slice(0, 120);
  }
  if (params.id && params.id.startsWith('restock_')) {
    const cleanId = params.id.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 120);
    if (cleanId.length >= 4) return cleanId;
  }
  const combined = `${params.brand || ''} ${params.name}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  return `restock_${combined || Date.now()}`;
}

export function buildInitialRestockItem(
  draft: Partial<RestockItem> & { name: string }
): RestockItem {
  const now = new Date().toISOString();
  const id =
    draft.id ||
    buildRestockItemId({
      barcode: draft.barcode,
      directProductUrl: draft.directProductUrl,
      brand: draft.brand,
      name: draft.name,
    });
  const quotes = Array.isArray(draft.storeQuotes) ? draft.storeQuotes.slice(0, 10) : [];
  const bestPrice =
    typeof draft.bestPrice === 'number' && Number.isFinite(draft.bestPrice) && draft.bestPrice >= 0
      ? Number(draft.bestPrice.toFixed(2))
      : null;
  const loyaltyPrice =
    typeof draft.loyaltyPrice === 'number' &&
    Number.isFinite(draft.loyaltyPrice) &&
    draft.loyaltyPrice >= 0
      ? Number(draft.loyaltyPrice.toFixed(2))
      : null;
  const priceStatus: RestockItem['priceStatus'] =
    draft.priceStatus === 'loaded' ||
    draft.priceStatus === 'unavailable' ||
    draft.priceStatus === 'loading'
      ? draft.priceStatus
      : quotes.length > 0 || (bestPrice !== null && bestPrice > 0)
        ? 'loaded'
        : 'idle';

  return {
    id,
    name: draft.name.trim().slice(0, 200) || 'Item',
    brand: (draft.brand || '').trim().slice(0, 150),
    packSize: (draft.packSize || '').trim().slice(0, 60),
    barcode: (draft.barcode || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32),
    imageUrl: draft.imageUrl || null,
    directProductUrl: draft.directProductUrl ? draft.directProductUrl.slice(0, 500) : undefined,
    quantityCount:
      typeof draft.quantityCount === 'number' && Number.isFinite(draft.quantityCount)
        ? Math.min(99, Math.max(1, Math.round(draft.quantityCount)))
        : 1,
    note: (draft.note || '').trim().slice(0, 200),
    bought: Boolean(draft.bought),
    bestStoreName: (draft.bestStoreName || '').trim().slice(0, 80),
    bestPrice,
    bestUnitPriceLabel: draft.bestUnitPriceLabel
      ? draft.bestUnitPriceLabel.trim().slice(0, 60)
      : undefined,
    loyaltyScheme: draft.loyaltyScheme ? draft.loyaltyScheme.trim().slice(0, 80) : undefined,
    loyaltyPrice,
    matchedProductTitle: draft.matchedProductTitle
      ? draft.matchedProductTitle.trim().slice(0, 200)
      : undefined,
    storeQuotes: quotes.length > 0 ? quotes : undefined,
    priceCheckedAt: draft.priceCheckedAt || '',
    priceStatus,
    forMemberId:
      typeof draft.forMemberId === 'string' && draft.forMemberId.trim()
        ? draft.forMemberId.trim().slice(0, 128)
        : undefined,
    forMemberName:
      typeof draft.forMemberName === 'string' && draft.forMemberName.trim()
        ? draft.forMemberName.trim().slice(0, 60)
        : undefined,
    createdAt: draft.createdAt || now,
    updatedAt: draft.updatedAt || now,
  };
}

export function loadRestockList(): RestockItem[] {
  try {
    const raw = localStorage.getItem(RESTOCK_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RestockItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          item.name.trim().length > 0
      )
      .map((item) => {
        const rawQuotes = Array.isArray(item.storeQuotes) ? item.storeQuotes : [];
        const storeQuotes: RecipeItemStorePrice[] = rawQuotes
          .filter(
            (q): q is RecipeItemStorePrice =>
              Boolean(q) &&
              typeof q.storeSlug === 'string' &&
              typeof q.storeName === 'string' &&
              typeof q.price === 'number' &&
              q.price >= 0
          )
          .slice(0, 10)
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
        return buildInitialRestockItem({
          ...item,
          storeQuotes,
          priceStatus:
            item.priceStatus === 'loaded' || item.priceStatus === 'unavailable'
              ? item.priceStatus
              : storeQuotes.length > 0 || (typeof item.bestPrice === 'number' && item.bestPrice > 0)
                ? 'loaded'
                : 'idle',
        });
      });
  } catch {
    return [];
  }
}

export function saveRestockList(items: RestockItem[]): void {
  try {
    localStorage.setItem(RESTOCK_LIST_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRestockSupermarkets(): string[] {
  try {
    const raw = localStorage.getItem(RESTOCK_SUPERMARKETS_KEY);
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

export function saveRestockSupermarkets(slugs: string[]): void {
  try {
    const valid = Array.from(
      new Set(slugs.filter((slug) => MAIN_SUPERMARKET_SLUG_SET.has(slug)))
    );
    localStorage.setItem(RESTOCK_SUPERMARKETS_KEY, JSON.stringify(valid));
  } catch {
    // Ignore storage errors
  }
}

export function loadShopSupermarkets(): string[] {
  try {
    const restockRaw = localStorage.getItem(RESTOCK_SUPERMARKETS_KEY);
    if (restockRaw !== null) {
      return loadRestockSupermarkets();
    }
    const recipeRaw = localStorage.getItem(RECIPE_SUPERMARKETS_KEY);
    if (recipeRaw !== null) {
      return loadSelectedRecipeSupermarkets();
    }
    return [];
  } catch {
    return [];
  }
}

export function saveShopSupermarkets(slugs: string[]): void {
  saveRestockSupermarkets(slugs);
  saveSelectedRecipeSupermarkets(slugs);
}

export interface FamilyMemberColorOption {
  key: string;
  label: string;
  badgeBgClass: string;
  tintBgClass: string;
  textClass: string;
  borderClass: string;
  swatchHex: string;
  textHex: string;
  badgeTextHex: string;
  tintRgba: string;
  softBadgeRgba: string;
}

const VIBRANT_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 5, g: 150, b: 105 };
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return { r: 5, g: 150, b: 105 };
  return { r, g, b };
}

function getRelativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function darkenHexForWhiteBg(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const lum = getRelativeLuminance(r, g, b);
  if (lum <= 0.26) return hex;
  const factor = lum > 0.55 ? 0.56 : 0.72;
  const dr = Math.max(0, Math.min(255, Math.round(r * factor)));
  const dg = Math.max(0, Math.min(255, Math.round(g * factor)));
  const db = Math.max(0, Math.min(255, Math.round(b * factor)));
  return `#${dr.toString(16).padStart(2, '0')}${dg.toString(16).padStart(2, '0')}${db.toString(16).padStart(2, '0')}`.toUpperCase();
}

export const FAMILY_MEMBER_COLOR_OPTIONS: FamilyMemberColorOption[] = [
  {
    key: 'forest',
    label: 'Emerald',
    badgeBgClass: 'bg-[#059669]',
    tintBgClass: 'bg-[#059669]/[0.10]',
    textClass: 'text-[#047857]',
    borderClass: 'border-[#059669]/40',
    swatchHex: '#059669',
    textHex: '#047857',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(5, 150, 105, 0.10)',
    softBadgeRgba: 'rgba(5, 150, 105, 0.16)',
  },
  {
    key: 'terracotta',
    label: 'Coral',
    badgeBgClass: 'bg-[#EA580C]',
    tintBgClass: 'bg-[#EA580C]/[0.11]',
    textClass: 'text-[#C2410C]',
    borderClass: 'border-[#EA580C]/40',
    swatchHex: '#EA580C',
    textHex: '#C2410C',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(234, 88, 12, 0.11)',
    softBadgeRgba: 'rgba(234, 88, 12, 0.16)',
  },
  {
    key: 'ocean',
    label: 'Cobalt',
    badgeBgClass: 'bg-[#2563EB]',
    tintBgClass: 'bg-[#2563EB]/[0.10]',
    textClass: 'text-[#1D4ED8]',
    borderClass: 'border-[#2563EB]/40',
    swatchHex: '#2563EB',
    textHex: '#1D4ED8',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(37, 99, 235, 0.10)',
    softBadgeRgba: 'rgba(37, 99, 235, 0.15)',
  },
  {
    key: 'plum',
    label: 'Violet',
    badgeBgClass: 'bg-[#9333EA]',
    tintBgClass: 'bg-[#9333EA]/[0.10]',
    textClass: 'text-[#7E22CE]',
    borderClass: 'border-[#9333EA]/40',
    swatchHex: '#9333EA',
    textHex: '#7E22CE',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(147, 51, 234, 0.10)',
    softBadgeRgba: 'rgba(147, 51, 234, 0.15)',
  },
  {
    key: 'rose',
    label: 'Rose',
    badgeBgClass: 'bg-[#E11D48]',
    tintBgClass: 'bg-[#E11D48]/[0.10]',
    textClass: 'text-[#BE123C]',
    borderClass: 'border-[#E11D48]/40',
    swatchHex: '#E11D48',
    textHex: '#BE123C',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(225, 29, 72, 0.10)',
    softBadgeRgba: 'rgba(225, 29, 72, 0.15)',
  },
  {
    key: 'teal',
    label: 'Teal',
    badgeBgClass: 'bg-[#0D9488]',
    tintBgClass: 'bg-[#0D9488]/[0.10]',
    textClass: 'text-[#0F766E]',
    borderClass: 'border-[#0D9488]/40',
    swatchHex: '#0D9488',
    textHex: '#0F766E',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(13, 148, 136, 0.10)',
    softBadgeRgba: 'rgba(13, 148, 136, 0.15)',
  },
  {
    key: 'amber',
    label: 'Marigold',
    badgeBgClass: 'bg-[#D97706]',
    tintBgClass: 'bg-[#D97706]/[0.11]',
    textClass: 'text-[#B45309]',
    borderClass: 'border-[#D97706]/40',
    swatchHex: '#D97706',
    textHex: '#B45309',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(217, 119, 6, 0.11)',
    softBadgeRgba: 'rgba(217, 119, 6, 0.17)',
  },
  {
    key: 'indigo',
    label: 'Indigo',
    badgeBgClass: 'bg-[#4F46E5]',
    tintBgClass: 'bg-[#4F46E5]/[0.10]',
    textClass: 'text-[#4338CA]',
    borderClass: 'border-[#4F46E5]/40',
    swatchHex: '#4F46E5',
    textHex: '#4338CA',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(79, 70, 229, 0.10)',
    softBadgeRgba: 'rgba(79, 70, 229, 0.15)',
  },
  {
    key: 'berry',
    label: 'Magenta',
    badgeBgClass: 'bg-[#C026D3]',
    tintBgClass: 'bg-[#C026D3]/[0.10]',
    textClass: 'text-[#A21CAF]',
    borderClass: 'border-[#C026D3]/40',
    swatchHex: '#C026D3',
    textHex: '#A21CAF',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(192, 38, 211, 0.10)',
    softBadgeRgba: 'rgba(192, 38, 211, 0.15)',
  },
  {
    key: 'crimson',
    label: 'Ruby',
    badgeBgClass: 'bg-[#DC2626]',
    tintBgClass: 'bg-[#DC2626]/[0.10]',
    textClass: 'text-[#B91C1C]',
    borderClass: 'border-[#DC2626]/40',
    swatchHex: '#DC2626',
    textHex: '#B91C1C',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(220, 38, 38, 0.10)',
    softBadgeRgba: 'rgba(220, 38, 38, 0.15)',
  },
];

const EXTRA_FAMILY_COLOR_FALLBACKS: FamilyMemberColorOption[] = [
  {
    key: 'lime',
    label: 'Kiwi',
    badgeBgClass: 'bg-[#65A30D]',
    tintBgClass: 'bg-[#65A30D]/[0.11]',
    textClass: 'text-[#4D7C0F]',
    borderClass: 'border-[#65A30D]/40',
    swatchHex: '#65A30D',
    textHex: '#4D7C0F',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(101, 163, 13, 0.11)',
    softBadgeRgba: 'rgba(101, 163, 13, 0.16)',
  },
  {
    key: 'slate',
    label: 'Slate',
    badgeBgClass: 'bg-[#334155]',
    tintBgClass: 'bg-[#334155]/[0.09]',
    textClass: 'text-[#334155]',
    borderClass: 'border-[#334155]/35',
    swatchHex: '#334155',
    textHex: '#334155',
    badgeTextHex: '#FFFFFF',
    tintRgba: 'rgba(51, 65, 85, 0.09)',
    softBadgeRgba: 'rgba(51, 65, 85, 0.14)',
  },
];

export function normalizeHexColorInput(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#+/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const [r, g, b] = cleaned.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}

export function isCustomHexFamilyColor(colorKey: string | undefined): boolean {
  return Boolean(colorKey && VIBRANT_HEX_REGEX.test(colorKey.trim()));
}

export function getFamilyMemberColorStyle(colorKey: string | undefined): FamilyMemberColorOption {
  const trimmed = (colorKey || '').trim();
  const preset =
    FAMILY_MEMBER_COLOR_OPTIONS.find((opt) => opt.key === trimmed) ||
    EXTRA_FAMILY_COLOR_FALLBACKS.find((opt) => opt.key === trimmed);
  if (preset) return preset;

  const normalizedHex = normalizeHexColorInput(trimmed);
  if (normalizedHex) {
    const { r, g, b } = hexToRgb(normalizedHex);
    const lum = getRelativeLuminance(r, g, b);
    return {
      key: normalizedHex,
      label: 'Custom',
      badgeBgClass: '',
      tintBgClass: '',
      textClass: '',
      borderClass: '',
      swatchHex: normalizedHex,
      textHex: darkenHexForWhiteBg(normalizedHex),
      badgeTextHex: lum > 0.52 ? '#1E2421' : '#FFFFFF',
      tintRgba: `rgba(${r}, ${g}, ${b}, 0.11)`,
      softBadgeRgba: `rgba(${r}, ${g}, ${b}, 0.16)`,
    };
  }

  return FAMILY_MEMBER_COLOR_OPTIONS[0];
}

const FREQUENT_SHOP_ITEMS_KEY = 'cinnanone_frequent_shop_items_v1';
const MAX_STORED_FREQUENT_ITEMS = 40;

export interface FrequentShopItem {
  key: string;
  name: string;
  brand?: string;
  packSize?: string;
  barcode?: string;
  imageUrl?: string | null;
  directProductUrl?: string;
  addCount: number;
  boughtCount: number;
  lastUsedAt: string;
}

export function normalizeFrequentShopKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function loadFrequentShopItems(): FrequentShopItem[] {
  try {
    const raw = localStorage.getItem(FREQUENT_SHOP_ITEMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FrequentShopItem =>
          Boolean(item) &&
          typeof item.key === 'string' &&
          typeof item.name === 'string' &&
          item.name.trim().length > 0
      )
      .map((item) => ({
        key: item.key,
        name: item.name.trim(),
        brand: typeof item.brand === 'string' ? item.brand : '',
        packSize: typeof item.packSize === 'string' ? item.packSize : '',
        barcode: typeof item.barcode === 'string' ? item.barcode : '',
        imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : null,
        directProductUrl:
          typeof item.directProductUrl === 'string' ? item.directProductUrl : undefined,
        addCount: typeof item.addCount === 'number' && item.addCount >= 0 ? item.addCount : 1,
        boughtCount:
          typeof item.boughtCount === 'number' && item.boughtCount >= 0 ? item.boughtCount : 0,
        lastUsedAt:
          typeof item.lastUsedAt === 'string' ? item.lastUsedAt : new Date().toISOString(),
      }));
  } catch {
    return [];
  }
}

export function saveFrequentShopItems(items: FrequentShopItem[]): void {
  try {
    const sorted = [...items]
      .sort((a, b) => {
        const scoreDiff = b.boughtCount * 2 + b.addCount - (a.boughtCount * 2 + a.addCount);
        if (scoreDiff !== 0) return scoreDiff;
        return b.lastUsedAt.localeCompare(a.lastUsedAt);
      })
      .slice(0, MAX_STORED_FREQUENT_ITEMS);
    localStorage.setItem(FREQUENT_SHOP_ITEMS_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors
  }
}

const REMEMBER_THINGS_FAMILY_PREFIX = 'cinnanone_rt_family_v1_';

export function loadRememberThingsFamilyId(uid: string): string | null {
  try {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return null;
    const raw = localStorage.getItem(`${REMEMBER_THINGS_FAMILY_PREFIX}${cleanUid}`);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveRememberThingsFamilyId(uid: string, familyId: string | null): void {
  try {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return;
    const key = `${REMEMBER_THINGS_FAMILY_PREFIX}${cleanUid}`;
    if (!familyId || !familyId.trim()) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, familyId.trim());
    }
  } catch {
    // Ignore storage quota errors
  }
}
