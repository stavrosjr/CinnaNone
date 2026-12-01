import { fetchApiJson } from './apiClient';
import type {
  RecipeItemStorePrice,
  SupermarketComparisonResponse,
} from '../types/allergen';

interface TimedEntry<T> {
  expiresAt: number;
  data: T;
}

const SUPERMARKET_PRICE_TTL_MS = 1000 * 60 * 10; // 10 minutes
const INGREDIENT_PRICE_TTL_MS = 1000 * 60 * 15; // 15 minutes
const MAX_CLIENT_PRICE_ENTRIES = 120;

const supermarketPriceCache = new Map<
  string,
  TimedEntry<Partial<SupermarketComparisonResponse>>
>();
const supermarketPriceInFlight = new Map<
  string,
  Promise<Partial<SupermarketComparisonResponse>>
>();

export interface IngredientPriceApiResult {
  storePrices?: RecipeItemStorePrice[];
  matchedTitle?: string;
  packSize?: string;
  checkedAt?: string;
}

const ingredientPriceCache = new Map<string, TimedEntry<IngredientPriceApiResult>>();
const ingredientPriceInFlight = new Map<string, Promise<IngredientPriceApiResult>>();

function setBoundedEntry<T>(
  map: Map<string, TimedEntry<T>>,
  key: string,
  data: T,
  ttlMs: number
): void {
  const now = Date.now();
  if (map.size >= MAX_CLIENT_PRICE_ENTRIES) {
    for (const [k, v] of map) {
      if (v.expiresAt <= now) map.delete(k);
    }
    while (map.size >= MAX_CLIENT_PRICE_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
  map.set(key, { expiresAt: now + ttlMs, data });
}

export interface SupermarketPriceQueryInput {
  barcode?: string;
  productName?: string;
  brand?: string;
  quantity?: string;
  stores?: string;
  categories?: string;
  directProductUrl?: string;
}

function buildSupermarketPriceCacheKey(input: SupermarketPriceQueryInput): string {
  const barcode = (input.barcode || '').replace(/[^0-9]/g, '');
  const directUrl = (input.directProductUrl || '').trim().toLowerCase();
  if (directUrl) return `url:${directUrl}`;
  if (barcode.length >= 7) return `bc:${barcode}`;
  const q = (input.productName || '').trim().toLowerCase();
  const brand = (input.brand || '').trim().toLowerCase();
  const qty = (input.quantity || '').trim().toLowerCase();
  return `q:${q}|${brand}|${qty}`;
}

export async function fetchSupermarketPricesCached(
  input: SupermarketPriceQueryInput,
  options?: { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<Partial<SupermarketComparisonResponse>> {
  const cacheKey = buildSupermarketPriceCacheKey(input);
  const now = Date.now();

  if (!options?.forceRefresh) {
    const cached = supermarketPriceCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const params = new URLSearchParams();
  if (input.barcode) params.set('barcode', input.barcode);
  if (input.productName) params.set('q', input.productName);
  if (input.brand) params.set('brand', input.brand);
  if (input.quantity) params.set('quantity', input.quantity);
  if (input.stores) params.set('stores', input.stores);
  if (input.categories) params.set('categories', input.categories);
  if (input.directProductUrl) params.set('directProductUrl', input.directProductUrl);

  const existing = !options?.forceRefresh ? supermarketPriceInFlight.get(cacheKey) : undefined;
  const requestPromise =
    existing ||
    fetchApiJson<Partial<SupermarketComparisonResponse> & { error?: string }>(
      `/api/supermarket-prices?${params.toString()}`,
      {
        retryOnWarmup: false,
        fallbackError: 'Failed to check online prices.',
      }
    )
      .then(({ res, data }) => {
        if (!res.ok) {
          throw new Error(data.error || 'Failed to check online prices.');
        }
        setBoundedEntry(supermarketPriceCache, cacheKey, data, SUPERMARKET_PRICE_TTL_MS);
        return data;
      })
      .finally(() => {
        if (supermarketPriceInFlight.get(cacheKey) === requestPromise) {
          supermarketPriceInFlight.delete(cacheKey);
        }
      });

  if (!existing) {
    supermarketPriceInFlight.set(cacheKey, requestPromise);
  }

  const signal = options?.signal;
  if (!signal) {
    return requestPromise;
  }
  if (signal.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }

  return new Promise<Partial<SupermarketComparisonResponse>>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Request aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    requestPromise.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export function normalizeIngredientPriceKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^\s*(?:\d+(?:\.\d+)?(?:\s*\/\s*\d+)?\s*(?:g|kg|ml|l|tbsp|tsp|cup|cups|oz|lb|cloves?|tins?|cans?|packs?|bunche?s?|slices?)\b\s*)+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchIngredientPricesCached(
  searchTerm: string,
  options?: { signal?: AbortSignal; forceRefresh?: boolean }
): Promise<IngredientPriceApiResult> {
  const cleanTerm = searchTerm.trim();
  const key = normalizeIngredientPriceKey(cleanTerm) || cleanTerm.toLowerCase();
  const now = Date.now();

  if (!options?.forceRefresh) {
    const cached = ingredientPriceCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const existing = !options?.forceRefresh ? ingredientPriceInFlight.get(key) : undefined;
  const requestPromise =
    existing ||
    fetchApiJson<IngredientPriceApiResult & { error?: string }>(
      `/api/recipe-ingredient-prices?q=${encodeURIComponent(cleanTerm)}`,
      {
        retryOnWarmup: false,
        fallbackError: 'Price lookup failed',
      }
    )
      .then(({ res, data }) => {
        if (!res.ok) {
          throw new Error(data.error || 'Price lookup failed');
        }
        setBoundedEntry(ingredientPriceCache, key, data, INGREDIENT_PRICE_TTL_MS);
        return data;
      })
      .finally(() => {
        if (ingredientPriceInFlight.get(key) === requestPromise) {
          ingredientPriceInFlight.delete(key);
        }
      });

  if (!existing) {
    ingredientPriceInFlight.set(key, requestPromise);
  }

  const signal = options?.signal;
  if (!signal) {
    return requestPromise;
  }
  if (signal.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }

  return new Promise<IngredientPriceApiResult>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Request aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    requestPromise.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}
