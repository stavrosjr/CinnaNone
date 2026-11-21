import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkX,
  Check,
  Cloud,
  Download,
  HelpCircle,
  Leaf,
  OctagonAlert,
  Package,
  Search,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { analyzeProduct, PRODUCT_TYPES } from '../lib/allergenEngine';
import type {
  PantryMark,
  ProductType,
  ScanHistoryItem,
  ScanVerdict,
  UserProfile,
} from '../types/allergen';
import { ScanTrends } from './ScanTrends';

interface SavedScansLibraryProps {
  history: ScanHistoryItem[];
  profile: UserProfile;
  pantryMarks: Record<string, PantryMark>;
  isSignedIn: boolean;
  userEmail?: string | null;
  onSignIn: () => void;
  onSelectScan: (item: ScanHistoryItem) => void;
  onDeleteScan: (barcode: string) => void;
  onGoToScanner: () => void;
}

type StatusFilter =
  | 'all'
  | 'safe'
  | 'flagged'
  | 'vegan'
  | 'vegetarian'
  | 'marked_safe'
  | 'marked_avoid';

function formatDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getVerdictMeta(verdict: ScanVerdict) {
  switch (verdict) {
    case 'avoid':
      return { label: 'Avoid', cls: 'text-[#BA1A1A]', Icon: OctagonAlert };
    case 'hidden_risk':
      return { label: 'Hidden Risk', cls: 'text-[#8C5000]', Icon: TriangleAlert };
    case 'may_contain':
      return { label: 'May Contain', cls: 'text-[#8C5000]', Icon: AlertTriangle };
    case 'safe':
      return { label: 'Clear', cls: 'text-[#0D6E52]', Icon: ShieldCheck };
    default:
      return { label: 'Missing Ingredients', cls: 'text-[#404943]', Icon: HelpCircle };
  }
}

export const SavedScansLibrary: React.FC<SavedScansLibraryProps> = ({
  history,
  profile,
  pantryMarks,
  isSignedIn,
  userEmail,
  onSignIn,
  onSelectScan,
  onDeleteScan,
  onGoToScanner,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<ProductType | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const showDietarySuitability = profile.dietaryPreference !== 'none';

  const evaluated = useMemo(() => {
    return history.map((item) => {
      const analysis = analyzeProduct(item.product, profile);
      const pantry = pantryMarks[item.barcode];
      return {
        item,
        productType: analysis.productType,
        verdict: analysis.verdict,
        veganStatus: analysis.dietarySuitability.veganStatus,
        vegetarianStatus: analysis.dietarySuitability.vegetarianStatus,
        matchedTriggerNames: Array.from(
          new Set(analysis.matches.map((m) => m.triggerName))
        ),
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
    return evaluated.filter((row) => {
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

      if (q) {
        const hay = `${row.item.productName} ${row.item.brand} ${row.item.barcode} ${row.productType} ${row.item.product.ingredientsText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [evaluated, selectedType, statusFilter, searchQuery]);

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
    link.download = `cinnanone-scans-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const statusChips = [
    { id: 'all', label: 'All Statuses' },
    { id: 'safe', label: 'Clear / Safe' },
    { id: 'flagged', label: 'Flagged' },
    ...(showDietarySuitability
      ? [
          { id: 'vegan', label: 'Vegan' } as const,
          { id: 'vegetarian', label: 'Vegetarian' } as const,
        ]
      : []),
    { id: 'marked_safe', label: 'Saved Safe' },
    { id: 'marked_avoid', label: 'Marked Avoid' },
  ] as const;

  return (
    <div className="space-y-5">
      {/* Scan Trends Analytics (Recharts) */}
      <ScanTrends
        rows={trendRows}
        selectedCategory={selectedType}
        onSelectCategory={setSelectedType}
      />

      {/* Header & Cloud Persistence Banner */}
      <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-[#191C1A]">
              Saved Scans Library ({history.length})
            </h2>
            <p className="text-sm text-[#404943] mt-1">
              Every product you scan is saved and continuously checked against{' '}
              <span className="font-medium text-[#191C1A]">{profile.name}</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {history.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[44px] px-4 py-2 rounded-full bg-[#EFF4F0] hover:bg-[#D3E8DD] text-[#191C1A] text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                Export CSV
              </button>
            )}

            {!isSignedIn ? (
              <button
                type="button"
                onClick={onSignIn}
                className="min-h-[44px] px-5 py-2 rounded-full bg-[#0D6E52] text-white text-xs font-medium hover:brightness-110 inline-flex items-center gap-2 transition-all whitespace-nowrap"
              >
                <Cloud className="w-4 h-4" />
                Sign In to Sync Cloud
              </button>
            ) : (
              <div className="min-h-[44px] px-4 py-2 rounded-full bg-[#BCEFD8] text-[#002116] text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap">
                <Cloud className="w-4 h-4" />
                <span>Synced · {userEmail || 'Cloud Active'}</span>
              </div>
            )}
          </div>
        </div>

        {/* Search + Filter Controls */}
        {history.length > 0 && (
          <div className="space-y-4 pt-2 border-t border-[#E8EEE9]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#707973] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search saved scans by product name, brand, barcode, or ingredient..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-[#707973]/50 bg-[#F7FAF7] text-sm text-[#191C1A] placeholder:text-[#707973] focus:outline-none focus:ring-2 focus:ring-[#0D6E52] focus:bg-white"
              />
            </div>

            {/* M3 Interactive Filter Chips: Product Type */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#404943]">
                Filter by Product Type
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedType('All')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    selectedType === 'All'
                      ? 'bg-[#D3E8DD] text-[#0E2018]'
                      : 'border border-[#707973]/40 text-[#404943] hover:bg-[#EFF4F0]'
                  }`}
                >
                  {selectedType === 'All' && <Check className="w-3.5 h-3.5" />}
                  All Types ({history.length})
                </button>

                {availableTypes.map((type) => {
                  const selected = selectedType === type;
                  const count = typeCounts.get(type) || 0;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSelectedType(selected ? 'All' : type)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#D3E8DD] text-[#0E2018]'
                          : 'border border-[#707973]/40 text-[#404943] hover:bg-[#EFF4F0]'
                      }`}
                    >
                      {selected && <Check className="w-3.5 h-3.5" />}
                      {type} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* M3 Interactive Filter Chips: Status */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#404943]">
                Filter by Verdict &amp; Bookmarks
              </span>
              <div className="flex flex-wrap gap-2">
                {statusChips.map((chip) => {
                  const selected = statusFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setStatusFilter(chip.id)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#BCEFD8] text-[#002116]'
                          : 'border border-[#707973]/40 text-[#404943] hover:bg-[#EFF4F0]'
                      }`}
                    >
                      {selected && <Check className="w-3.5 h-3.5" />}
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Saved List */}
      {history.length === 0 ? (
        <section className="bg-white rounded-[28px] p-8 border border-[#DDE4DE] text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#EFF4F0] text-[#0D6E52] flex items-center justify-center mx-auto">
            <Package className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-[#191C1A]">
            No scanned products saved yet
          </h3>
          <p className="text-sm text-[#404943] max-w-md mx-auto">
            Every UK food barcode you scan or search is added here so you can build a personal safe-shopping catalogue filtered by product type.
          </p>
          <button
            type="button"
            onClick={onGoToScanner}
            className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 transition-all"
          >
            Scan Your First Barcode
          </button>
        </section>
      ) : filtered.length === 0 ? (
        <section className="bg-white rounded-[28px] p-6 border border-[#DDE4DE] text-center space-y-2">
          <p className="text-sm font-medium text-[#191C1A]">
            No saved items match your current filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedType('All');
              setStatusFilter('all');
              setSearchQuery('');
            }}
            className="min-h-[40px] px-4 py-1.5 rounded-full bg-[#EFF4F0] text-xs font-medium text-[#191C1A] hover:bg-[#D3E8DD]"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <section className="bg-white rounded-[28px] border border-[#DDE4DE] shadow-xs overflow-hidden divide-y divide-[#E8EEE9]">
          {filtered.map((row) => {
            const meta = getVerdictMeta(row.verdict);
            const StatusIcon = meta.Icon;
            const vegSummary = showDietarySuitability
              ? row.veganStatus === 'vegan'
                ? 'Vegan'
                : row.vegetarianStatus === 'vegetarian'
                  ? 'Vegetarian'
                  : row.vegetarianStatus === 'non_vegetarian'
                    ? 'Non-Veg'
                    : null
              : null;

            return (
              <div
                key={row.item.barcode}
                className="flex items-center gap-3.5 px-4 sm:px-5 py-4 hover:bg-[#F7FAF7] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectScan(row.item)}
                  className="flex items-start gap-3.5 flex-1 min-w-0 text-left"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#EFF4F0] overflow-hidden flex items-center justify-center shrink-0">
                    {row.item.thumbnailUrl ? (
                      <img
                        src={row.item.thumbnailUrl}
                        alt={row.item.productName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <Package className="w-5 h-5 text-[#707973]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-sm font-semibold text-[#191C1A] truncate">
                        {row.item.productName}
                      </span>
                      {row.item.brand && (
                        <span className="text-xs text-[#404943] truncate">
                          · {row.item.brand}
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className={`inline-flex items-center gap-1 font-semibold ${meta.cls}`}>
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                        {meta.label}
                      </span>
                      {row.matchedTriggerNames.length > 0 && (
                        <span className="text-[#404943]">
                          ({row.matchedTriggerNames.join(', ')})
                        </span>
                      )}
                      <span aria-hidden="true" className="text-[#707973]">·</span>
                      <span className="text-[#404943]">{row.productType}</span>
                      {vegSummary && (
                        <>
                          <span aria-hidden="true" className="text-[#707973]">·</span>
                          <span className="inline-flex items-center gap-1 text-[#0D6E52] font-medium">
                            <Leaf className="w-3 h-3" />
                            {vegSummary}
                          </span>
                        </>
                      )}
                      {row.pantryStatus === 'safe' && (
                        <>
                          <span aria-hidden="true" className="text-[#707973]">·</span>
                          <span className="inline-flex items-center gap-1 text-[#0D6E52] font-medium">
                            <BookmarkCheck className="w-3.5 h-3.5" />
                            Saved Safe
                          </span>
                        </>
                      )}
                      {row.pantryStatus === 'avoid' && (
                        <>
                          <span aria-hidden="true" className="text-[#707973]">·</span>
                          <span className="inline-flex items-center gap-1 text-[#BA1A1A] font-medium">
                            <BookmarkX className="w-3.5 h-3.5" />
                            Marked Avoid
                          </span>
                        </>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-[#707973]">
                      <span className="font-mono tabular-nums">EAN {row.item.barcode}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateLabel(row.item.scannedAt)}</span>
                      {row.note && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#404943] italic">{row.note}</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onDeleteScan(row.item.barcode)}
                  aria-label={`Remove ${row.item.productName} from saved scans`}
                  title="Remove from saved scans"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#707973] hover:text-[#BA1A1A] hover:bg-[#FFDAD6]/60 transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
};
