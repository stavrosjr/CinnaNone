import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Cloud,
  Heart,
  Package,
  RefreshCw,
  Search,
  ShoppingBasket,
  Tag,
  Trash2,
  TrendingDown,
} from 'lucide-react';
import { buildShoppingListItemId } from '../lib/storage';
import type {
  PriceHistoryPoint,
  PriceSearchItem,
  ShoppingListItem,
  SupermarketComparisonResponse,
} from '../types/allergen';
import {
  extractBestPriceSnapshot,
  type PriceSnapshotSummary,
  SupermarketPriceComparator,
} from './SupermarketPriceComparator';

interface PriceCheckViewProps {
  shoppingList: ShoppingListItem[];
  isSignedIn: boolean;
  onSignIn: () => void;
  onToggleShoppingListItem: (item: Omit<ShoppingListItem, 'createdAt'>) => void;
  onRemoveShoppingListItem: (itemId: string) => void;
  onUpdateShoppingListSnapshot: (itemId: string, snapshot: PriceSnapshotSummary) => void;
  externalSearchRequest?: { term: string; nonce: number } | null;
}

const PRICE_SUGGESTIONS = [
  'Heinz Beanz',
  'Lurpak',
  'Oat Milk',
  'Sausage Rolls',
  'Lotus Biscoff',
  'Cheddar Cheese',
  'Nairn Oatcakes',
  'Olive Oil',
];

const STALE_THRESHOLD_MS = 15 * 60 * 1000;

function formatRelativeTime(iso?: string): string {
  if (!iso) return 'Not checked yet';
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return 'Not checked yet';
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return 'Just updated';
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `Updated ${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `Updated ${days}d ago`;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

interface PriceHistoryCardProps {
  item: ShoppingListItem;
}

const PriceHistoryCard: React.FC<PriceHistoryCardProps> = ({ item }) => {
  const points: PriceHistoryPoint[] = useMemo(() => {
    if (Array.isArray(item.priceHistory) && item.priceHistory.length > 0) {
      return item.priceHistory;
    }
    if (typeof item.bestPrice === 'number' && item.bestPrice > 0) {
      return [
        {
          price: item.bestPrice,
          storeName: item.bestStoreName || 'Best price',
          isOffer: Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme),
          loyaltyScheme: item.bestLoyaltyScheme || item.offerSummary || '',
          checkedAt: item.lastCheckedAt || item.createdAt,
        },
      ];
    }
    return [];
  }, [item]);

  const [selectedIdx, setSelectedIdx] = useState<number>(Math.max(0, points.length - 1));

  useEffect(() => {
    setSelectedIdx(Math.max(0, points.length - 1));
  }, [points.length, item.id]);

  if (points.length === 0) {
    return null;
  }

  const latest = points[points.length - 1];
  const previous = points.length >= 2 ? points[points.length - 2] : null;
  const delta = previous ? Number((latest.price - previous.price).toFixed(2)) : null;

  const lowest = points.reduce((min, cur) => (cur.price < min.price ? cur : min), points[0]);
  const lowestPrice =
    typeof item.lowestPriceSeen === 'number' && item.lowestPriceSeen > 0
      ? Math.min(item.lowestPriceSeen, lowest.price)
      : lowest.price;
  const lowestStore =
    typeof item.lowestPriceSeen === 'number' &&
    item.lowestPriceSeen > 0 &&
    item.lowestPriceSeen <= lowest.price
      ? item.lowestPriceStore || lowest.storeName
      : lowest.storeName;

  const prices = points.map((p) => p.price);
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const span = Math.max(0.1, rawMax - rawMin);
  const padMin = Math.max(0, rawMin - span * 0.15);
  const padMax = rawMax + span * 0.15;
  const padSpan = Math.max(0.1, padMax - padMin);

  const W = 320;
  const H = 84;
  const padX = 14;
  const padY = 12;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;

  const coords = points.map((pt, idx) => {
    const x = points.length === 1 ? W / 2 : padX + (idx / (points.length - 1)) * innerW;
    const y = padY + (1 - (pt.price - padMin) / padSpan) * innerH;
    return { x, y, pt, idx };
  });

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints =
    coords.length > 1
      ? `${coords[0].x.toFixed(1)},${H - padY} ${polylinePoints} ${coords[coords.length - 1].x.toFixed(1)},${H - padY}`
      : '';

  const activePoint = coords[Math.min(selectedIdx, coords.length - 1)]?.pt || latest;

  return (
    <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-extrabold text-[#1E2421] flex items-center gap-1.5">
            <TrendingDown className="w-3.5 h-3.5 text-[#146C43]" />
            Price History &amp; Lowest Seen
          </h4>
          <p className="text-[11px] text-[#646E68] mt-0.5">
            {points.length === 1
              ? 'Initial price saved — future checks build your trend.'
              : `${points.length} price checks recorded over time`}
          </p>
        </div>
        {item.hasSpecialOffer && item.offerSummary && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B04819] shrink-0">
            <Tag className="w-3 h-3" />
            On Offer
          </span>
        )}
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[#E4DDD0]">
        <div>
          <div className="text-[10px] font-semibold text-[#646E68]">Lowest Seen</div>
          <div className="text-sm font-extrabold text-[#146C43] tabular-nums">
            £{lowestPrice.toFixed(2)}
          </div>
          {lowestStore && (
            <div className="text-[10px] text-[#646E68] truncate">{lowestStore}</div>
          )}
        </div>
        <div>
          <div className="text-[10px] font-semibold text-[#646E68]">Latest</div>
          <div className="text-sm font-extrabold text-[#1E2421] tabular-nums">
            £{latest.price.toFixed(2)}
          </div>
          {latest.storeName && (
            <div className="text-[10px] text-[#646E68] truncate">{latest.storeName}</div>
          )}
        </div>
        <div>
          <div className="text-[10px] font-semibold text-[#646E68]">vs. Previous</div>
          <div
            className={`text-sm font-extrabold tabular-nums ${
              delta === null
                ? 'text-[#646E68]'
                : delta < 0
                  ? 'text-[#146C43]'
                  : delta > 0
                    ? 'text-[#B04819]'
                    : 'text-[#1E2421]'
            }`}
          >
            {delta === null
              ? '—'
              : delta === 0
                ? 'Same'
                : `${delta > 0 ? '+' : '-'}£${Math.abs(delta).toFixed(2)}`}
          </div>
          <div className="text-[10px] text-[#646E68] truncate">
            {previous ? formatShortDate(previous.checkedAt) : 'First check'}
          </div>
        </div>
      </div>

      {/* SVG Price Chart */}
      <div className="bg-white rounded-xl border border-[#EAE4D9] p-2.5 space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-bold tabular-nums text-[#1E2421]">
          <span>
            £{activePoint.price.toFixed(2)}
            {activePoint.storeName ? ` · ${activePoint.storeName}` : ''}
            {activePoint.checkedAt ? ` · ${formatShortDate(activePoint.checkedAt)}` : ''}
          </span>
          {activePoint.isOffer && (
            <span className="text-[#B04819] inline-flex items-center gap-1">
              <Tag className="w-3 h-3" />
              Offer
            </span>
          )}
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Price history chart showing ${points.length} checks from £${rawMin.toFixed(
            2
          )} to £${rawMax.toFixed(2)}`}
          className="w-full h-20 overflow-visible"
        >
          <line
            x1={padX}
            y1={padY}
            x2={W - padX}
            y2={padY}
            stroke="#EAE4D9"
            strokeDasharray="3 3"
          />
          <line
            x1={padX}
            y1={H - padY}
            x2={W - padX}
            y2={H - padY}
            stroke="#EAE4D9"
            strokeDasharray="3 3"
          />

          {areaPoints && (
            <polygon points={areaPoints} fill="rgba(20, 108, 67, 0.09)" />
          )}

          {coords.length > 1 && (
            <polyline
              fill="none"
              stroke="#146C43"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
            />
          )}

          {coords.map(({ x, y, pt, idx }) => {
            const isSelected = idx === Math.min(selectedIdx, coords.length - 1);
            const dotColor = pt.isOffer ? '#C85A28' : '#146C43';
            return (
              <g
                key={`${pt.checkedAt}-${idx}`}
                onClick={() => setSelectedIdx(idx)}
                className="cursor-pointer"
              >
                <circle cx={x} cy={y} r={12} fill="transparent" />
                <circle
                  cx={x}
                  cy={y}
                  r={isSelected ? 5 : 3.5}
                  fill={dotColor}
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              </g>
            );
          })}
        </svg>

        <div className="flex items-center justify-between text-[10px] text-[#646E68] tabular-nums">
          <span>{formatShortDate(points[0].checkedAt) || 'Start'}</span>
          <span>
            Range: £{rawMin.toFixed(2)} – £{rawMax.toFixed(2)}
          </span>
          <span>{formatShortDate(latest.checkedAt) || 'Latest'}</span>
        </div>
      </div>

      {/* Recent Checks */}
      {points.length > 1 && (
        <div className="space-y-1 pt-1">
          {[...points]
            .slice(-4)
            .reverse()
            .map((pt, i) => (
              <div
                key={`${pt.checkedAt}-${i}`}
                className="flex items-center justify-between text-[11px] text-[#4B544F] tabular-nums"
              >
                <span className="truncate">
                  {formatShortDate(pt.checkedAt)} · {pt.storeName || 'Best store'}
                  {pt.isOffer ? ' · Special Offer' : ''}
                </span>
                <span className="font-bold text-[#1E2421] shrink-0">
                  £{pt.price.toFixed(2)}
                </span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
};

export const PriceCheckView: React.FC<PriceCheckViewProps> = ({
  shoppingList,
  isSignedIn,
  onSignIn,
  onToggleShoppingListItem,
  onRemoveShoppingListItem,
  onUpdateShoppingListSnapshot,
  externalSearchRequest,
}) => {
  const [subTab, setSubTab] = useState<'find' | 'list'>('find');
  const [listFilter, setListFilter] = useState<'all' | 'offers'>('all');

  // Find Prices state
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PriceSearchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  // Drill-down comparison target (from either Find Prices or Shopping List)
  const [selectedProduct, setSelectedProduct] = useState<{
    itemId: string;
    title: string;
    brand: string;
    packSize: string;
    barcode: string;
    stores: string;
    imageUrl: string | null;
    source: string;
    directProductUrl?: string;
    fromTab: 'find' | 'list';
  } | null>(null);
  const [detailTab, setDetailTab] = useState<'prices' | 'history'>('prices');

  // Shopping List live refresh tracking
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(new Set());
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const autoCheckedRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);
  const searchAbortRef = useRef<AbortController | null>(null);
  const refreshControllersRef = useRef<Set<AbortController>>(new Set());
  const onUpdateSnapshotRef = useRef(onUpdateShoppingListSnapshot);
  onUpdateSnapshotRef.current = onUpdateShoppingListSnapshot;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      for (const controller of refreshControllersRef.current) {
        controller.abort();
      }
      refreshControllersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const activeIds = new Set(shoppingList.map((item) => item.id));
    for (const seenId of autoCheckedRef.current) {
      if (!activeIds.has(seenId)) {
        autoCheckedRef.current.delete(seenId);
      }
    }
  }, [shoppingList]);

  const findMatchingListItem = useCallback(
    (candidate: {
      id?: string;
      barcode?: string;
      directProductUrl?: string;
      brand?: string;
      title: string;
    }): ShoppingListItem | undefined => {
      const targetId = buildShoppingListItemId(candidate);
      return shoppingList.find((item) => {
        if (item.id === targetId) return true;
        if (candidate.barcode && item.barcode && item.barcode === candidate.barcode) return true;
        if (
          candidate.directProductUrl &&
          item.directProductUrl &&
          item.directProductUrl === candidate.directProductUrl
        ) {
          return true;
        }
        return false;
      });
    },
    [shoppingList]
  );

  const runPriceSearch = useCallback(async (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) {
      setSearchError('Enter at least 2 letters to search UK prices.');
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearchError(null);
    setIsSearching(true);
    setHasSearched(true);
    setSelectedProduct(null);

    try {
      const res = await fetch(`/api/price-search?q=${encodeURIComponent(clean)}`, {
        signal: controller.signal,
      });
      const data = (await res.json()) as { items?: PriceSearchItem[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not search prices right now.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;
      setResults(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setSearchError(err instanceof Error ? err.message : 'Unable to search prices right now.');
        setResults([]);
      }
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsSearching(false);
      }
    }
  }, []);

  const lastExternalNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!externalSearchRequest) return;
    const clean = externalSearchRequest.term.trim();
    if (clean.length < 2) return;
    if (lastExternalNonceRef.current === externalSearchRequest.nonce) return;
    lastExternalNonceRef.current = externalSearchRequest.nonce;
    setSubTab('find');
    setSelectedProduct(null);
    setQuery(clean);
    void runPriceSearch(clean);
  }, [externalSearchRequest, runPriceSearch]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runPriceSearch(query);
  };

  const refreshSingleListItem = useCallback(async (item: ShoppingListItem) => {
    if (!isMountedRef.current) return;
    const controller = new AbortController();
    refreshControllersRef.current.add(controller);

    setRefreshingIds((prev) => new Set(prev).add(item.id));
    try {
      const params = new URLSearchParams();
      if (item.barcode) params.set('barcode', item.barcode);
      if (item.title) params.set('q', item.title);
      if (item.brand) params.set('brand', item.brand);
      if (item.packSize) params.set('quantity', item.packSize);
      if (item.stores) params.set('stores', item.stores);
      if (item.directProductUrl) params.set('directProductUrl', item.directProductUrl);

      const res = await fetch(`/api/supermarket-prices?${params.toString()}`, {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<SupermarketComparisonResponse>;
      if (!isMountedRef.current || controller.signal.aborted) return;
      const offers = Array.isArray(data.offers) ? data.offers : [];
      const checkedAt = data.checkedAt || new Date().toISOString();
      const snapshot = extractBestPriceSnapshot(offers, checkedAt, true);
      onUpdateSnapshotRef.current(item.id, snapshot);
    } catch {
      // Keep existing cached price if offline, aborted, or upstream times out
    } finally {
      refreshControllersRef.current.delete(controller);
      if (isMountedRef.current) {
        setRefreshingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    }
  }, []);

  const refreshItemsConcurrently = useCallback(
    async (items: ShoppingListItem[]) => {
      const queue = [...items];
      const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length > 0 && isMountedRef.current) {
          const nextItem = queue.shift();
          if (nextItem) {
            await refreshSingleListItem(nextItem);
          }
        }
      });
      await Promise.all(workers);
    },
    [refreshSingleListItem]
  );

  // Auto-refresh stale (>15 min) Shopping List items when opening Shopping List
  useEffect(() => {
    if (subTab !== 'list' || shoppingList.length === 0) return;

    const now = Date.now();
    const staleItems = shoppingList.filter((item) => {
      if (autoCheckedRef.current.has(item.id)) return false;
      if (!item.lastCheckedAt) return true;
      const checkedMs = new Date(item.lastCheckedAt).getTime();
      return Number.isNaN(checkedMs) || now - checkedMs > STALE_THRESHOLD_MS;
    });

    if (staleItems.length === 0) return;
    for (const item of staleItems) {
      autoCheckedRef.current.add(item.id);
    }

    void refreshItemsConcurrently(staleItems);
  }, [subTab, shoppingList, refreshItemsConcurrently]);

  const handleRefreshAll = async () => {
    if (shoppingList.length === 0 || isRefreshingAll) return;
    setIsRefreshingAll(true);
    try {
      for (const item of shoppingList) {
        autoCheckedRef.current.add(item.id);
      }
      await refreshItemsConcurrently(shoppingList);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshingAll(false);
      }
    }
  };

  const offerCount = useMemo(
    () =>
      shoppingList.filter((item) =>
        Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme)
      ).length,
    [shoppingList]
  );

  const visibleShoppingList = useMemo(() => {
    if (listFilter === 'offers') {
      return shoppingList.filter((item) =>
        Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme)
      );
    }
    return shoppingList;
  }, [shoppingList, listFilter]);

  const basketSummary = useMemo(() => {
    let total = 0;
    let pricedCount = 0;
    for (const item of visibleShoppingList) {
      if (typeof item.bestPrice === 'number' && item.bestPrice > 0) {
        total += item.bestPrice;
        pricedCount++;
      }
    }
    return {
      total: Number(total.toFixed(2)),
      pricedCount,
    };
  }, [visibleShoppingList]);

  const handleToggleSearchCardLike = (item: PriceSearchItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const itemId = buildShoppingListItemId({
      id: item.id,
      barcode: item.barcode,
      directProductUrl: item.directProductUrl,
      brand: item.brand,
      title: item.title,
    });
    const existing = findMatchingListItem(item);
    if (existing) {
      onRemoveShoppingListItem(existing.id);
      return;
    }
    onToggleShoppingListItem({
      id: itemId,
      title: item.title,
      brand: item.brand,
      packSize: item.packSize || '',
      barcode: item.barcode || '',
      stores: item.stores || '',
      imageUrl: item.imageUrl || null,
      source: item.source,
      directProductUrl: item.directProductUrl,
      bestStoreName: item.stores || '',
      bestPrice: item.guidePrice ?? null,
      bestUnitPriceLabel: item.guideUnitLabel || undefined,
      exactCount: item.guidePrice ? 1 : 0,
      lastCheckedAt: item.guidePrice ? new Date().toISOString() : '',
    });
  };

  return (
    <div className="space-y-3.5">
      <section className="bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div>
            <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight">
              Price Check
            </h2>
            <p className="text-xs text-[#646E68]">
              Compare UK supermarket prices &amp; track your Price Watch items.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Price Check views"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#EFEAE1]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'find'}
              onClick={() => {
                setSubTab('find');
                setSelectedProduct(null);
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                subTab === 'find'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              Find Prices
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'list'}
              onClick={() => {
                setSubTab('list');
                setSelectedProduct(null);
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors tabular-nums ${
                subTab === 'list'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              Price Watch ({shoppingList.length})
            </button>
          </div>
        </div>

        {/* Drill-Down Store Comparison View */}
        {selectedProduct ? (
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to {selectedProduct.fromTab === 'list' ? 'Price Watch' : 'Results'}
              </button>
            </div>

            <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-white border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                {selectedProduct.imageUrl ? (
                  <img
                    src={selectedProduct.imageUrl}
                    alt={selectedProduct.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain p-0.5"
                  />
                ) : (
                  <Package className="w-5 h-5 text-[#8C948F]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                  {selectedProduct.title}
                </div>
                <div className="text-[11px] text-[#646E68] mt-0.5 truncate">
                  {[selectedProduct.brand, selectedProduct.packSize, selectedProduct.source]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
            </div>

            {(() => {
              const matchedTrackedItem = findMatchingListItem({
                id: selectedProduct.itemId,
                barcode: selectedProduct.barcode,
                directProductUrl: selectedProduct.directProductUrl,
                brand: selectedProduct.brand,
                title: selectedProduct.title,
              });
              const historyCount = matchedTrackedItem?.priceHistory?.length || 0;
              const hasPriceHistory = Boolean(
                matchedTrackedItem &&
                  (historyCount > 0 ||
                    (typeof matchedTrackedItem.bestPrice === 'number' &&
                      matchedTrackedItem.bestPrice > 0))
              );
              const activeDetailTab = hasPriceHistory ? detailTab : 'prices';

              return (
                <>
                  {hasPriceHistory && matchedTrackedItem && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        role="tablist"
                        aria-label="Product comparison sections"
                        className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#EFEAE1]"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeDetailTab === 'prices'}
                          onClick={() => setDetailTab('prices')}
                          className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                            activeDetailTab === 'prices'
                              ? 'bg-white text-[#1E2421] shadow-xs'
                              : 'text-[#646E68] hover:text-[#1E2421]'
                          }`}
                        >
                          Supermarket Prices
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeDetailTab === 'history'}
                          onClick={() => setDetailTab('history')}
                          className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 tabular-nums ${
                            activeDetailTab === 'history'
                              ? 'bg-white text-[#146C43] shadow-xs'
                              : 'text-[#646E68] hover:text-[#1E2421]'
                          }`}
                        >
                          <TrendingDown className="w-3.5 h-3.5" />
                          Price History
                          {historyCount > 0 ? ` (${historyCount})` : ''}
                        </button>
                      </div>

                      {typeof matchedTrackedItem.lowestPriceSeen === 'number' &&
                        matchedTrackedItem.lowestPriceSeen > 0 && (
                          <span className="text-[11px] font-semibold text-[#146C43] tabular-nums">
                            Lowest seen £{matchedTrackedItem.lowestPriceSeen.toFixed(2)}
                          </span>
                        )}
                    </div>
                  )}

                  {activeDetailTab === 'history' && matchedTrackedItem && (
                    <PriceHistoryCard item={matchedTrackedItem} />
                  )}

                  <div className={activeDetailTab === 'prices' ? 'block' : 'hidden'}>
                    <SupermarketPriceComparator
              barcode={selectedProduct.barcode || undefined}
              productName={selectedProduct.title}
              brand={selectedProduct.brand || undefined}
              quantity={selectedProduct.packSize || undefined}
              stores={selectedProduct.stores || undefined}
              directProductUrl={selectedProduct.directProductUrl}
              isLiked={Boolean(
                findMatchingListItem({
                  id: selectedProduct.itemId,
                  barcode: selectedProduct.barcode,
                  directProductUrl: selectedProduct.directProductUrl,
                  brand: selectedProduct.brand,
                  title: selectedProduct.title,
                })
              )}
              onSnapshotLoaded={(snapshot) => {
                const existing = findMatchingListItem({
                  id: selectedProduct.itemId,
                  barcode: selectedProduct.barcode,
                  directProductUrl: selectedProduct.directProductUrl,
                  brand: selectedProduct.brand,
                  title: selectedProduct.title,
                });
                if (existing) {
                  onUpdateShoppingListSnapshot(existing.id, snapshot);
                }
              }}
              onToggleLike={(snapshot) => {
                const existing = findMatchingListItem({
                  id: selectedProduct.itemId,
                  barcode: selectedProduct.barcode,
                  directProductUrl: selectedProduct.directProductUrl,
                  brand: selectedProduct.brand,
                  title: selectedProduct.title,
                });
                if (existing) {
                  onRemoveShoppingListItem(existing.id);
                  return;
                }
                onToggleShoppingListItem({
                  id: selectedProduct.itemId,
                  title: selectedProduct.title,
                  brand: selectedProduct.brand,
                  packSize: selectedProduct.packSize,
                  barcode: selectedProduct.barcode,
                  stores: selectedProduct.stores,
                  imageUrl: selectedProduct.imageUrl,
                  source: selectedProduct.source,
                  directProductUrl: selectedProduct.directProductUrl,
                  bestStoreName: snapshot.bestStoreName,
                  bestPrice: snapshot.bestPrice,
                  bestUnitPriceLabel: snapshot.bestUnitPriceLabel,
                  bestLoyaltyScheme: snapshot.bestLoyaltyScheme,
                  hasSpecialOffer: snapshot.hasSpecialOffer,
                  offerSummary: snapshot.offerSummary,
                  offerStoreName: snapshot.offerStoreName,
                  offerPrice: snapshot.offerPrice,
                  exactCount: snapshot.exactCount,
                  lastCheckedAt: snapshot.checkedAt,
                });
              }}
                    />
                  </div>
                </>
              );
            })()}
          </div>
        ) : subTab === 'find' ? (
          /* Find Prices Search View */
          <div className="space-y-3.5">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#8C948F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. Heinz Beanz, Lurpak, Sausage Rolls"
                  className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-9 pr-3.5 py-2.5 text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all"
                />
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
              >
                {isSearching ? 'Searching...' : 'Compare'}
              </button>
            </form>

            <div className="space-y-1.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E7771]">
                Quick UK Price Checks
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {PRICE_SUGGESTIONS.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setQuery(term);
                      runPriceSearch(term);
                    }}
                    className="shrink-0 min-h-[36px] px-3 py-1.5 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-semibold text-[#1E2421] transition-colors whitespace-nowrap"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>

            {searchError && (
              <div
                role="alert"
                className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 p-3.5 text-xs font-medium text-[#8A320C]"
              >
                {searchError}
              </div>
            )}

            {isSearching && (
              <div className="space-y-2">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-18 rounded-2xl bg-[#FAF7F2] animate-pulse" />
                ))}
              </div>
            )}

            {!isSearching && hasSearched && results.length === 0 && !searchError && (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-5 text-center text-xs text-[#646E68]">
                No matching UK supermarket products found for &ldquo;{query}&rdquo;. Try a brand or shorter phrase.
              </div>
            )}

            {!isSearching && results.length > 0 && (
              <div className="space-y-2">
                {results.map((item) => {
                  const matchedList = findMatchingListItem(item);
                  const isLiked = Boolean(matchedList);
                  const itemId = buildShoppingListItemId({
                    id: item.id,
                    barcode: item.barcode,
                    directProductUrl: item.directProductUrl,
                    brand: item.brand,
                    title: item.title,
                  });

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-[#FAF7F2] hover:bg-[#EFEAE1]/70 border border-[#EAE4D9] transition-colors flex items-center gap-2 pr-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setDetailTab('prices');
                          setSelectedProduct({
                            itemId,
                            title: item.title,
                            brand: item.brand,
                            packSize: item.packSize || '',
                            barcode: item.barcode || '',
                            stores: item.stores || '',
                            imageUrl: item.imageUrl || null,
                            source: item.source,
                            directProductUrl: item.directProductUrl,
                            fromTab: 'find',
                          });
                        }}
                        className="flex-1 min-w-0 p-3 text-left flex items-center gap-3"
                      >
                        <div className="w-11 h-11 rounded-xl bg-white border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain p-0.5"
                            />
                          ) : (
                            <Package className="w-5 h-5 text-[#8C948F]" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-[#646E68] truncate">
                            {[item.brand, item.packSize, item.source].filter(Boolean).join(' · ')}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          {typeof item.guidePrice === 'number' && item.guidePrice > 0 ? (
                            <>
                              <div className="text-xs font-extrabold text-[#146C43] tabular-nums">
                                from £{item.guidePrice.toFixed(2)}
                              </div>
                              {item.guideUnitLabel && (
                                <div className="text-[10px] text-[#646E68] tabular-nums">
                                  {item.guideUnitLabel}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] font-bold text-[#146C43] inline-flex items-center gap-0.5 whitespace-nowrap">
                              Compare
                              <ChevronRight className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => handleToggleSearchCardLike(item, e)}
                        aria-pressed={isLiked}
                        aria-label={
                          isLiked
                            ? `Remove ${item.title} from Price Watch`
                            : `Add ${item.title} to Price Watch`
                        }
                        className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                          isLiked
                            ? 'text-[#C85A28] bg-[#C85A28]/12'
                            : 'text-[#646E68] hover:text-[#1E2421] hover:bg-white'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#C85A28]' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Shopping List Live Tracker View */
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                  Estimated Cheapest Basket
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-lg font-extrabold text-[#1E2421] tabular-nums">
                    £{basketSummary.total.toFixed(2)}
                  </span>
                  <span className="text-[11px] text-[#646E68] tabular-nums">
                    {basketSummary.pricedCount} of {visibleShoppingList.length} priced
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!isSignedIn && (
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    Sync
                  </button>
                )}
                {shoppingList.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRefreshAll}
                    disabled={isRefreshingAll || refreshingIds.size > 0}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        isRefreshingAll || refreshingIds.size > 0 ? 'animate-spin' : ''
                      }`}
                    />
                    Refresh All
                  </button>
                )}
              </div>
            </div>

            {shoppingList.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Filter Price Watch"
                  className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#EFEAE1]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={listFilter === 'all'}
                    onClick={() => setListFilter('all')}
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors tabular-nums ${
                      listFilter === 'all'
                        ? 'bg-white text-[#1E2421] shadow-xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    All ({shoppingList.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={listFilter === 'offers'}
                    onClick={() => setListFilter('offers')}
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 tabular-nums ${
                      listFilter === 'offers'
                        ? 'bg-white text-[#B04819] shadow-xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    <Tag className="w-3 h-3" />
                    On Offer ({offerCount})
                  </button>
                </div>
              </div>
            )}

            {shoppingList.length === 0 ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-6 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-2xl bg-white border border-[#EAE4D9] text-[#146C43] flex items-center justify-center mx-auto">
                  <ShoppingBasket className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-extrabold text-[#1E2421]">
                  Your Price Watch is empty
                </h3>
                <p className="text-xs text-[#646E68] max-w-xs mx-auto">
                  Tap the heart icon on any scanned product, history item, or Price Check result to watch its cheapest supermarket price and offers here.
                </p>
                <button
                  type="button"
                  onClick={() => setSubTab('find')}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold transition-colors"
                >
                  Find Products to Track
                </button>
              </div>
            ) : visibleShoppingList.length === 0 ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-6 text-center space-y-2.5">
                <p className="text-xs font-semibold text-[#646E68]">
                  None of your tracked items currently have a flagged loyalty or promotional offer.
                </p>
                <button
                  type="button"
                  onClick={() => setListFilter('all')}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#1E2421] hover:bg-[#EFEAE1]"
                >
                  Show All Items ({shoppingList.length})
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {visibleShoppingList.map((item) => {
                  const isRefreshing = refreshingIds.has(item.id);
                  const hasOffer = Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme);
                  const offerLine = item.offerSummary || item.bestLoyaltyScheme || '';
                  const isAtLowest =
                    typeof item.bestPrice === 'number' &&
                    item.bestPrice > 0 &&
                    typeof item.lowestPriceSeen === 'number' &&
                    item.lowestPriceSeen > 0 &&
                    item.bestPrice <= item.lowestPriceSeen;

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-[#FAF7F2] hover:bg-[#EFEAE1]/70 border border-[#EAE4D9] transition-colors flex items-center gap-3 pr-3"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setDetailTab('prices');
                          setSelectedProduct({
                            itemId: item.id,
                            title: item.title,
                            brand: item.brand,
                            packSize: item.packSize,
                            barcode: item.barcode,
                            stores: item.stores,
                            imageUrl: item.imageUrl,
                            source: item.source,
                            directProductUrl: item.directProductUrl,
                            fromTab: 'list',
                          });
                        }}
                        className="flex-1 min-w-0 py-3 pl-3 pr-1 text-left flex items-center gap-3"
                      >
                        <div className="w-11 h-11 rounded-xl bg-white border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain p-0.5"
                            />
                          ) : (
                            <Package className="w-5 h-5 text-[#8C948F]" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-[#646E68] truncate">
                            {[item.brand, item.packSize, formatRelativeTime(item.lastCheckedAt)]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                          {hasOffer && offerLine && (
                            <div className="flex items-center gap-1 text-[11px] font-bold text-[#B04819] truncate">
                              <Tag className="w-3 h-3 shrink-0" />
                              <span className="truncate">Special Offer · {offerLine}</span>
                            </div>
                          )}
                          {typeof item.lowestPriceSeen === 'number' && item.lowestPriceSeen > 0 && (
                            <div className="text-[10px] font-semibold text-[#146C43] tabular-nums truncate">
                              {isAtLowest
                                ? `Lowest recorded price (£${item.lowestPriceSeen.toFixed(2)})`
                                : `Lowest seen £${item.lowestPriceSeen.toFixed(2)}${
                                    item.lowestPriceStore ? ` (${item.lowestPriceStore})` : ''
                                  }`}
                              {Array.isArray(item.priceHistory) && item.priceHistory.length > 1
                                ? ` · ${item.priceHistory.length} checks`
                                : ''}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          {isRefreshing ? (
                            <span className="text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1">
                              <RefreshCw className="w-3 h-3 animate-spin" />
                              Updating
                            </span>
                          ) : typeof item.bestPrice === 'number' && item.bestPrice > 0 ? (
                            <>
                              <div className="text-sm font-extrabold text-[#1E2421] tabular-nums">
                                £{item.bestPrice.toFixed(2)}
                              </div>
                              <div className="text-[11px] font-bold text-[#146C43] truncate max-w-[95px]">
                                {item.bestStoreName || 'Best price'}
                              </div>
                              {item.bestUnitPriceLabel && (
                                <div className="text-[10px] text-[#646E68] tabular-nums">
                                  {item.bestUnitPriceLabel}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="text-[11px] font-bold text-[#146C43]">
                              {item.bestStoreName ? `${item.bestStoreName} · Stocked` : 'Check stores'}
                            </div>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemoveShoppingListItem(item.id)}
                        aria-label={`Remove ${item.title} from Price Watch`}
                        className="min-h-[44px] min-w-[44px] rounded-xl text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center transition-colors shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
