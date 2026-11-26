import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkX,
  ChevronRight,
  History,
  Package,
  Search,
} from 'lucide-react';
import { analyzeProduct, formatTriggerDisplayNames } from '../lib/allergenEngine';
import { searchOfflineProducts } from '../lib/offlineProductCache';
import type {
  PantryMark,
  ProductData,
  ScanHistoryItem,
  UserProfile,
} from '../types/allergen';
import { IngredientTextChecker } from './IngredientTextChecker';
import { DietaryTicks, StatusBadge } from './StatusBadge';

interface ProductSearchProps {
  profile: UserProfile;
  history: ScanHistoryItem[];
  pantryMarks: Record<string, PantryMark>;
  onSelectProduct: (product: ProductData) => void;
  onOpenProfile: () => void;
  mode?: 'search' | 'paste';
  onModeChange?: (mode: 'search' | 'paste') => void;
}

const SUGGESTED_SEARCHES = [
  'Lotus Biscoff',
  'Heinz Beanz',
  'Snickers',
  'Weetabix Original',
  'Jordans Muesli',
  'Colgate',
  'Nivea Lip Balm',
  'Hot Cross Buns',
  'Oat Milk',
];

export const ProductSearch: React.FC<ProductSearchProps> = ({
  profile,
  history,
  pantryMarks,
  onSelectProduct,
  onOpenProfile,
  mode = 'search',
  onModeChange,
}) => {
  const [localMode, setLocalMode] = useState<'search' | 'paste'>(mode);
  const activeMode = onModeChange ? mode : localMode;
  const setActiveMode = (next: 'search' | 'paste') => {
    if (onModeChange) {
      onModeChange(next);
    } else {
      setLocalMode(next);
    }
  };

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductData[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const isMountedRef = useRef(true);
  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, []);

  const historyByBarcode = useMemo(() => {
    const map = new Map<string, ScanHistoryItem>();
    for (const item of history) {
      map.set(item.barcode, item);
    }
    return map;
  }, [history]);

  const runSearch = async (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) {
      setError('Enter at least 2 letters to search.');
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setError(null);
    setIsSearching(true);
    setHasSearched(true);

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(clean)}`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Search failed');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;
      setResults(Array.isArray(data.products) ? data.products : []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const offlineHits = await searchOfflineProducts(clean);
      if (!isMountedRef.current || controller.signal.aborted) return;
      if (offlineHits.length > 0) {
        setResults(offlineHits);
        setError('Showing matching products from your offline shop cache.');
      } else {
        setError(
          err instanceof Error ? err.message : 'Unable to search right now.'
        );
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
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  return (
    <section className="bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight">Allergy Lookup</h2>
          <p className="text-xs text-[#646E68]">
            Check allergens, ingredients &amp; dietary safety for{' '}
            <span className="font-semibold text-[#1E2421]">{profile.name}</span>.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Allergy lookup modes"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#EFEAE1]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'search'}
            onClick={() => setActiveMode('search')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              activeMode === 'search'
                ? 'bg-white text-[#1E2421] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            Search Products
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'paste'}
            onClick={() => setActiveMode('paste')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              activeMode === 'paste'
                ? 'bg-white text-[#1E2421] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            Paste Ingredients
          </button>
        </div>
      </div>

      {activeMode === 'paste' ? (
        <IngredientTextChecker
          profile={profile}
          onOpenProfile={onOpenProfile}
          embedded
        />
      ) : (
        <>
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#8C948F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Biscoff, Heinz, Oat Milk, Colgate"
            className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-9 pr-3.5 py-2.5 text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all"
          />
        </div>
        <button
          type="submit"
          disabled={isSearching}
          className="px-4 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
        >
          {isSearching ? 'Searching...' : 'Search'}
        </button>
      </form>

      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E7771]">
          Popular Searches
        </span>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {SUGGESTED_SEARCHES.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setQuery(term);
                runSearch(term);
              }}
              className="shrink-0 px-3 py-1.5 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-semibold text-[#1E2421] transition-colors whitespace-nowrap"
            >
              {term}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 p-3.5 text-xs font-medium text-[#8A320C]"
        >
          {error}
        </div>
      )}

      {isSearching && (
        <div className="space-y-2.5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-18 rounded-2xl bg-[#FAF7F2] animate-pulse" />
          ))}
        </div>
      )}

      {!isSearching && hasSearched && results.length === 0 && !error && (
        <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-5 text-center text-xs text-[#646E68]">
          No products found for &ldquo;{query}&rdquo;. Try a shorter name or scan the barcode.
        </div>
      )}

      {!isSearching && results.length > 0 && (
        <div className="space-y-2">
          {results.map((product, index) => {
            const analysis = analyzeProduct(product, profile);
            const matchedNames = formatTriggerDisplayNames(analysis.matches);
            const hasDirectMatch = analysis.matches.some((m) => m.severity === 'direct');
            const prevScan = historyByBarcode.get(product.barcode);
            const pantryMark = Object.prototype.hasOwnProperty.call(
              pantryMarks,
              product.barcode
            )
              ? pantryMarks[product.barcode]
              : undefined;
            const markStatus = pantryMark?.status ?? prevScan?.pantryMark ?? 'none';
            return (
              <button
                key={`${product.barcode}-${index}`}
                type="button"
                onClick={() => onSelectProduct(product)}
                className="w-full text-left p-3 rounded-2xl bg-[#FAF7F2] hover:bg-[#EFEAE1]/70 border border-[#EAE4D9] transition-colors flex items-center gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-white border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                  {product.thumbnailUrl ? (
                    <img
                      src={product.thumbnailUrl}
                      alt={product.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <Package className="w-5 h-5 text-[#8C948F]" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                      {product.name}
                    </span>
                    <StatusBadge status={analysis.verdict} />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#646E68]">
                    {product.brand && (
                      <span className="font-semibold text-[#1E2421]">{product.brand}</span>
                    )}
                    <span>{analysis.productType}</span>
                    {analysis.isNonFood && (
                      <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                        Non-Food
                      </span>
                    )}
                    {product.openFactsDatabase === 'openbeautyfacts' && (
                      <span className="text-[10px] font-medium text-[#646E68]">
                        · Open Beauty Facts
                      </span>
                    )}
                    {product.openFactsDatabase === 'openproductsfacts' && (
                      <span className="text-[10px] font-medium text-[#646E68]">
                        · Open Products Facts
                      </span>
                    )}
                    {matchedNames.length > 0 && (
                      <span
                        className={`font-semibold truncate ${
                          hasDirectMatch ? 'text-[#B04819]' : 'text-amber-800'
                        }`}
                      >
                        · Flagged: {matchedNames.join(', ')}
                      </span>
                    )}
                  </div>

                  <DietaryTicks suitability={analysis.dietarySuitability} compact />

                  {(prevScan || markStatus !== 'none') && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                      {prevScan && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#E4DDD0] text-[#646E68]">
                          <History className="w-3 h-3" />
                          Already scanned
                        </span>
                      )}
                      {markStatus === 'safe' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E7F2EC] text-[#146C43]">
                          <BookmarkCheck className="w-3 h-3" />
                          Marked Safe
                        </span>
                      )}
                      {markStatus === 'avoid' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#C85A28]/15 text-[#B04819]">
                          <BookmarkX className="w-3 h-3" />
                          Marked Avoid
                        </span>
                      )}
                      {markStatus === 'details' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800">
                          <AlertCircle className="w-3 h-3" />
                          Needs Details
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <ChevronRight className="w-4 h-4 text-[#8C948F] shrink-0" />
              </button>
            );
          })}
        </div>
      )}
        </>
      )}
    </section>
  );
};
