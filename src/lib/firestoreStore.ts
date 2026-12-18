import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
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
import { APP_VERSION } from './appVersion';
import { db, handleFirestoreError, OperationType } from './firebase';
import { sanitizeRecipePhotoUrl } from './imageUtils';
import { classifyRecipeCategory, normalizeRecipeCategory } from './recipeUtils';
import {
  getFamilyMemberColorStyle,
  loadRememberThingsFamilyId,
  normalizeHexColorInput,
  saveRememberThingsFamilyId,
  sortHistoryNewestFirst,
} from './storage';
import type {
  AllergenTrigger,
  DietaryPreference,
  FamilyInvite,
  FamilyList,
  FamilyListItem,
  FamilyMember,
  FamilyMemberColorKey,
  HouseholdMemberProfile,
  HouseholdMemberRole,
  HouseholdMemberTag,
  JoinedFamilyListRef,
  MeasurementUnitDefault,
  NutritionMetrics,
  OpenFactsDatabase,
  ProductData,
  ProductNutrition,
  ProductType,
  RecipeBookStatus,
  RecipeChecklistItem,
  RecipeIngredientItem,
  RecipeItemStorePrice,
  RememberThingsFoodEvent,
  RememberThingsHousehold,
  RestockItem,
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

function truncate(val: unknown, max: number): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, max);
}

function truncateList(arr: string[] | undefined, maxItems: number, maxItemLen = 100): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((v) => String(v).trim().slice(0, maxItemLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function timestampToIso(val: unknown, fallbackIso?: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (
    val &&
    typeof val === 'object' &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      // Fall through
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
    return new Date(sec * 1000 + Math.floor(ns / 1_000_000)).toISOString();
  }
  if (typeof val === 'string' && val.trim()) return val;
  return fallbackIso || new Date().toISOString();
}

function toCloudCreateScannedAt(iso: string | undefined): {
  value: ReturnType<typeof serverTimestamp> | Timestamp;
  usedServerTs: boolean;
} {
  if (!iso || typeof iso !== 'string') {
    return { value: serverTimestamp(), usedServerTs: true };
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return { value: serverTimestamp(), usedServerTs: true };
  }
  const minValidMs = Date.UTC(2020, 0, 1);
  // Preserve historical timestamps (> 15 mins ago) without failing request.time clock skew checks
  if (ms >= minValidMs && ms < Date.now() - 15 * 60 * 1000) {
    return { value: Timestamp.fromMillis(ms), usedServerTs: false };
  }
  return { value: serverTimestamp(), usedServerTs: true };
}

function getFirestoreErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code.toLowerCase() : '';
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = getFirestoreErrorCode(err);
  if (code === 'permission-denied' || code.endsWith('/permission-denied')) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.toLowerCase().includes('missing or insufficient permissions');
}

function formatScanDiagnosticError(err: unknown, context: string): Error {
  const baseMsg = err instanceof Error ? err.message : String(err);
  if (baseMsg.includes(`[v${APP_VERSION}`)) {
    return err instanceof Error ? err : new Error(baseMsg);
  }
  return new Error(`${baseMsg} [v${APP_VERSION} ${context}]`);
}

const scanWriteQueues = new Map<string, Promise<unknown>>();

function enqueueScanWrite<T>(uid: string, scanId: string, task: () => Promise<T>): Promise<T> {
  const key = `${uid}:${scanId}`;
  const prev = scanWriteQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (scanWriteQueues.get(key) === tracked) {
      scanWriteQueues.delete(key);
    }
  });
  scanWriteQueues.set(key, tracked);
  return next;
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

async function upsertCustomTriggerToCloud(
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

function buildCloudScanPayload(item: ScanHistoryItem, scanId: string) {
  const safeVerdict: ScanVerdict = VALID_VERDICTS.has(item.verdict) ? item.verdict : 'unknown';
  const safeVeganStatus: VeganStatus = VALID_VEGAN_STATUSES.has(item.veganStatus)
    ? item.veganStatus
    : 'unknown';
  const safeVegStatus: VegetarianStatus = VALID_VEG_STATUSES.has(item.vegetarianStatus)
    ? item.vegetarianStatus
    : 'unknown';
  const safePantryMark: 'none' | 'safe' | 'avoid' | 'details' =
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

  return {
    payloadBase,
    safePantryMark,
    safeNote: truncate(item.note, 300),
  };
}

async function upsertScanCore(
  uid: string,
  item: ScanHistoryItem,
  options?: { skipIfExists?: boolean; preserveScannedAt?: boolean; syncPantryMark?: boolean }
): Promise<void> {
  const scanId = sanitizeScanId(item.barcode);
  const ref = doc(db, 'users', uid, 'scans', scanId);
  const { payloadBase, safePantryMark, safeNote } = buildCloudScanPayload(item, scanId);
  const metaCtx = `db=${payloadBase.openFactsDatabase ?? 'null'} customType=${
    payloadBase.customProductType ?? 'null'
  } nutrition=${payloadBase.nutrition ? 'yes' : 'no'} prodTypeLen=${payloadBase.productType.length}`;

  let stage = 'read';
  let existed = false;

  try {
    const snap = await getDoc(ref);
    existed = snap.exists();
    if (options?.skipIfExists && existed) {
      return;
    }

    if (existed) {
      stage = 'update';
      const updatePayload: Record<string, unknown> = {
        ...payloadBase,
        ...(options?.syncPantryMark ? { pantryMark: safePantryMark, note: safeNote } : {}),
        ...(options?.preserveScannedAt ? {} : { scannedAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      };

      try {
        await updateDoc(ref, updatePayload);
      } catch (updateErr) {
        if (!isPermissionDeniedError(updateErr)) {
          throw updateErr;
        }
        // Heal legacy/malformed scan documents that fail partial update validation
        stage = 'heal';
        const existingData = snap.data() || {};
        const preservedMark = options?.syncPantryMark
          ? safePantryMark
          : existingData.pantryMark === 'safe' ||
              existingData.pantryMark === 'avoid' ||
              existingData.pantryMark === 'details'
            ? existingData.pantryMark
            : 'none';
        const preservedNote = options?.syncPantryMark
          ? safeNote
          : truncate(existingData.note, 300);

        await deleteDoc(ref);
        await setDoc(ref, {
          userId: uid,
          barcode: scanId,
          ...payloadBase,
          pantryMark: preservedMark,
          note: preservedNote,
          scannedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      stage = 'create';
      const initialScannedAt = toCloudCreateScannedAt(item.scannedAt);
      const createDoc = {
        userId: uid,
        barcode: scanId,
        ...payloadBase,
        pantryMark: safePantryMark,
        note: safeNote,
        scannedAt: initialScannedAt.value,
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(ref, createDoc);
      } catch (createErr) {
        if (!initialScannedAt.usedServerTs && isPermissionDeniedError(createErr)) {
          stage = 'create_server_ts';
          await setDoc(ref, {
            ...createDoc,
            scannedAt: serverTimestamp(),
          });
        } else {
          throw createErr;
        }
      }
    }
  } catch (err) {
    throw formatScanDiagnosticError(err, `stage=${stage} existed=${existed} ${metaCtx}`);
  }
}

export async function upsertScanToCloud(
  uid: string,
  item: ScanHistoryItem,
  options?: { skipIfExists?: boolean; preserveScannedAt?: boolean; syncPantryMark?: boolean }
): Promise<void> {
  const scanId = sanitizeScanId(item.barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    await enqueueScanWrite(uid, scanId, () => upsertScanCore(uid, item, options));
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
  const cleanNote = truncate(note, 300);

  try {
    await enqueueScanWrite(uid, scanId, async () => {
      const ref = doc(db, 'users', uid, 'scans', scanId);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        try {
          await updateDoc(ref, {
            pantryMark,
            note: cleanNote,
            updatedAt: serverTimestamp(),
          });
          return;
        } catch (updateErr) {
          const code = getFirestoreErrorCode(updateErr);
          if (fallbackItem && (isPermissionDeniedError(updateErr) || code.includes('not-found'))) {
            await upsertScanCore(
              uid,
              {
                ...fallbackItem,
                pantryMark,
                note: cleanNote,
              },
              { preserveScannedAt: true, syncPantryMark: true }
            );
            return;
          }
          throw formatScanDiagnosticError(updateErr, 'stage=pantry_update existed=true');
        }
      } else if (fallbackItem) {
        await upsertScanCore(
          uid,
          {
            ...fallbackItem,
            pantryMark,
            note: cleanNote,
          },
          { syncPantryMark: true }
        );
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteScanFromCloud(uid: string, barcode: string): Promise<void> {
  const scanId = sanitizeScanId(barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    await enqueueScanWrite(uid, scanId, async () => {
      await deleteDoc(doc(db, 'users', uid, 'scans', scanId));
    });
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
            scannedAt: timestampToIso(
              data.scannedAt || data.updatedAt,
              d.metadata.hasPendingWrites
                ? new Date().toISOString()
                : '1970-01-01T00:00:00.000Z'
            ),
            product,
          };
        });

      onScans(sortHistoryNewestFirst(items));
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
      bookStatus:
        recipe.bookStatus === 'favourite'
          ? 'favourite'
          : recipe.bookStatus === 'try_later'
            ? 'try_later'
            : 'saved',
      rating:
        typeof recipe.rating === 'number' &&
        Number.isFinite(recipe.rating) &&
        Math.round(recipe.rating) >= 1 &&
        Math.round(recipe.rating) <= 5
          ? Math.round(recipe.rating)
          : 0,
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
      taggedMembers: Array.isArray(recipe.taggedMembers)
        ? recipe.taggedMembers
            .filter(
              (tm): tm is HouseholdMemberTag =>
                Boolean(tm) &&
                typeof tm.memberId === 'string' &&
                typeof tm.name === 'string' &&
                tm.memberId.trim().length > 0 &&
                tm.name.trim().length > 0
            )
            .slice(0, 20)
            .map((tm) => ({
              memberId: truncate(tm.memberId, 128),
              name: truncate(tm.name, 60),
            }))
        : [],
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
            data.bookStatus === 'favourite'
              ? 'favourite'
              : data.bookStatus === 'try_later'
                ? 'try_later'
                : 'saved';
          const rating =
            typeof data.rating === 'number' &&
            Number.isFinite(data.rating) &&
            Math.round(data.rating) >= 1 &&
            Math.round(data.rating) <= 5
              ? Math.round(data.rating)
              : undefined;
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
            rating,
            category: normalizeRecipeCategory(data.category),
            source,
            sourceUrl: data.sourceUrl ? String(data.sourceUrl) : undefined,
            hasNonUkOrigin: Boolean(data.hasNonUkOrigin),
            originalTemperatureNote: data.originalTemperatureNote
              ? String(data.originalTemperatureNote)
              : undefined,
            notes: data.notes ? String(data.notes) : undefined,
            taggedMembers: Array.isArray(data.taggedMembers)
              ? (data.taggedMembers as unknown[])
                  .filter(
                    (tm): tm is HouseholdMemberTag =>
                      Boolean(tm) &&
                      typeof (tm as { memberId?: unknown }).memberId === 'string' &&
                      typeof (tm as { name?: unknown }).name === 'string'
                  )
                  .slice(0, 20)
                  .map((tm) => ({
                    memberId: truncate(tm.memberId, 128),
                    name: truncate(tm.name, 60),
                  }))
              : undefined,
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

function normalizePhotoUrlForCloudShare(raw: unknown): string {
  const safe = sanitizeRecipePhotoUrl(raw);
  if (!safe) return '';
  if (/^data:image\//i.test(safe)) {
    return safe.replace(
      /^data:image\/(jpeg|jpg|png|webp);base64,/i,
      (_, mime: string) => `data:image/${mime.toLowerCase()};base64,`
    );
  }
  return safe;
}

export async function publishSharedRecipeToCloud(
  uid: string,
  recipe: SavedRecipe | (import('../types/allergen').RecipeSuggestion & Partial<SavedRecipe>),
  existingShareId?: string,
  options?: { includePhoto?: boolean }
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

    const includePhoto = options?.includePhoto !== false;
    const photoUrl = includePhoto ? normalizePhotoUrlForCloudShare(recipe.photoUrl) : '';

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
      photoUrl,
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
      bookStatus: 'saved',
      source: 'url',
      hasNonUkOrigin: Boolean(data.hasNonUkOrigin),
      originalTemperatureNote: data.originalTemperatureNote
        ? String(data.originalTemperatureNote)
        : undefined,
      notes: data.notes ? String(data.notes) : undefined,
      photoUrl: sanitizeRecipePhotoUrl(data.photoUrl),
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

export async function upsertRestockItemToCloud(
  uid: string,
  item: RestockItem
): Promise<void> {
  const cleanItemId = sanitizeId(item.id);
  const path = `users/${uid}/restockList/${cleanItemId}`;
  try {
    const ref = doc(db, 'users', uid, 'restockList', cleanItemId);
    const snap = await getDoc(ref);

    const safeBarcode = (item.barcode || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    const safeBestPrice =
      typeof item.bestPrice === 'number' && Number.isFinite(item.bestPrice) && item.bestPrice >= 0
        ? Math.min(10000, Number(item.bestPrice.toFixed(2)))
        : null;
    const safeLoyaltyPrice =
      typeof item.loyaltyPrice === 'number' &&
      Number.isFinite(item.loyaltyPrice) &&
      item.loyaltyPrice >= 0
        ? Math.min(10000, Number(item.loyaltyPrice.toFixed(2)))
        : null;
    const safeQuantity =
      typeof item.quantityCount === 'number' && Number.isFinite(item.quantityCount)
        ? Math.min(99, Math.max(1, Math.round(item.quantityCount)))
        : 1;

    const safeQuotes = Array.isArray(item.storeQuotes)
      ? item.storeQuotes
          .filter(
            (q) =>
              q &&
              typeof q.storeSlug === 'string' &&
              q.storeSlug.trim().length > 0 &&
              typeof q.storeName === 'string' &&
              q.storeName.trim().length > 0 &&
              typeof q.price === 'number' &&
              Number.isFinite(q.price) &&
              q.price >= 0
          )
          .slice(0, 10)
          .map((q) => ({
            storeSlug: truncate(q.storeSlug, 40) || 'store',
            storeName: truncate(q.storeName, 60) || 'Store',
            price: Math.min(10000, Number(q.price.toFixed(2))),
            loyaltyPrice:
              typeof q.loyaltyPrice === 'number' &&
              Number.isFinite(q.loyaltyPrice) &&
              q.loyaltyPrice >= 0
                ? Math.min(10000, Number(q.loyaltyPrice.toFixed(2)))
                : null,
            loyaltyScheme: truncate(q.loyaltyScheme, 80),
            unitPriceLabel: truncate(q.unitPriceLabel, 60),
            matchedTitle: truncate(q.matchedTitle, 200),
            packSize: truncate(q.packSize, 60),
            storeUrl: truncate(q.storeUrl, 500),
          }))
      : [];

    const payloadBase = {
      name: truncate(item.name, 200) || 'Item',
      brand: truncate(item.brand, 150),
      packSize: truncate(item.packSize, 60),
      barcode: safeBarcode,
      imageUrl: truncate(item.imageUrl, 500),
      directProductUrl: truncate(item.directProductUrl, 500),
      quantityCount: safeQuantity,
      note: truncate(item.note, 200),
      bought: Boolean(item.bought),
      bestStoreName: truncate(item.bestStoreName, 80),
      bestPrice: safeBestPrice,
      bestUnitPriceLabel: truncate(item.bestUnitPriceLabel, 60),
      loyaltyScheme: truncate(item.loyaltyScheme, 80),
      loyaltyPrice: safeLoyaltyPrice,
      matchedProductTitle: truncate(item.matchedProductTitle, 200),
      storeQuotes: safeQuotes,
      priceCheckedAt: truncate(item.priceCheckedAt, 40),
      forMemberId: truncate(item.forMemberId, 128),
      forMemberName: truncate(item.forMemberName, 60),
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

export async function deleteRestockItemFromCloud(
  uid: string,
  itemId: string
): Promise<void> {
  const cleanItemId = sanitizeId(itemId);
  const path = `users/${uid}/restockList/${cleanItemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'restockList', cleanItemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToRestockList(
  uid: string,
  onItems: (items: RestockItem[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const path = `users/${uid}/restockList`;
  const q = query(
    collection(db, 'users', uid, 'restockList'),
    where('userId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: RestockItem[] = snapshot.docs
        .map((d) => {
          const data = d.data();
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

          const bestPrice = typeof data.bestPrice === 'number' ? data.bestPrice : null;
          const loyaltyPrice = typeof data.loyaltyPrice === 'number' ? data.loyaltyPrice : null;
          const priceStatus: RestockItem['priceStatus'] =
            storeQuotes.length > 0 || (bestPrice !== null && bestPrice > 0)
              ? 'loaded'
              : data.priceCheckedAt
                ? 'unavailable'
                : 'idle';

          return {
            id: String(data.itemId || d.id),
            name: String(data.name || 'Item'),
            brand: String(data.brand || ''),
            packSize: String(data.packSize || ''),
            barcode: String(data.barcode || ''),
            imageUrl: data.imageUrl ? String(data.imageUrl) : null,
            directProductUrl: data.directProductUrl ? String(data.directProductUrl) : undefined,
            quantityCount:
              typeof data.quantityCount === 'number' && data.quantityCount >= 1
                ? Math.min(99, Math.round(data.quantityCount))
                : 1,
            note: String(data.note || ''),
            bought: Boolean(data.bought),
            bestStoreName: String(data.bestStoreName || ''),
            bestPrice,
            bestUnitPriceLabel: data.bestUnitPriceLabel ? String(data.bestUnitPriceLabel) : undefined,
            loyaltyScheme: data.loyaltyScheme ? String(data.loyaltyScheme) : undefined,
            loyaltyPrice,
            matchedProductTitle: data.matchedProductTitle
              ? String(data.matchedProductTitle)
              : undefined,
            storeQuotes: storeQuotes.length > 0 ? storeQuotes : undefined,
            priceCheckedAt: String(data.priceCheckedAt || ''),
            priceStatus,
            forMemberId:
              typeof data.forMemberId === 'string' && data.forMemberId.trim()
                ? data.forMemberId.trim().slice(0, 128)
                : undefined,
            forMemberName:
              typeof data.forMemberName === 'string' && data.forMemberName.trim()
                ? data.forMemberName.trim().slice(0, 60)
                : undefined,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => {
          if (a.bought !== b.bought) return a.bought ? 1 : -1;
          return b.createdAt.localeCompare(a.createdAt);
        });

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

// --- Family Shared Shopping Lists ---

const VALID_FAMILY_COLORS = new Set<string>([
  'forest',
  'terracotta',
  'plum',
  'ocean',
  'amber',
  'slate',
  'rose',
  'teal',
  'indigo',
  'berry',
  'crimson',
  'lime',
]);

const VALID_HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

function normalizeFamilyColor(val: unknown): FamilyMemberColorKey {
  if (typeof val !== 'string') return 'forest';
  const trimmed = val.trim();
  if (VALID_FAMILY_COLORS.has(trimmed)) return trimmed as FamilyMemberColorKey;
  const hex = normalizeHexColorInput(trimmed);
  if (hex) return hex as FamilyMemberColorKey;
  return 'forest';
}

function normalizeOptionalMemberColor(val: unknown): FamilyMemberColorKey | '' {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (VALID_FAMILY_COLORS.has(trimmed)) return trimmed as FamilyMemberColorKey;
  const hex = normalizeHexColorInput(trimmed);
  if (hex) return hex as FamilyMemberColorKey;
  return '';
}

function sanitizePriceQuotesForFamily(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (q): q is RecipeItemStorePrice =>
        Boolean(q) &&
        typeof q === 'object' &&
        typeof (q as RecipeItemStorePrice).storeSlug === 'string' &&
        (q as RecipeItemStorePrice).storeSlug.trim().length > 0 &&
        typeof (q as RecipeItemStorePrice).storeName === 'string' &&
        (q as RecipeItemStorePrice).storeName.trim().length > 0 &&
        typeof (q as RecipeItemStorePrice).price === 'number' &&
        Number.isFinite((q as RecipeItemStorePrice).price) &&
        (q as RecipeItemStorePrice).price >= 0
    )
    .slice(0, 10)
    .map((q) => ({
      storeSlug: truncate(q.storeSlug, 40) || 'store',
      storeName: truncate(q.storeName, 60) || 'Store',
      price: Math.min(10000, Number(q.price.toFixed(2))),
      loyaltyPrice:
        typeof q.loyaltyPrice === 'number' &&
        Number.isFinite(q.loyaltyPrice) &&
        q.loyaltyPrice >= 0
          ? Math.min(10000, Number(q.loyaltyPrice.toFixed(2)))
          : null,
      loyaltyScheme: truncate(q.loyaltyScheme, 80),
      unitPriceLabel: truncate(q.unitPriceLabel, 60),
      matchedTitle: truncate(q.matchedTitle, 200),
      packSize: truncate(q.packSize, 60),
      storeUrl: truncate(q.storeUrl, 500),
    }));
}

function mapPriceQuotesFromDoc(raw: unknown): RecipeItemStorePrice[] {
  if (!Array.isArray(raw)) return [];
  return raw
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
}

export async function createFamilyListInCloud(params: {
  uid: string;
  title: string;
  ownerDisplayName: string;
  ownerColor: FamilyMemberColorKey;
}): Promise<JoinedFamilyListRef> {
  const { uid, title, ownerDisplayName, ownerColor } = params;
  const listId = sanitizeId(
    `fl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  );
  const cleanTitle = truncate(title, 80) || 'Family Shopping List';
  const cleanName = truncate(ownerDisplayName, 40) || 'Organiser';
  const safeColor = normalizeFamilyColor(ownerColor);
  const listPath = `familyLists/${listId}`;

  try {
    // 1. Create the root FamilyList doc first so security rules `exists(...)` passes for member doc
    await setDoc(doc(db, 'familyLists', listId), {
      listId,
      ownerUid: uid,
      title: cleanTitle,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 2. Register the owner in members subcollection
    await setDoc(doc(db, 'familyLists', listId, 'members', uid), {
      listId,
      userId: uid,
      ownerUid: uid,
      displayName: cleanName,
      colorKey: safeColor,
      role: 'owner',
      inviteCode: '',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3. Index in user's joinedFamilyLists for instant discovery across devices
    await setDoc(doc(db, 'users', uid, 'joinedFamilyLists', listId), {
      userId: uid,
      listId,
      ownerUid: uid,
      title: cleanTitle,
      inviteCode: '',
      displayName: cleanName,
      colorKey: safeColor,
      role: 'owner',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const nowIso = new Date().toISOString();
    return {
      userId: uid,
      listId,
      ownerUid: uid,
      title: cleanTitle,
      inviteCode: '',
      displayName: cleanName,
      colorKey: safeColor,
      role: 'owner',
      joinedAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, listPath);
  }
}

export async function updateFamilyListTitleInCloud(
  uid: string,
  listId: string,
  title: string
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const cleanTitle = truncate(title, 80) || 'Family Shopping List';
  const path = `familyLists/${cleanListId}`;
  try {
    await updateDoc(doc(db, 'familyLists', cleanListId), {
      title: cleanTitle,
      updatedAt: serverTimestamp(),
    });
    const refDoc = doc(db, 'users', uid, 'joinedFamilyLists', cleanListId);
    const snap = await getDoc(refDoc);
    if (snap.exists()) {
      await updateDoc(refDoc, {
        title: cleanTitle,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createFamilyInviteInCloud(params: {
  uid: string;
  listId: string;
  listTitle: string;
  suggestedName?: string;
  suggestedColor?: FamilyMemberColorKey;
}): Promise<FamilyInvite> {
  const cleanListId = sanitizeId(params.listId);
  const inviteCode = sanitizeId(
    `inv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
  ).slice(0, 64);
  const path = `familyLists/${cleanListId}/invites/${inviteCode}`;
  const cleanTitle = truncate(params.listTitle, 80) || 'Family Shopping List';
  const cleanSuggested = truncate(params.suggestedName, 40);
  const safeColor = normalizeFamilyColor(params.suggestedColor);

  try {
    await setDoc(doc(db, 'familyLists', cleanListId, 'invites', inviteCode), {
      inviteCode,
      listId: cleanListId,
      ownerUid: params.uid,
      listTitle: cleanTitle,
      suggestedName: cleanSuggested,
      suggestedColor: safeColor,
      createdAt: serverTimestamp(),
    });
    return {
      inviteCode,
      listId: cleanListId,
      ownerUid: params.uid,
      listTitle: cleanTitle,
      suggestedName: cleanSuggested,
      suggestedColor: safeColor,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFamilyInviteFromCloud(
  listId: string,
  inviteCode: string
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const cleanCode = sanitizeId(inviteCode).slice(0, 64);
  const path = `familyLists/${cleanListId}/invites/${cleanCode}`;
  try {
    await deleteDoc(doc(db, 'familyLists', cleanListId, 'invites', cleanCode));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchFamilyInviteFromCloud(
  listId: string,
  inviteCode: string
): Promise<FamilyInvite | null> {
  const cleanListId = sanitizeId(listId);
  const cleanCode = sanitizeId(inviteCode).slice(0, 64);
  if (cleanCode.length < 8) return null;
  const path = `familyLists/${cleanListId}/invites/${cleanCode}`;
  try {
    const snap = await getDoc(doc(db, 'familyLists', cleanListId, 'invites', cleanCode));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      inviteCode: String(data.inviteCode || cleanCode),
      listId: String(data.listId || cleanListId),
      ownerUid: String(data.ownerUid || ''),
      listTitle: String(data.listTitle || 'Family Shopping List'),
      suggestedName: String(data.suggestedName || ''),
      suggestedColor: normalizeFamilyColor(data.suggestedColor),
      createdAt: timestampToIso(data.createdAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function joinFamilyListWithInviteInCloud(params: {
  uid: string;
  invite: FamilyInvite;
  displayName: string;
  colorKey: FamilyMemberColorKey;
}): Promise<JoinedFamilyListRef> {
  const { uid, invite, displayName, colorKey } = params;
  const cleanListId = sanitizeId(invite.listId);
  const cleanCode = sanitizeId(invite.inviteCode).slice(0, 64);
  const cleanName = truncate(displayName, 40) || 'Family Member';
  const safeColor = normalizeFamilyColor(colorKey);
  const cleanTitle = truncate(invite.listTitle, 80) || 'Family Shopping List';
  const isSelfOwner = uid === invite.ownerUid;
  const memberPath = `familyLists/${cleanListId}/members/${uid}`;

  try {
    const memberRef = doc(db, 'familyLists', cleanListId, 'members', uid);
    const existingMember = await getDoc(memberRef);

    if (existingMember.exists()) {
      await updateDoc(memberRef, {
        displayName: cleanName,
        colorKey: safeColor,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(memberRef, {
        listId: cleanListId,
        userId: uid,
        ownerUid: invite.ownerUid,
        displayName: cleanName,
        colorKey: safeColor,
        role: isSelfOwner ? 'owner' : 'member',
        inviteCode: isSelfOwner ? '' : cleanCode,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const joinedRef = doc(db, 'users', uid, 'joinedFamilyLists', cleanListId);
    const existingJoined = await getDoc(joinedRef);
    if (existingJoined.exists()) {
      await updateDoc(joinedRef, {
        title: cleanTitle,
        inviteCode: isSelfOwner ? '' : cleanCode,
        displayName: cleanName,
        colorKey: safeColor,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(joinedRef, {
        userId: uid,
        listId: cleanListId,
        ownerUid: invite.ownerUid,
        title: cleanTitle,
        inviteCode: isSelfOwner ? '' : cleanCode,
        displayName: cleanName,
        colorKey: safeColor,
        role: isSelfOwner ? 'owner' : 'member',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const nowIso = new Date().toISOString();
    return {
      userId: uid,
      listId: cleanListId,
      ownerUid: invite.ownerUid,
      title: cleanTitle,
      inviteCode: isSelfOwner ? '' : cleanCode,
      displayName: cleanName,
      colorKey: safeColor,
      role: isSelfOwner ? 'owner' : 'member',
      joinedAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, memberPath);
  }
}

export async function updateFamilyMemberProfileInCloud(params: {
  uid: string;
  listId: string;
  memberUid: string;
  displayName: string;
  colorKey: FamilyMemberColorKey;
}): Promise<void> {
  const cleanListId = sanitizeId(params.listId);
  const cleanMemberUid = sanitizeId(params.memberUid);
  const cleanName = truncate(params.displayName, 40) || 'Family Member';
  const safeColor = normalizeFamilyColor(params.colorKey);
  const path = `familyLists/${cleanListId}/members/${cleanMemberUid}`;

  try {
    await updateDoc(doc(db, 'familyLists', cleanListId, 'members', cleanMemberUid), {
      displayName: cleanName,
      colorKey: safeColor,
      updatedAt: serverTimestamp(),
    });

    if (params.uid === cleanMemberUid) {
      const joinedRef = doc(db, 'users', params.uid, 'joinedFamilyLists', cleanListId);
      const joinedSnap = await getDoc(joinedRef);
      if (joinedSnap.exists()) {
        await updateDoc(joinedRef, {
          displayName: cleanName,
          colorKey: safeColor,
          updatedAt: serverTimestamp(),
        });
      }

      // Sync existing items added by this member so their highlight colour updates immediately
      try {
        const myItemsSnap = await getDocs(
          query(
            collection(db, 'familyLists', cleanListId, 'items'),
            where('addedByUid', '==', cleanMemberUid)
          )
        );
        for (const itemDoc of myItemsSnap.docs) {
          const d = itemDoc.data();
          if (d.addedByName !== cleanName || d.addedByColor !== safeColor) {
            await updateDoc(itemDoc.ref, {
              addedByName: cleanName,
              addedByColor: safeColor,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch {
        // Live member map lookup in UI still reflects updated colour
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeFamilyMemberFromCloud(
  listId: string,
  memberUid: string
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const cleanMemberUid = sanitizeId(memberUid);
  const path = `familyLists/${cleanListId}/members/${cleanMemberUid}`;
  try {
    await deleteDoc(doc(db, 'familyLists', cleanListId, 'members', cleanMemberUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function leaveFamilyListInCloud(
  uid: string,
  listId: string
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const path = `users/${uid}/joinedFamilyLists/${cleanListId}`;
  try {
    try {
      await deleteDoc(doc(db, 'familyLists', cleanListId, 'members', uid));
    } catch {
      // Member doc may already have been removed by owner
    }
    await deleteDoc(doc(db, 'users', uid, 'joinedFamilyLists', cleanListId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteFamilyListFromCloud(
  uid: string,
  listId: string
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const path = `familyLists/${cleanListId}`;
  try {
    const [itemsSnap, invitesSnap, membersSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'familyLists', cleanListId, 'items'), where('ownerUid', '==', uid))
      ),
      getDocs(
        query(collection(db, 'familyLists', cleanListId, 'invites'), where('ownerUid', '==', uid))
      ),
      getDocs(
        query(collection(db, 'familyLists', cleanListId, 'members'), where('ownerUid', '==', uid))
      ),
    ]);

    for (const d of itemsSnap.docs) {
      await deleteDoc(d.ref);
    }
    for (const d of invitesSnap.docs) {
      await deleteDoc(d.ref);
    }
    for (const d of membersSnap.docs) {
      await deleteDoc(d.ref);
    }

    try {
      await deleteDoc(doc(db, 'familyLists', cleanListId));
    } catch {
      // List doc may already be removed
    }

    await deleteDoc(doc(db, 'users', uid, 'joinedFamilyLists', cleanListId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertFamilyListItemToCloud(
  listId: string,
  item: FamilyListItem
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const cleanItemId = sanitizeId(item.itemId);
  const path = `familyLists/${cleanListId}/items/${cleanItemId}`;

  const safeQuotes = sanitizePriceQuotesForFamily(item.priceQuotes);
  const safeQty =
    typeof item.quantityCount === 'number' && Number.isFinite(item.quantityCount)
      ? Math.min(99, Math.max(1, Math.round(item.quantityCount)))
      : 1;
  const resolvedAssignedId = truncate(item.assignedMemberId || item.forMemberId, 128);
  const resolvedAssignedName = truncate(item.assignedMemberName || item.forMemberName, 60);
  const resolvedMemberColour = resolvedAssignedId
    ? normalizeOptionalMemberColor(item.memberColour)
    : '';
  const commonMutable = {
    name: truncate(item.name, 200) || 'Item',
    amount: truncate(item.amount, 60),
    quantityCount: safeQty,
    note: truncate(item.note, 200),
    addedByName: truncate(item.addedByName, 40) || 'Family Member',
    addedByColor: normalizeFamilyColor(item.addedByColor),
    checked: Boolean(item.checked),
    checkedByName: truncate(item.checkedByName, 40),
    priceQuotes: safeQuotes,
    priceCheckedAt: truncate(item.priceCheckedAt, 40),
    matchedProductTitle: truncate(item.matchedProductTitle, 200),
    matchedPackSize: truncate(item.matchedPackSize, 60),
    forMemberId: resolvedAssignedId,
    forMemberName: resolvedAssignedName,
    assignedMemberId: resolvedAssignedId,
    assignedMemberName: resolvedAssignedName,
    memberColour: resolvedMemberColour,
    ...(item.sourceApp ? { sourceApp: truncate(item.sourceApp, 40) } : {}),
    ...(item.lessonTitle ? { lessonTitle: truncate(item.lessonTitle, 120) } : {}),
    updatedAt: serverTimestamp(),
  };

  const ref = doc(db, 'familyLists', cleanListId, 'items', cleanItemId);
  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  try {
    if (exists) {
      await updateDoc(ref, commonMutable);
    } else {
      await setDoc(ref, {
        listId: cleanListId,
        itemId: cleanItemId,
        ownerUid: sanitizeId(item.ownerUid),
        addedByUid: sanitizeId(item.addedByUid),
        recipeTitle: truncate(item.recipeTitle, 120),
        ...commonMutable,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteFamilyListItemFromCloud(
  listId: string,
  itemId: string
): Promise<void> {
  const cleanListId = sanitizeId(listId);
  const cleanItemId = sanitizeId(itemId);
  const path = `familyLists/${cleanListId}/items/${cleanItemId}`;
  try {
    await deleteDoc(doc(db, 'familyLists', cleanListId, 'items', cleanItemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function importRecipeChecklistToFamilyList(params: {
  uid: string;
  listRef: JoinedFamilyListRef;
  checklist: RecipeChecklistItem[];
  restockItems?: RestockItem[];
  existingItems: FamilyListItem[];
}): Promise<number> {
  const { uid, listRef, checklist, restockItems = [], existingItems } = params;
  const uidPrefix = sanitizeId(uid).slice(0, 8);
  const batchStamp = Date.now().toString(36);
  const existingKeys = new Set(
    existingItems
      .filter((i) => i.addedByUid === uid)
      .map((i) => i.name.trim().toLowerCase().replace(/\s+/g, ' '))
  );

  let imported = 0;
  for (const r of restockItems) {
    const norm = r.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm || existingKeys.has(norm)) continue;
    existingKeys.add(norm);
    const itemId = sanitizeId(`fam_rst_${uidPrefix}_${r.id.slice(0, 60)}_${batchStamp}_${imported}`);
    await upsertFamilyListItemToCloud(listRef.listId, {
      listId: listRef.listId,
      itemId,
      ownerUid: listRef.ownerUid,
      addedByUid: uid,
      addedByName: listRef.displayName,
      addedByColor: listRef.colorKey,
      name: r.name,
      amount: r.packSize || '',
      quantityCount: Math.min(99, Math.max(1, Math.round(r.quantityCount || 1))),
      note: r.note || '',
      recipeTitle: r.brand ? `${r.brand} · Shopping List` : 'Shopping List',
      checked: Boolean(r.bought),
      checkedByName: r.bought ? listRef.displayName : '',
      priceQuotes: r.storeQuotes,
      priceCheckedAt: r.priceCheckedAt || '',
      matchedProductTitle: r.matchedProductTitle || '',
      matchedPackSize: r.packSize || '',
      forMemberId: r.forMemberId,
      forMemberName: r.forMemberName,
      assignedMemberId: r.forMemberId,
      assignedMemberName: r.forMemberName,
      memberColour: r.memberColour,
      createdAt: r.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    imported += 1;
  }

  for (const c of checklist) {
    const norm = c.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm || existingKeys.has(norm)) continue;
    existingKeys.add(norm);
    const itemId = sanitizeId(
      c.id.startsWith('chk_')
        ? `fam_${uidPrefix}_${c.id.slice(0, 70)}_${batchStamp}_${imported}`
        : `fam_${uidPrefix}_${batchStamp}_${imported}`
    );
    await upsertFamilyListItemToCloud(listRef.listId, {
      listId: listRef.listId,
      itemId,
      ownerUid: listRef.ownerUid,
      addedByUid: uid,
      addedByName: listRef.displayName,
      addedByColor: listRef.colorKey,
      name: c.name,
      amount: c.amount || '',
      quantityCount: Math.min(99, Math.max(1, Math.round(c.quantityCount || 1))),
      note: '',
      recipeTitle: c.recipeTitle || 'Shopping List',
      checked: Boolean(c.checked),
      checkedByName: c.checked ? listRef.displayName : '',
      priceQuotes: c.priceQuotes,
      priceCheckedAt: c.priceCheckedAt || '',
      matchedProductTitle: c.matchedProductTitle || '',
      matchedPackSize: c.matchedPackSize || '',
      forMemberId: c.forMemberId,
      forMemberName: c.forMemberName,
      assignedMemberId: c.forMemberId,
      assignedMemberName: c.forMemberName,
      memberColour: c.memberColour,
      createdAt: c.addedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    imported += 1;
  }
  return imported;
}

export function subscribeToJoinedFamilyLists(
  uid: string,
  onLists: (lists: JoinedFamilyListRef[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const path = `users/${uid}/joinedFamilyLists`;
  const q = query(
    collection(db, 'users', uid, 'joinedFamilyLists'),
    where('userId', '==', uid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const lists: JoinedFamilyListRef[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            userId: String(data.userId || uid),
            listId: String(data.listId || d.id),
            ownerUid: String(data.ownerUid || ''),
            title: String(data.title || 'Family Shopping List'),
            inviteCode: String(data.inviteCode || ''),
            displayName: String(data.displayName || 'Me'),
            colorKey: normalizeFamilyColor(data.colorKey),
            role: (data.role === 'owner' ? 'owner' : 'member') as 'owner' | 'member',
            joinedAt: timestampToIso(data.joinedAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
          return b.joinedAt.localeCompare(a.joinedAt);
        });
      onLists(lists);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeToFamilyMembers(
  listId: string,
  ownerUid: string,
  onMembers: (members: FamilyMember[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanListId = sanitizeId(listId);
  const path = `familyLists/${cleanListId}/members`;
  const q = query(
    collection(db, 'familyLists', cleanListId, 'members'),
    where('ownerUid', '==', ownerUid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const members: FamilyMember[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            listId: String(data.listId || cleanListId),
            userId: String(data.userId || d.id),
            ownerUid: String(data.ownerUid || ownerUid),
            displayName: String(data.displayName || 'Family Member'),
            colorKey: normalizeFamilyColor(data.colorKey),
            role: (data.role === 'owner' ? 'owner' : 'member') as 'owner' | 'member',
            inviteCode: String(data.inviteCode || ''),
            joinedAt: timestampToIso(data.joinedAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
          return a.joinedAt.localeCompare(b.joinedAt);
        });
      onMembers(members);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeToFamilyInvites(
  listId: string,
  ownerUid: string,
  onInvites: (invites: FamilyInvite[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanListId = sanitizeId(listId);
  const path = `familyLists/${cleanListId}/invites`;
  const q = query(
    collection(db, 'familyLists', cleanListId, 'invites'),
    where('ownerUid', '==', ownerUid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const invites: FamilyInvite[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            inviteCode: String(data.inviteCode || d.id),
            listId: String(data.listId || cleanListId),
            ownerUid: String(data.ownerUid || ownerUid),
            listTitle: String(data.listTitle || 'Family Shopping List'),
            suggestedName: String(data.suggestedName || ''),
            suggestedColor: normalizeFamilyColor(data.suggestedColor),
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onInvites(invites);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

function mapFamilyListItemDoc(
  cleanListId: string,
  docId: string,
  data: Record<string, unknown>
): FamilyListItem {
  const quotes = mapPriceQuotesFromDoc(data.priceQuotes);
  const priceStatus: FamilyListItem['priceStatus'] =
    quotes.length > 0
      ? 'loaded'
      : data.priceCheckedAt
        ? 'unavailable'
        : 'idle';
  const rawAmountStr = String(data.amount || '');
  const legacyMultMatch = rawAmountStr.match(/^×(\d{1,2})$/);
  const qtyCount =
    typeof data.quantityCount === 'number' && data.quantityCount >= 1
      ? Math.min(99, Math.round(data.quantityCount))
      : legacyMultMatch
        ? Math.min(99, Math.max(1, parseInt(legacyMultMatch[1], 10)))
        : 1;
  const rawForId =
    typeof data.assignedMemberId === 'string' && data.assignedMemberId.trim()
      ? data.assignedMemberId.trim().slice(0, 128)
      : typeof data.forMemberId === 'string' && data.forMemberId.trim()
        ? data.forMemberId.trim().slice(0, 128)
        : undefined;
  const rawForName =
    typeof data.assignedMemberName === 'string' && data.assignedMemberName.trim()
      ? data.assignedMemberName.trim().slice(0, 60)
      : typeof data.forMemberName === 'string' && data.forMemberName.trim()
        ? data.forMemberName.trim().slice(0, 60)
        : undefined;
  const rawMemberColour = normalizeOptionalMemberColor(
    data.memberColour ?? data.memberColor ?? data.colorKey
  );
  const rawLessonTitle =
    typeof data.lessonTitle === 'string' && data.lessonTitle.trim()
      ? data.lessonTitle.trim().slice(0, 120)
      : undefined;
  const rawSourceApp =
    typeof data.sourceApp === 'string' && data.sourceApp.trim()
      ? data.sourceApp.trim().slice(0, 40)
      : rawLessonTitle
        ? 'rememberthings'
        : undefined;

  return {
    listId: String(data.listId || cleanListId),
    itemId: String(data.itemId || docId),
    ownerUid: String(data.ownerUid || ''),
    addedByUid: String(data.addedByUid || ''),
    addedByName: String(data.addedByName || 'Family Member'),
    addedByColor: normalizeFamilyColor(data.addedByColor),
    name: String(data.name || 'Item'),
    amount: legacyMultMatch ? String(data.matchedPackSize || '') : rawAmountStr,
    quantityCount: qtyCount,
    note: String(data.note || ''),
    recipeTitle: String(data.recipeTitle || ''),
    checked: Boolean(data.checked),
    checkedByName: String(data.checkedByName || ''),
    priceQuotes: quotes.length > 0 ? quotes : undefined,
    priceCheckedAt: String(data.priceCheckedAt || ''),
    priceStatus,
    matchedProductTitle: data.matchedProductTitle
      ? String(data.matchedProductTitle)
      : undefined,
    matchedPackSize: data.matchedPackSize ? String(data.matchedPackSize) : undefined,
    forMemberId: rawForId,
    forMemberName: rawForName,
    assignedMemberId: rawForId,
    assignedMemberName: rawForName,
    memberColour: rawMemberColour || undefined,
    sourceApp: rawSourceApp,
    lessonTitle: rawLessonTitle,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function fetchFamilyListItemsFromCloud(
  listId: string,
  uid: string,
  isOwner: boolean
): Promise<FamilyListItem[]> {
  const cleanListId = sanitizeId(listId);
  const path = `familyLists/${cleanListId}/items`;
  try {
    const q = query(
      collection(db, 'familyLists', cleanListId, 'items'),
      where(isOwner ? 'ownerUid' : 'addedByUid', '==', uid)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => mapFamilyListItemDoc(cleanListId, d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => {
        if (a.checked !== b.checked) return a.checked ? 1 : -1;
        return b.createdAt.localeCompare(a.createdAt);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function subscribeToFamilyListItems(
  listId: string,
  uid: string,
  isOwner: boolean,
  onItems: (items: FamilyListItem[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanListId = sanitizeId(listId);
  const path = `familyLists/${cleanListId}/items`;
  const q = query(
    collection(db, 'familyLists', cleanListId, 'items'),
    where(isOwner ? 'ownerUid' : 'addedByUid', '==', uid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: FamilyListItem[] = snapshot.docs
        .map((d) => mapFamilyListItemDoc(cleanListId, d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => {
          if (a.checked !== b.checked) return a.checked ? 1 : -1;
          return b.createdAt.localeCompare(a.createdAt);
        });
      onItems(items);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function fetchFamilyListMetaFromCloud(
  listId: string
): Promise<FamilyList | null> {
  const cleanListId = sanitizeId(listId);
  const path = `familyLists/${cleanListId}`;
  try {
    const snap = await getDoc(doc(db, 'familyLists', cleanListId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      listId: String(data.listId || cleanListId),
      ownerUid: String(data.ownerUid || ''),
      title: String(data.title || 'Family Shopping List'),
      createdAt: timestampToIso(data.createdAt),
      updatedAt: timestampToIso(data.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

// --- RememberThings Shared Household (`families/{familyId}`) ---

const HOUSEHOLD_MEMBER_PALETTE: FamilyMemberColorKey[] = [
  'forest',
  'ocean',
  'terracotta',
  'plum',
  'amber',
  'teal',
  'rose',
  'indigo',
];

function inferHouseholdMemberRole(raw: Record<string, unknown>, fallback: HouseholdMemberRole): HouseholdMemberRole {
  const roleStr = String(
    raw.role || raw.memberType || raw.type || raw.category || ''
  )
    .trim()
    .toLowerCase();
  if (
    raw.isChild === true ||
    roleStr === 'child' ||
    roleStr === 'kid' ||
    roleStr === 'kids' ||
    roleStr === 'dependent' ||
    roleStr === 'minor'
  ) {
    return 'child';
  }
  if (
    raw.isParent === true ||
    roleStr === 'parent' ||
    roleStr === 'adult' ||
    roleStr === 'owner' ||
    roleStr === 'admin' ||
    roleStr === 'guardian' ||
    roleStr === 'caregiver'
  ) {
    return 'parent';
  }
  return fallback;
}

function parseSingleHouseholdMember(
  rawVal: unknown,
  fallbackId: string,
  fallbackRole: HouseholdMemberRole,
  colorIdx: number
): HouseholdMemberProfile | null {
  if (typeof rawVal === 'string') {
    const cleanName = rawVal.trim().slice(0, 60);
    if (!cleanName) return null;
    const defaultKey = HOUSEHOLD_MEMBER_PALETTE[colorIdx % HOUSEHOLD_MEMBER_PALETTE.length];
    return {
      memberId: sanitizeId(fallbackId || cleanName),
      name: cleanName,
      role: fallbackRole,
      colorKey: defaultKey,
      colour: getFamilyMemberColorStyle(defaultKey).swatchHex,
    };
  }
  if (!rawVal || typeof rawVal !== 'object') return null;
  const obj = rawVal as Record<string, unknown>;
  const rawUid =
    typeof obj.uid === 'string' && obj.uid.trim()
      ? obj.uid.trim()
      : typeof obj.userId === 'string' && obj.userId.trim()
        ? obj.userId.trim()
        : typeof obj.authUid === 'string' && obj.authUid.trim()
          ? obj.authUid.trim()
          : undefined;
  const rawMemberId =
    typeof obj.memberId === 'string' && obj.memberId.trim()
      ? obj.memberId.trim()
      : typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : rawUid || fallbackId;
  const rawName = String(
    obj.name || obj.displayName || obj.firstName || obj.label || obj.title || ''
  ).trim();
  if (!rawName && !rawMemberId) return null;
  const colorRaw = obj.colour || obj.color || obj.colorKey;
  const colorKey =
    typeof colorRaw === 'string' && colorRaw.trim()
      ? normalizeFamilyColor(colorRaw)
      : HOUSEHOLD_MEMBER_PALETTE[colorIdx % HOUSEHOLD_MEMBER_PALETTE.length];
  const resolvedHex = getFamilyMemberColorStyle(colorKey).swatchHex;

  return {
    memberId: String(rawMemberId || fallbackId).slice(0, 128),
    uid: rawUid,
    name: (rawName || 'Family Member').slice(0, 60),
    role: inferHouseholdMemberRole(obj, fallbackRole),
    colorKey,
    colour: resolvedHex,
    avatarEmoji:
      typeof obj.avatarEmoji === 'string' && obj.avatarEmoji.trim()
        ? obj.avatarEmoji.trim().slice(0, 8)
        : typeof obj.emoji === 'string' && obj.emoji.trim()
          ? obj.emoji.trim().slice(0, 8)
          : undefined,
  };
}

function collectHouseholdMembersFromDoc(
  data: Record<string, unknown>,
  subcollectionMembers: HouseholdMemberProfile[] = []
): HouseholdMemberProfile[] {
  const byId = new Map<string, HouseholdMemberProfile>();
  let idx = 0;

  const pushProfile = (profile: HouseholdMemberProfile | null) => {
    if (!profile || !profile.memberId) return;
    const existing = byId.get(profile.memberId);
    if (!existing) {
      byId.set(profile.memberId, profile);
    } else {
      byId.set(profile.memberId, {
        ...existing,
        uid: existing.uid || profile.uid,
        name: existing.name || profile.name,
        role:
          existing.role === 'child' || profile.role === 'child'
            ? 'child'
            : existing.role === 'parent' || profile.role === 'parent'
              ? 'parent'
              : 'member',
        colorKey: existing.colorKey || profile.colorKey,
        colour: existing.colour || profile.colour,
        avatarEmoji: existing.avatarEmoji || profile.avatarEmoji,
      });
    }
  };

  const ingestCollection = (source: unknown, fallbackRole: HouseholdMemberRole) => {
    if (Array.isArray(source)) {
      source.forEach((entry, i) => {
        pushProfile(
          parseSingleHouseholdMember(entry, `${fallbackRole}_${i}`, fallbackRole, idx++)
        );
      });
    } else if (source && typeof source === 'object') {
      Object.entries(source as Record<string, unknown>).forEach(([key, entry]) => {
        pushProfile(parseSingleHouseholdMember(entry, key, fallbackRole, idx++));
      });
    }
  };

  ingestCollection(data.members, 'member');
  ingestCollection(data.memberProfiles, 'member');
  ingestCollection(data.parents, 'parent');
  ingestCollection(data.adults, 'parent');
  ingestCollection(data.children, 'child');
  ingestCollection(data.kids, 'child');
  for (const sub of subcollectionMembers) {
    pushProfile(sub);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const rank = (r: HouseholdMemberRole) => (r === 'parent' ? 0 : r === 'member' ? 1 : 2);
    const diff = rank(a.role) - rank(b.role);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name);
  });
}

function mapRememberThingsHouseholdDoc(
  familyId: string,
  data: Record<string, unknown>,
  subcollectionMembers: HouseholdMemberProfile[] = []
): RememberThingsHousehold {
  const memberUidsSet = new Set<string>();
  if (Array.isArray(data.memberUids)) {
    for (const u of data.memberUids) {
      if (typeof u === 'string' && u.trim()) memberUidsSet.add(u.trim());
    }
  }
  const ownerUid =
    typeof data.ownerUid === 'string' && data.ownerUid.trim()
      ? data.ownerUid.trim()
      : typeof data.createdBy === 'string' && data.createdBy.trim()
        ? data.createdBy.trim()
        : Array.from(memberUidsSet)[0] || '';
  if (ownerUid) memberUidsSet.add(ownerUid);

  const members = collectHouseholdMembersFromDoc(data, subcollectionMembers);
  for (const m of members) {
    if (m.uid) memberUidsSet.add(m.uid);
  }

  const name =
    String(
      data.name || data.familyName || data.householdName || data.title || 'My Family'
    )
      .trim()
      .slice(0, 80) || 'My Family';
  const inviteCode = String(
    data.inviteCode || data.joinCode || data.code || familyId
  )
    .trim()
    .slice(0, 64);

  return {
    familyId: String(data.familyId || familyId),
    name,
    inviteCode,
    ownerUid,
    memberUids: Array.from(memberUidsSet),
    members,
    updatedAt: timestampToIso(data.updatedAt || data.createdAt),
  };
}

function doesFamilyDocContainUid(
  data: Record<string, unknown>,
  uid: string
): boolean {
  if (!uid) return false;
  if (data.ownerUid === uid || data.createdBy === uid) return true;
  if (Array.isArray(data.memberUids) && data.memberUids.includes(uid)) return true;
  if (Array.isArray(data.members)) {
    return data.members.some(
      (m) =>
        m &&
        typeof m === 'object' &&
        ((m as Record<string, unknown>).uid === uid ||
          (m as Record<string, unknown>).userId === uid ||
          (m as Record<string, unknown>).memberId === uid ||
          (m as Record<string, unknown>).id === uid)
    );
  }
  if (data.members && typeof data.members === 'object') {
    const map = data.members as Record<string, unknown>;
    if (uid in map) return true;
    return Object.values(map).some(
      (m) =>
        m &&
        typeof m === 'object' &&
        ((m as Record<string, unknown>).uid === uid ||
          (m as Record<string, unknown>).userId === uid)
    );
  }
  return false;
}

function generateHouseholdInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

async function fetchSubcollectionHouseholdMembers(
  familyId: string
): Promise<HouseholdMemberProfile[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'families', familyId, 'members'), limit(40))
    );
    const out: HouseholdMemberProfile[] = [];
    snap.docs.forEach((d, idx) => {
      const parsed = parseSingleHouseholdMember(
        { ...(d.data() as Record<string, unknown>), id: d.id },
        d.id,
        'member',
        idx
      );
      if (parsed) out.push(parsed);
    });
    return out;
  } catch {
    return [];
  }
}

export async function findRememberThingsHouseholdForUser(
  uid: string
): Promise<RememberThingsHousehold | null> {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return null;

  // 1. Check cached familyId or user doc pointer first
  const candidateIds: string[] = [];
  const cachedId = loadRememberThingsFamilyId(cleanUid);
  if (cachedId) candidateIds.push(cachedId);

  try {
    const userSnap = await getDoc(doc(db, 'users', cleanUid));
    if (userSnap.exists()) {
      const uData = userSnap.data() as Record<string, unknown>;
      const linked =
        typeof uData.familyId === 'string'
          ? uData.familyId.trim()
          : typeof uData.householdId === 'string'
            ? uData.householdId.trim()
            : '';
      if (linked && !candidateIds.includes(linked)) {
        candidateIds.push(linked);
      }
    }
  } catch {
    // Ignore optional pointer read
  }

  for (const candId of candidateIds) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(candId)) continue;
    try {
      const snap = await getDoc(doc(db, 'families', candId));
      if (snap.exists()) {
        const data = snap.data() as Record<string, unknown>;
        if (doesFamilyDocContainUid(data, cleanUid)) {
          const subMembers = await fetchSubcollectionHouseholdMembers(snap.id);
          const household = mapRememberThingsHouseholdDoc(snap.id, data, subMembers);
          saveRememberThingsFamilyId(cleanUid, household.familyId);
          return household;
        }
      }
    } catch {
      // Stale cached pointer or removed membership — fall through to discovery queries
    }
  }

  // 2. Query families collection by memberUids array-contains uid
  const tryQueries = [
    query(collection(db, 'families'), where('memberUids', 'array-contains', cleanUid), limit(5)),
    query(collection(db, 'families'), where('ownerUid', '==', cleanUid), limit(5)),
    query(collection(db, 'families'), where('createdBy', '==', cleanUid), limit(5)),
  ];

  let firstPermErr: unknown = null;
  let anySucceeded = false;

  for (const qRef of tryQueries) {
    try {
      const snap = await getDocs(qRef);
      anySucceeded = true;
      if (!snap.empty) {
        const docSnap = snap.docs[0];
        const subMembers = await fetchSubcollectionHouseholdMembers(docSnap.id);
        const household = mapRememberThingsHouseholdDoc(
          docSnap.id,
          docSnap.data() as Record<string, unknown>,
          subMembers
        );
        saveRememberThingsFamilyId(cleanUid, household.familyId);
        return household;
      }
    } catch (err) {
      if (!firstPermErr && isPermissionDeniedError(err)) {
        firstPermErr = err;
      }
    }
  }

  if (!anySucceeded && firstPermErr) {
    handleFirestoreError(firstPermErr, OperationType.LIST, 'families');
  }

  saveRememberThingsFamilyId(cleanUid, null);
  return null;
}

export function subscribeToRememberThingsHousehold(
  familyId: string,
  onHousehold: (household: RememberThingsHousehold | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanFamilyId = sanitizeId(familyId);
  const path = `families/${cleanFamilyId}`;
  let latestDocData: Record<string, unknown> | null = null;
  let latestSubMembers: HouseholdMemberProfile[] = [];
  let docReady = false;

  const emit = () => {
    if (!docReady) return;
    if (!latestDocData) {
      onHousehold(null);
      return;
    }
    onHousehold(mapRememberThingsHouseholdDoc(cleanFamilyId, latestDocData, latestSubMembers));
  };

  const unsubDoc = onSnapshot(
    doc(db, 'families', cleanFamilyId),
    (snap) => {
      docReady = true;
      latestDocData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      emit();
    },
    (error) => {
      console.error(`Firestore GET error at ${path}:`, error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.GET, path);
    }
  );

  const unsubMembers = onSnapshot(
    query(collection(db, 'families', cleanFamilyId, 'members'), limit(40)),
    (snap) => {
      const next: HouseholdMemberProfile[] = [];
      snap.docs.forEach((d, idx) => {
        const parsed = parseSingleHouseholdMember(
          { ...(d.data() as Record<string, unknown>), id: d.id },
          d.id,
          'member',
          idx
        );
        if (parsed) next.push(parsed);
      });
      latestSubMembers = next;
      emit();
    },
    () => {
      // Subcollection is optional; RememberThings may store members inline on families/{familyId}
    }
  );

  return () => {
    unsubDoc();
    unsubMembers();
  };
}

export async function joinRememberThingsHouseholdByCode(params: {
  uid: string;
  displayName: string;
  colorKey?: FamilyMemberColorKey;
  inviteCode: string;
}): Promise<RememberThingsHousehold> {
  const cleanUid = String(params.uid || '').trim();
  const rawCode = String(params.inviteCode || '').trim();
  if (!cleanUid || !rawCode) {
    throw new Error('Enter a household invite code.');
  }

  const codeCandidates = Array.from(
    new Set([rawCode, rawCode.toUpperCase(), rawCode.toLowerCase()].filter(Boolean))
  );

  let matchedRef: ReturnType<typeof doc> | null = null;
  let matchedData: Record<string, unknown> | null = null;
  let matchedId = '';

  const lookupFields = ['inviteCode', 'joinCode', 'code'] as const;
  outer: for (const fieldName of lookupFields) {
    for (const codeVal of codeCandidates) {
      try {
        const snap = await getDocs(
          query(collection(db, 'families'), where(fieldName, '==', codeVal), limit(3))
        );
        if (!snap.empty) {
          const found = snap.docs[0];
          matchedRef = found.ref;
          matchedData = found.data() as Record<string, unknown>;
          matchedId = found.id;
          break outer;
        }
      } catch {
        // Try next field / candidate
      }
    }
  }

  // Fallback: direct document ID match in case the user pasted the familyId itself
  if (!matchedRef && /^[a-zA-Z0-9_-]{3,128}$/.test(rawCode)) {
    for (const idCand of codeCandidates) {
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(idCand)) continue;
      try {
        const snap = await getDoc(doc(db, 'families', idCand));
        if (snap.exists()) {
          matchedRef = snap.ref;
          matchedData = snap.data() as Record<string, unknown>;
          matchedId = snap.id;
          break;
        }
      } catch {
        // Ignore permission/missing read error
      }
    }
  }

  if (!matchedRef || !matchedData || !matchedId) {
    throw new Error('No RememberThings household matched that invite code.');
  }

  const path = `families/${matchedId}`;
  const cleanDisplayName = truncate(params.displayName, 40) || 'Family Member';
  const cleanColor = normalizeFamilyColor(params.colorKey || 'forest');

  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (Array.isArray(matchedData.memberUids)) {
    updates.memberUids = arrayUnion(cleanUid);
  } else {
    const nextUids = new Set<string>([cleanUid]);
    if (typeof matchedData.ownerUid === 'string' && matchedData.ownerUid.trim()) {
      nextUids.add(matchedData.ownerUid.trim());
    }
    updates.memberUids = Array.from(nextUids);
  }

  if (Array.isArray(matchedData.members)) {
    const alreadyInMembers = matchedData.members.some(
      (m) =>
        m &&
        typeof m === 'object' &&
        ((m as Record<string, unknown>).uid === cleanUid ||
          (m as Record<string, unknown>).userId === cleanUid ||
          (m as Record<string, unknown>).memberId === cleanUid ||
          (m as Record<string, unknown>).id === cleanUid)
    );
    if (!alreadyInMembers) {
      updates.members = arrayUnion({
        memberId: cleanUid,
        uid: cleanUid,
        name: cleanDisplayName,
        role: 'parent',
        colorKey: cleanColor,
      });
    }
  } else if (matchedData.members && typeof matchedData.members === 'object') {
    const existingMap = matchedData.members as Record<string, unknown>;
    if (!(cleanUid in existingMap)) {
      updates.members = {
        ...existingMap,
        [cleanUid]: {
          memberId: cleanUid,
          uid: cleanUid,
          name: cleanDisplayName,
          role: 'parent',
          colorKey: cleanColor,
        },
      };
    }
  } else {
    updates.members = [
      {
        memberId: cleanUid,
        uid: cleanUid,
        name: cleanDisplayName,
        role: 'parent',
        colorKey: cleanColor,
      },
    ];
  }

  try {
    await updateDoc(matchedRef, updates);
    const refreshedSnap = await getDoc(matchedRef);
    const subMembers = await fetchSubcollectionHouseholdMembers(matchedId);
    const household = mapRememberThingsHouseholdDoc(
      matchedId,
      (refreshedSnap.exists() ? refreshedSnap.data() : matchedData) as Record<string, unknown>,
      subMembers
    );
    saveRememberThingsFamilyId(cleanUid, household.familyId);
    return household;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createRememberThingsHousehold(params: {
  uid: string;
  familyName: string;
  ownerName: string;
  colorKey?: FamilyMemberColorKey;
}): Promise<RememberThingsHousehold> {
  const cleanUid = sanitizeId(params.uid);
  const familyId = `fam_${cleanUid.slice(0, 10)}_${Date.now().toString(36)}`;
  const path = `families/${familyId}`;
  const cleanFamilyName = truncate(params.familyName, 80) || 'Our Family';
  const cleanOwnerName = truncate(params.ownerName, 40) || 'Parent';
  const cleanColor = normalizeFamilyColor(params.colorKey || 'forest');
  const inviteCode = generateHouseholdInviteCode();

  try {
    await setDoc(doc(db, 'families', familyId), {
      familyId,
      name: cleanFamilyName,
      inviteCode,
      ownerUid: params.uid,
      memberUids: [params.uid],
      members: [
        {
          memberId: params.uid,
          uid: params.uid,
          name: cleanOwnerName,
          role: 'parent',
          colorKey: cleanColor,
        },
      ],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    saveRememberThingsFamilyId(params.uid, familyId);
    return {
      familyId,
      name: cleanFamilyName,
      inviteCode,
      ownerUid: params.uid,
      memberUids: [params.uid],
      members: [
        {
          memberId: params.uid,
          uid: params.uid,
          name: cleanOwnerName,
          role: 'parent',
          colorKey: cleanColor,
        },
      ],
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function leaveRememberThingsHousehold(
  uid: string,
  familyId: string
): Promise<void> {
  const cleanFamilyId = sanitizeId(familyId);
  const path = `families/${cleanFamilyId}`;
  saveRememberThingsFamilyId(uid, null);
  try {
    const ref = doc(db, 'families', cleanFamilyId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data() as Record<string, unknown>;
    if (data.ownerUid === uid) return;
    if (Array.isArray(data.memberUids) && data.memberUids.includes(uid)) {
      await updateDoc(ref, {
        memberUids: arrayRemove(uid),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Unlinked locally even if remote doc changed or permissions already revoked
  }
}

function matchesHouseholdMemberEntry(
  entry: unknown,
  targetMemberId: string,
  entryKey?: string
): boolean {
  if (entryKey && entryKey === targetMemberId) return true;
  if (!entry || typeof entry !== 'object') return false;
  const obj = entry as Record<string, unknown>;
  return (
    obj.memberId === targetMemberId ||
    obj.id === targetMemberId ||
    obj.uid === targetMemberId ||
    obj.userId === targetMemberId
  );
}

export async function updateRememberThingsMemberColorInCloud(params: {
  familyId: string;
  memberId: string;
  colour: FamilyMemberColorKey;
}): Promise<string> {
  const cleanFamilyId = sanitizeId(params.familyId);
  const cleanMemberId = sanitizeId(params.memberId);
  const hexColour = getFamilyMemberColorStyle(params.colour).swatchHex;
  const familyPath = `families/${cleanFamilyId}`;

  try {
    const familyRef = doc(db, 'families', cleanFamilyId);
    const snap = await getDoc(familyRef);
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      const collectionFields = [
        'members',
        'memberProfiles',
        'parents',
        'adults',
        'children',
        'kids',
      ] as const;

      for (const field of collectionFields) {
        const current = data[field];
        if (Array.isArray(current)) {
          let changed = false;
          const nextArr = current.map((entry, idx) => {
            const fallbackId = `${field}_${idx}`;
            if (matchesHouseholdMemberEntry(entry, cleanMemberId, fallbackId)) {
              changed = true;
              if (entry && typeof entry === 'object') {
                return {
                  ...(entry as Record<string, unknown>),
                  colorKey: hexColour,
                  color: hexColour,
                  colour: hexColour,
                };
              }
            }
            return entry;
          });
          if (changed) {
            patch[field] = nextArr;
          }
        } else if (current && typeof current === 'object') {
          const mapObj = current as Record<string, unknown>;
          let changed = false;
          const nextMap: Record<string, unknown> = { ...mapObj };
          for (const [k, entry] of Object.entries(mapObj)) {
            if (matchesHouseholdMemberEntry(entry, cleanMemberId, k)) {
              changed = true;
              if (entry && typeof entry === 'object') {
                nextMap[k] = {
                  ...(entry as Record<string, unknown>),
                  colorKey: hexColour,
                  color: hexColour,
                  colour: hexColour,
                };
              }
            }
          }
          if (changed) {
            patch[field] = nextMap;
          }
        }
      }

      if (Object.keys(patch).length > 0) {
        await updateDoc(familyRef, {
          ...patch,
          updatedAt: serverTimestamp(),
        });
      }
    }

    // Update subcollection member doc if it exists
    try {
      const memberSubRef = doc(db, 'families', cleanFamilyId, 'members', cleanMemberId);
      const memberSubSnap = await getDoc(memberSubRef);
      if (memberSubSnap.exists()) {
        await updateDoc(memberSubRef, {
          colorKey: hexColour,
          color: hexColour,
          colour: hexColour,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Subcollection doc may not exist if household stores members inline
    }

    return hexColour;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, familyPath);
  }
}

export async function createRememberThingsFoodEventInCloud(params: {
  familyId: string;
  uid: string;
  title: string;
  date: string;
  assignedMemberId?: string;
  assignedMemberName?: string;
  memberColour?: FamilyMemberColorKey;
  recipeId?: string;
  recipeTitle?: string;
  notes?: string;
}): Promise<RememberThingsFoodEvent> {
  const cleanFamilyId = sanitizeId(params.familyId);
  const cleanUid = sanitizeId(params.uid);
  const cleanDate = String(params.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Select a valid date (YYYY-MM-DD) for the meal event.');
  }

  const eventId = sanitizeId(
    `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  );
  const cleanTitle = truncate(params.title, 120) || 'Meal Prep';
  const cleanAssignedId = truncate(params.assignedMemberId, 128);
  const cleanAssignedName = truncate(params.assignedMemberName, 60);
  const cleanMemberColour = cleanAssignedId
    ? normalizeOptionalMemberColor(params.memberColour)
    : '';
  const cleanRecipeId = truncate(params.recipeId, 128);
  const cleanRecipeTitle = truncate(params.recipeTitle, 120);
  const cleanNotes = truncate(params.notes, 300);
  const path = `families/${cleanFamilyId}/events/${eventId}`;

  try {
    await setDoc(doc(db, 'families', cleanFamilyId, 'events', eventId), {
      eventId,
      familyId: cleanFamilyId,
      type: 'food',
      title: cleanTitle,
      date: cleanDate,
      assignedMemberId: cleanAssignedId,
      assignedMemberName: cleanAssignedName,
      memberColour: cleanMemberColour,
      recipeId: cleanRecipeId,
      recipeTitle: cleanRecipeTitle,
      notes: cleanNotes,
      createdByUid: cleanUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      eventId,
      familyId: cleanFamilyId,
      type: 'food',
      title: cleanTitle,
      date: cleanDate,
      assignedMemberId: cleanAssignedId || undefined,
      assignedMemberName: cleanAssignedName || undefined,
      memberColour: cleanMemberColour || undefined,
      recipeId: cleanRecipeId || undefined,
      recipeTitle: cleanRecipeTitle || undefined,
      notes: cleanNotes || undefined,
      createdByUid: cleanUid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

function mapRememberThingsFamilyListItemDoc(
  cleanFamilyId: string,
  docId: string,
  data: Record<string, unknown>
): FamilyListItem | null {
  const rawName = String(
    data.name || data.ingredient || data.item || data.title || ''
  ).trim();
  if (!rawName) return null;

  const quotes = mapPriceQuotesFromDoc(data.priceQuotes);
  const priceStatus: FamilyListItem['priceStatus'] =
    quotes.length > 0
      ? 'loaded'
      : data.priceCheckedAt
        ? 'unavailable'
        : 'idle';
  const rawAmountStr = String(data.amount ?? data.quantity ?? '');
  const legacyMultMatch = rawAmountStr.match(/^×(\d{1,2})$/);
  const qtyCount =
    typeof data.quantityCount === 'number' && data.quantityCount >= 1
      ? Math.min(99, Math.round(data.quantityCount))
      : legacyMultMatch
        ? Math.min(99, Math.max(1, parseInt(legacyMultMatch[1], 10)))
        : 1;

  const pickStr = (vals: unknown[], maxLen: number): string | undefined => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim()) {
        return v.trim().slice(0, maxLen);
      }
    }
    return undefined;
  };

  const rawForId = pickStr(
    [data.assignedMemberId, data.forMemberId, data.childId, data.memberId],
    128
  );
  const rawForName = pickStr(
    [data.assignedMemberName, data.forMemberName, data.childName, data.memberName],
    60
  );
  const rawMemberColour = normalizeOptionalMemberColor(
    data.memberColour ?? data.memberColor ?? data.colorKey
  );
  const rawLessonTitle = pickStr([data.lessonTitle], 120);
  const rawSourceApp =
    pickStr([data.sourceApp], 40) || (rawLessonTitle ? 'rememberthings' : undefined);
  const resolvedChecked = Boolean(data.checked ?? data.bought ?? data.completed);

  return {
    listId: '__household__',
    itemId: String(data.itemId || data.id || docId),
    ownerUid: String(data.ownerUid || data.createdByUid || data.createdBy || ''),
    addedByUid: String(data.addedByUid || data.createdByUid || data.createdBy || ''),
    addedByName: String(data.addedByName || rawForName || 'RememberThings'),
    addedByColor: rawMemberColour
      ? rawMemberColour
      : normalizeFamilyColor(data.addedByColor),
    name: rawName.slice(0, 200),
    amount: legacyMultMatch ? String(data.matchedPackSize || '') : rawAmountStr.slice(0, 60),
    quantityCount: qtyCount,
    note: String(data.note ?? data.notes ?? '').slice(0, 200),
    recipeTitle: String(data.recipeTitle || rawLessonTitle || '').slice(0, 120),
    checked: resolvedChecked,
    checkedByName: String(data.checkedByName || '').slice(0, 40),
    priceQuotes: quotes.length > 0 ? quotes : undefined,
    priceCheckedAt: String(data.priceCheckedAt || ''),
    priceStatus,
    matchedProductTitle: data.matchedProductTitle
      ? String(data.matchedProductTitle)
      : undefined,
    matchedPackSize: data.matchedPackSize ? String(data.matchedPackSize) : undefined,
    forMemberId: rawForId,
    forMemberName: rawForName,
    assignedMemberId: rawForId,
    assignedMemberName: rawForName,
    memberColour: rawMemberColour || undefined,
    sourceApp: rawSourceApp,
    lessonTitle: rawLessonTitle,
    householdFamilyId: cleanFamilyId,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function subscribeToRememberThingsFamilyListItems(
  familyId: string,
  onItems: (items: FamilyListItem[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanFamilyId = sanitizeId(familyId);
  const path = `families/${cleanFamilyId}/familyLists`;
  const q = query(collection(db, 'families', cleanFamilyId, 'familyLists'), limit(150));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: FamilyListItem[] = [];
      for (const d of snapshot.docs) {
        const mapped = mapRememberThingsFamilyListItemDoc(
          cleanFamilyId,
          d.id,
          d.data() as Record<string, unknown>
        );
        if (mapped) items.push(mapped);
      }
      items.sort((a, b) => {
        if (a.checked !== b.checked) return a.checked ? 1 : -1;
        return b.createdAt.localeCompare(a.createdAt);
      });
      onItems(items);
    },
    (error) => {
      console.error(`Firestore LIST error at ${path}:`, error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upsertRememberThingsFamilyListItemInCloud(
  familyId: string,
  uid: string,
  item: FamilyListItem
): Promise<void> {
  const cleanFamilyId = sanitizeId(familyId);
  const cleanItemId = sanitizeId(item.itemId);
  const cleanUid = sanitizeId(uid);
  const path = `families/${cleanFamilyId}/familyLists/${cleanItemId}`;

  const safeQuotes = sanitizePriceQuotesForFamily(item.priceQuotes);
  const safeQty =
    typeof item.quantityCount === 'number' && Number.isFinite(item.quantityCount)
      ? Math.min(99, Math.max(1, Math.round(item.quantityCount)))
      : 1;
  const resolvedAssignedId = truncate(item.assignedMemberId || item.forMemberId, 128);
  const resolvedAssignedName = truncate(item.assignedMemberName || item.forMemberName, 60);
  const resolvedMemberColour =
    resolvedAssignedId || resolvedAssignedName
      ? normalizeOptionalMemberColor(item.memberColour)
      : '';

  const mutablePatch: Record<string, unknown> = {
    name: truncate(item.name, 200) || 'Item',
    amount: truncate(item.amount, 60),
    quantityCount: safeQty,
    note: truncate(item.note, 200),
    checked: Boolean(item.checked),
    checkedByName: truncate(item.checkedByName, 40),
    priceQuotes: safeQuotes,
    priceCheckedAt: truncate(item.priceCheckedAt, 40),
    matchedProductTitle: truncate(item.matchedProductTitle, 200),
    matchedPackSize: truncate(item.matchedPackSize, 60),
    forMemberId: resolvedAssignedId,
    forMemberName: resolvedAssignedName,
    assignedMemberId: resolvedAssignedId,
    assignedMemberName: resolvedAssignedName,
    memberColour: resolvedMemberColour,
    updatedAt: serverTimestamp(),
  };

  const ref = doc(db, 'families', cleanFamilyId, 'familyLists', cleanItemId);
  let exists = false;
  let existingData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
    if (exists) {
      existingData = snap.data() as Record<string, unknown>;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  try {
    if (exists) {
      if (existingData && 'bought' in existingData) {
        mutablePatch.bought = Boolean(item.checked);
      }
      if (existingData && 'completed' in existingData) {
        mutablePatch.completed = Boolean(item.checked);
      }
      await updateDoc(ref, mutablePatch);
    } else {
      await setDoc(ref, {
        itemId: cleanItemId,
        familyId: cleanFamilyId,
        addedByUid: cleanUid,
        createdByUid: cleanUid,
        addedByName: truncate(item.addedByName, 40) || 'Family Member',
        addedByColor: normalizeFamilyColor(item.addedByColor),
        recipeTitle: truncate(item.recipeTitle, 120),
        ...(item.sourceApp ? { sourceApp: truncate(item.sourceApp, 40) } : {}),
        ...(item.lessonTitle ? { lessonTitle: truncate(item.lessonTitle, 120) } : {}),
        ...mutablePatch,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteRememberThingsFamilyListItemFromCloud(
  familyId: string,
  itemId: string
): Promise<void> {
  const cleanFamilyId = sanitizeId(familyId);
  const cleanItemId = sanitizeId(itemId);
  const path = `families/${cleanFamilyId}/familyLists/${cleanItemId}`;
  try {
    await deleteDoc(doc(db, 'families', cleanFamilyId, 'familyLists', cleanItemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

