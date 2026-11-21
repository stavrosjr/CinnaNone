import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  HelpCircle,
  Leaf,
  OctagonAlert,
  Package,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { analyzeProduct } from '../lib/allergenEngine';
import type { ScanHistoryItem, ScanVerdict, UserProfile } from '../types/allergen';

interface ScanHistoryProps {
  history: ScanHistoryItem[];
  profile: UserProfile;
  onSelectHistoryItem: (item: ScanHistoryItem) => void;
  onViewAllSaved: () => void;
}

type HistoryFilter = 'all' | 'flagged' | 'safe';

function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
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
      return { label: 'Unknown', cls: 'text-[#404943]', Icon: HelpCircle };
  }
}

export const ScanHistory: React.FC<ScanHistoryProps> = ({
  history,
  profile,
  onSelectHistoryItem,
  onViewAllSaved,
}) => {
  const [filter, setFilter] = useState<HistoryFilter>('all');

  const evaluatedItems = useMemo(() => {
    return history.map((item) => {
      const liveAnalysis = analyzeProduct(item.product, profile);
      const triggerNames = Array.from(
        new Set(liveAnalysis.matches.map((m) => m.triggerName))
      );
      return {
        item,
        verdict: liveAnalysis.verdict,
        productType: liveAnalysis.productType,
        veganStatus: liveAnalysis.dietarySuitability.veganStatus,
        vegetarianStatus: liveAnalysis.dietarySuitability.vegetarianStatus,
        triggerNames,
      };
    });
  }, [history, profile]);

  const filtered = evaluatedItems
    .filter(({ verdict }) => {
      if (filter === 'flagged') {
        return verdict === 'avoid' || verdict === 'hidden_risk' || verdict === 'may_contain';
      }
      if (filter === 'safe') {
        return verdict === 'safe';
      }
      return true;
    })
    .slice(0, 6);

  if (history.length === 0) {
    return null;
  }

  return (
    <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#191C1A]">
            Recent Scans ({history.length} saved)
          </h3>
          <p className="text-xs text-[#404943]">
            Re-checked against {profile.name}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-[#EFF4F0] rounded-full">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'flagged', label: 'Flagged' },
                { id: 'safe', label: 'Clear' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white text-[#191C1A] shadow-xs'
                    : 'text-[#404943] hover:text-[#191C1A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onViewAllSaved}
            className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#D3E8DD] text-[#0E2018] text-xs font-medium hover:brightness-95 transition-all inline-flex items-center gap-1 whitespace-nowrap"
          >
            All Saved
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="text-xs text-[#404943] py-3">
          No scanned items match the selected filter.
        </p>
      ) : (
        <div className="divide-y divide-[#E8EEE9] border border-[#DDE4DE] rounded-2xl overflow-hidden">
          {filtered.map(({ item, verdict, productType, veganStatus, vegetarianStatus, triggerNames }) => {
            const meta = getVerdictMeta(verdict);
            const Icon = meta.Icon;
            const vegTag =
              profile.dietaryPreference !== 'none'
                ? veganStatus === 'vegan'
                  ? 'Vegan'
                  : vegetarianStatus === 'vegetarian'
                    ? 'Vegetarian'
                    : null
                : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectHistoryItem(item)}
                className="w-full text-left px-4 py-3 bg-white hover:bg-[#F7FAF7] transition-colors flex items-center gap-3.5"
              >
                <div className="w-10 h-10 rounded-xl bg-[#EFF4F0] overflow-hidden flex items-center justify-center shrink-0">
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      alt={item.productName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <Package className="w-4 h-4 text-[#707973]" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-[#191C1A] truncate">
                      {item.productName}
                    </span>
                    <span className="text-[11px] text-[#707973] whitespace-nowrap shrink-0">
                      {formatTimeAgo(item.scannedAt)}
                    </span>
                  </div>

                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs">
                    <span className={`inline-flex items-center gap-1 font-medium ${meta.cls}`}>
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {meta.label}
                    </span>
                    {triggerNames.length > 0 && (
                      <span className="text-[#404943] truncate">
                        · {triggerNames.join(', ')}
                      </span>
                    )}
                    <span className="text-[#707973]">· {productType}</span>
                    {vegTag && (
                      <span className="inline-flex items-center gap-1 text-[#0D6E52] font-medium">
                        · <Leaf className="w-3 h-3" /> {vegTag}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
