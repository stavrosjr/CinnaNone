import React, { useEffect, useMemo, useState } from 'react';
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
  Trash2,
} from 'lucide-react';
import {
  analyzeProduct,
  classifyProductType,
  FOOD_PRODUCT_TYPES,
  formatTriggerDisplayNames,
  NON_FOOD_PRODUCT_TYPES,
  PRODUCT_TYPES,
} from '../lib/allergenEngine';
import { loadHistoryViewMode, saveHistoryViewMode } from '../lib/storage';
import type {
  PantryMark,
  ProductData,
  ProductType,
  ScanHistoryItem,
  UserProfile,
} from '../types/allergen';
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
  userEmail,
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
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<ProductType | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [viewMode, setViewMode] = useState<'list' | 'tiles'>(() => loadHistoryViewMode());
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [editingBarcode, setEditingBarcode] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editCategory, setEditCategory] = useState<ProductType | ''>('');

  useEffect(() => {
    saveHistoryViewMode(viewMode);
  }, [viewMode]);

  const evaluated = useMemo(() => {
    return history.map((item) => {
      const analysis = analyzeProduct(item.product, profile);
      const pantry = pantryMarks[item.barcode];
      return {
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
      .sort((a, b) => b.item.scannedAt.localeCompare(a.item.scannedAt));
  }, [evaluated, selectedType, statusFilter, searchQuery]);

  const pageSize = viewMode === 'tiles' ? 12 : 10;

  // Reset to page 1 when filters/search/view change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedType, statusFilter, viewMode]);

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

  return (
    <div className="space-y-4">
      {/* History Controls Card */}
      <section className="bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight">
              Scan History ({history.length})
            </h2>
            <p className="text-xs text-[#646E68]">
              Log of everything scanned · <span className="font-semibold text-[#1E2421]">{profile.name}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {history.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-[#1E2421] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll((prev) => !prev)}
                  className="px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#C85A28]/15 border border-[#E4DDD0] text-[#646E68] hover:text-[#B04819] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              </>
            )}

            {!isSignedIn ? (
              <button
                type="button"
                onClick={onSignIn}
                className="px-3 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Cloud className="w-3.5 h-3.5" />
                Sign In to Sync
              </button>
            ) : (
              <span className="px-2.5 py-1.5 rounded-xl bg-[#E7F2EC] text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap">
                <Cloud className="w-3.5 h-3.5" />
                {userEmail || 'Synced'}
              </span>
            )}
          </div>
        </div>

        {confirmClearAll && history.length > 0 && (
          <div
            role="alert"
            className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5"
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
                className="px-3.5 py-1.5 rounded-xl bg-[#C85A28] text-white text-xs font-bold hover:brightness-110 whitespace-nowrap"
              >
                Yes, Clear All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="px-3 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-[#1E2421] text-xs font-semibold hover:bg-[#FAF7F2] whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-[#F1ECE3]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#8C948F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search scan history by name, brand, or ingredient..."
                className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-9 pr-3.5 py-2.5 text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all"
              />
            </div>

            {/* Product Type Filter Chips */}
            <div className="space-y-1.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E7771]">
                Product Type
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedType('All')}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    selectedType === 'All'
                      ? 'bg-[#146C43] text-white'
                      : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                  }`}
                >
                  {selectedType === 'All' && <Check className="w-3 h-3" />}
                  All ({history.length})
                </button>

                {availableTypes.map((type) => {
                  const selected = selectedType === type;
                  const count = typeCounts.get(type) || 0;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSelectedType(selected ? 'All' : type)}
                      className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#146C43] text-white'
                          : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                      {type} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Verdict & Personal Mark Filter Chips + View Mode Toggle */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5 flex-1">
                {statusChips.map((chip) => {
                  const selected = statusFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setStatusFilter(chip.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#E7F2EC] text-[#146C43] border border-[#146C43]/30'
                          : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#646E68] hover:bg-[#EFEAE1]'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                      {chip.label}
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label="History view mode"
                className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 shrink-0 self-start"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === 'list'}
                  onClick={() => setViewMode('list')}
                  title="Compact list view"
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    viewMode === 'list'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>List</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'tiles'}
                  onClick={() => setViewMode('tiles')}
                  title="Tile grid view"
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    viewMode === 'tiles'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Tiles</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* History Log List */}
      {history.length === 0 ? (
        <section className="bg-white rounded-3xl p-7 border border-[#EAE4D9] text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] text-[#146C43] flex items-center justify-center mx-auto">
            <History className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-extrabold text-[#1E2421]">No scan history yet</h3>
          <p className="text-xs text-[#646E68] max-w-xs mx-auto">
            Everything you scan or check is logged here automatically with your Safe/Avoid marks.
          </p>
          <button
            type="button"
            onClick={onGoToScanner}
            className="px-5 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold transition-colors"
          >
            Scan a Barcode
          </button>
        </section>
      ) : filtered.length === 0 ? (
        <section className="bg-white rounded-3xl p-6 border border-[#EAE4D9] text-center space-y-2.5">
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
        <section className="space-y-3">
          <div className={viewMode === 'tiles' ? 'grid grid-cols-2 gap-2.5' : 'space-y-2.5'}>
            {paginatedRows.map((row) => {
              const isEditingThis = editingBarcode === row.item.barcode;

              if (viewMode === 'tiles' && !isEditingThis) {
                return (
                  <div
                    key={row.item.barcode}
                    className="bg-white rounded-2xl p-3 border border-[#EAE4D9] shadow-2xs flex flex-col justify-between gap-2 hover:border-[#CFC7B8] transition-colors"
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
                        <div className="flex flex-wrap items-center gap-1 text-[10px] text-[#646E68]">
                          <span className="truncate">
                            {[row.item.brand, row.productType].filter(Boolean).join(' · ')}
                          </span>
                          {row.isNonFood && (
                            <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[9px] font-bold shrink-0">
                              Non-Food
                            </span>
                          )}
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

                    <div className="pt-1.5 border-t border-[#F1ECE3] flex items-center justify-between gap-1">
                      <span className="text-[10px] text-[#8A928D] truncate tabular-nums">
                        {row.pantryStatus === 'safe'
                          ? 'Safe'
                          : row.pantryStatus === 'avoid'
                            ? 'Avoid'
                            : row.pantryStatus === 'details'
                              ? 'Details'
                              : formatDateLabel(row.item.scannedAt)}
                      </span>

                      <div className="flex items-center gap-0.5 shrink-0">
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
                            className="w-8 h-8 rounded-full text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70 flex items-center justify-center transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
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
                          className="w-8 h-8 rounded-full text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center transition-colors"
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
                  className={`bg-white rounded-2xl p-3.5 border border-[#EAE4D9] shadow-2xs space-y-2.5 hover:border-[#CFC7B8] transition-colors ${
                    viewMode === 'tiles' ? 'col-span-2' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectScan(row.item)}
                      className="flex items-start gap-3 flex-1 min-w-0 text-left"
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

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#646E68]">
                          {row.item.brand && (
                            <span className="font-semibold text-[#1E2421]">{row.item.brand}</span>
                          )}
                          <span>{row.productType}</span>
                          {row.isNonFood && (
                            <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                              Non-Food
                            </span>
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

                    <div className="flex flex-col items-center gap-1 shrink-0">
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
                          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                            editingBarcode === row.item.barcode
                              ? 'text-[#146C43] bg-[#E7F2EC]'
                              : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#E7F2EC]/70'
                          }`}
                        >
                          <Edit3 className="w-4 h-4" />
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
                          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                            likedBarcodes?.has(row.item.barcode)
                              ? 'text-[#C85A28] bg-[#C85A28]/12'
                              : 'text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10'
                          }`}
                        >
                          <Heart
                            className={`w-4 h-4 ${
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
                        className="w-9 h-9 rounded-full text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {onUpdateProduct && editingBarcode === row.item.barcode && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextName = editName.trim() || row.item.product.name;
                        const nextBrand = editBrand.trim();
                        const nextCustomType = editCategory || undefined;
                        onUpdateProduct({
                          ...row.item.product,
                          name: nextName,
                          brand: nextBrand,
                          customProductType: nextCustomType,
                          lastModifiedAt: new Date().toISOString(),
                          isUserUpdated: true,
                        });
                        setEditingBarcode(null);
                      }}
                      className="rounded-2xl bg-[#FAF7F2] border border-[#E4DDD0] p-3 space-y-2.5"
                    >
                      <div className="text-[11px] font-extrabold text-[#1E2421]">
                        Edit Name &amp; Category
                      </div>
                      <div className="space-y-2">
                        <div>
                          <label
                            htmlFor={`hist-name-${row.item.barcode}`}
                            className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                          >
                            Product Name
                          </label>
                          <input
                            id={`hist-name-${row.item.barcode}`}
                            type="text"
                            required
                            maxLength={200}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            placeholder="Correct product name"
                            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs font-semibold text-[#1E2421] outline-none"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label
                              htmlFor={`hist-brand-${row.item.barcode}`}
                              className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                            >
                              Brand
                            </label>
                            <input
                              id={`hist-brand-${row.item.barcode}`}
                              type="text"
                              maxLength={150}
                              value={editBrand}
                              onChange={(e) => setEditBrand(e.target.value)}
                              placeholder="Optional brand"
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs font-semibold text-[#1E2421] outline-none"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`hist-cat-${row.item.barcode}`}
                              className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                            >
                              Category
                            </label>
                            <select
                              id={`hist-cat-${row.item.barcode}`}
                              value={editCategory}
                              onChange={(e) =>
                                setEditCategory((e.target.value as ProductType) || '')
                              }
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs font-semibold text-[#1E2421] outline-none"
                            >
                              {(() => {
                                const detected = classifyProductType({
                                  ...row.item.product,
                                  name: editName.trim() || row.item.product.name,
                                  customProductType: undefined,
                                });
                                return <option value="">Auto-detect ({detected})</option>;
                              })()}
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
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditingBarcode(null)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#DDD6C9] text-xs font-semibold text-[#1E2421] hover:bg-[#EFEAE1] whitespace-nowrap"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold whitespace-nowrap"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Personal Mark Status & Quick Toggle Row */}
                  <div className="pt-2 border-t border-[#F1ECE3] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold">
                      {row.pantryStatus === 'safe' ? (
                        <span className="inline-flex items-center gap-1 text-[#146C43]">
                          <BookmarkCheck className="w-3.5 h-3.5" />
                          Marked Safe by you
                        </span>
                      ) : row.pantryStatus === 'avoid' ? (
                        <span className="inline-flex items-center gap-1 text-[#B04819]">
                          <BookmarkX className="w-3.5 h-3.5" />
                          Marked Avoid by you
                        </span>
                      ) : row.pantryStatus === 'details' ? (
                        <span className="inline-flex items-center gap-1 text-amber-800">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Needs further details
                        </span>
                      ) : (
                        <span className="text-[#8A928D] font-medium">Not marked yet</span>
                      )}
                    </span>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          row.pantryStatus === 'safe'
                            ? onRemovePantryMark(row.item.barcode)
                            : onSavePantryMark(row.item.product, 'safe', row.note)
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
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
                        onClick={() =>
                          row.pantryStatus === 'avoid'
                            ? onRemovePantryMark(row.item.barcode)
                            : onSavePantryMark(row.item.product, 'avoid', row.note)
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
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
                        onClick={() =>
                          row.pantryStatus === 'details'
                            ? onRemovePantryMark(row.item.barcode)
                            : onSavePantryMark(row.item.product, 'details', row.note)
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                          row.pantryStatus === 'details'
                            ? 'bg-amber-500 text-[#1E2421]'
                            : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#1E2421] hover:bg-amber-500/15'
                        }`}
                      >
                        <AlertCircle className="w-3 h-3" />
                        Details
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
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-45 border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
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
    </div>
  );
};
