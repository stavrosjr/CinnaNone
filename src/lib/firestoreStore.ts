import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ALLERGEN_PRESETS,
  classifyProductType,
  createCustomTrigger,
  isNonFoodProduct,
  PRODUCT_TYPES,
} from './allergenEngine';
import { db, handleFirestoreError, OperationType } from './firebase';
import { classifyRecipeCategory, normalizeRecipeCategory } from './recipeUtils';
import type {
  AllergenTrigger,
  DietaryPreference,
  MeasurementUnitDefault,
  NutritionMetrics,
  OpenFactsDatabase,
  ProductData,
  ProductNutrition,
  ProductType,
  RecipeBookStatus,
  RecipeIngredientItem,
  SavedRecipe,
  SavedRecipeSource,
  ScanHistoryItem,
  ScanVerdict,
  ShoppingListItem,
  UserProfile,
  VeganStatus,
  VegetarianStatus,
} from '../types/allergen';

function sanitizeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

function sanitizeScanId(raw: string): string {
  const cleaned = sanitizeId(raw).slice(0, 32);
  return cleaned.length > 0 ? cleaned : 'scan_item';
}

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

function truncate(val: string | null | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

function truncateList(arr: string[] | undefined, maxItems: number, maxItemLen = 100): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((v) => String(v).trim().slice(0, maxItemLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function sanitizeNutrientValue(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return Math.min(10000, Math.round(val * 100) / 100);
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
  const hasAny = Object.values(metrics).some((v) => v !== null);
  return hasAny ? metrics : null;
}

function sanitizeNutritionForCloud(raw: unknown): ProductNutrition | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const per100 = sanitizeNutritionMetrics(obj.per100);
  if (!per100) return null;
  const perServing = sanitizeNutritionMetrics(obj.perServing);
  return {
    basis: obj.basis === '100ml' ? '100ml' : '100g',
    servingSize: truncate(typeof obj.servingSize === 'string' ? obj.servingSize : '', 60),
    per100,
    perServing,
  };
}

export async function saveUserActiveProfileId(uid: string, profileId: string): Promise<void> {
  const path = `users/${uid}`;
  const cleanProfileId = sanitizeId(profileId);
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        activeProfileId: cleanProfileId,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        activeProfileId: cleanProfileId,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveUserDefaultMeasurementUnit(
  uid: string,
  unit: MeasurementUnitDefault,
  fallbackProfileId = 'default-profile'
): Promise<void> {
  const path = `users/${uid}`;
  const cleanUnit: MeasurementUnitDefault = unit === 'original' ? 'original' : 'uk';
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        defaultMeasurementUnit: cleanUnit,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        activeProfileId: sanitizeId(fallbackProfileId),
        defaultMeasurementUnit: cleanUnit,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertProfileToCloud(uid: string, profile: UserProfile): Promise<void> {
  const cleanProfileId = sanitizeId(profile.id);
  const path = `users/${uid}/profiles/${cleanProfileId}`;
  try {
    const ref = doc(db, 'users', uid, 'profiles', cleanProfileId);
    const existing = await getDoc(ref);

    const safeDietary: DietaryPreference =
      profile.dietaryPreference === 'vegetarian' || profile.dietaryPreference === 'vegan'
        ? profile.dietaryPreference
        : 'none';

    const enabledPresetIds = profile.triggers
      .filter((t) => !t.isCustom && t.enabled)
      .map((t) => truncate(t.id, 60))
      .filter(Boolean)
      .slice(0, 25);

    const allergyPresetIds = profile.triggers
      .filter((t) => !t.isCustom && t.kind === 'allergy')
      .map((t) => truncate(t.id, 60))
      .filter(Boolean)
      .slice(0, 25);

    if (existing.exists()) {
      await updateDoc(ref, {
        name: truncate(profile.name, 60) || 'My Dietary Profile',
        dietaryPreference: safeDietary,
        flagMayContain: Boolean(profile.flagMayContain),
        flagHiddenRisks: Boolean(profile.flagHiddenRisks),
        enabledPresetIds,
        allergyPresetIds,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        name: truncate(profile.name, 60) || 'My Dietary Profile',
        dietaryPreference: safeDietary,
        flagMayContain: Boolean(profile.flagMayContain),
        flagHiddenRisks: Boolean(profile.flagHiddenRisks),
        enabledPresetIds,
        allergyPresetIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Sync custom triggers for this profile
    const customTriggers = profile.triggers.filter((t) => t.isCustom);
    for (const ct of customTriggers) {
      await upsertCustomTriggerToCloud(uid, cleanProfileId, ct);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertCustomTriggerToCloud(
  uid: string,
  profileId: string,
  trigger: AllergenTrigger
): Promise<void> {
  const cleanProfileId = sanitizeId(profileId);
  const cleanTriggerId = sanitizeId(trigger.id);
  const path = `users/${uid}/customTriggers/${cleanTriggerId}`;
  try {
    const ref = doc(db, 'users', uid, 'customTriggers', cleanTriggerId);
    const snap = await getDoc(ref);
    const aliases = truncateList(trigger.customAliases || trigger.directKeywords, 15, 60);

    const safeKind = trigger.kind === 'allergy' ? 'allergy' : 'intolerance';
    if (snap.exists()) {
      await updateDoc(ref, {
        name: truncate(trigger.name, 60) || 'Custom Trigger',
        kind: safeKind,
        enabled: Boolean(trigger.enabled),
        aliases,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        profileId: cleanProfileId,
        name: truncate(trigger.name, 60) || 'Custom Trigger',
        kind: safeKind,
        enabled: Boolean(trigger.enabled),
        aliases,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCustomTriggerFromCloud(uid: string, triggerId: string): Promise<void> {
  const cleanId = sanitizeId(triggerId);
  const path = `users/${uid}/customTriggers/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'customTriggers', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteProfileFromCloud(uid: string, profileId: string): Promise<void> {
  const cleanId = sanitizeId(profileId);
  const path = `users/${uid}/profiles/${cleanId}`;
  try {
    const triggersQ = query(
      collection(db, 'users', uid, 'customTriggers'),
      where('userId', '==', uid),
      where('profileId', '==', cleanId)
    );
    const triggerSnaps = await getDocs(triggersQ);
    for (const d of triggerSnaps.docs) {
      await deleteDoc(d.ref);
    }
    await deleteDoc(doc(db, 'users', uid, 'profiles', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertScanToCloud(
  uid: string,
  item: ScanHistoryItem
): Promise<void> {
  const scanId = sanitizeScanId(item.barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    const ref = doc(db, 'users', uid, 'scans', scanId);
    const snap = await getDoc(ref);

    const safeVerdict: ScanVerdict = VALID_VERDICTS.has(item.verdict) ? item.verdict : 'unknown';
    const safeVeganStatus: VeganStatus = VALID_VEGAN_STATUSES.has(item.veganStatus)
      ? item.veganStatus
      : 'unknown';
    const safeVegStatus: VegetarianStatus = VALID_VEG_STATUSES.has(item.vegetarianStatus)
      ? item.vegetarianStatus
      : 'unknown';
    const safePantryMark =
      item.pantryMark === 'safe' || item.pantryMark === 'avoid' || item.pantryMark === 'details'
        ? item.pantryMark
        : 'none';
    const safeProduct = item.product || {
      barcode: scanId,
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

    const safeOpenFactsDb: OpenFactsDatabase | null =
      safeProduct.openFactsDatabase === 'openbeautyfacts' ||
      safeProduct.openFactsDatabase === 'openproductsfacts' ||
      safeProduct.openFactsDatabase === 'openfoodfacts'
        ? safeProduct.openFactsDatabase
        : null;
    const computedNonFood = Boolean(item.isNonFood) || isNonFoodProduct(safeProduct);

    const payloadBase = {
      productName: truncate(item.productName || safeProduct.name, 200) || 'Unnamed Product',
      brand: truncate(item.brand ?? safeProduct.brand, 150),
      quantity: truncate(safeProduct.quantity, 60),
      thumbnailUrl: truncate(item.thumbnailUrl ?? safeProduct.thumbnailUrl, 500),
      imageUrl: truncate(safeProduct.imageUrl, 500),
      productType:
        truncate(
          safeProduct.customProductType || item.productType || classifyProductType(safeProduct),
          50
        ) || 'Other',
      customProductType:
        safeProduct.customProductType && PRODUCT_TYPES.includes(safeProduct.customProductType)
          ? safeProduct.customProductType
          : null,
      isUserUpdated: Boolean(safeProduct.isUserUpdated),
      isNonFood: computedNonFood,
      openFactsDatabase: safeOpenFactsDb,
      ingredientsText: truncate(safeProduct.ingredientsText, 6000),
      allergensText: truncate(safeProduct.allergensText, 1000),
      allergensTags: truncateList(safeProduct.allergensTags, 30),
      tracesText: truncate(safeProduct.tracesText, 1000),
      tracesTags: truncateList(safeProduct.tracesTags, 30),
      ingredientsAnalysisTags: truncateList(safeProduct.ingredientsAnalysisTags, 20),
      categories: truncate(safeProduct.categories, 1000),
      stores: truncate(safeProduct.stores, 500),
      openFoodFactsUrl: truncate(safeProduct.openFoodFactsUrl, 500),
      verdict: safeVerdict,
      veganStatus: safeVeganStatus,
      vegetarianStatus: safeVegStatus,
      matchedTriggerNames: truncateList(item.matchedTriggerNames, 30, 80),
      nutrition: sanitizeNutritionForCloud(safeProduct.nutrition),
    };

    if (snap.exists()) {
      await updateDoc(ref, {
        ...payloadBase,
        scannedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        barcode: scanId,
        ...payloadBase,
        pantryMark: safePantryMark,
        note: truncate(item.note, 300),
        scannedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateScanPantryMarkInCloud(
  uid: string,
  barcode: string,
  pantryMark: 'none' | 'safe' | 'avoid' | 'details',
  note: string,
  fallbackItem?: ScanHistoryItem
): Promise<void> {
  const scanId = sanitizeScanId(barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    const ref = doc(db, 'users', uid, 'scans', scanId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        pantryMark,
        note: truncate(note, 300),
        updatedAt: serverTimestamp(),
      });
    } else if (fallbackItem) {
      await upsertScanToCloud(uid, {
        ...fallbackItem,
        pantryMark,
        note: truncate(note, 300),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteScanFromCloud(uid: string, barcode: string): Promise<void> {
  const scanId = sanitizeScanId(barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scans', scanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function clearAllScansFromCloud(uid: string): Promise<void> {
  const path = `users/${uid}/scans`;
  try {
    const q = query(collection(db, 'users', uid, 'scans'), where('userId', '==', uid));
    const snaps = await getDocs(q);
    for (const d of snaps.docs) {
      await deleteDoc(d.ref);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToCloudScans(
  uid: string,
  onScans: (scans: ScanHistoryItem[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const path = `users/${uid}/scans`;
  const q = query(
    collection(db, 'users', uid, 'scans'),
    where('userId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ScanHistoryItem[] = snapshot.docs
        .map((d) => {
          const data = d.data();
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

          const product: ProductData = {
            barcode: String(data.barcode || d.id),
            name: String(data.productName || 'Unnamed Product'),
            brand: String(data.brand || ''),
            quantity: String(data.quantity || ''),
            imageUrl: data.imageUrl ? String(data.imageUrl) : null,
            thumbnailUrl: data.thumbnailUrl ? String(data.thumbnailUrl) : null,
            ingredientsText: String(data.ingredientsText || ''),
            allergensText: String(data.allergensText || ''),
            allergensTags: Array.isArray(data.allergensTags) ? data.allergensTags : [],
            tracesText: String(data.tracesText || ''),
            tracesTags: Array.isArray(data.tracesTags) ? data.tracesTags : [],
            ingredientsAnalysisTags: Array.isArray(data.ingredientsAnalysisTags)
              ? data.ingredientsAnalysisTags
              : [],
            categories: String(data.categories || ''),
            stores: String(data.stores || ''),
            isUkListed: true,
            openFoodFactsUrl: String(
              data.openFoodFactsUrl || `https://uk.openfoodfacts.org/product/${d.id}`
            ),
            openFactsDatabase,
            isNonFood: typeof data.isNonFood === 'boolean' ? data.isNonFood : undefined,
            isUserUpdated: Boolean(data.isUserUpdated),
            lastModifiedAt: data.isUserUpdated
              ? timestampToIso(data.updatedAt || data.scannedAt)
              : undefined,
            customProductType,
            nutrition: sanitizeNutritionForCloud(data.nutrition),
          };

          const resolvedIsNonFood = isNonFoodProduct(product);
          product.isNonFood = resolvedIsNonFood;

          return {
            id: `${product.barcode}-cloud`,
            barcode: product.barcode,
            productName: product.name,
            brand: product.brand,
            thumbnailUrl: product.thumbnailUrl,
            productType: customProductType || (data.productType as ProductType) || classifyProductType(product),
            isNonFood: resolvedIsNonFood,
            verdict: data.verdict,
            veganStatus: (data.veganStatus as VeganStatus) || 'unknown',
            vegetarianStatus: (data.vegetarianStatus as VegetarianStatus) || 'unknown',
            matchedTriggerNames: Array.isArray(data.matchedTriggerNames)
              ? data.matchedTriggerNames
              : [],
            pantryMark: data.pantryMark || 'none',
            note: String(data.note || ''),
            scannedAt: timestampToIso(data.scannedAt),
            product,
          };
        })
        .sort((a, b) => b.scannedAt.localeCompare(a.scannedAt));

      onScans(items);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

export async function loadCloudProfiles(uid: string): Promise<{
  profiles: UserProfile[];
  activeProfileId: string | null;
  defaultMeasurementUnit: MeasurementUnitDefault | null;
}> {
  const profilesPath = `users/${uid}/profiles`;
  try {
    const [prefSnap, profilesSnap, triggersSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDocs(query(collection(db, 'users', uid, 'profiles'), where('userId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'customTriggers'), where('userId', '==', uid))),
    ]);

    const triggersByProfile = new Map<string, AllergenTrigger[]>();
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
    }

    const profiles: UserProfile[] = profilesSnap.docs.map((d) => {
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

      const customTriggers = triggersByProfile.get(d.id) || [];

      return {
        id: d.id,
        name: String(data.name || 'My Dietary Profile'),
        dietaryPreference: (data.dietaryPreference as DietaryPreference) || 'none',
        flagMayContain: Boolean(data.flagMayContain),
        flagHiddenRisks: Boolean(data.flagHiddenRisks),
        triggers: [...presetTriggers, ...customTriggers],
      };
    });

    const prefData = prefSnap.exists() ? prefSnap.data() : null;
    const activeProfileId = prefData ? String(prefData.activeProfileId || '') || null : null;
    const defaultMeasurementUnit: MeasurementUnitDefault | null =
      prefData?.defaultMeasurementUnit === 'original'
        ? 'original'
        : prefData?.defaultMeasurementUnit === 'uk'
          ? 'uk'
          : null;

    return { profiles, activeProfileId, defaultMeasurementUnit };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, profilesPath);
  }
}

export async function upsertShoppingListItemToCloud(
  uid: string,
  item: ShoppingListItem
): Promise<void> {
  const cleanItemId = sanitizeId(item.id);
  const path = `users/${uid}/shoppingList/${cleanItemId}`;
  try {
    const ref = doc(db, 'users', uid, 'shoppingList', cleanItemId);
    const snap = await getDoc(ref);

    const safeBarcode = (item.barcode || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    const safePrice =
      typeof item.bestPrice === 'number' && Number.isFinite(item.bestPrice) && item.bestPrice >= 0
        ? Math.min(10000, Number(item.bestPrice.toFixed(2)))
        : null;
    const safeOfferPrice =
      typeof item.offerPrice === 'number' && Number.isFinite(item.offerPrice) && item.offerPrice >= 0
        ? Math.min(10000, Number(item.offerPrice.toFixed(2)))
        : null;
    const safeLowestPrice =
      typeof item.lowestPriceSeen === 'number' &&
      Number.isFinite(item.lowestPriceSeen) &&
      item.lowestPriceSeen >= 0
        ? Math.min(10000, Number(item.lowestPriceSeen.toFixed(2)))
        : null;
    const safeExactCount = Math.min(50, Math.max(0, Math.round(item.exactCount || 0)));

    const safePriceHistory = Array.isArray(item.priceHistory)
      ? item.priceHistory
          .filter(
            (pt) =>
              pt &&
              typeof pt.price === 'number' &&
              Number.isFinite(pt.price) &&
              pt.price >= 0
          )
          .slice(-25)
          .map((pt) => ({
            price: Math.min(10000, Number(pt.price.toFixed(2))),
            storeName: truncate(pt.storeName, 80),
            isOffer: Boolean(pt.isOffer),
            loyaltyScheme: truncate(pt.loyaltyScheme, 140),
            checkedAt: truncate(pt.checkedAt, 40),
          }))
      : [];

    const payloadBase = {
      title: truncate(item.title, 200) || 'Unnamed Product',
      brand: truncate(item.brand, 150),
      packSize: truncate(item.packSize, 60),
      barcode: safeBarcode,
      stores: truncate(item.stores, 500),
      imageUrl: truncate(item.imageUrl, 500),
      source: truncate(item.source, 50) || 'Price Check',
      directProductUrl: truncate(item.directProductUrl, 500),
      bestStoreName: truncate(item.bestStoreName, 80),
      bestPrice: safePrice,
      bestUnitPriceLabel: truncate(item.bestUnitPriceLabel, 60),
      bestLoyaltyScheme: truncate(item.bestLoyaltyScheme, 60),
      hasSpecialOffer: Boolean(item.hasSpecialOffer),
      offerSummary: truncate(item.offerSummary, 140),
      offerStoreName: truncate(item.offerStoreName, 80),
      offerPrice: safeOfferPrice,
      lowestPriceSeen: safeLowestPrice,
      lowestPriceStore: truncate(item.lowestPriceStore, 80),
      lowestPriceAt: truncate(item.lowestPriceAt, 40),
      priceHistory: safePriceHistory,
      exactCount: safeExactCount,
      lastCheckedAt: truncate(item.lastCheckedAt, 40),
    };

    if (snap.exists()) {
      await updateDoc(ref, {
        ...payloadBase,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        itemId: cleanItemId,
        ...payloadBase,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingListItemFromCloud(
  uid: string,
  itemId: string
): Promise<void> {
  const cleanItemId = sanitizeId(itemId);
  const path = `users/${uid}/shoppingList/${cleanItemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'shoppingList', cleanItemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToShoppingList(
  uid: string,
  onItems: (items: ShoppingListItem[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const path = `users/${uid}/shoppingList`;
  const q = query(
    collection(db, 'users', uid, 'shoppingList'),
    where('userId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ShoppingListItem[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const rawHistory = Array.isArray(data.priceHistory) ? data.priceHistory : [];
          const priceHistory = rawHistory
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
            }));

          return {
            id: String(data.itemId || d.id),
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
            priceHistory,
            exactCount: typeof data.exactCount === 'number' ? data.exactCount : 0,
            lastCheckedAt: String(data.lastCheckedAt || ''),
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      onItems(items);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

function sanitizeRecipeIngredientsForCloud(
  rawIngredients: RecipeIngredientItem[] | undefined
): Array<{
  item: string;
  amount: string;
  isPlantBased: boolean;
  vegetarianSwap: string;
  veganSwap: string;
  originalItem: string;
  originalAmount: string;
  ukEquivalentNote: string;
  isUkConverted: boolean;
  section: string;
  variation: 'all' | 'meat' | 'veg';
}> {
  const cleaned = (Array.isArray(rawIngredients) ? rawIngredients : [])
    .filter((ing) => ing && typeof ing.item === 'string' && ing.item.trim().length > 0)
    .slice(0, 35)
    .map((ing) => ({
      item: truncate(ing.item, 120) || 'Ingredient',
      amount: truncate(ing.amount, 60),
      isPlantBased: Boolean(ing.isPlantBased),
      vegetarianSwap: truncate(ing.vegetarianSwap, 140),
      veganSwap: truncate(ing.veganSwap, 140),
      originalItem: truncate(ing.originalItem, 120),
      originalAmount: truncate(ing.originalAmount, 60),
      ukEquivalentNote: truncate(ing.ukEquivalentNote, 140),
      isUkConverted: Boolean(ing.isUkConverted),
      section: truncate(ing.section, 80),
      variation: (ing.variation === 'meat' || ing.variation === 'veg' ? ing.variation : 'all') as
        | 'all'
        | 'meat'
        | 'veg',
    }));

  if (cleaned.length > 0) {
    return cleaned;
  }

  return [
    {
      item: 'See method steps',
      amount: '',
      isPlantBased: true,
      vegetarianSwap: 'Already veggie',
      veganSwap: 'Already vegan',
      originalItem: '',
      originalAmount: '',
      ukEquivalentNote: '',
      isUkConverted: false,
      section: '',
      variation: 'all',
    },
  ];
}

export async function upsertRecipeToCloud(
  uid: string,
  recipe: SavedRecipe
): Promise<void> {
  const cleanRecipeId = sanitizeId(recipe.id);
  const path = `users/${uid}/recipes/${cleanRecipeId}`;
  try {
    const ref = doc(db, 'users', uid, 'recipes', cleanRecipeId);
    const snap = await getDoc(ref);

    const prepTime = Number.isFinite(recipe.prepTimeMinutes)
      ? Math.min(360, Math.max(0, Math.round(recipe.prepTimeMinutes)))
      : 10;
    const cookTime = Number.isFinite(recipe.cookTimeMinutes)
      ? Math.min(480, Math.max(0, Math.round(recipe.cookTimeMinutes)))
      : 20;
    const servings = Number.isFinite(recipe.servings)
      ? Math.min(24, Math.max(1, Math.round(recipe.servings)))
      : 2;

    const payloadBase = {
      title: truncate(recipe.title, 120) || 'Saved Recipe',
      summary: truncate(recipe.summary, 240),
      prepTimeMinutes: prepTime,
      cookTimeMinutes: cookTime,
      servings,
      bookStatus: recipe.bookStatus === 'try_later' ? 'try_later' : 'favourite',
      category: normalizeRecipeCategory(recipe.category) || classifyRecipeCategory(recipe),
      source:
        recipe.source === 'custom' ||
        recipe.source === 'url' ||
        recipe.source === 'ocr' ||
        recipe.source === 'copycat'
          ? recipe.source
          : 'ai',
      sourceUrl: truncate(recipe.sourceUrl, 500),
      hasNonUkOrigin: Boolean(recipe.hasNonUkOrigin),
      originalTemperatureNote: truncate(recipe.originalTemperatureNote, 140),
      matchedUserIngredients: truncateList(recipe.matchedUserIngredients, 20, 100),
      ingredients: sanitizeRecipeIngredientsForCloud(recipe.ingredients),
      steps: truncateList(recipe.steps, 30, 500),
      stepVariations: (Array.isArray(recipe.stepVariations) ? recipe.stepVariations : [])
        .slice(0, 30)
        .map((v) => (v === 'meat' || v === 'veg' ? v : 'all')),
      originalSteps: truncateList(recipe.originalSteps, 30, 500),
      notes: truncate(recipe.notes, 400),
    };

    if (snap.exists()) {
      await updateDoc(ref, {
        ...payloadBase,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        recipeId: cleanRecipeId,
        ...payloadBase,
        savedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteRecipeFromCloud(
  uid: string,
  recipeId: string
): Promise<void> {
  const cleanRecipeId = sanitizeId(recipeId);
  const path = `users/${uid}/recipes/${cleanRecipeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'recipes', cleanRecipeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncMissingRecipesToCloud(
  uid: string,
  localRecipes: SavedRecipe[]
): Promise<void> {
  if (!Array.isArray(localRecipes) || localRecipes.length === 0) return;
  const path = `users/${uid}/recipes`;
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'users', uid, 'recipes'), where('userId', '==', uid))
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    for (const recipe of localRecipes) {
      const cleanId = sanitizeId(recipe.id);
      if (!existingIds.has(cleanId)) {
        try {
          await upsertRecipeToCloud(uid, recipe);
        } catch (itemErr) {
          console.warn(`Skipped syncing local recipe ${cleanId}:`, itemErr);
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function subscribeToRecipeBook(
  uid: string,
  onRecipes: (recipes: SavedRecipe[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const path = `users/${uid}/recipes`;
  const q = query(
    collection(db, 'users', uid, 'recipes'),
    where('userId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SavedRecipe[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const rawIngredients = Array.isArray(data.ingredients) ? data.ingredients : [];
          const ingredients: RecipeIngredientItem[] = rawIngredients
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
            }));

          const bookStatus: RecipeBookStatus =
            data.bookStatus === 'try_later' ? 'try_later' : 'favourite';
          const source: SavedRecipeSource =
            data.source === 'custom' ||
            data.source === 'url' ||
            data.source === 'ocr' ||
            data.source === 'copycat'
              ? data.source
              : 'ai';
          const cleanSteps = Array.isArray(data.steps) ? data.steps.map(String) : [];
          const rawStepVars = Array.isArray(data.stepVariations) ? data.stepVariations : [];
          const stepVariations =
            rawStepVars.length > 0
              ? cleanSteps.map((_, idx) =>
                  rawStepVars[idx] === 'meat' || rawStepVars[idx] === 'veg'
                    ? (rawStepVars[idx] as 'meat' | 'veg')
                    : ('all' as const)
                )
              : undefined;

          return {
            id: String(data.recipeId || d.id),
            title: String(data.title || 'Saved Recipe'),
            summary: String(data.summary || ''),
            prepTimeMinutes:
              typeof data.prepTimeMinutes === 'number' ? data.prepTimeMinutes : 10,
            cookTimeMinutes:
              typeof data.cookTimeMinutes === 'number' ? data.cookTimeMinutes : 20,
            servings:
              typeof data.servings === 'number' && data.servings >= 1 ? data.servings : 2,
            matchedUserIngredients: Array.isArray(data.matchedUserIngredients)
              ? data.matchedUserIngredients.map(String)
              : [],
            ingredients,
            steps: cleanSteps,
            stepVariations,
            originalSteps:
              Array.isArray(data.originalSteps) && data.originalSteps.length > 0
                ? data.originalSteps.map(String)
                : undefined,
            bookStatus,
            category: normalizeRecipeCategory(data.category),
            source,
            sourceUrl: data.sourceUrl ? String(data.sourceUrl) : undefined,
            hasNonUkOrigin: Boolean(data.hasNonUkOrigin),
            originalTemperatureNote: data.originalTemperatureNote
              ? String(data.originalTemperatureNote)
              : undefined,
            notes: data.notes ? String(data.notes) : undefined,
            savedAt: timestampToIso(data.savedAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      onRecipes(items);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

function generateShareId(): string {
  const bytes = new Uint8Array(9);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let token = 'shr_';
  for (let i = 0; i < bytes.length; i++) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}

export async function publishSharedRecipeToCloud(
  uid: string,
  recipe: SavedRecipe | (import('../types/allergen').RecipeSuggestion & Partial<SavedRecipe>),
  existingShareId?: string
): Promise<string> {
  const shareId = existingShareId ? sanitizeId(existingShareId) : generateShareId();
  const path = `sharedRecipes/${shareId}`;
  try {
    const ref = doc(db, 'sharedRecipes', shareId);
    const snap = await getDoc(ref);

    const prepTime = Number.isFinite(recipe.prepTimeMinutes)
      ? Math.min(360, Math.max(0, Math.round(recipe.prepTimeMinutes)))
      : 10;
    const cookTime = Number.isFinite(recipe.cookTimeMinutes)
      ? Math.min(480, Math.max(0, Math.round(recipe.cookTimeMinutes)))
      : 20;
    const servings = Number.isFinite(recipe.servings)
      ? Math.min(24, Math.max(1, Math.round(recipe.servings)))
      : 2;

    const payloadBase = {
      title: truncate(recipe.title, 120) || 'Shared Recipe',
      summary: truncate(recipe.summary, 240),
      category: normalizeRecipeCategory(recipe.category) || classifyRecipeCategory(recipe),
      prepTimeMinutes: prepTime,
      cookTimeMinutes: cookTime,
      servings,
      hasNonUkOrigin: Boolean(recipe.hasNonUkOrigin),
      originalTemperatureNote: truncate(recipe.originalTemperatureNote, 140),
      ingredients: sanitizeRecipeIngredientsForCloud(recipe.ingredients),
      steps: truncateList(recipe.steps, 30, 500),
      stepVariations: (Array.isArray(recipe.stepVariations) ? recipe.stepVariations : [])
        .slice(0, 30)
        .map((v) => (v === 'meat' || v === 'veg' ? v : 'all')),
      originalSteps: truncateList(recipe.originalSteps, 30, 500),
      notes: truncate(recipe.notes, 400),
    };

    if (snap.exists() && snap.data()?.ownerUid === uid) {
      await updateDoc(ref, payloadBase);
      return shareId;
    }

    const finalShareId = snap.exists() ? generateShareId() : shareId;
    await setDoc(doc(db, 'sharedRecipes', finalShareId), {
      shareId: finalShareId,
      ownerUid: uid,
      ...payloadBase,
      sharedAt: serverTimestamp(),
    });
    return finalShareId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchSharedRecipeFromCloud(
  shareId: string
): Promise<SavedRecipe | null> {
  const cleanId = sanitizeId(shareId);
  const path = `sharedRecipes/${cleanId}`;
  try {
    const snap = await getDoc(doc(db, 'sharedRecipes', cleanId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const rawIngredients = Array.isArray(data.ingredients) ? data.ingredients : [];
    const ingredients: RecipeIngredientItem[] = rawIngredients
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
      }));

    const cleanSteps = Array.isArray(data.steps) ? data.steps.map(String) : [];
    const rawStepVars = Array.isArray(data.stepVariations) ? data.stepVariations : [];
    const stepVariations =
      rawStepVars.length > 0
        ? cleanSteps.map((_, idx) =>
            rawStepVars[idx] === 'meat' || rawStepVars[idx] === 'veg'
              ? (rawStepVars[idx] as 'meat' | 'veg')
              : ('all' as const)
          )
        : undefined;

    const now = new Date().toISOString();
    return {
      id: `shared_${cleanId}_${Date.now()}`,
      title: String(data.title || 'Shared Recipe'),
      summary: String(data.summary || ''),
      category: normalizeRecipeCategory(data.category) || classifyRecipeCategory({
        title: String(data.title || 'Shared Recipe'),
        summary: String(data.summary || ''),
        ingredients,
      }),
      prepTimeMinutes: typeof data.prepTimeMinutes === 'number' ? data.prepTimeMinutes : 10,
      cookTimeMinutes: typeof data.cookTimeMinutes === 'number' ? data.cookTimeMinutes : 20,
      servings: typeof data.servings === 'number' && data.servings >= 1 ? data.servings : 2,
      matchedUserIngredients: [],
      ingredients,
      steps: cleanSteps,
      stepVariations,
      originalSteps:
        Array.isArray(data.originalSteps) && data.originalSteps.length > 0
          ? data.originalSteps.map(String)
          : undefined,
      bookStatus: 'try_later',
      source: 'url',
      hasNonUkOrigin: Boolean(data.hasNonUkOrigin),
      originalTemperatureNote: data.originalTemperatureNote
        ? String(data.originalTemperatureNote)
        : undefined,
      notes: data.notes ? String(data.notes) : undefined,
      savedAt: now,
      updatedAt: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function deleteSharedRecipeFromCloud(shareId: string): Promise<void> {
  const cleanId = sanitizeId(shareId);
  const path = `sharedRecipes/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'sharedRecipes', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}


