import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  Heart,
  History,
  ListChecks,
  Minus,
  Package,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Sparkles,
  Tag,
  Trash2,
  TrendingDown,
  X,
} from 'lucide-react';
import { analyzeProduct, formatTriggerDisplayNames } from '../lib/allergenEngine';
import { fetchApiJson } from '../lib/apiClient';
import { fetchSupermarketPricesCached } from '../lib/clientPriceCache';
import { getOfflineProductsByBarcodes, searchOfflineProducts } from '../lib/offlineProductCache';
import { scrollPageToTop, scrollToElementTop } from '../lib/scrollUtils';
import { fetchRestockItemPrices, formatPriceGBP } from '../lib/restockPrices';
import {
  buildRestockItemId,
  buildShoppingListItemId,
  type FrequentShopItem,
  loadFrequentShopItems,
  loadShopSupermarkets,
  MAIN_UK_SUPERMARKETS,
  normalizeFrequentShopKey,
  saveFrequentShopItems,
  saveShopSupermarkets,
} from '../lib/storage';
import type {
  FamilyInvite,
  FamilyListItem,
  FamilyMember,
  FamilyMemberColorKey,
  JoinedFamilyListRef,
  PantryMark,
  PriceSearchItem,
  ProductData,
  RecipeChecklistItem,
  RestockItem,
  ScanHistoryItem,
  ScanVerdict,
  ShoppingListItem,
  UserProfile,
} from '../types/allergen';
import { BuyAgainScannerModal } from './BuyAgainScannerModal';
import { PriceHistoryCard } from './PriceHistoryCard';
import { ShoppingListPanel } from './ShoppingListPanel';
import {
  extractBestPriceSnapshot,
  type PriceSnapshotSummary,
  SupermarketPriceComparator,
} from './SupermarketPriceComparator';

interface ShopSearchCandidate {
  id: string;
  title: string;
  brand: string;
  packSize?: string;
  barcode?: string;
  stores?: string;
  imageUrl?: string | null;
  guidePrice?: number | null;
  guideUnitLabel?: string | null;
  source: string;
  directProductUrl?: string;
}

interface SelectedProductDetail {
  itemId: string;
  title: string;
  brand: string;
  packSize: string;
  barcode: string;
  stores: string;
  imageUrl: string | null;
  source: string;
  directProductUrl?: string;
  fromTab: 'shopping_list' | 'watch' | 'search';
}

const RESTOCK_STALE_MS = 30 * 60 * 1000;
const WATCH_STALE_MS = 15 * 60 * 1000;

interface ShopViewProps {
  restockList: RestockItem[];
  history: ScanHistoryItem[];
  pantryMarks: Record<string, PantryMark>;
  shoppingList: ShoppingListItem[];
  checklist: RecipeChecklistItem[];
  onChangeChecklist: React.Dispatch<React.SetStateAction<RecipeChecklistItem[]>>;
  activeProfile: UserProfile;
  isSignedIn: boolean;
  currentUid: string | null;
  defaultDisplayName: string;
  onSignIn: () => void;
  joinedFamilyLists: JoinedFamilyListRef[];
  activeFamilyListId: string | null;
  onSelectFamilyListId: (listId: string | null) => void;
  familyItems: FamilyListItem[];
  familyMembers: FamilyMember[];
  familyInvites: FamilyInvite[];
  onCreateFamilyList: (params: {
    title: string;
    displayName: string;
    colorKey: FamilyMemberColorKey;
    importPersonal: boolean;
  }) => Promise<void>;
  onUpdateFamilyListTitle: (listId: string, title: string) => Promise<void>;
  onCreateFamilyInvite: (params: {
    listId: string;
    listTitle: string;
    suggestedName?: string;
    suggestedColor?: FamilyMemberColorKey;
  }) => Promise<FamilyInvite | null>;
  onDeleteFamilyInvite: (listId: string, inviteCode: string) => Promise<void>;
  onUpdateMyFamilyProfile: (params: {
    listId: string;
    displayName: string;
    colorKey: FamilyMemberColorKey;
  }) => Promise<void>;
  onRemoveFamilyMember: (listId: string, memberUid: string) => Promise<void>;
  onLeaveFamilyList: (listId: string) => Promise<void>;
  onDeleteFamilyList: (listId: string) => Promise<void>;
  onUpsertFamilyItem: (listId: string, item: FamilyListItem) => Promise<void>;
  onDeleteFamilyItem: (listId: string, itemId: string) => Promise<void>;
  onImportPersonalToFamily: (
    listRef: JoinedFamilyListRef,
    mode?: 'copy' | 'move'
  ) => Promise<number>;
  onExportFamilyToPersonal: (
    listRef: JoinedFamilyListRef,
    items: FamilyListItem[],
    mode: 'copy' | 'move'
  ) => Promise<number>;
  onAddOrMergeRestockItem: (draft: Partial<RestockItem> & { name: string }) => RestockItem;
  onUpdateRestockItem: (itemId: string, patch: Partial<RestockItem>) => void;
  onRemoveRestockItem: (itemId: string) => void;
  onClearBoughtRestock: () => void;
  onClearAllRestock: () => void;
  onToggleShoppingListItem: (item: Omit<ShoppingListItem, 'createdAt'>) => void;
  onRemoveShoppingListItem: (itemId: string) => void;
  onUpdateShoppingListSnapshot: (itemId: string, snapshot: PriceSnapshotSummary) => void;
  externalSearchRequest?: { term: string; nonce: number } | null;
  requestedSection?: { section: 'buy_again' | 'shopping_list' | 'watch'; nonce: number } | null;
  onGoToHistory: () => void;
}

function formatRelativeTime(iso?: string, emptyLabel = ''): string {
  if (!iso) return emptyLabel;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return emptyLabel;
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return 'Just checked';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function resolveShopTab(
  section?: 'buy_again' | 'shopping_list' | 'watch' | null
): 'shopping_list' | 'watch' {
  return section === 'watch' ? 'watch' : 'shopping_list';
}

export const ShopView: React.FC<ShopViewProps> = ({
  restockList,
  history,
  pantryMarks,
  shoppingList,
  checklist,
  onChangeChecklist,
  activeProfile,
  isSignedIn,
  currentUid,
  defaultDisplayName,
  onSignIn,
  joinedFamilyLists,
  activeFamilyListId,
  onSelectFamilyListId,
  familyItems,
  familyMembers,
  familyInvites,
  onCreateFamilyList,
  onUpdateFamilyListTitle,
  onCreateFamilyInvite,
  onDeleteFamilyInvite,
  onUpdateMyFamilyProfile,
  onRemoveFamilyMember,
  onLeaveFamilyList,
  onDeleteFamilyList,
  onUpsertFamilyItem,
  onDeleteFamilyItem,
  onImportPersonalToFamily,
  onExportFamilyToPersonal,
  onAddOrMergeRestockItem,
  onUpdateRestockItem,
  onRemoveRestockItem,
  onClearBoughtRestock,
  onClearAllRestock,
  onToggleShoppingListItem,
  onRemoveShoppingListItem,
  onUpdateShoppingListSnapshot,
  externalSearchRequest,
  requestedSection,
}) => {
  const [activeSection, setActiveSection] = useState<'shopping_list' | 'watch'>(() =>
    resolveShopTab(requestedSection?.section)
  );
  const [watchFilter, setWatchFilter] = useState<'all' | 'offers'>('all');

  // Unified search & quick-add state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ShopSearchCandidate[]>([]);
  const [isSearchingProducts, setIsSearchingProducts] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearchedProducts, setHasSearchedProducts] = useState(false);
  const [addQuantity, setAddQuantity] = useState(1);
  const [newItemNote, setNewItemNote] = useState('');
  const [showAddNote, setShowAddNote] = useState(false);

  // Unified UK Supermarket filter across all Shop tabs
  const [selectedSupermarkets, setSelectedSupermarkets] = useState<string[]>(() =>
    loadShopSupermarkets()
  );
  const [showQuickPicker, setShowQuickPicker] = useState(false);
  const [pickerFilter, setPickerFilter] = useState('');
  const [isRefreshingRestock, setIsRefreshingRestock] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [cachedProductsByBarcode, setCachedProductsByBarcode] = useState<
    Record<string, ProductData>
  >({});

  // Frequent Staples (Top 5) tracked from Shopping List adds & tick-offs
  const [frequentItems, setFrequentItems] = useState<FrequentShopItem[]>(() =>
    loadFrequentShopItems()
  );

  // Price Watch & drill-down comparison state
  const [selectedProduct, setSelectedProduct] = useState<SelectedProductDetail | null>(null);
  const [detailTab, setDetailTab] = useState<'prices' | 'history'>('prices');
  const [refreshingWatchIds, setRefreshingWatchIds] = useState<Set<string>>(new Set());
  const [isRefreshingWatchAll, setIsRefreshingWatchAll] = useState(false);

  const isMountedRef = useRef(true);
  const fetchingRestockIdsRef = useRef<Set<string>>(new Set());
  const abortControllersRef = useRef<Set<AbortController>>(new Set());
  const productSearchAbortRef = useRef<AbortController | null>(null);
  const autoCheckedWatchRef = useRef<Set<string>>(new Set());
  const lastExternalNonceRef = useRef<number | null>(null);
  const lastRequestedSectionNonceRef = useRef<number | null>(requestedSection?.nonce ?? null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const topHubRef = useRef<HTMLElement | null>(null);
  const detailPanelRef = useRef<HTMLDivElement | null>(null);
  const restockListRef = useRef(restockList);
  restockListRef.current = restockList;
  const onUpdateWatchSnapshotRef = useRef(onUpdateShoppingListSnapshot);
  onUpdateWatchSnapshotRef.current = onUpdateShoppingListSnapshot;
  const isInitialSectionRef = useRef(true);
  const prevTrackedStatesRef = useRef<Map<string, boolean> | null>(null);

  const activeFamilyList = useMemo(
    () =>
      isSignedIn && activeFamilyListId
        ? joinedFamilyLists.find((l) => l.listId === activeFamilyListId) || null
        : null,
    [isSignedIn, activeFamilyListId, joinedFamilyLists]
  );
  const isFamilyMode = Boolean(activeFamilyList && isSignedIn && currentUid);

  useLayoutEffect(() => {
    if (isInitialSectionRef.current) {
      isInitialSectionRef.current = false;
      return;
    }
    scrollPageToTop();
  }, [activeSection]);

  useEffect(() => {
    if (!showQuickPicker) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowQuickPicker(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showQuickPicker]);

  useEffect(() => {
    if (!requestedSection) return;
    if (lastRequestedSectionNonceRef.current === requestedSection.nonce) return;
    lastRequestedSectionNonceRef.current = requestedSection.nonce;
    setSelectedProduct(null);
    setActiveSection(resolveShopTab(requestedSection.section));
    window.setTimeout(() => {
      if (typeof window !== 'undefined' && window.innerWidth < 768 && detailPanelRef.current) {
        scrollToElementTop(detailPanelRef.current);
      } else {
        scrollPageToTop();
      }
    }, 50);
  }, [requestedSection]);

  useEffect(() => {
    if (!requestedSection || typeof window === 'undefined') return;
    if (window.innerWidth < 768 && detailPanelRef.current) {
      const timer = window.setTimeout(() => {
        scrollToElementTop(detailPanelRef.current);
      }, 60);
      return () => window.clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      productSearchAbortRef.current?.abort();
      productSearchAbortRef.current = null;
      for (const controller of abortControllersRef.current) {
        controller.abort();
      }
      abortControllersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    saveShopSupermarkets(selectedSupermarkets);
  }, [selectedSupermarkets]);

  useEffect(() => {
    const activeIds = new Set(shoppingList.map((item) => item.id));
    for (const seenId of autoCheckedWatchRef.current) {
      if (!activeIds.has(seenId)) {
        autoCheckedWatchRef.current.delete(seenId);
      }
    }
  }, [shoppingList]);

  // Persist Frequent Items updates
  useEffect(() => {
    saveFrequentShopItems(frequentItems);
  }, [frequentItems]);

  const bumpFrequentItem = useCallback(
    (
      draft: {
        name: string;
        brand?: string;
        packSize?: string;
        barcode?: string;
        imageUrl?: string | null;
        directProductUrl?: string;
      },
      event: 'add' | 'bought'
    ) => {
      const key = normalizeFrequentShopKey(draft.name);
      if (!key || key.length < 2) return;
      const nowIso = new Date().toISOString();
      setFrequentItems((prev) => {
        const existingIdx = prev.findIndex((item) => item.key === key);
        if (existingIdx !== -1) {
          const cur = prev[existingIdx];
          const updated: FrequentShopItem = {
            ...cur,
            brand: draft.brand || cur.brand,
            packSize: draft.packSize || cur.packSize,
            barcode: draft.barcode || cur.barcode,
            imageUrl: draft.imageUrl || cur.imageUrl,
            directProductUrl: draft.directProductUrl || cur.directProductUrl,
            addCount: cur.addCount + (event === 'add' ? 1 : 0),
            boughtCount: cur.boughtCount + (event === 'bought' ? 1 : 0),
            lastUsedAt: nowIso,
          };
          return [...prev.slice(0, existingIdx), updated, ...prev.slice(existingIdx + 1)];
        }
        return [
          ...prev,
          {
            key,
            name: draft.name.trim(),
            brand: draft.brand || '',
            packSize: draft.packSize || '',
            barcode: draft.barcode || '',
            imageUrl: draft.imageUrl || null,
            directProductUrl: draft.directProductUrl,
            addCount: 1,
            boughtCount: event === 'bought' ? 1 : 0,
            lastUsedAt: nowIso,
          },
        ];
      });
    },
    []
  );

  // Track Shopping List item additions & tick-offs automatically for Top 5 Frequent Staples
  useEffect(() => {
    const currentSnapshot = new Map<
      string,
      {
        checked: boolean;
        name: string;
        brand?: string;
        packSize?: string;
        barcode?: string;
        imageUrl?: string | null;
        directProductUrl?: string;
      }
    >();

    for (const r of restockList) {
      currentSnapshot.set(`r:${r.id}`, {
        checked: Boolean(r.bought),
        name: r.name,
        brand: r.brand,
        packSize: r.packSize,
        barcode: r.barcode,
        imageUrl: r.imageUrl,
        directProductUrl: r.directProductUrl,
      });
    }
    for (const c of checklist) {
      currentSnapshot.set(`c:${c.id}`, {
        checked: Boolean(c.checked),
        name: c.name,
      });
    }
    for (const f of familyItems) {
      currentSnapshot.set(`f:${f.listId}:${f.itemId}`, {
        checked: Boolean(f.checked),
        name: f.name,
        packSize: f.matchedPackSize || f.amount || '',
      });
    }

    if (prevTrackedStatesRef.current === null) {
      const nextStates = new Map<string, boolean>();
      for (const [id, info] of currentSnapshot.entries()) {
        nextStates.set(id, info.checked);
      }
      prevTrackedStatesRef.current = nextStates;

      // Bootstrap initial Frequent Items once if none have been recorded yet
      setFrequentItems((prev) => {
        if (prev.length > 0 || currentSnapshot.size === 0) return prev;
        const seeded = new Map<string, FrequentShopItem>();
        const nowIso = new Date().toISOString();
        for (const info of currentSnapshot.values()) {
          const key = normalizeFrequentShopKey(info.name);
          if (!key || key.length < 2) continue;
          const existing = seeded.get(key);
          if (existing) {
            existing.addCount += 1;
            if (info.checked) existing.boughtCount += 1;
          } else {
            seeded.set(key, {
              key,
              name: info.name.trim(),
              brand: info.brand || '',
              packSize: info.packSize || '',
              barcode: info.barcode || '',
              imageUrl: info.imageUrl || null,
              directProductUrl: info.directProductUrl,
              addCount: 1,
              boughtCount: info.checked ? 1 : 0,
              lastUsedAt: nowIso,
            });
          }
        }
        return Array.from(seeded.values());
      });
      return;
    }

    const prevStates = prevTrackedStatesRef.current;
    const transitions: Array<{
      info: {
        checked: boolean;
        name: string;
        brand?: string;
        packSize?: string;
        barcode?: string;
        imageUrl?: string | null;
        directProductUrl?: string;
      };
      event: 'add' | 'bought';
    }> = [];

    for (const [id, info] of currentSnapshot.entries()) {
      const prevChecked = prevStates.get(id);
      if (prevChecked === undefined) {
        transitions.push({ info, event: info.checked ? 'bought' : 'add' });
      } else if (!prevChecked && info.checked) {
        transitions.push({ info, event: 'bought' });
      }
    }

    const nextStates = new Map<string, boolean>();
    for (const [id, info] of currentSnapshot.entries()) {
      nextStates.set(id, info.checked);
    }
    prevTrackedStatesRef.current = nextStates;

    if (transitions.length > 0) {
      for (const tr of transitions) {
        bumpFrequentItem(tr.info, tr.event);
      }
    }
  }, [restockList, checklist, familyItems, bumpFrequentItem]);

  const topFrequentItems = useMemo(() => {
    return [...frequentItems]
      .sort((a, b) => {
        const scoreDiff = b.boughtCount * 2 + b.addCount - (a.boughtCount * 2 + a.addCount);
        if (scoreDiff !== 0) return scoreDiff;
        return b.lastUsedAt.localeCompare(a.lastUsedAt);
      })
      .slice(0, 5);
  }, [frequentItems]);

  // Batch-load cached barcode product metadata for live profile safety badges
  const restockBarcodeKey = useMemo(
    () =>
      Array.from(new Set(restockList.map((i) => i.barcode).filter(Boolean)))
        .sort()
        .join(','),
    [restockList]
  );

  useEffect(() => {
    if (!restockBarcodeKey) return;
    let cancelled = false;
    const barcodes = restockBarcodeKey.split(',');
    void getOfflineProductsByBarcodes(barcodes).then((loaded) => {
      if (cancelled || Object.keys(loaded).length === 0) return;
      setCachedProductsByBarcode((prev) => ({ ...loaded, ...prev }));
    });
    return () => {
      cancelled = true;
    };
  }, [restockBarcodeKey]);

  const safetyByBarcode = useMemo(() => {
    const map = new Map<string, { verdict: ScanVerdict; triggerNames: string[] }>();
    if (!restockBarcodeKey) return map;

    const historyProducts = new Map<string, ProductData>();
    for (const h of history) {
      if (h.barcode && h.product) {
        historyProducts.set(h.barcode, h.product);
      }
    }

    for (const barcode of restockBarcodeKey.split(',')) {
      const product = cachedProductsByBarcode[barcode] || historyProducts.get(barcode);
      if (!product) continue;
      const analysis = analyzeProduct(product, activeProfile);
      map.set(barcode, {
        verdict: analysis.verdict,
        triggerNames: formatTriggerDisplayNames(analysis.matches),
      });
    }
    return map;
  }, [restockBarcodeKey, cachedProductsByBarcode, history, activeProfile]);

  const selectedSupermarketSet = useMemo(
    () => new Set(selectedSupermarkets),
    [selectedSupermarkets]
  );

  const activeItems = useMemo(
    () =>
      restockList
        .filter((item) => !item.bought)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [restockList]
  );

  const findMatchingWatchItem = useCallback(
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

  const findMatchingActiveRestockItem = useCallback(
    (candidate: {
      barcode?: string;
      directProductUrl?: string;
      brand?: string;
      name: string;
    }): RestockItem | undefined => {
      const candidateId = buildRestockItemId({
        barcode: candidate.barcode,
        directProductUrl: candidate.directProductUrl,
        brand: candidate.brand,
        name: candidate.name,
      });
      const normName = normalizeFrequentShopKey(candidate.name);
      return activeItems.find(
        (r) =>
          r.id === candidateId ||
          (candidate.barcode && r.barcode === candidate.barcode) ||
          (candidate.directProductUrl && r.directProductUrl === candidate.directProductUrl) ||
          normalizeFrequentShopKey(r.name) === normName
      );
    },
    [activeItems]
  );

  const findMatchingActiveChecklistItem = useCallback(
    (name: string): RecipeChecklistItem | undefined => {
      const normName = normalizeFrequentShopKey(name);
      return checklist.find(
        (c) => !c.checked && normalizeFrequentShopKey(c.name) === normName
      );
    },
    [checklist]
  );

  const findMatchingActiveFamilyItem = useCallback(
    (name: string): FamilyListItem | undefined => {
      if (!isFamilyMode) return undefined;
      const normName = normalizeFrequentShopKey(name);
      return familyItems.find(
        (f) => !f.checked && normalizeFrequentShopKey(f.name) === normName
      );
    },
    [isFamilyMode, familyItems]
  );

  const isOnActiveShoppingList = useCallback(
    (candidate: {
      name: string;
      barcode?: string;
      directProductUrl?: string;
      brand?: string;
    }): boolean => {
      if (isFamilyMode) {
        return Boolean(findMatchingActiveFamilyItem(candidate.name));
      }
      return Boolean(
        findMatchingActiveRestockItem(candidate) ||
          findMatchingActiveChecklistItem(candidate.name)
      );
    },
    [
      isFamilyMode,
      findMatchingActiveFamilyItem,
      findMatchingActiveRestockItem,
      findMatchingActiveChecklistItem,
    ]
  );

  const fetchPriceForRestockItem = useCallback(
    async (target: RestockItem) => {
      if (fetchingRestockIdsRef.current.has(target.id) || !isMountedRef.current) return;
      fetchingRestockIdsRef.current.add(target.id);
      const controller = new AbortController();
      abortControllersRef.current.add(controller);

      onUpdateRestockItem(target.id, { priceStatus: 'loading' });

      try {
        const result = await fetchRestockItemPrices(target, controller.signal);
        if (!isMountedRef.current || controller.signal.aborted) return;

        if (!result || (result.storeQuotes.length === 0 && !result.bestPrice)) {
          const hasCachedQuotes = Array.isArray(target.storeQuotes) && target.storeQuotes.length > 0;
          onUpdateRestockItem(target.id, {
            priceStatus:
              hasCachedQuotes || (target.bestPrice && target.bestPrice > 0)
                ? 'loaded'
                : 'unavailable',
            priceCheckedAt: new Date().toISOString(),
          });
          return;
        }

        onUpdateRestockItem(target.id, {
          storeQuotes: result.storeQuotes,
          bestStoreName: result.bestStoreName,
          bestPrice: result.bestPrice,
          bestUnitPriceLabel: result.bestUnitPriceLabel,
          loyaltyScheme: result.loyaltyScheme,
          loyaltyPrice: result.loyaltyPrice,
          matchedProductTitle: result.matchedProductTitle || target.matchedProductTitle,
          packSize: target.packSize || result.packSize || '',
          priceCheckedAt: result.priceCheckedAt,
          priceStatus:
            result.storeQuotes.length > 0 || (result.bestPrice !== null && result.bestPrice > 0)
              ? 'loaded'
              : 'unavailable',
        });
      } catch {
        if (!isMountedRef.current || controller.signal.aborted) return;
        const hasCached =
          (Array.isArray(target.storeQuotes) && target.storeQuotes.length > 0) ||
          (typeof target.bestPrice === 'number' && target.bestPrice > 0);
        onUpdateRestockItem(target.id, {
          priceStatus: hasCached ? 'loaded' : 'unavailable',
        });
      } finally {
        abortControllersRef.current.delete(controller);
        fetchingRestockIdsRef.current.delete(target.id);
      }
    },
    [onUpdateRestockItem]
  );

  const runRestockPriceBatch = useCallback(
    async (targets: RestockItem[]) => {
      if (targets.length === 0) return;
      setIsRefreshingRestock(true);
      try {
        const queue = [...targets];
        const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
          while (queue.length > 0 && isMountedRef.current) {
            const next = queue.shift();
            if (next) {
              await fetchPriceForRestockItem(next);
            }
          }
        });
        await Promise.all(workers);
      } finally {
        if (isMountedRef.current) {
          setIsRefreshingRestock(false);
        }
      }
    },
    [fetchPriceForRestockItem]
  );

  // Auto-check unbought restock items with idle status or stale (>30m) without quotes
  const pendingRestockLookupIdsKey = useMemo(() => {
    const now = Date.now();
    return activeItems
      .filter((item) => {
        if (item.priceStatus === 'loading' || fetchingRestockIdsRef.current.has(item.id)) {
          return false;
        }
        if (!item.priceStatus || item.priceStatus === 'idle') return true;
        if (!item.storeQuotes || item.storeQuotes.length === 0) {
          if (!item.priceCheckedAt) return true;
          const checkedMs = new Date(item.priceCheckedAt).getTime();
          return Number.isNaN(checkedMs) || now - checkedMs > RESTOCK_STALE_MS;
        }
        return false;
      })
      .map((item) => item.id)
      .join(',');
  }, [activeItems]);

  useEffect(() => {
    if (!pendingRestockLookupIdsKey) return;
    const ids = new Set(pendingRestockLookupIdsKey.split(','));
    const targets = restockListRef.current.filter(
      (item) => !item.bought && ids.has(item.id) && !fetchingRestockIdsRef.current.has(item.id)
    );
    if (targets.length > 0) {
      void runRestockPriceBatch(targets);
    }
  }, [pendingRestockLookupIdsKey, runRestockPriceBatch]);

  const refreshSingleWatchItem = useCallback(async (item: ShoppingListItem) => {
    if (!isMountedRef.current) return;
    const controller = new AbortController();
    abortControllersRef.current.add(controller);

    setRefreshingWatchIds((prev) => new Set(prev).add(item.id));
    try {
      const data = await fetchSupermarketPricesCached(
        {
          barcode: item.barcode,
          productName: item.title,
          brand: item.brand,
          quantity: item.packSize,
          stores: item.stores,
          directProductUrl: item.directProductUrl,
        },
        { signal: controller.signal, forceRefresh: true }
      );
      if (!isMountedRef.current || controller.signal.aborted) return;
      const offers = Array.isArray(data.offers) ? data.offers : [];
      const checkedAt = data.checkedAt || new Date().toISOString();
      const snapshot = extractBestPriceSnapshot(offers, checkedAt, true);
      onUpdateWatchSnapshotRef.current(item.id, snapshot);
    } catch {
      // Keep existing cached price if offline, aborted, or upstream times out
    } finally {
      abortControllersRef.current.delete(controller);
      if (isMountedRef.current) {
        setRefreshingWatchIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    }
  }, []);

  const refreshWatchItemsConcurrently = useCallback(
    async (items: ShoppingListItem[]) => {
      const queue = [...items];
      const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length > 0 && isMountedRef.current) {
          const nextItem = queue.shift();
          if (nextItem) {
            await refreshSingleWatchItem(nextItem);
          }
        }
      });
      await Promise.all(workers);
    },
    [refreshSingleWatchItem]
  );

  // Auto-refresh stale (>15 min) Price Watch items when viewing Price Watch
  useEffect(() => {
    if (activeSection !== 'watch' || shoppingList.length === 0) return;

    const now = Date.now();
    const staleItems = shoppingList.filter((item) => {
      if (autoCheckedWatchRef.current.has(item.id)) return false;
      if (!item.lastCheckedAt) return true;
      const checkedMs = new Date(item.lastCheckedAt).getTime();
      return Number.isNaN(checkedMs) || now - checkedMs > WATCH_STALE_MS;
    });

    if (staleItems.length === 0) return;
    for (const item of staleItems) {
      autoCheckedWatchRef.current.add(item.id);
    }

    void refreshWatchItemsConcurrently(staleItems);
  }, [activeSection, shoppingList, refreshWatchItemsConcurrently]);

  const handleRefreshAllWatch = async () => {
    if (shoppingList.length === 0 || isRefreshingWatchAll) return;
    setIsRefreshingWatchAll(true);
    try {
      for (const item of shoppingList) {
        autoCheckedWatchRef.current.add(item.id);
      }
      await refreshWatchItemsConcurrently(shoppingList);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshingWatchAll(false);
      }
    }
  };

  const clearProductSearch = () => {
    productSearchAbortRef.current?.abort();
    productSearchAbortRef.current = null;
    setSearchQuery('');
    setSearchedQuery('');
    setSearchResults([]);
    setSearchError(null);
    setHasSearchedProducts(false);
    setIsSearchingProducts(false);
  };

  const addItemToActiveShoppingList = useCallback(
    async (draft: {
      id?: string;
      name: string;
      brand?: string;
      packSize?: string;
      barcode?: string;
      imageUrl?: string | null;
      directProductUrl?: string;
      bestStoreName?: string;
      bestPrice?: number | null;
      bestUnitPriceLabel?: string;
      loyaltyScheme?: string;
      loyaltyPrice?: number | null;
      priceCheckedAt?: string;
      note?: string;
      sourceLabel?: string;
      quantityCount?: number;
    }) => {
      const cleanName = draft.name.trim();
      if (!cleanName) return;
      const cleanNote = (draft.note ?? newItemNote).trim();
      const qty = Math.min(99, Math.max(1, Math.round(draft.quantityCount ?? addQuantity ?? 1)));

      if (isFamilyMode && activeFamilyList && currentUid) {
        const nowIso = new Date().toISOString();
        const itemId = `fi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const createdFamily: FamilyListItem = {
          listId: activeFamilyList.listId,
          itemId,
          ownerUid: activeFamilyList.ownerUid,
          addedByUid: currentUid,
          addedByName: activeFamilyList.displayName,
          addedByColor: activeFamilyList.colorKey,
          name: cleanName.slice(0, 200),
          amount: (draft.packSize || '').slice(0, 60),
          quantityCount: qty,
          note: cleanNote.slice(0, 200),
          recipeTitle: (
            draft.sourceLabel ||
            (draft.brand ? `${draft.brand} · UK Shop` : 'Shopping List')
          ).slice(0, 120),
          checked: false,
          checkedByName: '',
          matchedProductTitle: draft.brand ? `${draft.brand} ${cleanName}`.slice(0, 200) : '',
          matchedPackSize: (draft.packSize || '').slice(0, 60),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await onUpsertFamilyItem(activeFamilyList.listId, createdFamily);
        return;
      }

      const created = onAddOrMergeRestockItem({
        id: draft.id,
        name: cleanName,
        brand: draft.brand || '',
        packSize: draft.packSize || '',
        barcode: draft.barcode || '',
        imageUrl: draft.imageUrl ?? null,
        directProductUrl: draft.directProductUrl,
        bestStoreName: draft.bestStoreName || '',
        bestPrice: draft.bestPrice ?? null,
        bestUnitPriceLabel: draft.bestUnitPriceLabel,
        loyaltyScheme: draft.loyaltyScheme,
        loyaltyPrice: draft.loyaltyPrice ?? null,
        priceCheckedAt: draft.priceCheckedAt || '',
        note: cleanNote,
        bought: false,
        quantityCount: qty,
      });
      void fetchPriceForRestockItem(created);
    },
    [
      activeFamilyList,
      addQuantity,
      currentUid,
      fetchPriceForRestockItem,
      isFamilyMode,
      newItemNote,
      onAddOrMergeRestockItem,
      onUpsertFamilyItem,
    ]
  );

  const addFamilyScannedItem = useCallback(
    async (draft: {
      name: string;
      brand?: string;
      packSize?: string;
      barcode?: string;
      note?: string;
    }): Promise<FamilyListItem | null> => {
      if (!isFamilyMode || !activeFamilyList || !currentUid) return null;
      const nowIso = new Date().toISOString();
      const itemId = `fi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const item: FamilyListItem = {
        listId: activeFamilyList.listId,
        itemId,
        ownerUid: activeFamilyList.ownerUid,
        addedByUid: currentUid,
        addedByName: activeFamilyList.displayName,
        addedByColor: activeFamilyList.colorKey,
        name: draft.name.trim().slice(0, 200),
        amount: (draft.packSize || '').slice(0, 60),
        note: (draft.note || '').slice(0, 200),
        recipeTitle: draft.brand ? `${draft.brand} · Barcode scan` : 'Barcode scan',
        checked: false,
        checkedByName: '',
        matchedProductTitle: draft.brand ? `${draft.brand} ${draft.name}`.slice(0, 200) : '',
        matchedPackSize: (draft.packSize || '').slice(0, 60),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await onUpsertFamilyItem(activeFamilyList.listId, item);
      return item;
    },
    [activeFamilyList, currentUid, isFamilyMode, onUpsertFamilyItem]
  );

  const addTypedCustomItems = async (rawInput: string) => {
    const cleanWhole = rawInput.trim();
    if (!cleanWhole) return;

    if (activeSection === 'watch') {
      const watchId = buildShoppingListItemId({ title: cleanWhole });
      const existing = findMatchingWatchItem({ id: watchId, title: cleanWhole });
      if (!existing) {
        const newItem: Omit<ShoppingListItem, 'createdAt'> = {
          id: watchId,
          title: cleanWhole,
          brand: '',
          packSize: '',
          barcode: '',
          stores: '',
          imageUrl: null,
          source: 'Custom Price Watch',
          bestStoreName: '',
          bestPrice: null,
          exactCount: 0,
          lastCheckedAt: '',
        };
        onToggleShoppingListItem(newItem);
        void refreshSingleWatchItem({ ...newItem, createdAt: new Date().toISOString() });
      }
      clearProductSearch();
      return;
    }

    const parts = cleanWhole
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 1);
    if (parts.length === 0) return;

    const existingKeys = new Set(
      isFamilyMode && currentUid
        ? familyItems
            .filter((i) => i.addedByUid === currentUid)
            .map((i) => normalizeFrequentShopKey(i.name))
        : [
            ...activeItems.map((i) => normalizeFrequentShopKey(i.name)),
            ...checklist.filter((c) => !c.checked).map((c) => normalizeFrequentShopKey(c.name)),
          ]
    );

    const noteForBatch = parts.length === 1 ? newItemNote.trim() : '';
    const batchQty = addQuantity;

    clearProductSearch();
    setNewItemNote('');
    setShowAddNote(false);
    setAddQuantity(1);

    for (const part of parts) {
      const key = normalizeFrequentShopKey(part);
      if (isFamilyMode && existingKeys.has(key)) continue;
      existingKeys.add(key);
      await addItemToActiveShoppingList({
        name: part,
        note: noteForBatch,
        quantityCount: batchQty,
        sourceLabel: 'Shopping List',
      });
    }
  };

  const mapOffProductsToCandidates = (products: ProductData[]): ShopSearchCandidate[] =>
    products.map((p, idx) => ({
      id: `off_${p.barcode || idx}`,
      title: p.name,
      brand: p.brand || '',
      packSize: p.quantity || undefined,
      barcode: p.barcode || undefined,
      stores: p.stores || undefined,
      imageUrl: p.thumbnailUrl || p.imageUrl || null,
      guidePrice: null,
      guideUnitLabel: null,
      source:
        p.openFactsDatabase === 'openbeautyfacts'
          ? 'Open Beauty Facts'
          : p.openFactsDatabase === 'openproductsfacts'
            ? 'Open Products Facts'
            : 'Open Food Facts',
    }));

  const runProductSearch = useCallback(async (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) {
      setSearchError('Enter at least 2 letters to search UK products, or add it directly below.');
      return;
    }

    productSearchAbortRef.current?.abort();
    const controller = new AbortController();
    productSearchAbortRef.current = controller;

    setSearchError(null);
    setIsSearchingProducts(true);
    setHasSearchedProducts(true);
    setSearchedQuery(clean);

    try {
      const { res: priceRes, data: priceData } = await fetchApiJson<{
        items?: PriceSearchItem[];
        fallbackProducts?: ProductData[];
        error?: string;
      }>(`/api/price-search?q=${encodeURIComponent(clean)}`, {
        signal: controller.signal,
        fallbackError: 'Product search failed',
      });
      if (!priceRes.ok) {
        throw new Error(priceData.error || 'Product search failed');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      const priceItems = Array.isArray(priceData.items) ? priceData.items : [];
      if (priceItems.length > 0) {
        setSearchResults(priceItems);
        return;
      }

      const inlineFallback = Array.isArray(priceData.fallbackProducts)
        ? priceData.fallbackProducts
        : null;
      if (inlineFallback && inlineFallback.length > 0) {
        setSearchResults(mapOffProductsToCandidates(inlineFallback));
        return;
      }

      const { res: offRes, data: offData } = await fetchApiJson<{ products?: ProductData[] }>(
        `/api/search?q=${encodeURIComponent(clean)}`,
        {
          signal: controller.signal,
          fallbackError: 'Product search failed',
        }
      );
      if (offRes.ok) {
        if (!isMountedRef.current || controller.signal.aborted) return;
        const offProducts = Array.isArray(offData.products) ? offData.products : [];
        if (offProducts.length > 0) {
          setSearchResults(mapOffProductsToCandidates(offProducts));
          return;
        }
      }

      if (!isMountedRef.current || controller.signal.aborted) return;
      setSearchResults([]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const offlineHits = await searchOfflineProducts(clean);
      if (!isMountedRef.current || controller.signal.aborted) return;
      if (offlineHits.length > 0) {
        setSearchResults(mapOffProductsToCandidates(offlineHits));
        setSearchError('Showing matching products from your offline shop cache.');
      } else {
        setSearchError(
          err instanceof Error
            ? `${err.message} You can still add "${clean}" directly below.`
            : `Unable to search right now. You can still add "${clean}" directly below.`
        );
        setSearchResults([]);
      }
    } finally {
      if (productSearchAbortRef.current === controller) {
        productSearchAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsSearchingProducts(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!externalSearchRequest) return;
    const clean = externalSearchRequest.term.trim();
    if (clean.length < 2) return;
    if (lastExternalNonceRef.current === externalSearchRequest.nonce) return;
    lastExternalNonceRef.current = externalSearchRequest.nonce;
    setSelectedProduct(null);
    setSearchQuery(clean);
    void runProductSearch(clean);
    window.setTimeout(() => {
      scrollToElementTop(topHubRef.current);
    }, 50);
  }, [externalSearchRequest, runProductSearch]);

  const handleProductSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeSection === 'shopping_list' && searchQuery.includes(',')) {
      void addTypedCustomItems(searchQuery);
      return;
    }
    void runProductSearch(searchQuery);
  };

  const openComparisonDetail = (detail: SelectedProductDetail) => {
    setDetailTab('prices');
    setSelectedProduct(detail);
    window.setTimeout(() => {
      scrollToElementTop(detailPanelRef.current);
    }, 40);
  };

  const handleToggleSearchWatchLike = (item: ShopSearchCandidate, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const itemId = buildShoppingListItemId({
      id: item.id,
      barcode: item.barcode,
      directProductUrl: item.directProductUrl,
      brand: item.brand,
      title: item.title,
    });
    const existing = findMatchingWatchItem({
      id: item.id,
      barcode: item.barcode,
      directProductUrl: item.directProductUrl,
      brand: item.brand,
      title: item.title,
    });
    if (existing) {
      onRemoveShoppingListItem(existing.id);
      return;
    }
    const draftWatch: Omit<ShoppingListItem, 'createdAt'> = {
      id: itemId,
      title: item.title,
      brand: item.brand || '',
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
    };
    onToggleShoppingListItem(draftWatch);
    if (!item.guidePrice) {
      void refreshSingleWatchItem({ ...draftWatch, createdAt: new Date().toISOString() });
    }
  };

  const handleToggleSearchShoppingList = async (
    cand: ShopSearchCandidate,
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();

    if (isFamilyMode && activeFamilyList) {
      const famMatch = findMatchingActiveFamilyItem(cand.title);
      if (famMatch) {
        await onDeleteFamilyItem(activeFamilyList.listId, famMatch.itemId);
        return;
      }
      await addItemToActiveShoppingList({
        name: cand.title,
        brand: cand.brand,
        packSize: cand.packSize,
        barcode: cand.barcode,
        imageUrl: cand.imageUrl,
        directProductUrl: cand.directProductUrl,
        quantityCount: addQuantity,
        sourceLabel: cand.brand ? `${cand.brand} · ${cand.source}` : cand.source,
      });
      setAddQuantity(1);
      return;
    }

    const activeMatch = findMatchingActiveRestockItem({
      barcode: cand.barcode,
      directProductUrl: cand.directProductUrl,
      brand: cand.brand,
      name: cand.title,
    });
    if (activeMatch) {
      onRemoveRestockItem(activeMatch.id);
      return;
    }
    const checklistMatch = findMatchingActiveChecklistItem(cand.title);
    if (checklistMatch) {
      onChangeChecklist((prev) => prev.filter((c) => c.id !== checklistMatch.id));
      return;
    }

    const candidateId = buildRestockItemId({
      barcode: cand.barcode,
      directProductUrl: cand.directProductUrl,
      brand: cand.brand,
      name: cand.title,
    });
    await addItemToActiveShoppingList({
      id: candidateId,
      name: cand.title,
      brand: cand.brand || '',
      packSize: cand.packSize || '',
      barcode: cand.barcode || '',
      imageUrl: cand.imageUrl || null,
      directProductUrl: cand.directProductUrl,
      bestStoreName: cand.stores || (cand.guidePrice ? cand.source : ''),
      bestPrice:
        typeof cand.guidePrice === 'number' && cand.guidePrice > 0 ? cand.guidePrice : null,
      bestUnitPriceLabel: cand.guideUnitLabel ?? undefined,
      quantityCount: addQuantity,
    });
    setAddQuantity(1);
  };

  const toggleSupermarket = (slug: string) => {
    setSelectedSupermarkets((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const unifiedShoppingListCount = useMemo(() => {
    if (isFamilyMode) {
      return familyItems.filter((item) => !item.checked).length;
    }
    const activeRestockKeys = new Set(
      activeItems.map((item) => normalizeFrequentShopKey(item.name))
    );
    const uniqueUncheckedChecklist = checklist.filter(
      (item) => !item.checked && !activeRestockKeys.has(normalizeFrequentShopKey(item.name))
    ).length;
    return activeItems.length + uniqueUncheckedChecklist;
  }, [isFamilyMode, familyItems, activeItems, checklist]);

  const offerCount = useMemo(
    () =>
      shoppingList.filter((item) => Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme))
        .length,
    [shoppingList]
  );

  const visibleWatchList = useMemo(() => {
    if (watchFilter === 'offers') {
      return shoppingList.filter((item) =>
        Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme)
      );
    }
    return shoppingList;
  }, [shoppingList, watchFilter]);

  const watchBasketSummary = useMemo(() => {
    let total = 0;
    let pricedCount = 0;
    for (const item of visibleWatchList) {
      if (typeof item.bestPrice === 'number' && item.bestPrice > 0) {
        total += item.bestPrice;
        pricedCount += 1;
      }
    }
    return {
      total: Number(total.toFixed(2)),
      pricedCount,
    };
  }, [visibleWatchList]);

  // Suggestions from Price Watch + Safe/Recent History items not currently in the active target
  const quickPickCandidates = useMemo(() => {
    const seen = new Set<string>();
    const candidates: Array<{
      key: string;
      sourceLabel: 'Price Watch' | 'History';
      draft: {
        id?: string;
        name: string;
        brand?: string;
        packSize?: string;
        barcode?: string;
        imageUrl?: string | null;
        directProductUrl?: string;
        bestStoreName?: string;
        bestPrice?: number | null;
        bestUnitPriceLabel?: string;
        loyaltyScheme?: string;
        loyaltyPrice?: number | null;
        priceCheckedAt?: string;
      };
      subtitle: string;
      priceHint?: string;
    }> = [];

    if (activeSection === 'shopping_list') {
      for (const watch of shoppingList) {
        if (
          isOnActiveShoppingList({
            name: watch.title,
            barcode: watch.barcode,
            directProductUrl: watch.directProductUrl,
            brand: watch.brand,
          })
        ) {
          continue;
        }
        const candidateId = buildRestockItemId({
          barcode: watch.barcode,
          directProductUrl: watch.directProductUrl,
          brand: watch.brand,
          name: watch.title,
        });
        const key = watch.barcode || candidateId;
        if (seen.has(key)) continue;
        seen.add(key);

        candidates.push({
          key,
          sourceLabel: 'Price Watch',
          draft: {
            id: candidateId,
            name: watch.title,
            brand: watch.brand,
            packSize: watch.packSize,
            barcode: watch.barcode,
            imageUrl: watch.imageUrl,
            directProductUrl: watch.directProductUrl,
            bestStoreName: watch.bestStoreName,
            bestPrice: watch.bestPrice,
            bestUnitPriceLabel: watch.bestUnitPriceLabel,
            loyaltyScheme: watch.bestLoyaltyScheme,
            loyaltyPrice: watch.offerPrice ?? null,
            priceCheckedAt: watch.lastCheckedAt,
          },
          subtitle: [watch.brand, watch.packSize].filter(Boolean).join(' · '),
          priceHint:
            typeof watch.bestPrice === 'number' && watch.bestPrice > 0
              ? `${formatPriceGBP(watch.bestPrice)} ${watch.bestStoreName || ''}`.trim()
              : undefined,
        });
      }
    }

    const sortedHistory = [...history].sort((a, b) => {
      const aSafe = (pantryMarks[a.barcode]?.status || a.pantryMark) === 'safe' ? 0 : 1;
      const bSafe = (pantryMarks[b.barcode]?.status || b.pantryMark) === 'safe' ? 0 : 1;
      if (aSafe !== bSafe) return aSafe - bSafe;
      return b.scannedAt.localeCompare(a.scannedAt);
    });

    for (const scan of sortedHistory) {
      const mark = pantryMarks[scan.barcode]?.status || scan.pantryMark;
      if (mark === 'avoid' || scan.verdict === 'avoid') continue;

      if (activeSection === 'shopping_list') {
        if (
          isOnActiveShoppingList({
            name: scan.productName,
            barcode: scan.barcode,
            brand: scan.brand,
          })
        ) {
          continue;
        }
      } else {
        if (
          findMatchingWatchItem({
            barcode: scan.barcode,
            brand: scan.brand,
            title: scan.productName,
          })
        ) {
          continue;
        }
      }

      const candidateId = buildRestockItemId({
        barcode: scan.barcode,
        brand: scan.brand,
        name: scan.productName,
      });
      const key = scan.barcode || candidateId;
      if (seen.has(key)) continue;
      seen.add(key);

      const p: ProductData = scan.product;
      candidates.push({
        key,
        sourceLabel: 'History',
        draft: {
          id: candidateId,
          name: scan.productName || p.name,
          brand: scan.brand || p.brand || '',
          packSize: p.quantity || '',
          barcode: scan.barcode,
          imageUrl: scan.thumbnailUrl || p.imageUrl || null,
        },
        subtitle: [scan.brand, p.quantity, mark === 'safe' ? 'Marked Safe' : scan.productType]
          .filter(Boolean)
          .join(' · '),
      });
    }

    const q = pickerFilter.trim().toLowerCase();
    if (!q) return candidates.slice(0, 18);
    return candidates
      .filter((c) => `${c.draft.name} ${c.subtitle}`.toLowerCase().includes(q))
      .slice(0, 18);
  }, [
    activeSection,
    shoppingList,
    history,
    pantryMarks,
    pickerFilter,
    isOnActiveShoppingList,
    findMatchingWatchItem,
  ]);

  const handleQuickAddCandidate = (cand: {
    draft: {
      id?: string;
      name: string;
      brand?: string;
      packSize?: string;
      barcode?: string;
      imageUrl?: string | null;
      directProductUrl?: string;
      bestStoreName?: string;
      bestPrice?: number | null;
      bestUnitPriceLabel?: string;
      loyaltyScheme?: string;
      loyaltyPrice?: number | null;
      priceCheckedAt?: string;
    };
  }) => {
    if (activeSection === 'watch') {
      const watchId = buildShoppingListItemId({
        barcode: cand.draft.barcode,
        directProductUrl: cand.draft.directProductUrl,
        brand: cand.draft.brand,
        title: cand.draft.name,
      });
      const newWatch: Omit<ShoppingListItem, 'createdAt'> = {
        id: watchId,
        title: cand.draft.name,
        brand: cand.draft.brand || '',
        packSize: cand.draft.packSize || '',
        barcode: cand.draft.barcode || '',
        stores: '',
        imageUrl: cand.draft.imageUrl || null,
        source: 'History',
        directProductUrl: cand.draft.directProductUrl,
        bestStoreName: cand.draft.bestStoreName || '',
        bestPrice: cand.draft.bestPrice ?? null,
        exactCount: 0,
        lastCheckedAt: '',
      };
      onToggleShoppingListItem(newWatch);
      void refreshSingleWatchItem({ ...newWatch, createdAt: new Date().toISOString() });
      return;
    }
    void addItemToActiveShoppingList({
      ...cand.draft,
      quantityCount: addQuantity,
      sourceLabel: cand.draft.brand ? `${cand.draft.brand} · Quick Pick` : 'Quick Pick',
    });
    setAddQuantity(1);
  };

  const activeTargetLabel =
    isFamilyMode && activeFamilyList
      ? activeFamilyList.role === 'owner'
        ? `${activeFamilyList.title} (Central)`
        : `My List for ${activeFamilyList.title}`
      : 'Shopping List';

  const typedCommaCount =
    activeSection === 'shopping_list' && searchQuery.includes(',')
      ? searchQuery
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean).length
      : 0;

  return (
    <div className="space-y-3.5">
      {/* Full-Width Top Header & Navigation Tabs */}
      <div className="bg-white rounded-3xl p-3.5 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display">
            Shop
          </h2>

          {!isSignedIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Cloud className="w-3.5 h-3.5" />
              Sync
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Shop sections"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#EFEAE1]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'shopping_list'}
            onClick={() => {
              setSelectedProduct(null);
              setActiveSection('shopping_list');
            }}
            className={`min-h-[44px] px-3 py-2 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-all inline-flex items-center justify-center gap-2 tabular-nums min-w-0 ${
              activeSection === 'shopping_list'
                ? 'bg-white text-[#146C43] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            <ListChecks className="w-4 h-4 shrink-0" />
            <span className="truncate">
              Shopping List{unifiedShoppingListCount > 0 ? ` (${unifiedShoppingListCount})` : ''}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'watch'}
            onClick={() => {
              setSelectedProduct(null);
              setActiveSection('watch');
            }}
            className={`min-h-[44px] px-3 py-2 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-all inline-flex items-center justify-center gap-2 tabular-nums min-w-0 ${
              activeSection === 'watch'
                ? 'bg-white text-[#C85A28] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            <Heart
              className={`w-4 h-4 shrink-0 ${
                activeSection === 'watch' ? 'fill-[#C85A28]' : ''
              }`}
            />
            <span className="truncate">Price Watch ({shoppingList.length})</span>
          </button>
        </div>
      </div>

      {/* Main Two-Column Shop Workspace */}
      <div className="space-y-3.5 md:grid md:grid-cols-12 md:gap-4 md:items-start md:space-y-0">
        {/* Left Hub: Single Tab-Aware Search, Rapid Scan & Frequent Staples */}
        <section
          ref={topHubRef}
          className={`md:col-span-5 bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3.5 ${
            selectedProduct ? 'hidden md:block' : ''
          }`}
        >
          <form onSubmit={handleProductSearchSubmit} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#146C43] truncate">
                {activeSection === 'watch'
                  ? 'Add to Price Watch'
                  : `Add to ${activeTargetLabel}`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#8C948F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  maxLength={200}
                  placeholder={
                    activeSection === 'watch'
                      ? 'Search UK products to watch (e.g. Lurpak)'
                      : 'Search products or type items (e.g. Oat milk, coriander)'
                  }
                  aria-label={
                    activeSection === 'watch'
                      ? 'Search UK products to add to Price Watch'
                      : 'Search UK products or type items for your Shopping List'
                  }
                  className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-9 pr-3.5 py-2.5 text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all"
                />
              </div>

              {activeSection === 'shopping_list' && (
                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  aria-label="Scan barcode straight to Shopping List without saving to History"
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#146C43] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ScanLine className="w-4 h-4 shrink-0" />
                  <span>Scan</span>
                </button>
              )}

              <button
                type="submit"
                disabled={isSearchingProducts}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                {isSearchingProducts
                  ? 'Searching...'
                  : typedCommaCount > 1
                    ? `Add (${typedCommaCount})`
                    : 'Search'}
              </button>
            </div>

            {searchQuery.trim().length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void addTypedCustomItems(searchQuery)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#E7F2EC] hover:bg-[#146C43] text-[#146C43] hover:text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors tabular-nums"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[260px]">
                    {activeSection === 'watch'
                      ? `Watch "${searchQuery.trim()}"`
                      : typedCommaCount > 1
                        ? `Add ${typedCommaCount} items${addQuantity > 1 ? ` (×${addQuantity})` : ''} to ${activeTargetLabel}`
                        : `Add "${searchQuery.trim()}"${addQuantity > 1 ? ` (×${addQuantity})` : ''} to ${activeTargetLabel}`}
                  </span>
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              {activeSection === 'shopping_list' ? (
                <div className="flex flex-wrap items-center gap-2.5">
                  <div
                    role="group"
                    aria-label="Quantity to add"
                    className="inline-flex items-center rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] overflow-hidden"
                  >
                    <span className="pl-2.5 pr-1 text-[11px] font-bold text-[#646E68]">
                      Qty
                    </span>
                    <button
                      type="button"
                      aria-label="Decrease quantity to add"
                      disabled={addQuantity <= 1}
                      onClick={() => setAddQuantity((q) => Math.max(1, q - 1))}
                      className="min-w-[34px] min-h-[36px] flex items-center justify-center text-[#4B544F] hover:text-[#1E2421] hover:bg-[#EFEAE1] disabled:opacity-35"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="min-w-[24px] px-1 text-center text-xs font-extrabold text-[#1E2421] tabular-nums">
                      {addQuantity}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase quantity to add"
                      disabled={addQuantity >= 99}
                      onClick={() => setAddQuantity((q) => Math.min(99, q + 1))}
                      className="min-w-[34px] min-h-[36px] flex items-center justify-center text-[#4B544F] hover:text-[#1E2421] hover:bg-[#EFEAE1] disabled:opacity-35"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowAddNote((prev) => !prev)}
                    className="text-[11px] font-bold text-[#646E68] hover:text-[#1E2421] min-h-[36px] px-1"
                  >
                    {showAddNote ? 'Hide note' : '+ Note'}
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-[#646E68]">
                  Track UK prices &amp; offer drops
                </span>
              )}

              <button
                type="button"
                onClick={() => setShowQuickPicker(true)}
                className="text-[11px] font-bold text-[#146C43] hover:underline inline-flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3" />
                {activeSection === 'watch'
                  ? 'Pick from History'
                  : 'Pick from History / Watch'}
              </button>
            </div>

            {activeSection === 'shopping_list' && showAddNote && (
              <input
                type="text"
                value={newItemNote}
                onChange={(e) => setNewItemNote(e.target.value)}
                maxLength={200}
                placeholder="Optional note (e.g. Unsweetened 1L, Get 2 if on offer)"
                aria-label="Optional shopping note"
                className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
              />
            )}
          </form>

          {/* Frequent Staples (Top 5 Added & Ticked Off Items) */}
          <div className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E7771]">
              Frequent Staples (Top 5)
            </span>
            {topFrequentItems.length === 0 ? (
              <p className="text-[11px] text-[#646E68]">
                Items you add and tick off regularly appear here for one-tap re-adding.
              </p>
            ) : (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {topFrequentItems.map((freq) => {
                  const alreadyOnList =
                    activeSection === 'shopping_list'
                      ? isOnActiveShoppingList({
                          name: freq.name,
                          barcode: freq.barcode,
                          directProductUrl: freq.directProductUrl,
                          brand: freq.brand,
                        })
                      : Boolean(
                          findMatchingWatchItem({
                            barcode: freq.barcode,
                            directProductUrl: freq.directProductUrl,
                            brand: freq.brand,
                            title: freq.name,
                          })
                        );

                  return (
                    <button
                      key={freq.key}
                      type="button"
                      onClick={() => {
                        if (activeSection === 'watch') {
                          setSearchQuery(freq.name);
                          void runProductSearch(freq.name);
                          return;
                        }
                        if (alreadyOnList) {
                          setSearchQuery(freq.name);
                          void runProductSearch(freq.name);
                          return;
                        }
                        void addItemToActiveShoppingList({
                          name: freq.name,
                          brand: freq.brand,
                          packSize: freq.packSize,
                          barcode: freq.barcode,
                          imageUrl: freq.imageUrl,
                          directProductUrl: freq.directProductUrl,
                          quantityCount: addQuantity,
                          sourceLabel: 'Frequent Staple',
                        });
                        setAddQuantity(1);
                      }}
                      title={
                        activeSection === 'watch'
                          ? `Search prices for ${freq.name}`
                          : alreadyOnList
                            ? `${freq.name} is already on your list — tap to compare prices`
                            : `Add ${freq.name} to ${activeTargetLabel}`
                      }
                      className={`shrink-0 min-h-[36px] px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                        alreadyOnList
                          ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                          : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#1E2421]'
                      }`}
                    >
                      {alreadyOnList ? (
                        <Check className="w-3 h-3 shrink-0" />
                      ) : activeSection === 'shopping_list' ? (
                        <Plus className="w-3 h-3 text-[#146C43] shrink-0" />
                      ) : (
                        <Search className="w-3 h-3 text-[#646E68] shrink-0" />
                      )}
                      <span>{freq.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Search Error / Offline Notice */}
          {searchError && (
            <div
              role="alert"
              className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 p-3.5 space-y-2 text-xs font-medium text-[#8A320C]"
            >
              <div>{searchError}</div>
              {searchedQuery && searchResults.length === 0 && (
                <button
                  type="button"
                  onClick={() => void addTypedCustomItems(searchedQuery)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {activeSection === 'watch'
                    ? `Watch "${searchedQuery}"`
                    : `Add "${searchedQuery}" to ${activeTargetLabel}`}
                </button>
              )}
            </div>
          )}

          {/* Loading Skeleton */}
          {isSearchingProducts && (
            <div className="space-y-2">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-16 rounded-2xl bg-[#FAF7F2] animate-pulse" />
              ))}
            </div>
          )}

          {/* Not Found -> Direct Type-in Fallback */}
          {!isSearchingProducts &&
            hasSearchedProducts &&
            searchResults.length === 0 &&
            !searchError && (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-4 text-center space-y-2.5">
                <p className="text-xs text-[#646E68]">
                  No matching products found for &ldquo;{searchedQuery}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => void addTypedCustomItems(searchedQuery)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {activeSection === 'watch'
                    ? `Watch "${searchedQuery}"`
                    : `Add "${searchedQuery}" to ${activeTargetLabel}`}
                </button>
              </div>
            )}

          {/* Product Search Results */}
          {!isSearchingProducts && searchResults.length > 0 && (
            <div className="pt-3 border-t border-[#F1ECE3] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#1E2421] truncate tabular-nums">
                  Results for &ldquo;{searchedQuery}&rdquo; ({searchResults.length})
                </span>
                <button
                  type="button"
                  onClick={clearProductSearch}
                  className="text-[11px] font-bold text-[#646E68] hover:text-[#1E2421] inline-flex items-center gap-1 shrink-0"
                >
                  <X className="w-3 h-3" />
                  Clear
                </button>
              </div>

              <div className="max-h-80 overflow-y-auto space-y-1.5 pr-0.5">
                {searchResults.map((cand) => {
                  const isOnList = isOnActiveShoppingList({
                    name: cand.title,
                    barcode: cand.barcode,
                    directProductUrl: cand.directProductUrl,
                    brand: cand.brand,
                  });
                  const watchMatch = findMatchingWatchItem({
                    id: cand.id,
                    barcode: cand.barcode,
                    directProductUrl: cand.directProductUrl,
                    brand: cand.brand,
                    title: cand.title,
                  });
                  const isWatched = Boolean(watchMatch);
                  const watchItemId = buildShoppingListItemId({
                    id: cand.id,
                    barcode: cand.barcode,
                    directProductUrl: cand.directProductUrl,
                    brand: cand.brand,
                    title: cand.title,
                  });

                  return (
                    <div
                      key={cand.id}
                      className="flex items-center gap-1.5 p-2 rounded-xl bg-white border border-[#EAE4D9] hover:border-[#D4CBBB] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          openComparisonDetail({
                            itemId: watchItemId,
                            title: cand.title,
                            brand: cand.brand || '',
                            packSize: cand.packSize || '',
                            barcode: cand.barcode || '',
                            stores: cand.stores || '',
                            imageUrl: cand.imageUrl || null,
                            source: cand.source,
                            directProductUrl: cand.directProductUrl,
                            fromTab: 'search',
                          })
                        }
                        aria-label={`Compare UK supermarket prices for ${cand.title}`}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left py-0.5 pl-0.5 rounded-lg hover:bg-[#FAF7F2]/60 transition-colors"
                      >
                        <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                          {cand.imageUrl ? (
                            <img
                              src={cand.imageUrl}
                              alt={cand.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain p-0.5"
                            />
                          ) : (
                            <Package className="w-5 h-5 text-[#8C948F]" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                            {cand.title}
                          </div>
                          <div className="text-[11px] text-[#646E68] truncate">
                            {[cand.brand, cand.packSize, cand.source].filter(Boolean).join(' · ')}
                          </div>
                          {typeof cand.guidePrice === 'number' && cand.guidePrice > 0 ? (
                            <div className="text-[11px] font-extrabold text-[#146C43] tabular-nums">
                              from {formatPriceGBP(cand.guidePrice)}
                              {cand.guideUnitLabel ? ` · ${cand.guideUnitLabel}` : ''} · Compare
                            </div>
                          ) : (
                            <div className="text-[11px] font-bold text-[#146C43]">
                              Tap to compare UK prices
                            </div>
                          )}
                        </div>
                      </button>

                      {activeSection === 'shopping_list' ? (
                        <>
                          <button
                            type="button"
                            onClick={(e) => void handleToggleSearchShoppingList(cand, e)}
                            aria-pressed={isOnList}
                            aria-label={
                              isOnList
                                ? `Remove ${cand.title} from ${activeTargetLabel}`
                                : `Add ${cand.title} to ${activeTargetLabel}`
                            }
                            className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1 transition-colors shrink-0 ${
                              isOnList
                                ? 'bg-[#E7F2EC] text-[#146C43] border border-[#146C43]/30'
                                : 'bg-[#146C43] hover:bg-[#198251] text-white'
                            }`}
                          >
                            {isOnList ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>On List</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                <span>List</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={(e) => handleToggleSearchWatchLike(cand, e)}
                            aria-pressed={isWatched}
                            aria-label={
                              isWatched
                                ? `Remove ${cand.title} from Price Watch`
                                : `Add ${cand.title} to Price Watch`
                            }
                            title={isWatched ? 'Watching price' : 'Add to Price Watch'}
                            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                              isWatched
                                ? 'text-[#C85A28] bg-[#C85A28]/12'
                                : 'text-[#646E68] hover:text-[#1E2421] hover:bg-[#FAF7F2]'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isWatched ? 'fill-[#C85A28]' : ''}`} />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={(e) => handleToggleSearchWatchLike(cand, e)}
                            aria-pressed={isWatched}
                            aria-label={
                              isWatched
                                ? `Remove ${cand.title} from Price Watch`
                                : `Add ${cand.title} to Price Watch`
                            }
                            className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1 transition-colors shrink-0 ${
                              isWatched
                                ? 'bg-[#C85A28]/15 text-[#B04819] border border-[#C85A28]/30'
                                : 'bg-[#C85A28] hover:brightness-110 text-white'
                            }`}
                          >
                            <Heart className={`w-3.5 h-3.5 ${isWatched ? 'fill-[#C85A28]' : ''}`} />
                            <span>{isWatched ? 'Watching' : 'Watch'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={(e) => void handleToggleSearchShoppingList(cand, e)}
                            aria-pressed={isOnList}
                            aria-label={
                              isOnList
                                ? `Remove ${cand.title} from ${activeTargetLabel}`
                                : `Add ${cand.title} to ${activeTargetLabel}`
                            }
                            title={isOnList ? `On ${activeTargetLabel}` : `Add to ${activeTargetLabel}`}
                            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                              isOnList
                                ? 'text-[#146C43] bg-[#E7F2EC]'
                                : 'text-[#646E68] hover:text-[#146C43] hover:bg-[#E7F2EC]/70'
                            }`}
                          >
                            <ListChecks className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[#E4DDD0] flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[#646E68]">Not the right match?</span>
                <button
                  type="button"
                  onClick={() => void addTypedCustomItems(searchedQuery)}
                  className="text-[11px] font-extrabold text-[#146C43] hover:underline inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  {activeSection === 'watch'
                    ? `Watch "${searchedQuery}"`
                    : `Add "${searchedQuery}" to ${activeTargetLabel}`}
                </button>
              </div>
            </div>
          )}

          {/* UK Supermarket Filter */}
          <div className="pt-3 border-t border-[#F1ECE3] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#1E2421] tabular-nums">
                {selectedSupermarkets.length === 0
                  ? 'Supermarkets · All UK Stores'
                  : `Supermarkets (${selectedSupermarkets.length}/${MAIN_UK_SUPERMARKETS.length})`}
              </span>
              {selectedSupermarkets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedSupermarkets([])}
                  className="text-[11px] font-bold text-[#146C43] hover:underline whitespace-nowrap"
                >
                  Show All UK Stores
                </button>
              )}
            </div>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Filter Shop prices by UK supermarket"
            >
              {MAIN_UK_SUPERMARKETS.map((market) => {
                const isSelected = selectedSupermarketSet.has(market.slug);
                return (
                  <button
                    key={market.slug}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => toggleSupermarket(market.slug)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-[11px] font-bold transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                      isSelected
                        ? 'bg-[#146C43] border-[#146C43] text-white'
                        : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#646E68] hover:border-[#146C43]/50 hover:text-[#1E2421]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 shrink-0" />}
                    <span>{market.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right Workspace: Shopping List (Default), Price Watch, or Store Comparison Drill-Down */}
        <div ref={detailPanelRef} className="md:col-span-7 space-y-3">
          {selectedProduct ? (
            <section className="bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedProduct(null)}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to{' '}
                  {selectedProduct.fromTab === 'watch'
                    ? 'Price Watch'
                    : selectedProduct.fromTab === 'shopping_list'
                      ? 'Shopping List'
                      : activeSection === 'watch'
                        ? 'Price Watch'
                        : 'Shopping List'}
                </button>

                {(() => {
                  const isAdded = isOnActiveShoppingList({
                    name: selectedProduct.title,
                    barcode: selectedProduct.barcode,
                    directProductUrl: selectedProduct.directProductUrl,
                    brand: selectedProduct.brand,
                  });
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (isAdded) {
                          if (isFamilyMode && activeFamilyList) {
                            const famMatch = findMatchingActiveFamilyItem(selectedProduct.title);
                            if (famMatch) {
                              void onDeleteFamilyItem(activeFamilyList.listId, famMatch.itemId);
                            }
                            return;
                          }
                          const restockMatch = findMatchingActiveRestockItem({
                            barcode: selectedProduct.barcode,
                            directProductUrl: selectedProduct.directProductUrl,
                            brand: selectedProduct.brand,
                            name: selectedProduct.title,
                          });
                          if (restockMatch) {
                            onRemoveRestockItem(restockMatch.id);
                          }
                          const checkMatch = findMatchingActiveChecklistItem(selectedProduct.title);
                          if (checkMatch) {
                            onChangeChecklist((prev) =>
                              prev.filter((c) => c.id !== checkMatch.id)
                            );
                          }
                          return;
                        }
                        void addItemToActiveShoppingList({
                          id: buildRestockItemId({
                            barcode: selectedProduct.barcode,
                            directProductUrl: selectedProduct.directProductUrl,
                            brand: selectedProduct.brand,
                            name: selectedProduct.title,
                          }),
                          name: selectedProduct.title,
                          brand: selectedProduct.brand,
                          packSize: selectedProduct.packSize,
                          barcode: selectedProduct.barcode,
                          imageUrl: selectedProduct.imageUrl,
                          directProductUrl: selectedProduct.directProductUrl,
                        });
                      }}
                      aria-pressed={isAdded}
                      className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        isAdded
                          ? 'bg-[#E7F2EC] text-[#146C43] border border-[#146C43]/30'
                          : 'bg-[#146C43] hover:bg-[#198251] text-white'
                      }`}
                    >
                      {isAdded ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>On Shopping List</span>
                        </>
                      ) : (
                        <>
                          <ListChecks className="w-3.5 h-3.5" />
                          <span>+ Shopping List</span>
                        </>
                      )}
                    </button>
                  );
                })()}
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
                const matchedTrackedItem = findMatchingWatchItem({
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
                      <div className="flex flex-wrap items-center justify-between gap-2 md:hidden">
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
                              Lowest seen {formatPriceGBP(matchedTrackedItem.lowestPriceSeen)}
                            </span>
                          )}
                      </div>
                    )}

                    <div
                      className={
                        hasPriceHistory && matchedTrackedItem
                          ? 'lg:grid lg:grid-cols-12 lg:gap-4 lg:items-start space-y-3 lg:space-y-0'
                          : ''
                      }
                    >
                      <div
                        className={`${
                          hasPriceHistory && matchedTrackedItem ? 'lg:col-span-7' : ''
                        } ${activeDetailTab === 'prices' ? 'block' : 'hidden md:block'}`}
                      >
                        <SupermarketPriceComparator
                          barcode={selectedProduct.barcode || undefined}
                          productName={selectedProduct.title}
                          brand={selectedProduct.brand || undefined}
                          quantity={selectedProduct.packSize || undefined}
                          stores={selectedProduct.stores || undefined}
                          directProductUrl={selectedProduct.directProductUrl}
                          isLiked={Boolean(matchedTrackedItem)}
                          onSnapshotLoaded={(snapshot) => {
                            const existing = findMatchingWatchItem({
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
                            const existing = findMatchingWatchItem({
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

                      {hasPriceHistory && matchedTrackedItem && (
                        <div
                          className={`lg:col-span-5 ${
                            activeDetailTab === 'history' ? 'block' : 'hidden md:block'
                          }`}
                        >
                          <PriceHistoryCard item={matchedTrackedItem} />
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
            </section>
          ) : activeSection === 'shopping_list' ? (
            <ShoppingListPanel
              checklist={checklist}
              onChangeChecklist={onChangeChecklist}
              restockList={restockList}
              onUpdateRestockItem={onUpdateRestockItem}
              onRemoveRestockItem={onRemoveRestockItem}
              onClearBoughtRestock={onClearBoughtRestock}
              onClearAllRestock={onClearAllRestock}
              onFetchRestockItemPrices={fetchPriceForRestockItem}
              onRefreshRestockBatch={runRestockPriceBatch}
              isRefreshingRestock={isRefreshingRestock}
              safetyByBarcode={safetyByBarcode}
              onOpenComparisonDetail={openComparisonDetail}
              selectedSupermarkets={selectedSupermarkets}
              isSignedIn={isSignedIn}
              currentUid={currentUid}
              defaultDisplayName={defaultDisplayName}
              onSignIn={onSignIn}
              joinedFamilyLists={joinedFamilyLists}
              activeFamilyListId={activeFamilyListId}
              onSelectFamilyListId={onSelectFamilyListId}
              familyItems={familyItems}
              familyMembers={familyMembers}
              familyInvites={familyInvites}
              onCreateFamilyList={onCreateFamilyList}
              onUpdateFamilyListTitle={onUpdateFamilyListTitle}
              onCreateFamilyInvite={onCreateFamilyInvite}
              onDeleteFamilyInvite={onDeleteFamilyInvite}
              onUpdateMyFamilyProfile={onUpdateMyFamilyProfile}
              onRemoveFamilyMember={onRemoveFamilyMember}
              onLeaveFamilyList={onLeaveFamilyList}
              onDeleteFamilyList={onDeleteFamilyList}
              onUpsertFamilyItem={onUpsertFamilyItem}
              onDeleteFamilyItem={onDeleteFamilyItem}
              onImportPersonalToFamily={onImportPersonalToFamily}
              onExportFamilyToPersonal={onExportFamilyToPersonal}
              onSearchItemPrice={(itemName) => {
                const clean = itemName.trim();
                if (!clean) return;
                setSelectedProduct(null);
                setSearchQuery(clean);
                void runProductSearch(clean);
                window.setTimeout(() => {
                  scrollToElementTop(topHubRef.current);
                }, 50);
              }}
            />
          ) : (
            /* PRICE WATCH VIEW */
            <section className="space-y-3">
              <div className="rounded-2xl bg-[#E7F2EC]/75 border border-[#146C43]/20 p-3.5 flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#146C43]">
                    Estimated Cheapest Basket
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                    <span className="text-xl font-extrabold text-[#1E2421] tabular-nums">
                      {formatPriceGBP(watchBasketSummary.total)}
                    </span>
                    <span className="text-[11px] font-semibold text-[#646E68] tabular-nums">
                      {watchBasketSummary.pricedCount} of {visibleWatchList.length} items priced
                    </span>
                  </div>
                </div>

                {shoppingList.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRefreshAllWatch}
                    disabled={isRefreshingWatchAll || refreshingWatchIds.size > 0}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-[#FAF7F2] disabled:opacity-60 border border-[#146C43]/25 text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        isRefreshingWatchAll || refreshingWatchIds.size > 0 ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {isRefreshingWatchAll || refreshingWatchIds.size > 0
                        ? 'Checking...'
                        : 'Refresh Prices'}
                    </span>
                  </button>
                )}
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
                      aria-selected={watchFilter === 'all'}
                      onClick={() => setWatchFilter('all')}
                      className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors tabular-nums ${
                        watchFilter === 'all'
                          ? 'bg-white text-[#1E2421] shadow-xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      All ({shoppingList.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={watchFilter === 'offers'}
                      onClick={() => setWatchFilter('offers')}
                      className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 tabular-nums ${
                        watchFilter === 'offers'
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
                <div className="rounded-3xl bg-white border border-[#EAE4D9] p-7 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] text-[#C85A28] flex items-center justify-center mx-auto">
                    <Heart className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-extrabold text-[#1E2421]">
                    Your Price Watch is empty
                  </h3>
                  <p className="text-xs text-[#646E68] max-w-xs mx-auto">
                    Search above or tap the heart icon on any scanned product to watch its cheapest
                    UK supermarket price and offers here.
                  </p>
                  <button
                    type="button"
                    onClick={() => searchInputRef.current?.focus()}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold transition-colors"
                  >
                    Search Products to Watch
                  </button>
                </div>
              ) : visibleWatchList.length === 0 ? (
                <div className="rounded-3xl bg-white border border-[#EAE4D9] p-7 text-center space-y-3">
                  <p className="text-xs font-semibold text-[#646E68]">
                    None of your tracked items currently have a flagged loyalty or promotional
                    offer.
                  </p>
                  <button
                    type="button"
                    onClick={() => setWatchFilter('all')}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] hover:bg-[#EFEAE1]"
                  >
                    Show All Items ({shoppingList.length})
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#646E68] tabular-nums">
                      Tracked Products ({visibleWatchList.length})
                    </span>
                  </div>

                  <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden shadow-2xs">
                    {visibleWatchList.map((item) => {
                      const isRefreshing = refreshingWatchIds.has(item.id);
                      const hasOffer = Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme);
                      const offerLine = item.offerSummary || item.bestLoyaltyScheme || '';
                      const isAtLowest =
                        typeof item.bestPrice === 'number' &&
                        item.bestPrice > 0 &&
                        typeof item.lowestPriceSeen === 'number' &&
                        item.lowestPriceSeen > 0 &&
                        item.bestPrice <= item.lowestPriceSeen;

                      const isInShoppingList = isOnActiveShoppingList({
                        name: item.title,
                        barcode: item.barcode,
                        directProductUrl: item.directProductUrl,
                        brand: item.brand,
                      });

                      return (
                        <div
                          key={item.id}
                          className="bg-white hover:bg-[#FAF7F2]/60 transition-colors flex items-center gap-2 pr-2"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openComparisonDetail({
                                itemId: item.id,
                                title: item.title,
                                brand: item.brand,
                                packSize: item.packSize,
                                barcode: item.barcode,
                                stores: item.stores,
                                imageUrl: item.imageUrl,
                                source: item.source,
                                directProductUrl: item.directProductUrl,
                                fromTab: 'watch',
                              })
                            }
                            className="flex-1 min-w-0 py-3 pl-3 pr-1 text-left flex items-center gap-3"
                          >
                            <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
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
                                {[
                                  item.brand,
                                  item.packSize,
                                  formatRelativeTime(item.lastCheckedAt, 'Not checked yet'),
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                              {hasOffer && offerLine && (
                                <div className="flex items-center gap-1 text-[11px] font-bold text-[#B04819] truncate">
                                  <Tag className="w-3 h-3 shrink-0" />
                                  <span className="truncate">Special Offer · {offerLine}</span>
                                </div>
                              )}
                              {typeof item.lowestPriceSeen === 'number' &&
                                item.lowestPriceSeen > 0 && (
                                  <div className="text-[10px] font-semibold text-[#146C43] tabular-nums truncate">
                                    {isAtLowest
                                      ? `Lowest recorded price (${formatPriceGBP(item.lowestPriceSeen)})`
                                      : `Lowest seen ${formatPriceGBP(item.lowestPriceSeen)}${
                                          item.lowestPriceStore ? ` (${item.lowestPriceStore})` : ''
                                        }`}
                                    {Array.isArray(item.priceHistory) &&
                                    item.priceHistory.length > 1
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
                                    {formatPriceGBP(item.bestPrice)}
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
                                  {item.bestStoreName
                                    ? `${item.bestStoreName} · Stocked`
                                    : 'Check stores'}
                                </div>
                              )}
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (isInShoppingList) {
                                  if (isFamilyMode && activeFamilyList) {
                                    const famMatch = findMatchingActiveFamilyItem(item.title);
                                    if (famMatch) {
                                      void onDeleteFamilyItem(
                                        activeFamilyList.listId,
                                        famMatch.itemId
                                      );
                                    }
                                    return;
                                  }
                                  const restockMatch = findMatchingActiveRestockItem({
                                    barcode: item.barcode,
                                    directProductUrl: item.directProductUrl,
                                    brand: item.brand,
                                    name: item.title,
                                  });
                                  if (restockMatch) {
                                    onRemoveRestockItem(restockMatch.id);
                                  }
                                  const checkMatch = findMatchingActiveChecklistItem(item.title);
                                  if (checkMatch) {
                                    onChangeChecklist((prev) =>
                                      prev.filter((c) => c.id !== checkMatch.id)
                                    );
                                  }
                                  return;
                                }
                                void addItemToActiveShoppingList({
                                  id: buildRestockItemId({
                                    barcode: item.barcode,
                                    directProductUrl: item.directProductUrl,
                                    brand: item.brand,
                                    name: item.title,
                                  }),
                                  name: item.title,
                                  brand: item.brand,
                                  packSize: item.packSize,
                                  barcode: item.barcode,
                                  imageUrl: item.imageUrl,
                                  directProductUrl: item.directProductUrl,
                                  bestStoreName: item.bestStoreName,
                                  bestPrice: item.bestPrice,
                                  bestUnitPriceLabel: item.bestUnitPriceLabel,
                                  loyaltyScheme: item.bestLoyaltyScheme,
                                  loyaltyPrice: item.offerPrice ?? null,
                                  priceCheckedAt: item.lastCheckedAt,
                                });
                              }}
                              aria-pressed={isInShoppingList}
                              aria-label={
                                isInShoppingList
                                  ? `Remove ${item.title} from ${activeTargetLabel}`
                                  : `Add ${item.title} to ${activeTargetLabel}`
                              }
                              title={
                                isInShoppingList
                                  ? `On ${activeTargetLabel}`
                                  : `Add to ${activeTargetLabel}`
                              }
                              className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
                                isInShoppingList
                                  ? 'text-[#146C43] bg-[#E7F2EC]'
                                  : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70'
                              }`}
                            >
                              <ListChecks className="w-4 h-4" />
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
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <BuyAgainScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        activeProfile={activeProfile}
        history={history}
        restockList={restockList}
        targetListLabel={isFamilyMode && activeFamilyList ? activeTargetLabel : undefined}
        familyItems={familyItems}
        onAddFamilyScannedItem={isFamilyMode ? addFamilyScannedItem : undefined}
        onAddOrMergeRestockItem={onAddOrMergeRestockItem}
        onTriggerPriceLookup={(item) => {
          void fetchPriceForRestockItem(item);
        }}
        onProductCached={(product) => {
          if (!product.barcode) return;
          setCachedProductsByBarcode((prev) => ({
            ...prev,
            [product.barcode]: product,
          }));
        }}
      />

      {/* Quick Pick from History / Price Watch Modal */}
      {showQuickPicker && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-picker-modal-title"
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowQuickPicker(false);
            }
          }}
        >
          <div className="w-full max-w-md bg-white rounded-[28px] border border-[#E4DFD5] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-4 py-3 border-b border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-[#146C43] shrink-0" />
                <h3
                  id="quick-picker-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  {activeSection === 'watch'
                    ? 'Watch from History'
                    : 'Add from History & Watch'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickPicker(false)}
                aria-label="Close saved items picker"
                className="w-8 h-8 rounded-full hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={pickerFilter}
                  onChange={(e) => setPickerFilter(e.target.value)}
                  placeholder="Filter saved items..."
                  className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 pr-3 py-1.5 text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                />
              </div>

              {quickPickCandidates.length === 0 ? (
                <div className="text-xs text-[#646E68] py-4 text-center">
                  {history.length === 0 && shoppingList.length === 0
                    ? 'Scan products into History or heart items into Price Watch to add them quickly here.'
                    : activeSection === 'watch'
                      ? 'All matching History items are already on Price Watch.'
                      : `All matching items are already on ${activeTargetLabel}.`}
                </div>
              ) : (
                <div className="divide-y divide-[#F1ECE3] border border-[#EAE4D9] rounded-2xl overflow-hidden">
                  {quickPickCandidates.map((cand) => (
                    <div
                      key={cand.key}
                      className="flex items-center gap-2.5 p-2.5 bg-white"
                    >
                      <div className="w-9 h-9 rounded-lg bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                        {cand.draft.imageUrl ? (
                          <img
                            src={cand.draft.imageUrl}
                            alt={cand.draft.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain p-0.5"
                          />
                        ) : (
                          <Package className="w-4 h-4 text-[#8C948F]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-[#1E2421] truncate">
                          {cand.draft.name}
                        </div>
                        <div className="text-[10px] text-[#646E68] truncate flex items-center gap-1">
                          {cand.sourceLabel === 'Price Watch' ? (
                            <Heart className="w-2.5 h-2.5 text-[#C85A28] fill-[#C85A28] shrink-0" />
                          ) : (
                            <History className="w-2.5 h-2.5 text-[#146C43] shrink-0" />
                          )}
                          <span className="truncate">
                            {[cand.subtitle, cand.priceHint].filter(Boolean).join(' · ') ||
                              cand.sourceLabel}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleQuickAddCandidate(cand)}
                        className="min-h-[38px] px-3 py-1 rounded-xl bg-[#E7F2EC] hover:bg-[#146C43] text-[#146C43] hover:text-white text-xs font-bold whitespace-nowrap transition-colors shrink-0"
                      >
                        {activeSection === 'watch' ? '+ Watch' : '+ Add'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
