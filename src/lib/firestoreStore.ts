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
} from './allergenEngine';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AllergenTrigger,
  DietaryPreference,
  ProductData,
  ProductType,
  ScanHistoryItem,
  UserProfile,
  VeganStatus,
  VegetarianStatus,
} from '../types/allergen';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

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

export async function upsertProfileToCloud(uid: string, profile: UserProfile): Promise<void> {
  const cleanProfileId = sanitizeId(profile.id);
  const path = `users/${uid}/profiles/${cleanProfileId}`;
  try {
    const ref = doc(db, 'users', uid, 'profiles', cleanProfileId);
    const existing = await getDoc(ref);

    const enabledPresetIds = profile.triggers
      .filter((t) => !t.isCustom && t.enabled)
      .map((t) => t.id)
      .slice(0, 25);

    const allergyPresetIds = profile.triggers
      .filter((t) => !t.isCustom && t.kind === 'allergy')
      .map((t) => t.id)
      .slice(0, 25);

    if (existing.exists()) {
      await updateDoc(ref, {
        name: truncate(profile.name, 60) || 'My Dietary Profile',
        dietaryPreference: profile.dietaryPreference,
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
        dietaryPreference: profile.dietaryPreference,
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

    if (snap.exists()) {
      await updateDoc(ref, {
        name: truncate(trigger.name, 60) || 'Custom Trigger',
        kind: trigger.kind,
        enabled: Boolean(trigger.enabled),
        aliases,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        profileId: cleanProfileId,
        name: truncate(trigger.name, 60) || 'Custom Trigger',
        kind: trigger.kind,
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
  const scanId = sanitizeId(item.barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    const ref = doc(db, 'users', uid, 'scans', scanId);
    const snap = await getDoc(ref);

    const payloadBase = {
      productName: truncate(item.productName, 200) || 'Unnamed Product',
      brand: truncate(item.brand, 150),
      quantity: truncate(item.product.quantity, 60),
      thumbnailUrl: truncate(item.thumbnailUrl, 500),
      imageUrl: truncate(item.product.imageUrl, 500),
      productType: truncate(item.productType || classifyProductType(item.product), 50),
      ingredientsText: truncate(item.product.ingredientsText, 6000),
      allergensText: truncate(item.product.allergensText, 1000),
      allergensTags: truncateList(item.product.allergensTags, 30),
      tracesText: truncate(item.product.tracesText, 1000),
      tracesTags: truncateList(item.product.tracesTags, 30),
      ingredientsAnalysisTags: truncateList(item.product.ingredientsAnalysisTags, 20),
      categories: truncate(item.product.categories, 1000),
      stores: truncate(item.product.stores, 500),
      openFoodFactsUrl: truncate(item.product.openFoodFactsUrl, 500),
      verdict: item.verdict,
      veganStatus: item.veganStatus,
      vegetarianStatus: item.vegetarianStatus,
      matchedTriggerNames: truncateList(item.matchedTriggerNames, 30, 80),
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
        barcode: scanId.slice(0, 32),
        ...payloadBase,
        pantryMark: item.pantryMark || 'none',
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
  pantryMark: 'none' | 'safe' | 'avoid',
  note: string,
  fallbackItem?: ScanHistoryItem
): Promise<void> {
  const scanId = sanitizeId(barcode);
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
  const scanId = sanitizeId(barcode);
  const path = `users/${uid}/scans/${scanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scans', scanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToCloudScans(
  uid: string,
  onScans: (scans: ScanHistoryItem[]) => void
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
          };

          return {
            id: `${product.barcode}-cloud`,
            barcode: product.barcode,
            productName: product.name,
            brand: product.brand,
            thumbnailUrl: product.thumbnailUrl,
            productType: (data.productType as ProductType) || classifyProductType(product),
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
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function loadCloudProfiles(uid: string): Promise<{
  profiles: UserProfile[];
  activeProfileId: string | null;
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

    const activeProfileId = prefSnap.exists()
      ? String(prefSnap.data().activeProfileId || '')
      : null;

    return { profiles, activeProfileId };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, profilesPath);
  }
}
