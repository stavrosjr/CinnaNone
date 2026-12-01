import type {
  MainSupermarketSlug,
  NearbyShop,
  OfflineCacheStats,
  ProductData,
  SupermarketCacheStatus,
} from '../types/allergen';

const DB_NAME = 'cinnanone_offline_v1';
const DB_VERSION = 1;
const PRODUCTS_STORE = 'products';
const META_STORE = 'meta';
const SHOPS_META_KEY = 'nearby_shops_cache';
const SUPERMARKETS_META_KEY = 'main_supermarkets_cache';
const MAX_PLACE_CACHE_AGE_MS = 1000 * 60 * 60 * 24 * 14; // 14 days (strictly <= 30 days ToS ceiling)

export const MAIN_SUPERMARKETS: ReadonlyArray<{ slug: MainSupermarketSlug; name: string }> = [
  { slug: 'asda', name: 'Asda' },
  { slug: 'tesco', name: 'Tesco' },
  { slug: 'sainsburys', name: "Sainsbury's" },
  { slug: 'morrisons', name: 'Morrisons' },
];

export function createEmptySupermarketsMap(): Record<
  MainSupermarketSlug,
  SupermarketCacheStatus
> {
  return {
    asda: {
      slug: 'asda',
      name: 'Asda',
      cachedCount: 0,
      totalAvailable: null,
      completed: false,
      updatedAt: null,
    },
    tesco: {
      slug: 'tesco',
      name: 'Tesco',
      cachedCount: 0,
      totalAvailable: null,
      completed: false,
      updatedAt: null,
    },
    sainsburys: {
      slug: 'sainsburys',
      name: "Sainsbury's",
      cachedCount: 0,
      totalAvailable: null,
      completed: false,
      updatedAt: null,
    },
    morrisons: {
      slug: 'morrisons',
      name: 'Morrisons',
      cachedCount: 0,
      totalAvailable: null,
      completed: false,
      updatedAt: null,
    },
  };
}

interface CachedProductRecord extends ProductData {
  cachedAt: number;
}

interface ShopsMetaRecord {
  key: string;
  closestShop: NearbyShop | null;
  shops: NearbyShop[];
  radiusMeters: number;
  updatedAt: string;
  cachedAt: number;
}

interface SupermarketsMetaRecord {
  key: string;
  supermarkets: Record<MainSupermarketSlug, SupermarketCacheStatus>;
  updatedAt: string;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PRODUCTS_STORE)) {
        const productStore = db.createObjectStore(PRODUCTS_STORE, { keyPath: 'barcode' });
        productStore.createIndex('cachedAt', 'cachedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open offline cache.'));
  });
}

export async function cacheProductsOffline(
  products: ProductData[],
  shopContext?: { shops: NearbyShop[]; closestShop?: NearbyShop | null; radiusMeters: number },
  supermarketUpdate?: SupermarketCacheStatus
): Promise<OfflineCacheStats> {
  const db = await openOfflineDb();
  const now = Date.now();

  try {
    await new Promise<void>((resolve, reject) => {
      const needsMeta = Boolean(shopContext || supermarketUpdate);
      const storeNames = needsMeta ? [PRODUCTS_STORE, META_STORE] : [PRODUCTS_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      const productStore = tx.objectStore(PRODUCTS_STORE);

      for (const p of products) {
        if (!p.barcode || p.barcode.length < 7) continue;
        const record: CachedProductRecord = {
          ...p,
          cachedAt: now,
        };
        productStore.put(record);
      }

      if (shopContext) {
        const metaStore = tx.objectStore(META_STORE);
        const metaRecord: ShopsMetaRecord = {
          key: SHOPS_META_KEY,
          closestShop:
            shopContext.closestShop !== undefined
              ? shopContext.closestShop
              : shopContext.shops[0] || null,
          shops: shopContext.shops,
          radiusMeters: shopContext.radiusMeters,
          updatedAt: new Date(now).toISOString(),
          cachedAt: now,
        };
        metaStore.put(metaRecord);
      }

      if (supermarketUpdate) {
        const metaStore = tx.objectStore(META_STORE);
        const readReq = metaStore.get(SUPERMARKETS_META_KEY);
        readReq.onsuccess = () => {
          const existing = readReq.result as SupermarketsMetaRecord | undefined;
          const baseMap = createEmptySupermarketsMap();
          const mergedMap: Record<MainSupermarketSlug, SupermarketCacheStatus> = existing?.supermarkets
            ? { ...baseMap, ...existing.supermarkets }
            : baseMap;

          mergedMap[supermarketUpdate.slug] = supermarketUpdate;

          const nextRecord: SupermarketsMetaRecord = {
            key: SUPERMARKETS_META_KEY,
            supermarkets: mergedMap,
            updatedAt: new Date(now).toISOString(),
          };
          metaStore.put(nextRecord);
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write offline cache.'));
      tx.onabort = () => reject(tx.error || new Error('Offline cache write aborted.'));
    });
  } finally {
    db.close();
  }

  return getOfflineCacheStats();
}

export async function cacheSingleProductOffline(product: ProductData): Promise<void> {
  if (!product.barcode || product.barcode.length < 7) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const activeDb = db;
    await new Promise<void>((resolve, reject) => {
      const tx = activeDb.transaction([PRODUCTS_STORE], 'readwrite');
      const store = tx.objectStore(PRODUCTS_STORE);
      const record: CachedProductRecord = {
        ...product,
        cachedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore cache write errors cleanly
  } finally {
    db?.close();
  }
}

export async function getOfflineProductWithMeta(
  barcode: string
): Promise<{ product: ProductData; cachedAt: number } | null> {
  const trimmed = barcode.trim();
  const key = /^[a-zA-Z0-9_-]{7,32}$/.test(trimmed)
    ? trimmed
    : trimmed.replace(/[^0-9]/g, '');
  if (!key) return null;

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const activeDb = db;
    const record = await new Promise<CachedProductRecord | undefined>((resolve, reject) => {
      const tx = activeDb.transaction([PRODUCTS_STORE], 'readonly');
      const req = tx.objectStore(PRODUCTS_STORE).get(key);
      req.onsuccess = () => resolve(req.result as CachedProductRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record) return null;
    const { cachedAt, ...product } = record;
    return { product, cachedAt: typeof cachedAt === 'number' ? cachedAt : 0 };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function getOfflineProduct(barcode: string): Promise<ProductData | null> {
  const entry = await getOfflineProductWithMeta(barcode);
  return entry ? entry.product : null;
}

export async function getOfflineProductsByBarcodes(
  barcodes: string[]
): Promise<Record<string, ProductData>> {
  const uniqueKeys = Array.from(
    new Set(
      barcodes
        .map((raw) => {
          const trimmed = (raw || '').trim();
          return /^[a-zA-Z0-9_-]{7,32}$/.test(trimmed)
            ? trimmed
            : trimmed.replace(/[^0-9]/g, '');
        })
        .filter(Boolean)
    )
  );
  if (uniqueKeys.length === 0) return {};

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const activeDb = db;
    return await new Promise<Record<string, ProductData>>((resolve, reject) => {
      const result: Record<string, ProductData> = {};
      const tx = activeDb.transaction([PRODUCTS_STORE], 'readonly');
      const store = tx.objectStore(PRODUCTS_STORE);

      for (const key of uniqueKeys) {
        const req = store.get(key);
        req.onsuccess = () => {
          const record = req.result as CachedProductRecord | undefined;
          if (record) {
            const { cachedAt: _cachedAt, ...product } = record;
            result[key] = product;
          }
        };
      }

      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => resolve(result);
    });
  } catch {
    return {};
  } finally {
    db?.close();
  }
}

export async function searchOfflineProducts(query: string): Promise<ProductData[]> {
  const clean = query.trim().toLowerCase();
  if (clean.length < 2) return [];

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const activeDb = db;
    // Stream via IndexedDB cursor instead of .getAll() so 40k cached items don't spike JS heap
    return await new Promise<ProductData[]>((resolve, reject) => {
      const matches: ProductData[] = [];
      const tx = activeDb.transaction([PRODUCTS_STORE], 'readonly');
      const cursorReq = tx.objectStore(PRODUCTS_STORE).openCursor();

      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve(matches);
          return;
        }
        const item = cursor.value as CachedProductRecord;
        const hay = `${item.name} ${item.brand} ${item.barcode} ${item.stores}`.toLowerCase();
        if (hay.includes(clean)) {
          const { cachedAt: _cachedAt, ...product } = item;
          matches.push(product);
          if (matches.length >= 20) {
            resolve(matches);
            return;
          }
        }
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => resolve(matches);
    });
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export async function getOfflineCacheStats(): Promise<OfflineCacheStats> {
  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const activeDb = db;
    return await new Promise<OfflineCacheStats>((resolve, reject) => {
      const tx = activeDb.transaction([PRODUCTS_STORE, META_STORE], 'readonly');
      const countReq = tx.objectStore(PRODUCTS_STORE).count();
      const metaReq = tx.objectStore(META_STORE).get(SHOPS_META_KEY);
      const supReq = tx.objectStore(META_STORE).get(SUPERMARKETS_META_KEY);

      let productCount = 0;
      let meta: ShopsMetaRecord | undefined;
      let supMeta: SupermarketsMetaRecord | undefined;

      countReq.onsuccess = () => {
        productCount = countReq.result || 0;
      };
      metaReq.onsuccess = () => {
        meta = metaReq.result as ShopsMetaRecord | undefined;
      };
      supReq.onsuccess = () => {
        supMeta = supReq.result as SupermarketsMetaRecord | undefined;
      };

      tx.oncomplete = () => {
        const isMetaValid =
          meta && Date.now() - meta.cachedAt <= MAX_PLACE_CACHE_AGE_MS;
        const baseSups = createEmptySupermarketsMap();
        const supermarkets = supMeta?.supermarkets
          ? { ...baseSups, ...supMeta.supermarkets }
          : baseSups;

        resolve({
          productCount,
          shopCount: isMetaValid ? meta!.shops.length : 0,
          radiusMeters: isMetaValid ? meta!.radiusMeters : null,
          updatedAt: isMetaValid ? meta!.updatedAt : null,
          closestShop: isMetaValid ? meta!.closestShop || meta!.shops[0] || null : null,
          shops: isMetaValid ? meta!.shops : [],
          supermarkets,
        });
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return {
      productCount: 0,
      shopCount: 0,
      radiusMeters: null,
      updatedAt: null,
      closestShop: null,
      shops: [],
      supermarkets: createEmptySupermarketsMap(),
    };
  } finally {
    db?.close();
  }
}

export async function clearOfflineProductCache(): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const activeDb = db;
    await new Promise<void>((resolve, reject) => {
      const tx = activeDb.transaction([PRODUCTS_STORE, META_STORE], 'readwrite');
      tx.objectStore(PRODUCTS_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore clear errors
  } finally {
    db?.close();
  }
}
