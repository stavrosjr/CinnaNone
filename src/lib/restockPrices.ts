import { fetchIngredientPricesCached, fetchSupermarketPricesCached } from './clientPriceCache';
import type {
  RecipeItemStorePrice,
  RestockItem,
} from '../types/allergen';

interface RestockPriceLookupResult {
  storeQuotes: RecipeItemStorePrice[];
  bestStoreName: string;
  bestPrice: number | null;
  bestUnitPriceLabel?: string;
  loyaltyScheme?: string;
  loyaltyPrice: number | null;
  matchedProductTitle?: string;
  packSize?: string;
  priceCheckedAt: string;
}

export function formatPriceGBP(price: number | null | undefined, fallback = '—'): string {
  if (typeof price !== 'number' || !Number.isFinite(price)) return fallback;
  return `£${price.toFixed(2)}`;
}

export function getEffectiveQuotePrice(quote: RecipeItemStorePrice): number {
  return typeof quote.loyaltyPrice === 'number' && quote.loyaltyPrice > 0
    ? quote.loyaltyPrice
    : quote.price;
}

export function sortRestockQuotes(quotes: RecipeItemStorePrice[]): RecipeItemStorePrice[] {
  return [...quotes].sort((a, b) => getEffectiveQuotePrice(a) - getEffectiveQuotePrice(b));
}

export function filterQuotesBySupermarkets(
  quotes: RecipeItemStorePrice[] | undefined,
  selectedSlugs: ReadonlySet<string>
): RecipeItemStorePrice[] {
  if (!Array.isArray(quotes) || quotes.length === 0) return [];
  const filtered =
    selectedSlugs.size === 0
      ? quotes
      : quotes.filter((q) => selectedSlugs.has(q.storeSlug));
  return sortRestockQuotes(filtered);
}

export function getCheapestFallbackQuote(
  quotes: RecipeItemStorePrice[] | undefined
): RecipeItemStorePrice | null {
  if (!Array.isArray(quotes) || quotes.length === 0) return null;
  return sortRestockQuotes(quotes)[0] || null;
}

function summarizeRestockQuotes(
  quotes: RecipeItemStorePrice[]
): Pick<
  RestockPriceLookupResult,
  'bestStoreName' | 'bestPrice' | 'bestUnitPriceLabel' | 'loyaltyScheme' | 'loyaltyPrice' | 'matchedProductTitle' | 'packSize'
> {
  const sorted = sortRestockQuotes(quotes);
  const best = sorted[0];
  if (!best) {
    return {
      bestStoreName: '',
      bestPrice: null,
      bestUnitPriceLabel: undefined,
      loyaltyScheme: undefined,
      loyaltyPrice: null,
      matchedProductTitle: undefined,
      packSize: undefined,
    };
  }
  const hasLoyalty = typeof best.loyaltyPrice === 'number' && best.loyaltyPrice > 0;
  return {
    bestStoreName: best.storeName,
    bestPrice: Number(best.price.toFixed(2)),
    bestUnitPriceLabel: best.unitPriceLabel || undefined,
    loyaltyScheme: best.loyaltyScheme || undefined,
    loyaltyPrice: hasLoyalty ? Number((best.loyaltyPrice as number).toFixed(2)) : null,
    matchedProductTitle: best.matchedTitle || undefined,
    packSize: best.packSize || undefined,
  };
}

export async function fetchRestockItemPrices(
  item: Pick<RestockItem, 'name' | 'brand' | 'packSize' | 'barcode' | 'directProductUrl'>,
  signal?: AbortSignal
): Promise<RestockPriceLookupResult | null> {
  const hasBarcode = Boolean(item.barcode && /^\d{7,14}$/.test(item.barcode));
  const hasDirectUrl = Boolean(item.directProductUrl && item.directProductUrl.trim().length > 0);

  if (hasBarcode || hasDirectUrl) {
    let data;
    try {
      data = await fetchSupermarketPricesCached(
        {
          barcode: item.barcode,
          productName: item.name,
          brand: item.brand,
          quantity: item.packSize,
          directProductUrl: item.directProductUrl,
        },
        { signal }
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      return null;
    }

    const offers = Array.isArray(data.offers) ? data.offers : [];
    const exactOffers = offers.filter((o) => o.matchTier === 'exact');
    const pool = exactOffers.length > 0 ? exactOffers : offers;

    const deduped = new Map<string, RecipeItemStorePrice>();
    for (const offer of pool) {
      const basePrice =
        typeof offer.standardPrice === 'number' && offer.standardPrice > 0
          ? offer.standardPrice
          : typeof offer.loyaltyPrice === 'number' && offer.loyaltyPrice > 0
            ? offer.loyaltyPrice
            : null;
      if (basePrice === null) continue;

      const loyaltyPrice =
        typeof offer.loyaltyPrice === 'number' && offer.loyaltyPrice > 0
          ? Number(offer.loyaltyPrice.toFixed(2))
          : null;

      const quote: RecipeItemStorePrice = {
        storeSlug: offer.storeSlug,
        storeName: offer.storeName,
        price: Number(basePrice.toFixed(2)),
        loyaltyPrice,
        loyaltyScheme: offer.loyaltyScheme || null,
        unitPriceLabel: offer.unitPriceLabel || null,
        matchedTitle: offer.matchedProductTitle || undefined,
        packSize: offer.packSize || undefined,
        storeUrl: offer.storeUrl || undefined,
      };

      const existing = deduped.get(quote.storeSlug);
      if (!existing || getEffectiveQuotePrice(quote) < getEffectiveQuotePrice(existing)) {
        deduped.set(quote.storeSlug, quote);
      }
    }

    const storeQuotes = sortRestockQuotes(Array.from(deduped.values())).slice(0, 10);
    const summary = summarizeRestockQuotes(storeQuotes);
    return {
      storeQuotes,
      ...summary,
      priceCheckedAt: data.checkedAt || new Date().toISOString(),
    };
  }

  const searchTerm = [item.brand, item.name].filter(Boolean).join(' ').trim() || item.name.trim();
  if (searchTerm.length < 2) return null;

  let data;
  try {
    data = await fetchIngredientPricesCached(searchTerm, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }

  const storeQuotes = sortRestockQuotes(
    (Array.isArray(data.storePrices) ? data.storePrices : []).filter(
      (q) =>
        q &&
        typeof q.storeSlug === 'string' &&
        typeof q.storeName === 'string' &&
        typeof q.price === 'number' &&
        q.price > 0
    )
  ).slice(0, 10);

  const summary = summarizeRestockQuotes(storeQuotes);
  return {
    storeQuotes,
    bestStoreName: summary.bestStoreName,
    bestPrice: summary.bestPrice,
    bestUnitPriceLabel: summary.bestUnitPriceLabel,
    loyaltyScheme: summary.loyaltyScheme,
    loyaltyPrice: summary.loyaltyPrice,
    matchedProductTitle: data.matchedTitle || summary.matchedProductTitle,
    packSize: data.packSize || summary.packSize,
    priceCheckedAt: data.checkedAt || new Date().toISOString(),
  };
}
