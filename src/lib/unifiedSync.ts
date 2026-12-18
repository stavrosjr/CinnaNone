import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ALLERGEN_PRESETS,
  classifyProductType,
  createCustomTrigger,
  createDefaultProfile,
  isNonFoodProduct,
  PRODUCT_TYPES,
} from './allergenEngine';
import { db } from './firebase';
import { sanitizeRecipePhotoUrl } from './imageUtils';
import { classifyRecipeCategory, normalizeRecipeCategory } from './recipeUtils';
import {
  buildInitialRestockItem,
  type CloudSyncKind,
  type SyncStateMeta,
  sortHistoryNewestFirst,
} from './storage';
import type {
  AllergenTrigger,
  DietaryPreference,
  MeasurementUnitDefault,
  NutritionMetrics,
  OpenFactsDatabase,
  PantryMark,
  ProductData,
  ProductNutrition,
  ProductType,
  RecipeBookStatus,
  RecipeIngredientItem,
  RecipeItemStorePrice,
  RestockItem,
  SavedRecipe,
  SavedRecipeSource,
  ScanHistoryItem,
  ScanVerdict,
  ShoppingListItem,
  TriggerKind,
  UserProfile,
  VeganStatus,
  VegetarianStatus,
} from '../types/allergen';

const MAX_PAYLOAD_UTF8_BYTES = 31500;
const MAX_RECIPE_PAYLOAD_UTF8_BYTES = 175000;
const BATCH_CHUNK_SIZE = 25;
const FALLBACK_CONCURRENCY = 5;

export const PREFS_RECORD_ID = 'prefs__main';

export function sanitizeSyncId(raw: string, maxLen = 100): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : 'item';
}

export function profileRecordId(profileId: string): string {
  return `profile__${sanitizeSyncId(profileId, 110)}`;
}

export function scanRecordId(barcode: string): string {
  return `scan__${sanitizeSyncId(barcode, 96)}`;
}

export function pantryRecordId(barcode: string): string {
  return `pantry__${sanitizeSyncId(barcode, 96)}`;
}

export function shoppingRecordId(itemId: string): string {
  return `shopping__${sanitizeSyncId(itemId, 110)}`;
}

export function restockRecordId(itemId: string): string {
  return `restock__${sanitizeSyncId(itemId, 110)}`;
}

export function recipeRecordId(recipeId: string): string {
  return `recipe__${sanitizeSyncId(recipeId, 110)}`;
}

export interface PrefsCloudPayload {
  activeProfileId: string;
  defaultMeasurementUnit: MeasurementUnitDefault;
}

interface CompactCustomTriggerPayload {
  id: string;
  name: string;
  kind: TriggerKind;
  enabled: boolean;
  aliases: string[];
}

interface CompactProfilePayload {
  id: string;
  name: string;
  dietaryPreference: DietaryPreference;
  flagMayContain: boolean;
  flagHiddenRisks: boolean;
  enabledPresetIds: string[];
  allergyPresetIds: string[];
  customTriggers: CompactCustomTriggerPayload[];
}

export interface CloudSyncWriteEnvelope {
  recordId: string;
  kind: CloudSyncKind;
  clientUpdatedAt: number;
  deleted: boolean;
  payload: string;
}

export interface ParsedCloudSyncRecord {
  recordId: string;
  kind: CloudSyncKind;
  clientUpdatedAt: number;
  deleted: boolean;
  payloadJson: string;
  hasPendingWrites: boolean;
}

const VALID_KINDS = new Set<CloudSyncKind>([
  'prefs',
  'profile',
  'scan',
  'pantry',
  'shopping',
  'restock',
  'recipe',
]);

const VALID_VERDICTS = new Set<ScanVerdict>([
  'avoid',
  'hidden_risk',
  'may_contain',
  'safe',
  'unknown',
]);

const VALID_VEGAN_STATUSES = new Set<VeganStatus>([
  'vegan',
  'non_vegan',
  'maybe_vegan',
  'unknown',
]);

const VALID_VEG_STATUSES = new Set<VegetarianStatus>([
  'vegetarian',
  'non_vegetarian',
  'maybe_vegetarian',
  'unknown',
]);

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return unescape(encodeURIComponent(text)).length;
}

function truncateStr(val: unknown, max: number): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, max);
}

function clampEpochMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.round(ms);
}

export function parseIsoMs(iso: string | undefined | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function timestampToMs(val: unknown): number {
  if (val instanceof Timestamp) {
    return Math.max(0, Math.round(val.toMillis()));
  }
  if (
    val &&
    typeof val === 'object' &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    try {
      const ms = (val as { toMillis: () => number }).toMillis();
      return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0;
    } catch {
      return 0;
    }
  }
  if (
    val &&
    typeof val === 'object' &&
    typeof (val as { seconds?: unknown }).seconds === 'number'
  ) {
    const sec = (val as { seconds: number }).seconds;
    const ns =
      typeof (val as { nanoseconds?: unknown }).nanoseconds === 'number'
        ? (val as { nanoseconds: number }).nanoseconds
        : 0;
    return Math.max(0, Math.round(sec * 1000 + Math.floor(ns / 1_000_000)));
  }
  if (typeof val === 'string') {
    return parseIsoMs(val);
  }
  return 0;
}

function timestampToIsoSafe(val: unknown, fallbackIso?: string): string {
  const ms = timestampToMs(val);
  if (ms > 0) return new Date(ms).toISOString();
  return fallbackIso || new Date().toISOString();
}

function sanitizeNutrientValue(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  const clamped = Math.min(10000, Math.round(val * 100) / 100);
  return clamped === 0 ? 0 : clamped;
}

function sanitizeNutritionMetrics(raw: unknown): NutritionMetrics | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const metrics: NutritionMetrics = {
    energyKcal: sanitizeNutrientValue(obj.energyKcal),
    energyKj: sanitizeNutrientValue(obj.energyKj),
    fat: sanitizeNutrientValue(obj.fat),
    saturatedFat: sanitizeNutrientValue(obj.saturatedFat),
    carbohydrates: sanitizeNutrientValue(obj.carbohydrates),
    sugars: sanitizeNutrientValue(obj.sugars),
    fibre: sanitizeNutrientValue(obj.fibre),
    protein: sanitizeNutrientValue(obj.protein),
    salt: sanitizeNutrientValue(obj.salt),
  };
  return Object.values(metrics).some((v) => v !== null) ? metrics : null;
}

function sanitizeNutrition(raw: unknown): ProductNutrition | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const per100 = sanitizeNutritionMetrics(obj.per100);
  if (!per100) return null;
  const perServing = sanitizeNutritionMetrics(obj.perServing);
  return {
    basis: obj.basis === '100ml' ? '100ml' : '100g',
    servingSize: truncateStr(typeof obj.servingSize === 'string' ? obj.servingSize : '', 60),
    per100,
    perServing,
  };
}

function sanitizeImageUrlForCloud(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:') && trimmed.length > 4000) {
    return null;
  }
  return trimmed.slice(0, 1200);
}

// --- Payload Encoders (programmatically bounded <= 31,500 UTF-8 bytes) ---

export function encodePrefsPayload(prefs: PrefsCloudPayload): string {
  const clean: PrefsCloudPayload = {
    activeProfileId: sanitizeSyncId(prefs.activeProfileId || 'default-profile', 110),
    defaultMeasurementUnit: prefs.defaultMeasurementUnit === 'original' ? 'original' : 'uk',
  };
  return JSON.stringify(clean);
}

export function decodePrefsPayload(json: string): PrefsCloudPayload | null {
  try {
    const parsed = JSON.parse(json) as Partial<PrefsCloudPayload> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      activeProfileId:
        typeof parsed.activeProfileId === 'string' && parsed.activeProfileId.trim()
          ? parsed.activeProfileId.trim()
          : 'default-profile',
      defaultMeasurementUnit: parsed.defaultMeasurementUnit === 'original' ? 'original' : 'uk',
    };
  } catch {
    return null;
  }
}

export function encodeProfilePayload(profile: UserProfile): string {
  const safeDietary: DietaryPreference =
    profile.dietaryPreference === 'vegetarian' || profile.dietaryPreference === 'vegan'
      ? profile.dietaryPreference
      : 'none';
  const enabledPresetIds = profile.triggers
    .filter((t) => !t.isCustom && t.enabled)
    .map((t) => t.id)
    .filter(Boolean);
  const allergyPresetIds = profile.triggers
    .filter((t) => !t.isCustom && t.kind === 'allergy')
    .map((t) => t.id)
    .filter(Boolean);
  const customTriggers: CompactCustomTriggerPayload[] = profile.triggers
    .filter((t) => t.isCustom)
    .slice(0, 40)
    .map((t) => ({
      id: t.id,
      name: truncateStr(t.name, 80) || 'Custom Trigger',
      kind: t.kind === 'allergy' ? 'allergy' : 'intolerance',
      enabled: Boolean(t.enabled),
      aliases: (t.customAliases || t.directKeywords || [])
        .map((a) => truncateStr(a, 60))
        .filter(Boolean)
        .slice(0, 25),
    }));

  const compact: CompactProfilePayload = {
    id: profile.id,
    name: truncateStr(profile.name, 80) || 'My Dietary Profile',
    dietaryPreference: safeDietary,
    flagMayContain: Boolean(profile.flagMayContain),
    flagHiddenRisks: Boolean(profile.flagHiddenRisks),
    enabledPresetIds,
    allergyPresetIds,
    customTriggers,
  };

  let serialized = JSON.stringify(compact);
  if (utf8ByteLength(serialized) > MAX_PAYLOAD_UTF8_BYTES) {
    compact.customTriggers = compact.customTriggers.map((ct) => ({
      ...ct,
      aliases: ct.aliases.slice(0, 10),
    }));
    serialized = JSON.stringify(compact);
  }
  return serialized;
}

export function decodeProfilePayload(json: string, fallbackId?: string): UserProfile | null {
  try {
    const raw = JSON.parse(json) as Partial<CompactProfilePayload & UserProfile> | null;
    if (!raw || typeof raw !== 'object') return null;

    const id =
      (typeof raw.id === 'string' && raw.id.trim()) ||
      (fallbackId ? fallbackId.replace(/^profile__/, '') : '') ||
      'default-profile';

    let enabledSet: Set<string>;
    let allergySet: Set<string>;
    let customTriggers: AllergenTrigger[];

    if (Array.isArray(raw.triggers)) {
      const byId = new Map(raw.triggers.map((t) => [t.id, t]));
      enabledSet = new Set(
        raw.triggers.filter((t) => !t.isCustom && t.enabled).map((t) => t.id)
      );
      allergySet = new Set(
        raw.triggers.filter((t) => !t.isCustom && t.kind === 'allergy').map((t) => t.id)
      );
      customTriggers = raw.triggers
        .filter((t) => t && t.isCustom)
        .map((t) => {
          const built = createCustomTrigger(
            t.name || 'Custom Trigger',
            t.kind === 'allergy' ? 'allergy' : 'intolerance',
            (t.customAliases || t.directKeywords || []).join(', ')
          );
          built.id = t.id || built.id;
          built.enabled = Boolean(t.enabled);
          return built;
        });
      for (const preset of ALLERGEN_PRESETS) {
        if (!byId.has(preset.id) && preset.defaultEnabled && !Array.isArray(raw.enabledPresetIds)) {
          enabledSet.add(preset.id);
        }
      }
    } else {
      enabledSet = new Set(
        Array.isArray(raw.enabledPresetIds) ? raw.enabledPresetIds.map(String) : []
      );
      allergySet = new Set(
        Array.isArray(raw.allergyPresetIds) ? raw.allergyPresetIds.map(String) : []
      );
      customTriggers = Array.isArray(raw.customTriggers)
        ? raw.customTriggers.map((ct) => {
            const built = createCustomTrigger(
              ct.name || 'Custom Trigger',
              ct.kind === 'allergy' ? 'allergy' : 'intolerance',
              (Array.isArray(ct.aliases) ? ct.aliases : []).join(', ')
            );
            built.id = ct.id || built.id;
            built.enabled = Boolean(ct.enabled);
            return built;
          })
        : [];
    }

    const presetTriggers: AllergenTrigger[] = ALLERGEN_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      kind: allergySet.has(preset.id) ? 'allergy' : 'intolerance',
      isCustom: false,
      enabled: enabledSet.has(preset.id),
      description: preset.description,
      directKeywords: [...preset.directKeywords],
      hiddenRiskKeywords: [...preset.hiddenRiskKeywords],
      offTags: [...preset.offTags],
      exclusions: preset.exclusions ? [...preset.exclusions] : [],
      customAliases: [],
    }));

    return {
      id,
      name: truncateStr(raw.name, 80) || 'My Dietary Profile',
      dietaryPreference:
        raw.dietaryPreference === 'vegetarian' || raw.dietaryPreference === 'vegan'
          ? raw.dietaryPreference
          : 'none',
      flagMayContain: typeof raw.flagMayContain === 'boolean' ? raw.flagMayContain : true,
      flagHiddenRisks: typeof raw.flagHiddenRisks === 'boolean' ? raw.flagHiddenRisks : true,
      triggers: [...presetTriggers, ...customTriggers],
    };
  } catch {
    return null;
  }
}

export function encodeScanPayload(item: ScanHistoryItem): string {
  const baseProduct = item.product || {
    barcode: item.barcode,
    name: item.productName || 'Unnamed Product',
    brand: item.brand || '',
    quantity: '',
    imageUrl: null,
    thumbnailUrl: item.thumbnailUrl || null,
    ingredientsText: '',
    allergensText: '',
    allergensTags: [],
    tracesText: '',
    tracesTags: [],
    categories: '',
    stores: '',
    isUkListed: true,
    openFoodFactsUrl: '',
  };

  const makeCopy = (ingMax: number, catMax: number, dropTags: boolean, dropNutrition: boolean) => {
    const product: ProductData = {
      barcode: item.barcode || baseProduct.barcode,
      name: truncateStr(item.productName || baseProduct.name, 220) || 'Unnamed Product',
      brand: truncateStr(item.brand ?? baseProduct.brand, 150),
      quantity: truncateStr(baseProduct.quantity, 80),
      imageUrl: sanitizeImageUrlForCloud(baseProduct.imageUrl),
      thumbnailUrl: sanitizeImageUrlForCloud(item.thumbnailUrl ?? baseProduct.thumbnailUrl),
      ingredientsText: truncateStr(baseProduct.ingredientsText, ingMax),
      allergensText: truncateStr(baseProduct.allergensText, 1500),
      allergensTags: Array.isArray(baseProduct.allergensTags)
        ? baseProduct.allergensTags.slice(0, 35)
        : [],
      tracesText: truncateStr(baseProduct.tracesText, 1500),
      tracesTags: Array.isArray(baseProduct.tracesTags)
        ? baseProduct.tracesTags.slice(0, 35)
        : [],
      ingredientsAnalysisTags: Array.isArray(baseProduct.ingredientsAnalysisTags)
        ? baseProduct.ingredientsAnalysisTags.slice(0, 25)
        : undefined,
      labelsTags:
        !dropTags && Array.isArray(baseProduct.labelsTags)
          ? baseProduct.labelsTags.slice(0, 20)
          : undefined,
      categories: truncateStr(baseProduct.categories, catMax),
      categoriesTags:
        !dropTags && Array.isArray(baseProduct.categoriesTags)
          ? baseProduct.categoriesTags.slice(0, 20)
          : undefined,
      stores: truncateStr(baseProduct.stores, 500),
      isUkListed: baseProduct.isUkListed !== false,
      openFoodFactsUrl: truncateStr(baseProduct.openFoodFactsUrl, 600),
      lastModifiedAt: baseProduct.lastModifiedAt,
      isUserUpdated: Boolean(baseProduct.isUserUpdated),
      customProductType:
        baseProduct.customProductType && PRODUCT_TYPES.includes(baseProduct.customProductType)
          ? baseProduct.customProductType
          : undefined,
      openFactsDatabase:
        baseProduct.openFactsDatabase === 'openbeautyfacts' ||
        baseProduct.openFactsDatabase === 'openproductsfacts' ||
        baseProduct.openFactsDatabase === 'openfoodfacts'
          ? baseProduct.openFactsDatabase
          : undefined,
      isNonFood: typeof baseProduct.isNonFood === 'boolean' ? baseProduct.isNonFood : undefined,
      nutrition: dropNutrition ? null : sanitizeNutrition(baseProduct.nutrition),
    };

    const normalized: ScanHistoryItem = {
      id: item.id || `${product.barcode}-${Date.now()}`,
      barcode: product.barcode,
      productName: product.name,
      brand: product.brand,
      thumbnailUrl: product.thumbnailUrl,
      productType:
        product.customProductType || item.productType || classifyProductType(product),
      isNonFood: Boolean(item.isNonFood) || isNonFoodProduct(product),
      verdict: VALID_VERDICTS.has(item.verdict) ? item.verdict : 'unknown',
      veganStatus: VALID_VEGAN_STATUSES.has(item.veganStatus) ? item.veganStatus : 'unknown',
      vegetarianStatus: VALID_VEG_STATUSES.has(item.vegetarianStatus)
        ? item.vegetarianStatus
        : 'unknown',
      matchedTriggerNames: Array.isArray(item.matchedTriggerNames)
        ? item.matchedTriggerNames.slice(0, 35)
        : [],
      pantryMark:
        item.pantryMark === 'safe' ||
        item.pantryMark === 'avoid' ||
        item.pantryMark === 'details'
          ? item.pantryMark
          : 'none',
      note: truncateStr(item.note, 400),
      scannedAt: item.scannedAt || new Date().toISOString(),
      product,
    };

    return JSON.stringify(normalized);
  };

  let out = makeCopy(12000, 1200, false, false);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  out = makeCopy(5000, 600, true, false);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  out = makeCopy(2000, 300, true, false);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  out = makeCopy(800, 200, true, true);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  return makeCopy(300, 100, true, true);
}

export function decodeScanPayload(json: string): ScanHistoryItem | null {
  try {
    const raw = JSON.parse(json) as Partial<ScanHistoryItem> | null;
    if (!raw || typeof raw !== 'object') return null;
    const barcode = String(raw.barcode || raw.product?.barcode || '').trim();
    if (!barcode) return null;

    const rawProd: Partial<ProductData> = raw.product || {};
    const customProductType =
      typeof rawProd.customProductType === 'string' &&
      PRODUCT_TYPES.includes(rawProd.customProductType as ProductType)
        ? (rawProd.customProductType as ProductType)
        : undefined;

    const openFactsDatabase: OpenFactsDatabase | undefined =
      rawProd.openFactsDatabase === 'openbeautyfacts' ||
      rawProd.openFactsDatabase === 'openproductsfacts' ||
      rawProd.openFactsDatabase === 'openfoodfacts'
        ? rawProd.openFactsDatabase
        : undefined;

    const product: ProductData = {
      barcode,
      name: String(rawProd.name || raw.productName || 'Unnamed Product'),
      brand: String(rawProd.brand ?? raw.brand ?? ''),
      quantity: String(rawProd.quantity || ''),
      imageUrl: rawProd.imageUrl ? String(rawProd.imageUrl) : null,
      thumbnailUrl: rawProd.thumbnailUrl
        ? String(rawProd.thumbnailUrl)
        : raw.thumbnailUrl
          ? String(raw.thumbnailUrl)
          : null,
      ingredientsText: String(rawProd.ingredientsText || ''),
      allergensText: String(rawProd.allergensText || ''),
      allergensTags: Array.isArray(rawProd.allergensTags)
        ? rawProd.allergensTags.map(String)
        : [],
      tracesText: String(rawProd.tracesText || ''),
      tracesTags: Array.isArray(rawProd.tracesTags) ? rawProd.tracesTags.map(String) : [],
      ingredientsAnalysisTags: Array.isArray(rawProd.ingredientsAnalysisTags)
        ? rawProd.ingredientsAnalysisTags.map(String)
        : [],
      labelsTags: Array.isArray(rawProd.labelsTags) ? rawProd.labelsTags.map(String) : undefined,
      categories: String(rawProd.categories || ''),
      categoriesTags: Array.isArray(rawProd.categoriesTags)
        ? rawProd.categoriesTags.map(String)
        : undefined,
      stores: String(rawProd.stores || ''),
      isUkListed: rawProd.isUkListed !== false,
      openFoodFactsUrl: String(
        rawProd.openFoodFactsUrl || `https://uk.openfoodfacts.org/product/${barcode}`
      ),
      lastModifiedAt:
        typeof rawProd.lastModifiedAt === 'string' && rawProd.lastModifiedAt.trim()
          ? rawProd.lastModifiedAt
          : undefined,
      isUserUpdated: Boolean(rawProd.isUserUpdated),
      customProductType,
      openFactsDatabase,
      isNonFood: typeof rawProd.isNonFood === 'boolean' ? rawProd.isNonFood : undefined,
      nutrition: sanitizeNutrition(rawProd.nutrition),
    };

    const resolvedNonFood = isNonFoodProduct(product);
    product.isNonFood = resolvedNonFood;

    const pantryMark =
      raw.pantryMark === 'safe' || raw.pantryMark === 'avoid' || raw.pantryMark === 'details'
        ? raw.pantryMark
        : 'none';

    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : `${barcode}-cloud`,
      barcode,
      productName: product.name,
      brand: product.brand,
      thumbnailUrl: product.thumbnailUrl,
      productType:
        customProductType ||
        (raw.productType && PRODUCT_TYPES.includes(raw.productType as ProductType)
          ? (raw.productType as ProductType)
          : classifyProductType(product)),
      isNonFood: resolvedNonFood,
      verdict: VALID_VERDICTS.has(raw.verdict as ScanVerdict)
        ? (raw.verdict as ScanVerdict)
        : 'unknown',
      veganStatus: VALID_VEGAN_STATUSES.has(raw.veganStatus as VeganStatus)
        ? (raw.veganStatus as VeganStatus)
        : 'unknown',
      vegetarianStatus: VALID_VEG_STATUSES.has(raw.vegetarianStatus as VegetarianStatus)
        ? (raw.vegetarianStatus as VegetarianStatus)
        : 'unknown',
      matchedTriggerNames: Array.isArray(raw.matchedTriggerNames)
        ? raw.matchedTriggerNames.map(String)
        : [],
      pantryMark,
      note: typeof raw.note === 'string' ? raw.note : '',
      scannedAt:
        typeof raw.scannedAt === 'string' && raw.scannedAt.trim()
          ? raw.scannedAt
          : '1970-01-01T00:00:00.000Z',
      product,
    };
  } catch {
    return null;
  }
}

export function encodePantryPayload(mark: PantryMark): string {
  const clean: PantryMark = {
    barcode: mark.barcode,
    productName: truncateStr(mark.productName, 200),
    brand: truncateStr(mark.brand, 150),
    status: mark.status === 'safe' || mark.status === 'avoid' ? mark.status : 'details',
    note: truncateStr(mark.note, 400),
    updatedAt: mark.updatedAt || new Date().toISOString(),
  };
  return JSON.stringify(clean);
}

export function decodePantryPayload(json: string): PantryMark | null {
  try {
    const raw = JSON.parse(json) as Partial<PantryMark> | null;
    if (!raw || typeof raw !== 'object' || typeof raw.barcode !== 'string' || !raw.barcode.trim()) {
      return null;
    }
    const status =
      raw.status === 'safe' || raw.status === 'avoid' || raw.status === 'details'
        ? raw.status
        : 'details';
    return {
      barcode: raw.barcode.trim(),
      productName: String(raw.productName || ''),
      brand: String(raw.brand || ''),
      status,
      note: String(raw.note || ''),
      updatedAt:
        typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
          ? raw.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function encodeShoppingPayload(item: ShoppingListItem): string {
  const build = (maxHist: number) =>
    JSON.stringify({
      ...item,
      imageUrl: sanitizeImageUrlForCloud(item.imageUrl),
      priceHistory: Array.isArray(item.priceHistory)
        ? item.priceHistory.slice(-maxHist)
        : [],
    });
  let out = build(25);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  out = build(10);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  return build(3);
}

export function decodeShoppingPayload(json: string): ShoppingListItem | null {
  try {
    const raw = JSON.parse(json) as Partial<ShoppingListItem> | null;
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.title) {
      return null;
    }
    return {
      id: raw.id,
      title: String(raw.title),
      brand: String(raw.brand || ''),
      packSize: String(raw.packSize || ''),
      barcode: String(raw.barcode || ''),
      stores: String(raw.stores || ''),
      imageUrl: raw.imageUrl ? String(raw.imageUrl) : null,
      source: String(raw.source || 'Price Check'),
      directProductUrl: raw.directProductUrl ? String(raw.directProductUrl) : undefined,
      bestStoreName: String(raw.bestStoreName || ''),
      bestPrice: typeof raw.bestPrice === 'number' ? raw.bestPrice : null,
      bestUnitPriceLabel: raw.bestUnitPriceLabel ? String(raw.bestUnitPriceLabel) : undefined,
      bestLoyaltyScheme: raw.bestLoyaltyScheme ? String(raw.bestLoyaltyScheme) : undefined,
      hasSpecialOffer: Boolean(raw.hasSpecialOffer),
      offerSummary: raw.offerSummary ? String(raw.offerSummary) : undefined,
      offerStoreName: raw.offerStoreName ? String(raw.offerStoreName) : undefined,
      offerPrice: typeof raw.offerPrice === 'number' ? raw.offerPrice : null,
      lowestPriceSeen: typeof raw.lowestPriceSeen === 'number' ? raw.lowestPriceSeen : null,
      lowestPriceStore: raw.lowestPriceStore ? String(raw.lowestPriceStore) : undefined,
      lowestPriceAt: raw.lowestPriceAt ? String(raw.lowestPriceAt) : undefined,
      priceHistory: Array.isArray(raw.priceHistory) ? raw.priceHistory : [],
      exactCount: typeof raw.exactCount === 'number' ? raw.exactCount : 0,
      lastCheckedAt: String(raw.lastCheckedAt || ''),
      createdAt:
        typeof raw.createdAt === 'string' && raw.createdAt.trim()
          ? raw.createdAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function encodeRestockPayload(item: RestockItem): string {
  const build = (maxQuotes: number) =>
    JSON.stringify({
      ...item,
      imageUrl: sanitizeImageUrlForCloud(item.imageUrl),
      priceStatus:
        item.priceStatus === 'loading'
          ? item.storeQuotes && item.storeQuotes.length > 0
            ? 'loaded'
            : 'idle'
          : item.priceStatus,
      storeQuotes: Array.isArray(item.storeQuotes)
        ? item.storeQuotes.slice(0, maxQuotes)
        : undefined,
    });
  let out = build(10);
  if (utf8ByteLength(out) <= MAX_PAYLOAD_UTF8_BYTES) return out;
  return build(4);
}

export function decodeRestockPayload(json: string): RestockItem | null {
  try {
    const raw = JSON.parse(json) as Partial<RestockItem> | null;
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.name) {
      return null;
    }
    return buildInitialRestockItem({
      ...raw,
      id: raw.id,
      name: String(raw.name),
    });
  } catch {
    return null;
  }
}

export function encodeRecipePayload(recipe: SavedRecipe): string {
  const safePhoto = sanitizeRecipePhotoUrl(recipe.photoUrl);
  const safeRating =
    typeof recipe.rating === 'number' &&
    Number.isFinite(recipe.rating) &&
    Math.round(recipe.rating) >= 1 &&
    Math.round(recipe.rating) <= 5
      ? Math.round(recipe.rating)
      : undefined;
  const build = (maxNoteLen: number, includeOriginalSteps: boolean, includePhoto: boolean) =>
    JSON.stringify({
      ...recipe,
      rating: safeRating,
      photoUrl: includePhoto ? safePhoto : undefined,
      category: normalizeRecipeCategory(recipe.category) || classifyRecipeCategory(recipe),
      notes: recipe.notes ? recipe.notes.slice(0, maxNoteLen) : undefined,
      originalSteps: includeOriginalSteps ? recipe.originalSteps : undefined,
    });
  let out = build(4000, true, true);
  if (utf8ByteLength(out) <= MAX_RECIPE_PAYLOAD_UTF8_BYTES) return out;
  out = build(1000, false, true);
  if (utf8ByteLength(out) <= MAX_RECIPE_PAYLOAD_UTF8_BYTES) return out;
  // Last-resort trim if an exceptionally long recipe + photo still exceeds 175 KB
  out = build(1000, false, false);
  if (utf8ByteLength(out) <= MAX_RECIPE_PAYLOAD_UTF8_BYTES) return out;
  return JSON.stringify({
    ...recipe,
    rating: safeRating,
    photoUrl: undefined,
    category: normalizeRecipeCategory(recipe.category) || classifyRecipeCategory(recipe),
    notes: recipe.notes ? recipe.notes.slice(0, 400) : undefined,
    originalSteps: undefined,
    steps: Array.isArray(recipe.steps)
      ? recipe.steps.slice(0, 30).map((s) => s.slice(0, 500))
      : [],
  });
}

export function decodeRecipePayload(json: string): SavedRecipe | null {
  try {
    const raw = JSON.parse(json) as Partial<SavedRecipe> | null;
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.title) {
      return null;
    }
    const ingredients: RecipeIngredientItem[] = Array.isArray(raw.ingredients)
      ? raw.ingredients
          .filter((i): i is RecipeIngredientItem => Boolean(i) && typeof i.item === 'string')
          .map((i) => ({
            item: i.item.trim(),
            amount: typeof i.amount === 'string' ? i.amount.trim() : '',
            isPlantBased: Boolean(i.isPlantBased),
            vegetarianSwap: typeof i.vegetarianSwap === 'string' ? i.vegetarianSwap : '',
            veganSwap: typeof i.veganSwap === 'string' ? i.veganSwap : '',
            originalItem: typeof i.originalItem === 'string' ? i.originalItem : undefined,
            originalAmount: typeof i.originalAmount === 'string' ? i.originalAmount : undefined,
            ukEquivalentNote:
              typeof i.ukEquivalentNote === 'string' ? i.ukEquivalentNote : undefined,
            isUkConverted: Boolean(i.isUkConverted),
            section: typeof i.section === 'string' ? i.section : undefined,
            variation: i.variation === 'meat' || i.variation === 'veg' ? i.variation : 'all',
          }))
      : [];
    const cleanSteps = Array.isArray(raw.steps)
      ? raw.steps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];
    const bookStatus: RecipeBookStatus =
      raw.bookStatus === 'favourite'
        ? 'favourite'
        : raw.bookStatus === 'try_later'
          ? 'try_later'
          : 'saved';
    const rating =
      typeof raw.rating === 'number' &&
      Number.isFinite(raw.rating) &&
      Math.round(raw.rating) >= 1 &&
      Math.round(raw.rating) <= 5
        ? Math.round(raw.rating)
        : undefined;
    const source: SavedRecipeSource =
      raw.source === 'custom' ||
      raw.source === 'url' ||
      raw.source === 'ocr' ||
      raw.source === 'copycat'
        ? raw.source
        : 'ai';

    return {
      id: raw.id,
      title: String(raw.title),
      summary: String(raw.summary || ''),
      prepTimeMinutes:
        typeof raw.prepTimeMinutes === 'number' ? raw.prepTimeMinutes : 10,
      cookTimeMinutes:
        typeof raw.cookTimeMinutes === 'number' ? raw.cookTimeMinutes : 20,
      servings: typeof raw.servings === 'number' && raw.servings >= 1 ? raw.servings : 2,
      matchedUserIngredients: Array.isArray(raw.matchedUserIngredients)
        ? raw.matchedUserIngredients.map(String)
        : [],
      ingredients,
      steps: cleanSteps,
      stepVariations: Array.isArray(raw.stepVariations) ? raw.stepVariations : undefined,
      bookStatus,
      rating,
      category: normalizeRecipeCategory(raw.category),
      source,
      sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : undefined,
      photoUrl: sanitizeRecipePhotoUrl(raw.photoUrl),
      hasNonUkOrigin: Boolean(raw.hasNonUkOrigin),
      originalTemperatureNote:
        typeof raw.originalTemperatureNote === 'string'
          ? raw.originalTemperatureNote
          : undefined,
      originalSteps: Array.isArray(raw.originalSteps)
        ? raw.originalSteps.map(String)
        : undefined,
      notes: typeof raw.notes === 'string' ? raw.notes : undefined,
      taggedMembers: Array.isArray(raw.taggedMembers)
        ? (raw.taggedMembers as unknown[])
            .filter(
              (tm): tm is { memberId: string; name: string } =>
                Boolean(tm) &&
                typeof (tm as { memberId?: unknown }).memberId === 'string' &&
                typeof (tm as { name?: unknown }).name === 'string' &&
                String((tm as { memberId: string }).memberId).trim().length > 0 &&
                String((tm as { name: string }).name).trim().length > 0
            )
            .slice(0, 20)
            .map((tm) => ({
              memberId: tm.memberId.trim().slice(0, 128),
              name: tm.name.trim().slice(0, 60),
            }))
        : undefined,
      savedAt:
        typeof raw.savedAt === 'string' && raw.savedAt.trim()
          ? raw.savedAt
          : new Date().toISOString(),
      updatedAt:
        typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
          ? raw.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

// --- Serialized Single-Record Writes & Chunked Batch Flush ---

const envelopeWriteQueues = new Map<string, Promise<unknown>>();

function enqueueEnvelopeWrite<T>(uid: string, recordId: string, task: () => Promise<T>): Promise<T> {
  const key = `${uid}:${recordId}`;
  const prev = envelopeWriteQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (envelopeWriteQueues.get(key) === tracked) {
      envelopeWriteQueues.delete(key);
    }
  });
  envelopeWriteQueues.set(key, tracked);
  return next;
}

function buildFirestoreEnvelopeDoc(uid: string, env: CloudSyncWriteEnvelope) {
  const cleanId = sanitizeSyncId(env.recordId, 128);
  const maxBytes = env.kind === 'recipe' ? 180000 : 32000;
  const safePayload = env.deleted
    ? '{}'
    : typeof env.payload === 'string' && utf8ByteLength(env.payload) <= maxBytes
      ? env.payload
      : '{}';

  return {
    userId: uid,
    recordId: cleanId,
    kind: env.kind,
    clientUpdatedAt: clampEpochMs(env.clientUpdatedAt),
    deleted: Boolean(env.deleted),
    payload: safePayload,
    updatedAt: serverTimestamp(),
  };
}

export async function upsertCloudSyncRecord(
  uid: string,
  envelope: CloudSyncWriteEnvelope
): Promise<void> {
  const cleanId = sanitizeSyncId(envelope.recordId, 128);
  const docBody = buildFirestoreEnvelopeDoc(uid, { ...envelope, recordId: cleanId });
  await enqueueEnvelopeWrite(uid, cleanId, async () => {
    await setDoc(doc(db, 'users', uid, 'cloudRecords', cleanId), docBody);
  });
}

export async function flushCloudSyncEnvelopes(
  uid: string,
  envelopes: CloudSyncWriteEnvelope[]
): Promise<{
  succeededIds: string[];
  failed: Array<{ recordId: string; error: unknown }>;
}> {
  if (envelopes.length === 0) {
    return { succeededIds: [], failed: [] };
  }

  // Deduplicate by recordId, keeping highest clientUpdatedAt (or deleted if tie)
  const deduped = new Map<string, CloudSyncWriteEnvelope>();
  for (const env of envelopes) {
    const existing = deduped.get(env.recordId);
    if (
      !existing ||
      env.clientUpdatedAt > existing.clientUpdatedAt ||
      (env.clientUpdatedAt === existing.clientUpdatedAt && env.deleted)
    ) {
      deduped.set(env.recordId, env);
    }
  }

  const list = Array.from(deduped.values());
  const succeededIds: string[] = [];
  const failed: Array<{ recordId: string; error: unknown }> = [];

  for (let i = 0; i < list.length; i += BATCH_CHUNK_SIZE) {
    const chunk = list.slice(i, i + BATCH_CHUNK_SIZE);
    try {
      const batch = writeBatch(db);
      for (const env of chunk) {
        const cleanId = sanitizeSyncId(env.recordId, 128);
        batch.set(
          doc(db, 'users', uid, 'cloudRecords', cleanId),
          buildFirestoreEnvelopeDoc(uid, { ...env, recordId: cleanId })
        );
      }
      await batch.commit();
      for (const env of chunk) {
        succeededIds.push(env.recordId);
      }
    } catch {
      // Fallback to bounded-concurrency per-record writes so one failure never blocks the rest
      for (let j = 0; j < chunk.length; j += FALLBACK_CONCURRENCY) {
        const sub = chunk.slice(j, j + FALLBACK_CONCURRENCY);
        const results = await Promise.allSettled(
          sub.map((env) => upsertCloudSyncRecord(uid, env))
        );
        results.forEach((res, idx) => {
          const item = sub[idx];
          if (res.status === 'fulfilled') {
            succeededIds.push(item.recordId);
          } else {
            failed.push({ recordId: item.recordId, error: res.reason });
          }
        });
      }
    }
  }

  return { succeededIds, failed };
}

// --- Single Real-Time Listener ---

export function subscribeToCloudSyncRecords(
  uid: string,
  onRecords: (records: Map<string, ParsedCloudSyncRecord>) => void,
  onError?: (error: unknown) => void
): () => void {
  const q = query(
    collection(db, 'users', uid, 'cloudRecords'),
    where('userId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const map = new Map<string, ParsedCloudSyncRecord>();
      for (const d of snapshot.docs) {
        const data = d.data();
        const kind = data.kind as CloudSyncKind;
        if (!VALID_KINDS.has(kind)) continue;
        const recordId = String(data.recordId || d.id);
        const clientUpdatedAt =
          typeof data.clientUpdatedAt === 'number' &&
          Number.isFinite(data.clientUpdatedAt) &&
          data.clientUpdatedAt >= 0
            ? Math.round(data.clientUpdatedAt)
            : timestampToMs(data.updatedAt);

        map.set(recordId, {
          recordId,
          kind,
          clientUpdatedAt,
          deleted: Boolean(data.deleted),
          payloadJson: typeof data.payload === 'string' ? data.payload : '{}',
          hasPendingWrites: d.metadata.hasPendingWrites,
        });
      }
      onRecords(map);
    },
    (error) => {
      console.error(`Unified cloudRecords listener error at users/${uid}/cloudRecords:`, error);
      if (onError) onError(error);
    }
  );
}

// --- One-Time Legacy Migration Reader (Best-Effort, Resilient) ---

export async function fetchLegacyCloudSnapshot(
  uid: string
): Promise<Map<string, ParsedCloudSyncRecord>> {
  const legacyMap = new Map<string, ParsedCloudSyncRecord>();

  const [
    prefSnap,
    profilesSnap,
    triggersSnap,
    scansSnap,
    shoppingSnap,
    restockSnap,
    recipesSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'users', uid)).catch(() => null),
    getDocs(query(collection(db, 'users', uid, 'profiles'), where('userId', '==', uid))).catch(
      () => null
    ),
    getDocs(
      query(collection(db, 'users', uid, 'customTriggers'), where('userId', '==', uid))
    ).catch(() => null),
    getDocs(query(collection(db, 'users', uid, 'scans'), where('userId', '==', uid))).catch(
      () => null
    ),
    getDocs(
      query(collection(db, 'users', uid, 'shoppingList'), where('userId', '==', uid))
    ).catch(() => null),
    getDocs(
      query(collection(db, 'users', uid, 'restockList'), where('userId', '==', uid))
    ).catch(() => null),
    getDocs(query(collection(db, 'users', uid, 'recipes'), where('userId', '==', uid))).catch(
      () => null
    ),
  ]);

  // 1. Preferences
  if (prefSnap && prefSnap.exists()) {
    const data = prefSnap.data();
    const ts = Math.max(1, timestampToMs(data.updatedAt));
    legacyMap.set(PREFS_RECORD_ID, {
      recordId: PREFS_RECORD_ID,
      kind: 'prefs',
      clientUpdatedAt: ts,
      deleted: false,
      payloadJson: encodePrefsPayload({
        activeProfileId: String(data.activeProfileId || 'default-profile'),
        defaultMeasurementUnit:
          data.defaultMeasurementUnit === 'original' ? 'original' : 'uk',
      }),
      hasPendingWrites: false,
    });
  }

  // 2. Profiles + Custom Triggers
  const triggersByProfile = new Map<string, AllergenTrigger[]>();
  const triggerMaxTsByProfile = new Map<string, number>();
  if (triggersSnap) {
    for (const d of triggersSnap.docs) {
      const data = d.data();
      const profileId = String(data.profileId || '');
      const aliases = Array.isArray(data.aliases) ? data.aliases.map(String) : [];
      const built = createCustomTrigger(
        String(data.name || 'Custom'),
        data.kind === 'allergy' ? 'allergy' : 'intolerance',
        aliases.join(', ')
      );
      built.id = d.id;
      built.enabled = Boolean(data.enabled);
      const list = triggersByProfile.get(profileId) || [];
      list.push(built);
      triggersByProfile.set(profileId, list);
      const tMs = timestampToMs(data.updatedAt || data.createdAt);
      triggerMaxTsByProfile.set(
        profileId,
        Math.max(triggerMaxTsByProfile.get(profileId) || 0, tMs)
      );
    }
  }

  if (profilesSnap) {
    for (const d of profilesSnap.docs) {
      const data = d.data();
      const enabledSet = new Set(
        Array.isArray(data.enabledPresetIds) ? data.enabledPresetIds.map(String) : []
      );
      const allergySet = new Set(
        Array.isArray(data.allergyPresetIds) ? data.allergyPresetIds.map(String) : []
      );
      const presetTriggers: AllergenTrigger[] = ALLERGEN_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        kind: allergySet.has(preset.id) ? 'allergy' : 'intolerance',
        isCustom: false,
        enabled: enabledSet.has(preset.id),
        description: preset.description,
        directKeywords: [...preset.directKeywords],
        hiddenRiskKeywords: [...preset.hiddenRiskKeywords],
        offTags: [...preset.offTags],
        exclusions: preset.exclusions ? [...preset.exclusions] : [],
        customAliases: [],
      }));
      const profile: UserProfile = {
        id: d.id,
        name: String(data.name || 'My Dietary Profile'),
        dietaryPreference: (data.dietaryPreference as DietaryPreference) || 'none',
        flagMayContain: Boolean(data.flagMayContain),
        flagHiddenRisks: Boolean(data.flagHiddenRisks),
        triggers: [...presetTriggers, ...(triggersByProfile.get(d.id) || [])],
      };
      const recId = profileRecordId(profile.id);
      const ts = Math.max(
        1,
        timestampToMs(data.updatedAt || data.createdAt),
        triggerMaxTsByProfile.get(d.id) || 0
      );
      legacyMap.set(recId, {
        recordId: recId,
        kind: 'profile',
        clientUpdatedAt: ts,
        deleted: false,
        payloadJson: encodeProfilePayload(profile),
        hasPendingWrites: false,
      });
    }
  }

  // 3. Scans & embedded Pantry Marks
  if (scansSnap) {
    for (const d of scansSnap.docs) {
      const data = d.data();
      const barcode = String(data.barcode || d.id).trim();
      if (!barcode) continue;
      const customProductType =
        typeof data.customProductType === 'string' &&
        PRODUCT_TYPES.includes(data.customProductType as ProductType)
          ? (data.customProductType as ProductType)
          : undefined;
      const openFactsDatabase: OpenFactsDatabase | undefined =
        data.openFactsDatabase === 'openbeautyfacts' ||
        data.openFactsDatabase === 'openproductsfacts' ||
        data.openFactsDatabase === 'openfoodfacts'
          ? data.openFactsDatabase
          : undefined;

      const scannedAtIso = timestampToIsoSafe(
        data.scannedAt || data.updatedAt,
        '2024-01-01T00:00:00.000Z'
      );
      const updatedMs = Math.max(
        1,
        timestampToMs(data.updatedAt),
        timestampToMs(data.scannedAt)
      );

      const product: ProductData = {
        barcode,
        name: String(data.productName || 'Unnamed Product'),
        brand: String(data.brand || ''),
        quantity: String(data.quantity || ''),
        imageUrl: data.imageUrl ? String(data.imageUrl) : null,
        thumbnailUrl: data.thumbnailUrl ? String(data.thumbnailUrl) : null,
        ingredientsText: String(data.ingredientsText || ''),
        allergensText: String(data.allergensText || ''),
        allergensTags: Array.isArray(data.allergensTags) ? data.allergensTags.map(String) : [],
        tracesText: String(data.tracesText || ''),
        tracesTags: Array.isArray(data.tracesTags) ? data.tracesTags.map(String) : [],
        ingredientsAnalysisTags: Array.isArray(data.ingredientsAnalysisTags)
          ? data.ingredientsAnalysisTags.map(String)
          : [],
        categories: String(data.categories || ''),
        stores: String(data.stores || ''),
        isUkListed: true,
        openFoodFactsUrl: String(
          data.openFoodFactsUrl || `https://uk.openfoodfacts.org/product/${barcode}`
        ),
        openFactsDatabase,
        isNonFood: typeof data.isNonFood === 'boolean' ? data.isNonFood : undefined,
        isUserUpdated: Boolean(data.isUserUpdated),
        lastModifiedAt: data.isUserUpdated ? timestampToIsoSafe(data.updatedAt || data.scannedAt) : undefined,
        customProductType,
        nutrition: sanitizeNutrition(data.nutrition),
      };
      const resolvedNonFood = isNonFoodProduct(product);
      product.isNonFood = resolvedNonFood;

      const pantryMark =
        data.pantryMark === 'safe' || data.pantryMark === 'avoid' || data.pantryMark === 'details'
          ? data.pantryMark
          : 'none';
      const note = String(data.note || '');

      const scanItem: ScanHistoryItem = {
        id: `${barcode}-cloud`,
        barcode,
        productName: product.name,
        brand: product.brand,
        thumbnailUrl: product.thumbnailUrl,
        productType:
          customProductType ||
          (data.productType && PRODUCT_TYPES.includes(data.productType as ProductType)
            ? (data.productType as ProductType)
            : classifyProductType(product)),
        isNonFood: resolvedNonFood,
        verdict: VALID_VERDICTS.has(data.verdict as ScanVerdict)
          ? (data.verdict as ScanVerdict)
          : 'unknown',
        veganStatus: VALID_VEGAN_STATUSES.has(data.veganStatus as VeganStatus)
          ? (data.veganStatus as VeganStatus)
          : 'unknown',
        vegetarianStatus: VALID_VEG_STATUSES.has(data.vegetarianStatus as VegetarianStatus)
          ? (data.vegetarianStatus as VegetarianStatus)
          : 'unknown',
        matchedTriggerNames: Array.isArray(data.matchedTriggerNames)
          ? data.matchedTriggerNames.map(String)
          : [],
        pantryMark,
        note,
        scannedAt: scannedAtIso,
        product,
      };

      const sRecId = scanRecordId(barcode);
      legacyMap.set(sRecId, {
        recordId: sRecId,
        kind: 'scan',
        clientUpdatedAt: updatedMs,
        deleted: false,
        payloadJson: encodeScanPayload(scanItem),
        hasPendingWrites: false,
      });

      if (pantryMark !== 'none') {
        const pRecId = pantryRecordId(barcode);
        legacyMap.set(pRecId, {
          recordId: pRecId,
          kind: 'pantry',
          clientUpdatedAt: updatedMs,
          deleted: false,
          payloadJson: encodePantryPayload({
            barcode,
            productName: product.name,
            brand: product.brand,
            status: pantryMark,
            note,
            updatedAt: new Date(updatedMs).toISOString(),
          }),
          hasPendingWrites: false,
        });
      }
    }
  }

  // 4. Shopping List (Price Watch)
  if (shoppingSnap) {
    for (const d of shoppingSnap.docs) {
      const data = d.data();
      const id = String(data.itemId || d.id);
      const rawHistory = Array.isArray(data.priceHistory) ? data.priceHistory : [];
      const item: ShoppingListItem = {
        id,
        title: String(data.title || 'Unnamed Product'),
        brand: String(data.brand || ''),
        packSize: String(data.packSize || ''),
        barcode: String(data.barcode || ''),
        stores: String(data.stores || ''),
        imageUrl: data.imageUrl ? String(data.imageUrl) : null,
        source: String(data.source || 'Price Check'),
        directProductUrl: data.directProductUrl ? String(data.directProductUrl) : undefined,
        bestStoreName: String(data.bestStoreName || ''),
        bestPrice: typeof data.bestPrice === 'number' ? data.bestPrice : null,
        bestUnitPriceLabel: data.bestUnitPriceLabel ? String(data.bestUnitPriceLabel) : undefined,
        bestLoyaltyScheme: data.bestLoyaltyScheme ? String(data.bestLoyaltyScheme) : undefined,
        hasSpecialOffer: Boolean(data.hasSpecialOffer),
        offerSummary: data.offerSummary ? String(data.offerSummary) : undefined,
        offerStoreName: data.offerStoreName ? String(data.offerStoreName) : undefined,
        offerPrice: typeof data.offerPrice === 'number' ? data.offerPrice : null,
        lowestPriceSeen:
          typeof data.lowestPriceSeen === 'number' ? data.lowestPriceSeen : null,
        lowestPriceStore: data.lowestPriceStore ? String(data.lowestPriceStore) : undefined,
        lowestPriceAt: data.lowestPriceAt ? String(data.lowestPriceAt) : undefined,
        priceHistory: rawHistory
          .filter(
            (pt: Record<string, unknown>) =>
              pt && typeof pt.price === 'number' && Number.isFinite(pt.price)
          )
          .map((pt: Record<string, unknown>) => ({
            price: Number(pt.price),
            storeName: String(pt.storeName || ''),
            isOffer: Boolean(pt.isOffer),
            loyaltyScheme: String(pt.loyaltyScheme || ''),
            checkedAt: String(pt.checkedAt || ''),
          })),
        exactCount: typeof data.exactCount === 'number' ? data.exactCount : 0,
        lastCheckedAt: String(data.lastCheckedAt || ''),
        createdAt: timestampToIsoSafe(data.createdAt),
      };
      const ts = Math.max(
        1,
        timestampToMs(data.updatedAt || data.createdAt),
        parseIsoMs(item.lastCheckedAt)
      );
      const recId = shoppingRecordId(id);
      legacyMap.set(recId, {
        recordId: recId,
        kind: 'shopping',
        clientUpdatedAt: ts,
        deleted: false,
        payloadJson: encodeShoppingPayload(item),
        hasPendingWrites: false,
      });
    }
  }

  // 5. Restock List (Buy Again)
  if (restockSnap) {
    for (const d of restockSnap.docs) {
      const data = d.data();
      const id = String(data.itemId || d.id);
      const rawQuotes = Array.isArray(data.storeQuotes) ? data.storeQuotes : [];
      const storeQuotes: RecipeItemStorePrice[] = rawQuotes
        .filter(
          (pt: Record<string, unknown>) =>
            pt &&
            typeof pt.storeSlug === 'string' &&
            typeof pt.storeName === 'string' &&
            typeof pt.price === 'number' &&
            Number.isFinite(pt.price)
        )
        .slice(0, 10)
        .map((pt: Record<string, unknown>) => ({
          storeSlug: String(pt.storeSlug),
          storeName: String(pt.storeName),
          price: Number(pt.price),
          loyaltyPrice: typeof pt.loyaltyPrice === 'number' ? Number(pt.loyaltyPrice) : null,
          loyaltyScheme: pt.loyaltyScheme ? String(pt.loyaltyScheme) : null,
          unitPriceLabel: pt.unitPriceLabel ? String(pt.unitPriceLabel) : null,
          matchedTitle: pt.matchedTitle ? String(pt.matchedTitle) : undefined,
          packSize: pt.packSize ? String(pt.packSize) : undefined,
          storeUrl: pt.storeUrl ? String(pt.storeUrl) : undefined,
        }));
      const item = buildInitialRestockItem({
        id,
        name: String(data.name || 'Item'),
        brand: String(data.brand || ''),
        packSize: String(data.packSize || ''),
        barcode: String(data.barcode || ''),
        imageUrl: data.imageUrl ? String(data.imageUrl) : null,
        directProductUrl: data.directProductUrl ? String(data.directProductUrl) : undefined,
        quantityCount: typeof data.quantityCount === 'number' ? data.quantityCount : 1,
        note: String(data.note || ''),
        bought: Boolean(data.bought),
        bestStoreName: String(data.bestStoreName || ''),
        bestPrice: typeof data.bestPrice === 'number' ? data.bestPrice : null,
        bestUnitPriceLabel: data.bestUnitPriceLabel
          ? String(data.bestUnitPriceLabel)
          : undefined,
        loyaltyScheme: data.loyaltyScheme ? String(data.loyaltyScheme) : undefined,
        loyaltyPrice: typeof data.loyaltyPrice === 'number' ? data.loyaltyPrice : null,
        matchedProductTitle: data.matchedProductTitle
          ? String(data.matchedProductTitle)
          : undefined,
        storeQuotes: storeQuotes.length > 0 ? storeQuotes : undefined,
        priceCheckedAt: String(data.priceCheckedAt || ''),
        forMemberId:
          typeof data.forMemberId === 'string' && data.forMemberId.trim()
            ? data.forMemberId.trim().slice(0, 128)
            : undefined,
        forMemberName:
          typeof data.forMemberName === 'string' && data.forMemberName.trim()
            ? data.forMemberName.trim().slice(0, 60)
            : undefined,
        createdAt: timestampToIsoSafe(data.createdAt),
        updatedAt: timestampToIsoSafe(data.updatedAt || data.createdAt),
      });
      const ts = Math.max(1, timestampToMs(data.updatedAt || data.createdAt));
      const recId = restockRecordId(id);
      legacyMap.set(recId, {
        recordId: recId,
        kind: 'restock',
        clientUpdatedAt: ts,
        deleted: false,
        payloadJson: encodeRestockPayload(item),
        hasPendingWrites: false,
      });
    }
  }

  // 6. Recipes
  if (recipesSnap) {
    for (const d of recipesSnap.docs) {
      const data = d.data();
      const id = String(data.recipeId || d.id);
      const ingredients: RecipeIngredientItem[] = Array.isArray(data.ingredients)
        ? data.ingredients
            .filter(
              (ing: Record<string, unknown>) =>
                ing && typeof ing.item === 'string' && ing.item.trim().length > 0
            )
            .map((ing: Record<string, unknown>) => ({
              item: String(ing.item).trim(),
              amount: typeof ing.amount === 'string' ? ing.amount.trim() : '',
              isPlantBased: Boolean(ing.isPlantBased),
              vegetarianSwap:
                typeof ing.vegetarianSwap === 'string' ? ing.vegetarianSwap.trim() : '',
              veganSwap: typeof ing.veganSwap === 'string' ? ing.veganSwap.trim() : '',
              originalItem:
                typeof ing.originalItem === 'string' && ing.originalItem.trim()
                  ? ing.originalItem.trim()
                  : undefined,
              originalAmount:
                typeof ing.originalAmount === 'string' && ing.originalAmount.trim()
                  ? ing.originalAmount.trim()
                  : undefined,
              ukEquivalentNote:
                typeof ing.ukEquivalentNote === 'string' && ing.ukEquivalentNote.trim()
                  ? ing.ukEquivalentNote.trim()
                  : undefined,
              isUkConverted: Boolean(ing.isUkConverted),
              section:
                typeof ing.section === 'string' && ing.section.trim()
                  ? ing.section.trim()
                  : undefined,
              variation: (ing.variation === 'meat' || ing.variation === 'veg'
                ? ing.variation
                : 'all') as 'all' | 'meat' | 'veg',
            }))
        : [];
      const recipe: SavedRecipe = {
        id,
        title: String(data.title || 'Saved Recipe'),
        summary: String(data.summary || ''),
        prepTimeMinutes:
          typeof data.prepTimeMinutes === 'number' ? data.prepTimeMinutes : 10,
        cookTimeMinutes:
          typeof data.cookTimeMinutes === 'number' ? data.cookTimeMinutes : 20,
        servings: typeof data.servings === 'number' && data.servings >= 1 ? data.servings : 2,
        matchedUserIngredients: Array.isArray(data.matchedUserIngredients)
          ? data.matchedUserIngredients.map(String)
          : [],
        ingredients,
        steps: Array.isArray(data.steps) ? data.steps.map(String) : [],
        stepVariations: Array.isArray(data.stepVariations)
          ? data.stepVariations.map((v) => (v === 'meat' || v === 'veg' ? v : 'all'))
          : undefined,
        originalSteps:
          Array.isArray(data.originalSteps) && data.originalSteps.length > 0
            ? data.originalSteps.map(String)
            : undefined,
        bookStatus:
          data.bookStatus === 'favourite'
            ? 'favourite'
            : data.bookStatus === 'try_later'
              ? 'try_later'
              : 'saved',
        rating:
          typeof data.rating === 'number' &&
          Number.isFinite(data.rating) &&
          Math.round(data.rating) >= 1 &&
          Math.round(data.rating) <= 5
            ? Math.round(data.rating)
            : undefined,
        category: normalizeRecipeCategory(data.category),
        source:
          data.source === 'custom' ||
          data.source === 'url' ||
          data.source === 'ocr' ||
          data.source === 'copycat'
            ? data.source
            : 'ai',
        sourceUrl: data.sourceUrl ? String(data.sourceUrl) : undefined,
        hasNonUkOrigin: Boolean(data.hasNonUkOrigin),
        originalTemperatureNote: data.originalTemperatureNote
          ? String(data.originalTemperatureNote)
          : undefined,
        notes: data.notes ? String(data.notes) : undefined,
        taggedMembers: Array.isArray(data.taggedMembers)
          ? (data.taggedMembers as unknown[])
              .filter(
                (tm): tm is { memberId: string; name: string } =>
                  Boolean(tm) &&
                  typeof (tm as { memberId?: unknown }).memberId === 'string' &&
                  typeof (tm as { name?: unknown }).name === 'string'
              )
              .slice(0, 20)
              .map((tm) => ({
                memberId: tm.memberId.trim().slice(0, 128),
                name: tm.name.trim().slice(0, 60),
              }))
          : undefined,
        savedAt: timestampToIsoSafe(data.savedAt),
        updatedAt: timestampToIsoSafe(data.updatedAt || data.savedAt),
      };
      const ts = Math.max(1, timestampToMs(data.updatedAt || data.savedAt));
      const recId = recipeRecordId(id);
      legacyMap.set(recId, {
        recordId: recId,
        kind: 'recipe',
        clientUpdatedAt: ts,
        deleted: false,
        payloadJson: encodeRecipePayload(recipe),
        hasPendingWrites: false,
      });
    }
  }

  return legacyMap;
}

// --- Pure Deterministic "Merge Both & Keep Newest" Engine ---

export interface LocalSyncSnapshot {
  profiles: UserProfile[];
  activeProfileId: string;
  defaultMeasurementUnit: MeasurementUnitDefault;
  history: ScanHistoryItem[];
  pantryMarks: Record<string, PantryMark>;
  shoppingList: ShoppingListItem[];
  restockList: RestockItem[];
  recipeBook: SavedRecipe[];
  meta: SyncStateMeta;
}

export interface MergeCloudLocalResult {
  merged: {
    profiles: UserProfile[];
    activeProfileId: string;
    defaultMeasurementUnit: MeasurementUnitDefault;
    history: ScanHistoryItem[];
    pantryMarks: Record<string, PantryMark>;
    shoppingList: ShoppingListItem[];
    restockList: RestockItem[];
    recipeBook: SavedRecipe[];
    meta: SyncStateMeta;
  };
  recordsToPush: CloudSyncWriteEnvelope[];
  confirmedSyncedIds: string[];
}

export function mergeCloudAndLocalState(
  local: LocalSyncSnapshot,
  cloudRecords: Map<string, ParsedCloudSyncRecord>
): MergeCloudLocalResult {
  const dirtySet = new Set(local.meta.dirtyIds);
  const nextTombstones: Record<string, SyncStateMeta['tombstones'][string]> = {
    ...local.meta.tombstones,
  };
  const nextProfileUpdatedAt: Record<string, number> = {
    ...local.meta.profileUpdatedAt,
  };
  let nextPrefsUpdatedAt = local.meta.prefsUpdatedAt || 0;

  const recordsToPush: CloudSyncWriteEnvelope[] = [];
  const confirmedSyncedIds: string[] = [];

  const cloudByKind = new Map<CloudSyncKind, ParsedCloudSyncRecord[]>();
  for (const kind of VALID_KINDS) {
    cloudByKind.set(kind, []);
  }
  for (const rec of cloudRecords.values()) {
    cloudByKind.get(rec.kind)?.push(rec);
  }

  const reconcileItem = <T>(params: {
    recordId: string;
    kind: CloudSyncKind;
    localItem: T | null;
    localItemTs: number;
    encode: (item: T) => string;
    decode: (json: string, recordId: string) => T | null;
  }): { item: T | null; resolvedTs: number; tombstoned: boolean } => {
    const { recordId, kind, localItem, localItemTs, encode, decode } = params;
    const cloud = cloudRecords.get(recordId);
    const localTomb = nextTombstones[recordId];
    const tombTs = localTomb ? localTomb.deletedAtMs : 0;

    // Determine authoritative local view (deleted tombstone vs live item)
    const localDeleted = Boolean(localTomb && (!localItem || tombTs >= localItemTs));
    const localEffectiveTs = localDeleted
      ? tombTs
      : localItem
        ? Math.max(0, localItemTs)
        : 0;

    if (!cloud) {
      if (!localItem && !localDeleted) {
        return { item: null, resolvedTs: 0, tombstoned: false };
      }
      const pushTs = Math.max(1, localEffectiveTs || Date.now());
      recordsToPush.push({
        recordId,
        kind,
        clientUpdatedAt: pushTs,
        deleted: localDeleted,
        payload: localDeleted ? '{}' : encode(localItem as T),
      });
      return {
        item: localDeleted ? null : localItem,
        resolvedTs: pushTs,
        tombstoned: localDeleted,
      };
    }

    const cloudTs = cloud.clientUpdatedAt;

    if (!localItem && !localDeleted) {
      if (cloud.deleted) {
        nextTombstones[recordId] = { kind, deletedAtMs: cloudTs };
        confirmedSyncedIds.push(recordId);
        return { item: null, resolvedTs: cloudTs, tombstoned: true };
      }
      const decoded = decode(cloud.payloadJson, recordId);
      if (!decoded) {
        return { item: null, resolvedTs: cloudTs, tombstoned: false };
      }
      delete nextTombstones[recordId];
      confirmedSyncedIds.push(recordId);
      return { item: decoded, resolvedTs: cloudTs, tombstoned: false };
    }

    if (cloudTs > localEffectiveTs) {
      if (cloud.deleted) {
        nextTombstones[recordId] = { kind, deletedAtMs: cloudTs };
        if (!cloud.hasPendingWrites) confirmedSyncedIds.push(recordId);
        return { item: null, resolvedTs: cloudTs, tombstoned: true };
      }
      const decoded = decode(cloud.payloadJson, recordId);
      if (decoded) {
        delete nextTombstones[recordId];
        if (!cloud.hasPendingWrites) confirmedSyncedIds.push(recordId);
        return { item: decoded, resolvedTs: cloudTs, tombstoned: false };
      }
    }

    if (localEffectiveTs > cloudTs) {
      const pushTs = Math.max(1, localEffectiveTs);
      recordsToPush.push({
        recordId,
        kind,
        clientUpdatedAt: pushTs,
        deleted: localDeleted,
        payload: localDeleted ? '{}' : encode(localItem as T),
      });
      return {
        item: localDeleted ? null : localItem,
        resolvedTs: pushTs,
        tombstoned: localDeleted,
      };
    }

    // Equal timestamps: check if local tombstone or pending dirty write differs from cloud
    if (localDeleted && !cloud.deleted) {
      const pushTs = Math.max(1, tombTs);
      recordsToPush.push({
        recordId,
        kind,
        clientUpdatedAt: pushTs,
        deleted: true,
        payload: '{}',
      });
      return { item: null, resolvedTs: pushTs, tombstoned: true };
    }

    if (!localDeleted && cloud.deleted) {
      nextTombstones[recordId] = { kind, deletedAtMs: cloudTs };
      if (!cloud.hasPendingWrites) confirmedSyncedIds.push(recordId);
      return { item: null, resolvedTs: cloudTs, tombstoned: true };
    }

    if (!localDeleted && localItem && dirtySet.has(recordId)) {
      const encoded = encode(localItem);
      if (encoded !== cloud.payloadJson) {
        recordsToPush.push({
          recordId,
          kind,
          clientUpdatedAt: Math.max(1, localEffectiveTs),
          deleted: false,
          payload: encoded,
        });
        return { item: localItem, resolvedTs: localEffectiveTs, tombstoned: false };
      }
    }

    if (!cloud.hasPendingWrites) {
      confirmedSyncedIds.push(recordId);
    }
    if (localDeleted) {
      return { item: null, resolvedTs: cloudTs, tombstoned: true };
    }
    const cloudDecoded = decode(cloud.payloadJson, recordId);
    return {
      item: cloudDecoded ?? localItem,
      resolvedTs: cloudTs,
      tombstoned: false,
    };
  };

  // 1. Merge Preferences
  const localPrefs: PrefsCloudPayload = {
    activeProfileId: local.activeProfileId,
    defaultMeasurementUnit: local.defaultMeasurementUnit,
  };
  const prefsRes = reconcileItem<PrefsCloudPayload>({
    recordId: PREFS_RECORD_ID,
    kind: 'prefs',
    localItem: localPrefs,
    localItemTs: nextPrefsUpdatedAt,
    encode: encodePrefsPayload,
    decode: (json) => decodePrefsPayload(json),
  });
  const mergedPrefs = prefsRes.item || localPrefs;
  nextPrefsUpdatedAt = Math.max(nextPrefsUpdatedAt, prefsRes.resolvedTs);

  // 2. Merge Profiles
  const localProfileMap = new Map<string, UserProfile>();
  for (const p of local.profiles) {
    localProfileMap.set(profileRecordId(p.id), p);
  }
  const allProfileRecIds = new Set<string>(localProfileMap.keys());
  for (const rec of cloudByKind.get('profile') || []) {
    allProfileRecIds.add(rec.recordId);
  }
  for (const [recId, tomb] of Object.entries(nextTombstones)) {
    if (tomb.kind === 'profile') allProfileRecIds.add(recId);
  }

  const mergedProfiles: UserProfile[] = [];
  for (const recId of allProfileRecIds) {
    const localP = localProfileMap.get(recId) || null;
    const localTs = localP ? nextProfileUpdatedAt[localP.id] ?? 0 : 0;
    const res = reconcileItem<UserProfile>({
      recordId: recId,
      kind: 'profile',
      localItem: localP,
      localItemTs: localTs,
      encode: encodeProfilePayload,
      decode: (json, rId) => decodeProfilePayload(json, rId),
    });
    if (res.item) {
      mergedProfiles.push(res.item);
      if (res.resolvedTs > 0) {
        nextProfileUpdatedAt[res.item.id] = res.resolvedTs;
      }
    }
  }
  if (mergedProfiles.length === 0) {
    mergedProfiles.push(createDefaultProfile());
  }
  const resolvedActiveProfileId = mergedProfiles.some(
    (p) => p.id === mergedPrefs.activeProfileId
  )
    ? mergedPrefs.activeProfileId
    : mergedProfiles[0].id;

  // 3. Merge Pantry Marks first so scans & marks stay aligned
  const localPantryMap = new Map<string, PantryMark>();
  for (const [barcode, mark] of Object.entries(local.pantryMarks)) {
    if (barcode.trim()) {
      localPantryMap.set(pantryRecordId(barcode), mark);
    }
  }
  const allPantryRecIds = new Set<string>(localPantryMap.keys());
  for (const rec of cloudByKind.get('pantry') || []) {
    allPantryRecIds.add(rec.recordId);
  }
  for (const [recId, tomb] of Object.entries(nextTombstones)) {
    if (tomb.kind === 'pantry') allPantryRecIds.add(recId);
  }

  const mergedPantryMarks: Record<string, PantryMark> = {};
  const explicitDeletedPantryBarcodes = new Map<string, number>();

  for (const recId of allPantryRecIds) {
    const localMark = localPantryMap.get(recId) || null;
    const localTs = localMark ? parseIsoMs(localMark.updatedAt) : 0;
    const res = reconcileItem<PantryMark>({
      recordId: recId,
      kind: 'pantry',
      localItem: localMark,
      localItemTs: localTs,
      encode: encodePantryPayload,
      decode: (json) => decodePantryPayload(json),
    });
    if (res.item) {
      mergedPantryMarks[res.item.barcode] = res.item;
    } else if (res.tombstoned) {
      const code = localMark?.barcode || recId.replace(/^pantry__/, '');
      explicitDeletedPantryBarcodes.set(code, res.resolvedTs);
    }
  }

  // 4. Merge Scan History
  const localScanMap = new Map<string, ScanHistoryItem>();
  for (const s of local.history) {
    if (s.barcode.trim()) {
      localScanMap.set(scanRecordId(s.barcode), s);
    }
  }
  const allScanRecIds = new Set<string>(localScanMap.keys());
  for (const rec of cloudByKind.get('scan') || []) {
    allScanRecIds.add(rec.recordId);
  }
  for (const [recId, tomb] of Object.entries(nextTombstones)) {
    if (tomb.kind === 'scan') allScanRecIds.add(recId);
  }

  const mergedHistoryRaw: ScanHistoryItem[] = [];
  for (const recId of allScanRecIds) {
    const localScan = localScanMap.get(recId) || null;
    const localTs = localScan
      ? Math.max(
          parseIsoMs(localScan.scannedAt),
          parseIsoMs(localScan.product?.lastModifiedAt)
        )
      : 0;
    const res = reconcileItem<ScanHistoryItem>({
      recordId: recId,
      kind: 'scan',
      localItem: localScan,
      localItemTs: localTs,
      encode: encodeScanPayload,
      decode: (json) => decodeScanPayload(json),
    });
    if (res.item) {
      mergedHistoryRaw.push(res.item);
    }
  }

  // Align scan.pantryMark & pantryMarks[barcode] cleanly
  const mergedHistory = sortHistoryNewestFirst(
    mergedHistoryRaw.map((scan) => {
      const pantryEntry = mergedPantryMarks[scan.barcode];
      if (pantryEntry) {
        return {
          ...scan,
          pantryMark: pantryEntry.status,
          note: pantryEntry.note,
        };
      }
      const deletedAt = explicitDeletedPantryBarcodes.get(scan.barcode);
      const scanTs = Math.max(
        parseIsoMs(scan.scannedAt),
        parseIsoMs(scan.product?.lastModifiedAt)
      );
      if (deletedAt !== undefined && deletedAt >= scanTs) {
        return {
          ...scan,
          pantryMark: 'none' as const,
          note: '',
        };
      }
      if (
        scan.pantryMark === 'safe' ||
        scan.pantryMark === 'avoid' ||
        scan.pantryMark === 'details'
      ) {
        mergedPantryMarks[scan.barcode] = {
          barcode: scan.barcode,
          productName: scan.productName,
          brand: scan.brand,
          status: scan.pantryMark,
          note: scan.note || '',
          updatedAt: scan.scannedAt,
        };
      }
      return scan;
    })
  );

  // 5. Merge Shopping List (Price Watch)
  const localShoppingMap = new Map<string, ShoppingListItem>();
  for (const item of local.shoppingList) {
    localShoppingMap.set(shoppingRecordId(item.id), item);
  }
  const allShoppingIds = new Set<string>(localShoppingMap.keys());
  for (const rec of cloudByKind.get('shopping') || []) {
    allShoppingIds.add(rec.recordId);
  }
  for (const [recId, tomb] of Object.entries(nextTombstones)) {
    if (tomb.kind === 'shopping') allShoppingIds.add(recId);
  }

  const mergedShopping: ShoppingListItem[] = [];
  for (const recId of allShoppingIds) {
    const localItem = localShoppingMap.get(recId) || null;
    const localTs = localItem
      ? Math.max(parseIsoMs(localItem.lastCheckedAt), parseIsoMs(localItem.createdAt))
      : 0;
    const res = reconcileItem<ShoppingListItem>({
      recordId: recId,
      kind: 'shopping',
      localItem,
      localItemTs: localTs,
      encode: encodeShoppingPayload,
      decode: (json) => decodeShoppingPayload(json),
    });
    if (res.item) mergedShopping.push(res.item);
  }
  mergedShopping.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // 6. Merge Restock List (Buy Again)
  const localRestockMap = new Map<string, RestockItem>();
  for (const item of local.restockList) {
    localRestockMap.set(restockRecordId(item.id), item);
  }
  const allRestockIds = new Set<string>(localRestockMap.keys());
  for (const rec of cloudByKind.get('restock') || []) {
    allRestockIds.add(rec.recordId);
  }
  for (const [recId, tomb] of Object.entries(nextTombstones)) {
    if (tomb.kind === 'restock') allRestockIds.add(recId);
  }

  const mergedRestock: RestockItem[] = [];
  for (const recId of allRestockIds) {
    const localItem = localRestockMap.get(recId) || null;
    const localTs = localItem
      ? Math.max(parseIsoMs(localItem.updatedAt), parseIsoMs(localItem.createdAt))
      : 0;
    const res = reconcileItem<RestockItem>({
      recordId: recId,
      kind: 'restock',
      localItem,
      localItemTs: localTs,
      encode: encodeRestockPayload,
      decode: (json) => decodeRestockPayload(json),
    });
    if (res.item) mergedRestock.push(res.item);
  }
  mergedRestock.sort((a, b) => {
    if (a.bought !== b.bought) return a.bought ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });

  // 7. Merge Recipe Book
  const localRecipeMap = new Map<string, SavedRecipe>();
  for (const r of local.recipeBook) {
    localRecipeMap.set(recipeRecordId(r.id), r);
  }
  const allRecipeIds = new Set<string>(localRecipeMap.keys());
  for (const rec of cloudByKind.get('recipe') || []) {
    allRecipeIds.add(rec.recordId);
  }
  for (const [recId, tomb] of Object.entries(nextTombstones)) {
    if (tomb.kind === 'recipe') allRecipeIds.add(recId);
  }

  const mergedRecipes: SavedRecipe[] = [];
  for (const recId of allRecipeIds) {
    const localRecipe = localRecipeMap.get(recId) || null;
    const localTs = localRecipe
      ? Math.max(parseIsoMs(localRecipe.updatedAt), parseIsoMs(localRecipe.savedAt))
      : 0;
    const res = reconcileItem<SavedRecipe>({
      recordId: recId,
      kind: 'recipe',
      localItem: localRecipe,
      localItemTs: localTs,
      encode: encodeRecipePayload,
      decode: (json) => decodeRecipePayload(json),
    });
    if (res.item) mergedRecipes.push(res.item);
  }
  mergedRecipes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  // Clear confirmed synced IDs and add any pending pushes to dirtyIds
  for (const id of confirmedSyncedIds) {
    dirtySet.delete(id);
  }
  for (const push of recordsToPush) {
    dirtySet.add(push.recordId);
  }

  return {
    merged: {
      profiles: mergedProfiles,
      activeProfileId: resolvedActiveProfileId,
      defaultMeasurementUnit: mergedPrefs.defaultMeasurementUnit,
      history: mergedHistory,
      pantryMarks: mergedPantryMarks,
      shoppingList: mergedShopping,
      restockList: mergedRestock,
      recipeBook: mergedRecipes,
      meta: {
        dirtyIds: Array.from(dirtySet),
        tombstones: nextTombstones,
        profileUpdatedAt: nextProfileUpdatedAt,
        prefsUpdatedAt: nextPrefsUpdatedAt,
        legacyImportedByUid: local.meta.legacyImportedByUid,
      },
    },
    recordsToPush,
    confirmedSyncedIds,
  };
}
