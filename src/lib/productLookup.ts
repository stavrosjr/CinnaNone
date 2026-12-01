import type { ProductData, ScanHistoryItem } from '../types/allergen';
import { fetchApiJson } from './apiClient';
import { cacheSingleProductOffline, getOfflineProductWithMeta } from './offlineProductCache';

const ONLINE_PRODUCT_CACHE_TTL_MS = 1000 * 60 * 15; // 15 minutes

export interface ResolveBarcodeOptions {
  history?: ScanHistoryItem[];
  signal?: AbortSignal;
}

export type ResolveBarcodeResult =
  | { found: true; product: ProductData; fromCache: boolean }
  | { found: false; product: null; fromCache: false };

/**
 * Resolves a barcode using the local offline cache / existing scan metadata first,
 * falling back to `/api/product/:barcode` when online. Never writes to Scan History.
 */
export async function resolveProductByBarcode(
  barcode: string,
  options: ResolveBarcodeOptions = {}
): Promise<ResolveBarcodeResult> {
  const { history = [], signal } = options;

  const findLocally = async (): Promise<{ product: ProductData; cachedAt: number } | null> => {
    const offlineEntry = await getOfflineProductWithMeta(barcode);
    const fromHistory = history.find((h) => h.barcode === barcode)?.product || null;
    if (fromHistory?.isUserUpdated && !offlineEntry?.product.isUserUpdated) {
      return { product: fromHistory, cachedAt: Date.now() };
    }
    if (offlineEntry) return offlineEntry;
    return fromHistory ? { product: fromHistory, cachedAt: 0 } : null;
  };

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const localEntry = await findLocally();
    if (localEntry) {
      return { found: true, product: localEntry.product, fromCache: true };
    }
    throw new Error('You are offline and this barcode has not been cached yet.');
  }

  const localEntry = await findLocally();
  if (
    localEntry &&
    localEntry.cachedAt > 0 &&
    Date.now() - localEntry.cachedAt < ONLINE_PRODUCT_CACHE_TTL_MS &&
    (localEntry.product.ingredientsText?.trim().length > 0 || localEntry.product.isUserUpdated)
  ) {
    return { found: true, product: localEntry.product, fromCache: true };
  }

  try {
    const { res, data } = await fetchApiJson<{
      found?: boolean;
      product?: ProductData | null;
      error?: string;
    }>(`/api/product/${encodeURIComponent(barcode)}`, {
      signal,
      fallbackError: 'Could not look up this barcode.',
    });

    if (!res.ok) {
      throw new Error(data.error || 'Could not look up this barcode.');
    }

    if (!data.found || !data.product) {
      if (localEntry?.product && localEntry.product.isUserUpdated) {
        return { found: true, product: localEntry.product, fromCache: true };
      }
      return { found: false, product: null, fromCache: false };
    }

    const product: ProductData = data.product;
    const localSaved = localEntry?.product || null;
    const useLocalUpdated = Boolean(
      localSaved?.isUserUpdated &&
        (!product.lastModifiedAt ||
          !localSaved.lastModifiedAt ||
          localSaved.lastModifiedAt >= product.lastModifiedAt)
    );
    const resolvedProduct: ProductData =
      useLocalUpdated && localSaved
        ? {
            ...localSaved,
            quantity: localSaved.quantity || product.quantity,
            nutrition: localSaved.nutrition ?? product.nutrition,
          }
        : product;

    void cacheSingleProductOffline(resolvedProduct);
    return { found: true, product: resolvedProduct, fromCache: false };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const localFallback = (await findLocally())?.product || null;
    if (localFallback) {
      return { found: true, product: localFallback, fromCache: true };
    }
    throw err instanceof Error ? err : new Error('Could not reach the product database right now.');
  }
}
