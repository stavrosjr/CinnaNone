import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Heart,
  Loader2,
  ShoppingCart,
  Tag,
  TrendingDown,
} from 'lucide-react';
import type {
  PriceMatchTier,
  SupermarketComparisonResponse,
  SupermarketPriceOffer,
} from '../types/allergen';

export interface PriceSnapshotSummary {
  bestStoreName: string;
  bestPrice: number | null;
  bestUnitPriceLabel?: string;
  bestLoyaltyScheme?: string;
  hasSpecialOffer: boolean;
  offerSummary?: string;
  offerStoreName?: string;
  offerPrice?: number | null;
  exactCount: number;
  checkedAt: string;
}

interface SupermarketPriceComparatorProps {
  barcode?: string;
  productName: string;
  brand?: string;
  quantity?: string;
  stores?: string;
  categories?: string;
  directProductUrl?: string;
  isLiked?: boolean;
  onToggleLike?: (snapshot: PriceSnapshotSummary) => void;
  onSnapshotLoaded?: (snapshot: PriceSnapshotSummary) => void;
}

const TIER_LABEL: Record<PriceMatchTier, string> = {
  exact: 'Exact Match',
  equivalent: 'Equivalent',
  similar: 'Similar',
};

export function extractBestPriceSnapshot(
  offers: SupermarketPriceOffer[],
  checkedAt: string,
  includeLoyalty = true
): PriceSnapshotSummary {
  const exactOffers = offers.filter((o) => o.matchTier === 'exact');
  const pool = exactOffers.length > 0 ? exactOffers : offers;

  // Detect any active promotional or loyalty offer across all matched stores
  const promoOffers = pool
    .filter((o) => {
      const hasLoyaltyDiscount =
        typeof o.loyaltyPrice === 'number' &&
        o.loyaltyPrice > 0 &&
        (o.standardPrice === null || o.loyaltyPrice < o.standardPrice || Boolean(o.loyaltyScheme));
      const hasNamedOffer =
        Boolean(o.loyaltyScheme) &&
        typeof o.standardPrice === 'number' &&
        o.standardPrice > 0;
      return hasLoyaltyDiscount || hasNamedOffer;
    })
    .sort((a, b) => {
      const aVal =
        (typeof a.loyaltyPrice === 'number' && a.loyaltyPrice > 0
          ? a.loyaltyPrice
          : a.standardPrice) ?? Number.POSITIVE_INFINITY;
      const bVal =
        (typeof b.loyaltyPrice === 'number' && b.loyaltyPrice > 0
          ? b.loyaltyPrice
          : b.standardPrice) ?? Number.POSITIVE_INFINITY;
      return aVal - bVal;
    });

  const bestPromo = promoOffers[0];
  let hasSpecialOffer = false;
  let offerSummary: string | undefined;
  let offerStoreName: string | undefined;
  let offerPrice: number | null = null;

  if (bestPromo) {
    const dealPrice =
      typeof bestPromo.loyaltyPrice === 'number' && bestPromo.loyaltyPrice > 0
        ? bestPromo.loyaltyPrice
        : bestPromo.standardPrice;
    if (typeof dealPrice === 'number' && dealPrice > 0) {
      hasSpecialOffer = true;
      offerStoreName = bestPromo.storeName;
      offerPrice = Number(dealPrice.toFixed(2));
      const scheme = bestPromo.loyaltyScheme || 'Special Offer';
      const wasStr =
        typeof bestPromo.standardPrice === 'number' &&
        bestPromo.standardPrice > dealPrice
          ? ` (was £${bestPromo.standardPrice.toFixed(2)})`
          : '';
      offerSummary = `${bestPromo.storeName} ${scheme} £${dealPrice.toFixed(2)}${wasStr}`;
    }
  }

  const priced = pool.filter((o) => {
    const eff =
      includeLoyalty && typeof o.loyaltyPrice === 'number' && o.loyaltyPrice > 0
        ? o.loyaltyPrice
        : o.standardPrice;
    return typeof eff === 'number' && eff > 0;
  });

  if (priced.length === 0) {
    return {
      bestStoreName: pool[0]?.storeName || '',
      bestPrice: null,
      hasSpecialOffer,
      offerSummary,
      offerStoreName,
      offerPrice,
      exactCount: exactOffers.length,
      checkedAt,
    };
  }

  const best = [...priced].sort((a, b) => {
    const aPrice =
      (includeLoyalty && a.loyaltyPrice ? a.loyaltyPrice : a.standardPrice) ??
      Number.POSITIVE_INFINITY;
    const bPrice =
      (includeLoyalty && b.loyaltyPrice ? b.loyaltyPrice : b.standardPrice) ??
      Number.POSITIVE_INFINITY;
    return aPrice - bPrice;
  })[0];

  const usingLoyalty =
    includeLoyalty && typeof best.loyaltyPrice === 'number' && best.loyaltyPrice > 0;

  return {
    bestStoreName: best.storeName,
    bestPrice: usingLoyalty ? best.loyaltyPrice! : best.standardPrice,
    bestUnitPriceLabel: best.unitPriceLabel || undefined,
    bestLoyaltyScheme: usingLoyalty ? best.loyaltyScheme || undefined : undefined,
    hasSpecialOffer,
    offerSummary,
    offerStoreName,
    offerPrice,
    exactCount: exactOffers.length,
    checkedAt,
  };
}

export const SupermarketPriceComparator: React.FC<SupermarketPriceComparatorProps> = ({
  barcode,
  productName,
  brand,
  quantity,
  stores,
  categories,
  directProductUrl,
  isLiked = false,
  onToggleLike,
  onSnapshotLoaded,
}) => {
  const [offers, setOffers] = useState<SupermarketPriceOffer[]>([]);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Always default to Exact Matches unless user explicitly taps Alternatives
  const [selectedView, setSelectedView] = useState<'exact' | 'alternatives'>('exact');
  const [includeLoyalty, setIncludeLoyalty] = useState(true);

  const onSnapshotLoadedRef = useRef(onSnapshotLoaded);
  onSnapshotLoadedRef.current = onSnapshotLoaded;

  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();
    setSelectedView('exact');

    const fetchPrices = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (barcode) params.set('barcode', barcode);
        if (productName) params.set('q', productName);
        if (brand) params.set('brand', brand);
        if (quantity) params.set('quantity', quantity);
        if (stores) params.set('stores', stores);
        if (categories) params.set('categories', categories);
        if (directProductUrl) params.set('directProductUrl', directProductUrl);

        const res = await fetch(`/api/supermarket-prices?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as Partial<SupermarketComparisonResponse> & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to check online prices.');
        }
        const incoming = Array.isArray(data.offers) ? data.offers : [];
        const fetchedAt = data.checkedAt || new Date().toISOString();
        if (isMounted && !controller.signal.aborted) {
          setOffers(incoming);
          setCheckedAt(fetchedAt);
          setSelectedView('exact');
          onSnapshotLoadedRef.current?.(
            extractBestPriceSnapshot(incoming, fetchedAt, true)
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (isMounted && !controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Could not check prices online.');
          setOffers([]);
        }
      } finally {
        if (isMounted && !controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    if (barcode || productName || directProductUrl) {
      fetchPrices();
    }
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [barcode, productName, brand, quantity, stores, categories, directProductUrl]);

  const counts = useMemo(() => {
    const exact = offers.filter((o) => o.matchTier === 'exact').length;
    const alternatives = offers.filter((o) => o.matchTier !== 'exact').length;
    return { exact, alternatives };
  }, [offers]);

  const currentSnapshot = useMemo(() => {
    return extractBestPriceSnapshot(
      offers,
      checkedAt || new Date().toISOString(),
      includeLoyalty
    );
  }, [offers, checkedAt, includeLoyalty]);

  const visibleOffers = useMemo(() => {
    const filtered =
      selectedView === 'exact'
        ? offers.filter((o) => o.matchTier === 'exact')
        : offers.filter((o) => o.matchTier !== 'exact');

    const getEffective = (o: SupermarketPriceOffer): number | null => {
      if (includeLoyalty && typeof o.loyaltyPrice === 'number' && o.loyaltyPrice > 0) {
        return o.loyaltyPrice;
      }
      return o.standardPrice;
    };

    return [...filtered].sort((a, b) => {
      const aTier = a.matchTier === 'exact' ? 0 : a.matchTier === 'equivalent' ? 1 : 2;
      const bTier = b.matchTier === 'exact' ? 0 : b.matchTier === 'equivalent' ? 1 : 2;
      if (aTier !== bTier) return aTier - bTier;

      // Priced offers precede unpriced "Stocked" rows
      const aEff = getEffective(a);
      const bEff = getEffective(b);
      if (aEff !== null && bEff === null) return -1;
      if (aEff === null && bEff !== null) return 1;

      if (
        a.unitBase &&
        b.unitBase &&
        a.unitBase === b.unitBase &&
        typeof a.unitPriceValue === 'number' &&
        typeof b.unitPriceValue === 'number'
      ) {
        return a.unitPriceValue - b.unitPriceValue;
      }
      return (aEff ?? Number.POSITIVE_INFINITY) - (bEff ?? Number.POSITIVE_INFINITY);
    });
  }, [offers, selectedView, includeLoyalty]);

  const hasLoyaltyPrices = useMemo(
    () => visibleOffers.some((o) => typeof o.loyaltyPrice === 'number' && o.loyaltyPrice > 0),
    [visibleOffers]
  );

  const bestValueKey = useMemo(() => {
    const priced = visibleOffers.filter((o) => {
      const eff =
        includeLoyalty && typeof o.loyaltyPrice === 'number' && o.loyaltyPrice > 0
          ? o.loyaltyPrice
          : o.standardPrice;
      return typeof eff === 'number' && eff > 0;
    });
    if (priced.length === 0) return null;

    const firstBase = priced[0].unitBase;
    const allComparableUnits =
      Boolean(firstBase) &&
      priced.every((o) => o.unitBase === firstBase && typeof o.unitPriceValue === 'number');

    const best = priced.reduce((min, cur) => {
      if (allComparableUnits) {
        return (cur.unitPriceValue ?? Infinity) < (min.unitPriceValue ?? Infinity) ? cur : min;
      }
      const curEff =
        (includeLoyalty && cur.loyaltyPrice ? cur.loyaltyPrice : cur.standardPrice) ?? Infinity;
      const minEff =
        (includeLoyalty && min.loyaltyPrice ? min.loyaltyPrice : min.standardPrice) ?? Infinity;
      return curEff < minEff ? cur : min;
    }, priced[0]);

    return `${best.storeSlug}:${best.matchTier}`;
  }, [visibleOffers, includeLoyalty]);

  const fallbackSearchLabel = [brand?.split(',')[0]?.trim(), productName]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
            <ShoppingCart className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-extrabold text-[#1E2421]">
              Supermarket Price Comparison
            </h4>
            <p className="text-[11px] text-[#646E68]">
              Stockist &amp; brand verified · Normalised per kg / L
            </p>
          </div>
        </div>

        {onToggleLike && (
          <button
            type="button"
            onClick={() => onToggleLike(currentSnapshot)}
            aria-pressed={isLiked}
            aria-label={isLiked ? 'Remove from Price Watch' : 'Save to Price Watch'}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap ${
              isLiked
                ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#B04819]'
                : 'bg-white border-[#DDD6C9] text-[#1E2421] hover:bg-[#EFEAE1]'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-[#C85A28] text-[#C85A28]' : ''}`} />
            {isLiked ? 'Watching' : 'Watch'}
          </button>
        )}
      </div>

      {!isLoading && !error && offers.length > 0 && (
        <div className="space-y-2">
          {/* Interactive View Tabs: Always defaults to Exact unless user taps Alternatives */}
          <div
            role="tablist"
            aria-label="Stockist match filter"
            className="inline-flex items-center gap-1 p-1 bg-[#EFEAE1] rounded-xl"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedView === 'exact'}
              onClick={() => setSelectedView('exact')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                selectedView === 'exact'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              Exact ({counts.exact})
            </button>
            {counts.alternatives > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedView === 'alternatives'}
                onClick={() => setSelectedView('alternatives')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                  selectedView === 'alternatives'
                    ? 'bg-white text-[#1E2421] shadow-xs'
                    : 'text-[#646E68] hover:text-[#1E2421]'
                }`}
              >
                Alternatives ({counts.alternatives})
              </button>
            )}
          </div>

          {hasLoyaltyPrices && (
            <div>
              <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-[#1E2421] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeLoyalty}
                  onChange={(e) => setIncludeLoyalty(e.target.checked)}
                  className="w-4 h-4 accent-[#146C43] rounded"
                />
                <span>Include loyalty card prices (Clubcard, Nectar, More Card)</span>
              </label>
            </div>
          )}
        </div>
      )}

      {isLoading && (
        <div className="py-6 flex flex-col items-center justify-center space-y-2 text-center text-xs text-[#646E68]">
          <Loader2 className="w-5 h-5 animate-spin text-[#146C43]" />
          <span>Checking online stockists, loyalty &amp; unit prices...</span>
        </div>
      )}

      {error && (
        <div role="alert" className="text-xs text-[#C85A28] py-2">
          {error}
        </div>
      )}

      {!isLoading && !error && offers.length === 0 && (
        <div className="py-3 text-center space-y-2">
          <p className="text-xs text-[#646E68]">
            No verified UK supermarket stockists found online for this exact product.
          </p>
          <a
            href={`https://www.google.com/search?q=${encodeURIComponent(
              `${fallbackSearchLabel} UK price`
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#146C43] hover:bg-[#FAF7F2]"
          >
            Search online for stockists
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {!isLoading && !error && offers.length > 0 && visibleOffers.length === 0 && (
        <div className="py-3 text-center space-y-2">
          <p className="text-xs text-[#646E68]">
            No exact online match found for this specific brand and product.
          </p>
          {counts.alternatives > 0 && (
            <button
              type="button"
              onClick={() => setSelectedView('alternatives')}
              className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#146C43] hover:bg-[#E7F2EC]/50"
            >
              View {counts.alternatives} Supermarket Alternatives
            </button>
          )}
        </div>
      )}

      {!isLoading && !error && visibleOffers.length > 0 && (
        <div className="space-y-1.5">
          {visibleOffers.map((offer) => {
            const rowKey = `${offer.storeSlug}:${offer.matchTier}`;
            const isBest = bestValueKey === rowKey;
            const usingLoyalty =
              includeLoyalty &&
              typeof offer.loyaltyPrice === 'number' &&
              offer.loyaltyPrice > 0;
            const displayPrice = usingLoyalty ? offer.loyaltyPrice! : offer.standardPrice;

            return (
              <div
                key={rowKey}
                className={`rounded-xl border p-3 flex items-center justify-between gap-3 transition-colors ${
                  isBest
                    ? 'bg-[#E7F2EC]/60 border-[#146C43]/40'
                    : 'bg-white border-[#E4DDD0]'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-[#1E2421]">
                      {offer.storeName}
                    </span>
                    {isBest && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#146C43]">
                        <TrendingDown className="w-3 h-3" />
                        Best Unit Value
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-[#2F3733] font-medium truncate">
                    {offer.matchedProductTitle}
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px] text-[#646E68] flex-wrap">
                    <span
                      className={`font-semibold ${
                        offer.matchTier === 'exact'
                          ? 'text-[#146C43]'
                          : 'text-[#1E2421]'
                      }`}
                    >
                      {TIER_LABEL[offer.matchTier]}
                    </span>
                    {offer.packSize && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{offer.packSize}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{offer.source}</span>
                    {usingLoyalty && offer.loyaltyScheme && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5 font-semibold text-[#146C43]">
                          <Tag className="w-3 h-3" />
                          {offer.loyaltyScheme}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right">
                    {displayPrice !== null ? (
                      <>
                        <div className="text-sm font-extrabold text-[#1E2421] tabular-nums leading-tight">
                          {offer.currency}
                          {displayPrice.toFixed(2)}
                        </div>
                        {usingLoyalty &&
                          offer.standardPrice !== null &&
                          offer.standardPrice > displayPrice && (
                            <div className="text-[11px] text-[#646E68] line-through tabular-nums">
                              {offer.currency}
                              {offer.standardPrice.toFixed(2)}
                            </div>
                          )}
                        {offer.unitPriceLabel && (
                          <div className="text-[11px] font-semibold text-[#146C43] tabular-nums">
                            {offer.unitPriceLabel}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-xs font-bold text-[#146C43]">
                        Stocked
                      </div>
                    )}
                  </div>

                  {offer.storeUrl && (
                    <a
                      href={offer.storeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`View ${offer.storeName} listing`}
                      className="rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] text-[#146C43] border border-[#DDD6C9] min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
