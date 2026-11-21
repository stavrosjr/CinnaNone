import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  HelpCircle,
  Leaf,
  OctagonAlert,
  Package,
  Search,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { analyzeProduct } from '../lib/allergenEngine';
import type { ProductData, ScanVerdict, UserProfile } from '../types/allergen';

interface ProductSearchProps {
  profile: UserProfile;
  onSelectProduct: (product: ProductData) => void;
}

const SUGGESTED_SEARCHES = [
  'Lotus Biscoff',
  'Hot Cross Buns',
  'McVities Digestives',
  'Mince Pies',
  'Heinz Tomato Soup',
  'Oat Milk',
];

function getVerdictSummary(verdict: ScanVerdict) {
  switch (verdict) {
    case 'avoid':
      return {
        label: 'Avoid — Match Found',
        colorClass: 'text-[#BA1A1A]',
        Icon: OctagonAlert,
      };
    case 'hidden_risk':
      return {
        label: 'Hidden Spice / Term Risk',
        colorClass: 'text-[#8C5000]',
        Icon: TriangleAlert,
      };
    case 'may_contain':
      return {
        label: 'May Contain Traces',
        colorClass: 'text-[#8C5000]',
        Icon: AlertTriangle,
      };
    case 'safe':
      return {
        label: 'No Triggers Detected',
        colorClass: 'text-[#0D6E52]',
        Icon: ShieldCheck,
      };
    default:
      return {
        label: 'Ingredients Missing',
        colorClass: 'text-[#404943]',
        Icon: HelpCircle,
      };
  }
}

export const ProductSearch: React.FC<ProductSearchProps> = ({ profile, onSelectProduct }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductData[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const runSearch = async (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) {
      setError('Enter at least 2 characters to search UK food products.');
      return;
    }

    setError(null);
    setIsSearching(true);
    setHasSearched(true);

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Search failed');
      }
      setResults(Array.isArray(data.products) ? data.products : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to search Open Food Facts UK right now.'
      );
      setResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  return (
    <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-5">
      <div>
        <h2 className="text-xl font-bold text-[#191C1A]">Search UK Food Products</h2>
        <p className="text-sm text-[#404943] mt-1">
          Look up UK supermarket items by name or brand to check them against{' '}
          <span className="font-medium text-[#191C1A]">{profile.name}</span>.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#707973] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search UK products (e.g. Tesco Mince Pies, Biscoff, Heinz)"
            className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-[#707973]/60 text-sm text-[#191C1A] placeholder:text-[#707973] focus:outline-none focus:ring-2 focus:ring-[#0D6E52]"
          />
        </div>
        <button
          type="submit"
          disabled={isSearching}
          className="min-h-[44px] px-5 py-2 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 disabled:opacity-50 transition-all whitespace-nowrap shrink-0"
        >
          {isSearching ? 'Searching...' : 'Search UK Database'}
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[#707973]">Common UK searches:</span>
        {SUGGESTED_SEARCHES.map((term) => (
          <button
            key={term}
            type="button"
            onClick={() => {
              setQuery(term);
              runSearch(term);
            }}
            className="min-h-[36px] px-3 py-1 rounded-lg bg-[#EFF4F0] hover:bg-[#D3E8DD] text-xs font-medium text-[#191C1A] transition-colors whitespace-nowrap"
          >
            {term}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-2xl bg-[#FFDAD6] p-4 text-sm text-[#410002]">
          {error}
        </div>
      )}

      {isSearching && (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 rounded-2xl bg-[#EFF4F0] animate-pulse" />
          ))}
        </div>
      )}

      {!isSearching && hasSearched && results.length === 0 && !error && (
        <div className="rounded-2xl bg-[#EFF4F0] p-6 text-center text-sm text-[#404943]">
          No UK products matched &ldquo;{query}&rdquo;. Try a shorter brand or product name, or scan the barcode directly.
        </div>
      )}

      {!isSearching && results.length > 0 && (
        <div className="divide-y divide-[#E8EEE9] border border-[#DDE4DE] rounded-2xl overflow-hidden">
          {results.map((product, index) => {
            const analysis = analyzeProduct(product, profile);
            const summary = getVerdictSummary(analysis.verdict);
            const StatusIcon = summary.Icon;
            const matchedNames = Array.from(
              new Set(analysis.matches.map((m) => m.triggerName))
            );
            const vegLabel =
              profile.dietaryPreference !== 'none'
                ? analysis.dietarySuitability.veganStatus === 'vegan'
                  ? 'Vegan'
                  : analysis.dietarySuitability.vegetarianStatus === 'vegetarian'
                    ? 'Vegetarian'
                    : analysis.dietarySuitability.vegetarianStatus === 'non_vegetarian'
                      ? 'Non-Veg'
                      : null
                : null;

            return (
              <button
                key={`${product.barcode}-${index}`}
                type="button"
                onClick={() => onSelectProduct(product)}
                className="w-full text-left px-4 py-3.5 bg-white hover:bg-[#F7FAF7] transition-colors flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-2xl bg-[#EFF4F0] overflow-hidden flex items-center justify-center shrink-0">
                  {product.thumbnailUrl ? (
                    <img
                      src={product.thumbnailUrl}
                      alt={product.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <Package className="w-5 h-5 text-[#707973]" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-semibold text-[#191C1A] truncate">
                      {product.name}
                    </span>
                    {product.brand && (
                      <span className="text-xs text-[#404943] truncate">
                        · {product.brand}
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-medium ${summary.colorClass}`}>
                      <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                      {summary.label}
                    </span>
                    {matchedNames.length > 0 && (
                      <span className="text-[#404943] truncate">
                        · {matchedNames.join(', ')}
                      </span>
                    )}
                    <span className="text-[#707973]">· {analysis.productType}</span>
                    {vegLabel && (
                      <span className="inline-flex items-center gap-1 text-[#0D6E52] font-medium">
                        · <Leaf className="w-3 h-3" /> {vegLabel}
                      </span>
                    )}
                  </div>
                </div>

                <ChevronRight className="w-4 h-4 text-[#707973] shrink-0" />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
