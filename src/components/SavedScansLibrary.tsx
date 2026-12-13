import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkX,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  Edit3,
  Heart,
  History,
  LayoutGrid,
  List,
  Package,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  analyzeProduct,
  classifyProductType,
  FOOD_PRODUCT_TYPES,
  formatTriggerDisplayNames,
  NON_FOOD_PRODUCT_TYPES,
  PRODUCT_TYPES,
} from '../lib/allergenEngine';
import { scrollToElementTop } from '../lib/scrollUtils';
import { loadHistoryViewMode, saveHistoryViewMode } from '../lib/storage';
import { useBackHandler } from '../lib/useBackNavigation';
import type {
  PantryMark,
  ProductData,
  ProductType,
  ScanHistoryItem,
  UserProfile,
} from '../types/allergen';
import { CompactSortButton, type CompactSortOption } from './CompactSortButton';
import { ScanTrends } from './ScanTrends';
import { DietaryTicks, StatusBadge } from './StatusBadge';

interface SavedScansLibraryProps {
  history: ScanHistoryItem[];
  profile: UserProfile;
  pantryMarks: Record<string, PantryMark>;
  isSignedIn: boolean;
  userEmail?: string | null;
  onSignIn: () => void;
  onSelectScan: (item: ScanHistoryItem) => void;
  onSavePantryMark: (
    product: ProductData,
    status: 'safe' | 'avoid' | 'details',
    note: string
  ) => void;
  onRemovePantryMark: (barcode: string) => void;
  onDeleteScan: (barcode: string) => void;
  onClearAllScans: () => void;
  onGoToScanner: () => void;
  onUpdateProduct?: (updatedProduct: ProductData) => void;
  likedBarcodes?: Set<string>;
  onToggleLikeProduct?: (product: ProductData) => void;
  restockBarcodes?: Set<string>;
  onToggleRestockProduct?: (product: ProductData) => void;
}

type StatusFilter =
  | 'all'
  | 'safe'
  | 'flagged'
  | 'non_food'
  | 'vegan'
  | 'vegetarian'
  | 'marked_safe'
  | 'marked_avoid'
  | 'marked_details';

type HistorySortOption =
  | 'newest'
  | 'oldest'
  | 'name_asc'
  | 'name_desc'
  | 'safe_first'
  | 'avoid_first';

const HISTORY_SORT_OPTIONS: ReadonlyArray<CompactSortOption<HistorySortOption>> = [
  { value: 'newest', label: 'Newest first', shortLabel: 'Newest' },
  { value: 'oldest', label: 'Oldest first', shortLabel: 'Oldest' },
  { value: 'name_asc', label: 'Name (A–Z)', shortLabel: 'A–Z' },
  { value: 'name_desc', label: 'Name (Z–A)', shortLabel: 'Z–A' },
  { value: 'safe_first', label: 'Safe to Avoid', shortLabel: 'Safe first' },
  { value: 'avoid_first', label: 'Avoid to Safe', shortLabel: 'Avoid first' },
];

function getSafetyRank(pantryStatus: string, verdict: string): number {
  if (pantryStatus === 'safe') return 0;
  if (pantryStatus === 'avoid') return 5;
  switch (verdict) {
    case 'safe':
      return 1;
    case 'unknown':
      return 2;
    case 'may_contain':
      return 3;
    case 'hidden_risk':
      return 4;
    case 'avoid':
      return 5;
    default:
      return pantryStatus === 'details' ? 2 : 3;
  }
}

function parseScannedAtMs(iso: string | undefined): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function formatDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export const SavedScansLibrary: React.FC<SavedScansLibraryProps> = ({
  history,
  profile,
  pantryMarks,
  isSignedIn,
  onSignIn,
  onSelectScan,
  onSavePantryMark,
  onRemovePantryMark,
  onDeleteScan,
  onClearAllScans,
  onGoToScanner,
  onUpdateProduct,
  likedBarcodes,
  onToggleLikeProduct,
  restockBarcodes,
  onToggleRestockProduct,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<ProductType | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<HistorySortOption>('newest');
  const [viewMode, setViewMode] = useState<'list' | 'tiles'>(() => loadHistoryViewMode());
  const [showFilters, setShowFilters] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [editingBarcode, setEditingBarcode] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editCategory, setEditCategory] = useState<ProductType | ''>('');
  const resultsTopRef = useRef<HTMLElement | null>(null);
  const pendingPageScrollRef = useRef(false);

  useEffect(() => {
    saveHistoryViewMode(viewMode);
  }, [viewMode]);

  useBackHandler(showFilters, () => setShowFilters(false), 22);
  useBackHandler(confirmClearAll, () => setConfirmClearAll(false), 22);
  useBackHandler(Boolean(onUpdateProduct && editingBarcode), () => setEditingBarcode(null), 30);

  useEffect(() => {
    if (editingBarcode === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingBarcode(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingBarcode]);

  const evaluated = useMemo(() => {
    return history.map((item, idx) => {
      const analysis = analyzeProduct(item.product, profile);
      const pantry = pantryMarks[item.barcode];
      return {
        idx,
        item,
        productType: analysis.productType,
        isNonFood: analysis.isNonFood,
        verdict: analysis.verdict,
        dietarySuitability: analysis.dietarySuitability,
        veganStatus: analysis.dietarySuitability.veganStatus,
        vegetarianStatus: analysis.dietarySuitability.vegetarianStatus,
        matchedTriggerNames: formatTriggerDisplayNames(analysis.matches),
        hasDirectMatch: analysis.matches.some((m) => m.severity === 'direct'),
        pantryStatus: pantry?.status || item.pantryMark || 'none',
        note: pantry?.note || item.note || '',
      };
    });
  }, [history, profile, pantryMarks]);

  const trendRows = useMemo(() => {
    return evaluated.map((row) => ({
      barcode: row.item.barcode,
      productName: row.item.productName,
      productType: row.productType,
      verdict: row.verdict,
      scannedAt: row.item.scannedAt,
    }));
  }, [evaluated]);

  const typeCounts = useMemo(() => {
    const counts = new Map<ProductType, number>();
    for (const row of evaluated) {
      counts.set(row.productType, (counts.get(row.productType) || 0) + 1);
    }
    return counts;
  }, [evaluated]);

  const availableTypes = useMemo(() => {
    return PRODUCT_TYPES.filter((type) => (typeCounts.get(type) || 0) > 0);
  }, [typeCounts]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluated
      .filter((row) => {
        if (selectedType !== 'All' && row.productType !== selectedType) {
          return false;
        }
        if (statusFilter === 'safe' && row.verdict !== 'safe') return false;
        if (
          statusFilter === 'flagged' &&
          row.verdict !== 'avoid' &&
          row.verdict !== 'hidden_risk' &&
          row.verdict !== 'may_contain'
        ) {
          return false;
        }
        if (statusFilter === 'non_food' && !row.isNonFood) return false;
        if (statusFilter === 'vegan' && row.veganStatus !== 'vegan') return false;
        if (
          statusFilter === 'vegetarian' &&
          row.vegetarianStatus !== 'vegetarian' &&
          row.veganStatus !== 'vegan'
        ) {
          return false;
        }
        if (statusFilter === 'marked_safe' && row.pantryStatus !== 'safe') return false;
        if (statusFilter === 'marked_avoid' && row.pantryStatus !== 'avoid') return false;
        if (statusFilter === 'marked_details' && row.pantryStatus !== 'details') return false;

        if (q) {
          const hay = `${row.item.productName} ${row.item.brand} ${row.item.barcode} ${row.productType} ${row.item.product.ingredientsText}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const safeA = parseScannedAtMs(a.item.scannedAt);
        const safeB = parseScannedAtMs(b.item.scannedAt);

        if (sortBy === 'oldest') {
          if (safeA !== safeB) return safeA - safeB;
          return b.idx - a.idx;
        }
        if (sortBy === 'name_asc') {
          const cmp = a.item.productName.localeCompare(b.item.productName, undefined, {
            sensitivity: 'base',
          });
          if (cmp !== 0) return cmp;
          return safeB !== safeA ? safeB - safeA : a.idx - b.idx;
        }
        if (sortBy === 'name_desc') {
          const cmp = b.item.productName.localeCompare(a.item.productName, undefined, {
            sensitivity: 'base',
          });
          if (cmp !== 0) return cmp;
          return safeB !== safeA ? safeB - safeA : a.idx - b.idx;
        }
        if (sortBy === 'safe_first') {
          const rankDiff =
            getSafetyRank(a.pantryStatus, a.verdict) -
            getSafetyRank(b.pantryStatus, b.verdict);
          if (rankDiff !== 0) return rankDiff;
          return safeB !== safeA ? safeB - safeA : a.idx - b.idx;
        }
        if (sortBy === 'avoid_first') {
          const rankDiff =
            getSafetyRank(b.pantryStatus, b.verdict) -
            getSafetyRank(a.pantryStatus, a.verdict);
          if (rankDiff !== 0) return rankDiff;
          return safeB !== safeA ? safeB - safeA : a.idx - b.idx;
        }
        if (safeB !== safeA) return safeB - safeA;
        return a.idx - b.idx;
      });
  }, [evaluated, selectedType, statusFilter, searchQuery, sortBy]);

  const pageSize = viewMode === 'tiles' ? 12 : 10;

  // Reset to page 1 when filters/search/sort/view change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedType, statusFilter, sortBy, viewMode]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const paginatedRows = useMemo(
    () => filtered.slice(startIndex, startIndex + pageSize),
    [filtered, startIndex, pageSize]
  );

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  useLayoutEffect(() => {
    if (!pendingPageScrollRef.current) return;
    pendingPageScrollRef.current = false;
    scrollToElementTop(resultsTopRef.current);
  }, [safeCurrentPage]);

  const handleExportCsv = () => {
    const header = [
      'Barcode',
      'Product Name',
      'Brand',
      'Product Type',
      'Verdict',
      'Vegetarian',
      'Vegan',
      'Matched Triggers',
      'Personal Mark',
      'Note',
      'Scanned At',
    ];
    const escapeCsv = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = filtered.map((row) => [
      row.item.barcode,
      row.item.productName,
      row.item.brand,
      row.productType,
      row.verdict,
      row.vegetarianStatus,
      row.veganStatus,
      row.matchedTriggerNames.join('; '),
      row.pantryStatus,
      row.note,
      row.item.scannedAt,
    ]);
    const csv = [header, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cinnanone-history-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const statusChips = [
    { id: 'all', label: 'All' },
    { id: 'safe', label: 'Safe' },
    { id: 'flagged', label: 'Flagged' },
    { id: 'non_food', label: 'Non-Food' },
    { id: 'vegan', label: 'Vegan' },
    { id: 'vegetarian', label: 'Vegetarian' },
    { id: 'marked_safe', label: 'Marked Safe' },
    { id: 'marked_avoid', label: 'Marked Avoid' },
    { id: 'marked_details', label: 'Needs Details' },
  ] as const;

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) + (selectedType !== 'All' ? 1 : 0);

  const activeStatusLabel =
    statusFilter !== 'all'
      ? statusChips.find((c) => c.id === statusFilter)?.label || statusFilter
      : null;

  return (
    <div className="space-y-3">
      {/* History Controls Card */}
      <section className="bg-white rounded-3xl p-3 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display truncate tabular-nums">
              Scan History
              {history.length > 0 && (
                <span className="text-[#646E68] font-bold text-sm ml-1">
                  ({history.length})
                </span>
              )}
            </h2>
            <span className="hidden sm:inline text-xs font-medium text-[#646E68] truncate">
              · {profile.name}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {history.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  title="Export scan history CSV"
                  aria-label="Export scan history CSV"
                  className="min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                  <span className="hidden sm:inline">Export</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll((prev) => !prev)}
                  aria-expanded={confirmClearAll}
                  title="Clear all scan history"
                  aria-label="Clear all scan history"
                  className={`min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    confirmClearAll
                      ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#9E3E14]'
                      : 'bg-[#FAF7F2] hover:bg-[#C85A28]/12 border-[#DDD6C9] text-[#646E68] hover:text-[#9E3E14]'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Clear All</span>
                </button>
              </>
            )}

            {!isSignedIn && (
              <button
                type="button"
                onClick={onSignIn}
                title="Sign in to sync scan history"
                aria-label="Sign in to sync"
                className="min-h-[36px] min-w-[36px] px-2.5 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Sign In</span>
              </button>
            )}
          </div>
        </div>

        {confirmClearAll && history.length > 0 && (
          <div
            role="alert"
            className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
          >
            <span className="text-xs font-semibold text-[#8A320C]">
              Clear all {history.length} scans and marks from history?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAllScans();
                  setConfirmClearAll(false);
                }}
                className="min-h-[34px] px-3.5 py-1.5 rounded-xl bg-[#C85A28] text-white text-xs font-bold hover:brightness-110 whitespace-nowrap"
              >
                Yes, Clear All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="min-h-[34px] px-3 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-[#1E2421] text-xs font-semibold hover:bg-[#FAF7F2] whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div className="space-y-2">
            {/* Single-row Search + Filters + Sort + List/Tiles */}
            <div className="flex items-center gap-1 sm:gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  inputMode="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search scans..."
                  aria-label="Search scan history"
                  className={`w-full min-h-[38px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 ${
                    searchQuery ? 'pr-7' : 'pr-2'
                  } text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear history search"
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                aria-expanded={showFilters}
                aria-label={
                  activeFilterCount > 0
                    ? `Filters (${activeFilterCount} active)`
                    : 'Filters'
                }
                title="Filter scan history"
                className={`min-h-[38px] min-w-[38px] px-2 sm:px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 transition-colors whitespace-nowrap tabular-nums ${
                  showFilters || activeFilterCount > 0
                    ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                    : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Filters</span>
                {activeFilterCount > 0 && (
                  <span className="text-[10px] font-extrabold leading-none">
                    <span className="sm:hidden">{activeFilterCount}</span>
                    <span className="hidden sm:inline">({activeFilterCount})</span>
                  </span>
                )}
              </button>

              <CompactSortButton
                value={sortBy}
                defaultValue="newest"
                options={HISTORY_SORT_OPTIONS}
                onChange={setSortBy}
                ariaLabel="Sort scan history"
                minHeightClass="min-h-[38px]"
                compactOnMobile
              />

              <div
                role="group"
                aria-label="History view mode"
                className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 shrink-0"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === 'list'}
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  title="List view"
                  className={`min-h-[34px] px-1.5 sm:px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    viewMode === 'list'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">List</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'tiles'}
                  onClick={() => setViewMode('tiles')}
                  aria-label="Tiles view"
                  title="Tiles view"
                  className={`min-h-[34px] px-1.5 sm:px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    viewMode === 'tiles'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Tiles</span>
                </button>
              </div>
            </div>

            {!showFilters && (activeFilterCount > 0 || sortBy !== 'newest') && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68] px-0.5">
                <span className="truncate">
                  Showing:{' '}
                  <strong className="text-[#146C43]">
                    {[
                      activeStatusLabel,
                      selectedType !== 'All' ? selectedType : null,
                      sortBy !== 'newest'
                        ? `Sorted: ${
                            HISTORY_SORT_OPTIONS.find((opt) => opt.value === sortBy)?.label || ''
                          }`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setSelectedType('All');
                    setSortBy('newest');
                  }}
                  className="font-bold text-[#9E3E14] hover:underline shrink-0"
                >
                  Reset
                </button>
              </div>
            )}

            {showFilters && (
              <div className="space-y-2 pt-2 border-t border-[#F1ECE3]">
                <div
                  role="group"
                  aria-label="Filter by safety or mark"
                  className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
                >
                  {statusChips.map((chip) => {
                    const selected = statusFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setStatusFilter(chip.id)}
                        className={`shrink-0 min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-[#146C43] text-white'
                            : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3" />}
                        {chip.label}
                      </button>
                    );
                  })}
                </div>

                {availableTypes.length > 0 && (
                  <div
                    role="group"
                    aria-label="Filter by product category"
                    className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
                  >
                    <button
                      type="button"
                      aria-pressed={selectedType === 'All'}
                      onClick={() => setSelectedType('All')}
                      className={`shrink-0 min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap tabular-nums ${
                        selectedType === 'All'
                          ? 'bg-[#146C43] text-white'
                          : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                      }`}
                    >
                      All Categories ({history.length})
                    </button>
                    {availableTypes.map((type) => {
                      const active = selectedType === type;
                      const count = typeCounts.get(type) || 0;
                      return (
                        <button
                          key={type}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedType(active ? 'All' : type)}
                          className={`shrink-0 min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap tabular-nums ${
                            active
                              ? 'bg-[#146C43] text-white'
                              : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                          }`}
                        >
                          {type} ({count})
                        </button>
                      );
                    })}
                  </div>
                )}

                <p className="sm:hidden text-[11px] text-[#646E68] pt-1 border-t border-[#F1ECE3]">
                  Profile: <strong className="text-[#1E2421]">{profile.name}</strong>
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {/* History Log List */}
      {history.length === 0 ? (
        <section className="bg-white rounded-3xl p-5 border border-[#EAE4D9] text-center space-y-2.5">
          <div className="w-10 h-10 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] text-[#146C43] flex items-center justify-center mx-auto">
            <History className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-extrabold text-[#1E2421]">No scan history yet</h3>
          <p className="text-xs text-[#646E68] max-w-xs mx-auto">
            Everything you scan or check is logged here automatically with your Safe/Avoid marks.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={onGoToScanner}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold transition-colors whitespace-nowrap"
            >
              Scan a Barcode
            </button>
          </div>
        </section>
      ) : filtered.length === 0 ? (
        <section className="bg-white rounded-3xl p-5 border border-[#EAE4D9] text-center space-y-2">
          <p className="text-xs font-bold text-[#1E2421]">
            No history items match your filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedType('All');
              setStatusFilter('all');
              setSearchQuery('');
            }}
            className="px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] hover:bg-[#EFEAE1]"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <section ref={resultsTopRef} className="space-y-3">
          <div
            className={
              viewMode === 'tiles'
                ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 items-stretch'
                : 'grid grid-cols-1 md:grid-cols-2 gap-3 items-start'
            }
          >
            {paginatedRows.map((row) => {
              if (viewMode === 'tiles') {
                return (
                  <div
                    key={row.item.barcode}
                    className="bg-white rounded-2xl p-2.5 sm:p-3 border border-[#EAE4D9] shadow-2xs flex flex-col justify-between gap-2 min-w-0 hover:border-[#CFC7B8] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectScan(row.item)}
                      className="text-left space-y-2 w-full"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                          {row.item.thumbnailUrl ? (
                            <img
                              src={row.item.thumbnailUrl}
                              alt={row.item.productName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain p-1"
                            />
                          ) : (
                            <Package className="w-4 h-4 text-[#8C948F]" />
                          )}
                        </div>
                        <StatusBadge status={row.verdict} />
                      </div>

                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                          {row.item.productName}
                        </div>
                        <div className="text-[10px] text-[#646E68] truncate">
                          {[row.item.brand, row.productType, row.isNonFood ? 'Non-Food' : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                        {row.matchedTriggerNames.length > 0 && (
                          <div
                            className={`text-[10px] font-semibold truncate ${
                              row.hasDirectMatch ? 'text-[#B04819]' : 'text-amber-800'
                            }`}
                          >
                            Flagged: {row.matchedTriggerNames.join(', ')}
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-1.5 text-[10px] tabular-nums min-w-0">
                        <span
                          className={`font-bold truncate ${
                            row.pantryStatus === 'safe'
                              ? 'text-[#146C43]'
                              : row.pantryStatus === 'avoid'
                                ? 'text-[#B04819]'
                                : row.pantryStatus === 'details'
                                  ? 'text-amber-700'
                                  : 'text-[#8A928D] font-medium'
                          }`}
                        >
                          {row.pantryStatus === 'safe'
                            ? 'Marked Safe'
                            : row.pantryStatus === 'avoid'
                              ? 'Marked Avoid'
                              : row.pantryStatus === 'details'
                                ? 'Needs Details'
                                : formatDateLabel(row.item.scannedAt)}
                        </span>
                        {(row.pantryStatus === 'safe' ||
                          row.pantryStatus === 'avoid' ||
                          row.pantryStatus === 'details') && (
                          <span className="text-[9px] text-[#8A928D] shrink-0">
                            {formatDateLabel(row.item.scannedAt)}
                          </span>
                        )}
                      </div>

                      <div className="pt-1.5 border-t border-[#F1ECE3] flex items-center justify-between gap-1">
                        {onUpdateProduct && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBarcode(row.item.barcode);
                              setEditName(row.item.product.name || row.item.productName);
                              setEditBrand(row.item.product.brand || row.item.brand || '');
                              setEditCategory(row.item.product.customProductType || '');
                            }}
                            aria-label={`Edit name and category for ${row.item.productName}`}
                            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70 flex items-center justify-center shrink-0 transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onToggleRestockProduct && (
                          <button
                            type="button"
                            onClick={() => onToggleRestockProduct(row.item.product)}
                            aria-pressed={Boolean(restockBarcodes?.has(row.item.barcode))}
                            aria-label={
                              restockBarcodes?.has(row.item.barcode)
                                ? `Remove ${row.item.productName} from Shopping List`
                                : `Add ${row.item.productName} to Shopping List`
                            }
                            title={
                              restockBarcodes?.has(row.item.barcode)
                                ? 'On Shopping List'
                                : 'Add to Shopping List'
                            }
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                              restockBarcodes?.has(row.item.barcode)
                                ? 'text-[#146C43] bg-[#E7F2EC]'
                                : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70'
                            }`}
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onToggleLikeProduct && (
                          <button
                            type="button"
                            onClick={() => onToggleLikeProduct(row.item.product)}
                            aria-pressed={Boolean(likedBarcodes?.has(row.item.barcode))}
                            aria-label={
                              likedBarcodes?.has(row.item.barcode)
                                ? `Remove ${row.item.productName} from Price Watch`
                                : `Add ${row.item.productName} to Price Watch`
                            }
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                              likedBarcodes?.has(row.item.barcode)
                                ? 'text-[#C85A28] bg-[#C85A28]/12'
                                : 'text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10'
                            }`}
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${
                                likedBarcodes?.has(row.item.barcode) ? 'fill-[#C85A28]' : ''
                              }`}
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteScan(row.item.barcode)}
                          aria-label={`Remove ${row.item.productName} from history`}
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-full text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center shrink-0 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={row.item.barcode}
                  className="bg-white rounded-2xl p-2.5 sm:p-3 border border-[#EAE4D9] shadow-2xs space-y-2 hover:border-[#CFC7B8] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectScan(row.item)}
                    className="flex items-start gap-3 w-full text-left"
                  >
                    <div className="w-12 h-12 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                      {row.item.thumbnailUrl ? (
                        <img
                          src={row.item.thumbnailUrl}
                          alt={row.item.productName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain p-1"
                        />
                      ) : (
                        <Package className="w-5 h-5 text-[#8C948F]" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                          {row.item.productName}
                        </span>
                        <StatusBadge status={row.verdict} />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#646E68]">
                        {row.item.brand && (
                          <>
                            <span className="font-semibold text-[#1E2421]">{row.item.brand}</span>
                            <span>·</span>
                          </>
                        )}
                        <span>{row.productType}</span>
                        {row.isNonFood && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-[#4B544F]">Non-Food</span>
                          </>
                        )}
                      </div>

                      <DietaryTicks suitability={row.dietarySuitability} compact />

                      {row.matchedTriggerNames.length > 0 && (
                        <p
                          className={`text-[11px] font-semibold ${
                            row.hasDirectMatch ? 'text-[#B04819]' : 'text-amber-800'
                          }`}
                        >
                          Flagged: {row.matchedTriggerNames.join(', ')}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-[#8A928D]">
                        <span className="font-mono tabular-nums">{row.item.barcode}</span>
                        <span>·</span>
                        <span>Scanned {formatDateLabel(row.item.scannedAt)}</span>
                        {row.note && (
                          <>
                            <span>·</span>
                            <span className="text-[#4B544F] italic">{row.note}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>

                  {/* Personal Mark Quick Toggles + Compact Action Icons */}
                  <div className="pt-2 border-t border-[#F1ECE3] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-pressed={row.pantryStatus === 'safe'}
                        onClick={() =>
                          row.pantryStatus === 'safe'
                            ? onRemovePantryMark(row.item.barcode)
                            : onSavePantryMark(row.item.product, 'safe', row.note)
                        }
                        className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                          row.pantryStatus === 'safe'
                            ? 'bg-[#146C43] text-white'
                            : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#1E2421] hover:bg-[#E7F2EC]'
                        }`}
                      >
                        <BookmarkCheck className="w-3 h-3" />
                        Safe
                      </button>

                      <button
                        type="button"
                        aria-pressed={row.pantryStatus === 'avoid'}
                        onClick={() =>
                          row.pantryStatus === 'avoid'
                            ? onRemovePantryMark(row.item.barcode)
                            : onSavePantryMark(row.item.product, 'avoid', row.note)
                        }
                        className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                          row.pantryStatus === 'avoid'
                            ? 'bg-[#C85A28] text-white'
                            : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#1E2421] hover:bg-[#C85A28]/15'
                        }`}
                      >
                        <BookmarkX className="w-3 h-3" />
                        Avoid
                      </button>

                      <button
                        type="button"
                        aria-pressed={row.pantryStatus === 'details'}
                        onClick={() =>
                          row.pantryStatus === 'details'
                            ? onRemovePantryMark(row.item.barcode)
                            : onSavePantryMark(row.item.product, 'details', row.note)
                        }
                        className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                          row.pantryStatus === 'details'
                            ? 'bg-amber-500 text-[#1E2421]'
                            : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#1E2421] hover:bg-amber-500/15'
                        }`}
                      >
                        <AlertCircle className="w-3 h-3" />
                        Details
                      </button>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {onUpdateProduct && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editingBarcode === row.item.barcode) {
                              setEditingBarcode(null);
                              return;
                            }
                            setEditingBarcode(row.item.barcode);
                            setEditName(row.item.product.name || row.item.productName);
                            setEditBrand(row.item.product.brand || row.item.brand || '');
                            setEditCategory(row.item.product.customProductType || '');
                          }}
                          aria-expanded={editingBarcode === row.item.barcode}
                          aria-label={`Edit name and category for ${row.item.productName}`}
                          title="Edit name or category"
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                            editingBarcode === row.item.barcode
                              ? 'text-[#146C43] bg-[#E7F2EC]'
                              : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {onToggleRestockProduct && (
                        <button
                          type="button"
                          onClick={() => onToggleRestockProduct(row.item.product)}
                          aria-pressed={Boolean(restockBarcodes?.has(row.item.barcode))}
                          aria-label={
                            restockBarcodes?.has(row.item.barcode)
                              ? `Remove ${row.item.productName} from Shopping List`
                              : `Add ${row.item.productName} to Shopping List`
                          }
                          title={
                            restockBarcodes?.has(row.item.barcode)
                              ? 'On Shopping List'
                              : 'Add to Shopping List'
                          }
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                            restockBarcodes?.has(row.item.barcode)
                              ? 'text-[#146C43] bg-[#E7F2EC]'
                              : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70'
                          }`}
                        >
                          <ShoppingBag className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {onToggleLikeProduct && (
                        <button
                          type="button"
                          onClick={() => onToggleLikeProduct(row.item.product)}
                          aria-pressed={Boolean(likedBarcodes?.has(row.item.barcode))}
                          aria-label={
                            likedBarcodes?.has(row.item.barcode)
                              ? `Remove ${row.item.productName} from Price Watch`
                              : `Add ${row.item.productName} to Price Watch`
                          }
                          title={
                            likedBarcodes?.has(row.item.barcode)
                              ? 'In Price Watch for Price Check'
                              : 'Heart to track price in Price Watch'
                          }
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                            likedBarcodes?.has(row.item.barcode)
                              ? 'text-[#C85A28] bg-[#C85A28]/12'
                              : 'text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10'
                          }`}
                        >
                          <Heart
                            className={`w-3.5 h-3.5 ${
                              likedBarcodes?.has(row.item.barcode) ? 'fill-[#C85A28]' : ''
                            }`}
                          />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDeleteScan(row.item.barcode)}
                        aria-label={`Remove ${row.item.productName} from history`}
                        title="Remove from history"
                        className="w-8 h-8 rounded-full text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filtered.length > 0 && (
            <div className="bg-white rounded-2xl p-3 border border-[#EAE4D9] flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[#646E68] font-medium tabular-nums">
                Showing {startIndex + 1}–{Math.min(startIndex + pageSize, filtered.length)} of{' '}
                {filtered.length}
                {totalPages > 1 ? ` · Page ${safeCurrentPage} of ${totalPages}` : ''}
              </div>

              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => {
                      pendingPageScrollRef.current = true;
                      setCurrentPage((p) => Math.max(1, p - 1));
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-45 border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => {
                      pendingPageScrollRef.current = true;
                      setCurrentPage((p) => Math.min(totalPages, p + 1));
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-45 border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    Next
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Scan Trends & Metrics (Below Scan History) */}
      <ScanTrends
        rows={trendRows}
        selectedCategory={selectedType}
        onSelectCategory={setSelectedType}
      />

      {/* Edit Name & Category Modal */}
      {onUpdateProduct &&
        editingBarcode &&
        (() => {
          const editingRow = evaluated.find((r) => r.item.barcode === editingBarcode);
          if (!editingRow) return null;
          const detected = classifyProductType({
            ...editingRow.item.product,
            name: editName.trim() || editingRow.item.product.name,
            customProductType: undefined,
          });
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-history-product-title"
              onClick={() => setEditingBarcode(null)}
              className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-3xl p-5 border border-[#EAE4D9] shadow-2xl space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3
                    id="edit-history-product-title"
                    className="text-base font-extrabold text-[#1E2421] font-display"
                  >
                    Edit Name &amp; Category
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingBarcode(null)}
                    aria-label="Close modal"
                    className="w-9 h-9 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const nextName = editName.trim() || editingRow.item.product.name;
                    const nextBrand = editBrand.trim();
                    const nextCustomType = editCategory || undefined;
                    onUpdateProduct({
                      ...editingRow.item.product,
                      name: nextName,
                      brand: nextBrand,
                      customProductType: nextCustomType,
                      lastModifiedAt: new Date().toISOString(),
                      isUserUpdated: true,
                    });
                    setEditingBarcode(null);
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label
                      htmlFor="modal-hist-name"
                      className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                    >
                      Product Name
                    </label>
                    <input
                      id="modal-hist-name"
                      type="text"
                      required
                      maxLength={200}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Correct product name"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white text-xs font-semibold text-[#1E2421] outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="modal-hist-brand"
                      className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                    >
                      Brand
                    </label>
                    <input
                      id="modal-hist-brand"
                      type="text"
                      maxLength={150}
                      value={editBrand}
                      onChange={(e) => setEditBrand(e.target.value)}
                      placeholder="Optional brand"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white text-xs font-semibold text-[#1E2421] outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="modal-hist-cat"
                      className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                    >
                      Category
                    </label>
                    <select
                      id="modal-hist-cat"
                      value={editCategory}
                      onChange={(e) => setEditCategory((e.target.value as ProductType) || '')}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white text-xs font-semibold text-[#1E2421] outline-none"
                    >
                      <option value="">Auto-detect ({detected})</option>
                      <optgroup label="Food &amp; Drink">
                        {FOOD_PRODUCT_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Personal Care &amp; Health (Non-Food)">
                        {NON_FOOD_PRODUCT_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setEditingBarcode(null)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-semibold text-[#1E2421] hover:bg-[#EFEAE1] whitespace-nowrap"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] px-5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold whitespace-nowrap"
                    >
                      Save Changes
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}
    </div>
  );
};
