import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  evaluateNutrition,
  formatNutrientGrams,
  type TrafficLightColor,
} from '../lib/nutritionEngine';
import type { ProductData } from '../types/allergen';

interface NutritionSectionProps {
  product: ProductData;
  onUpdateProduct: (updatedProduct: ProductData) => void;
}

function trafficLightClasses(color: TrafficLightColor | null): string {
  if (color === 'green') {
    return 'bg-[#E7F2EC] border-[#146C43]/25 text-[#146C43]';
  }
  if (color === 'amber') {
    return 'bg-[#FEF3C7] border-[#92400E]/20 text-[#92400E]';
  }
  if (color === 'red') {
    return 'bg-[#C85A28]/15 border-[#C85A28]/30 text-[#9E3E14]';
  }
  return 'bg-[#FAF7F2] border-[#EAE4D9] text-[#646E68]';
}

export const NutritionSection: React.FC<NutritionSectionProps> = ({
  product,
  onUpdateProduct,
}) => {
  const [showNutritionDetails, setShowNutritionDetails] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillError, setBackfillError] = useState<string | null>(null);
  const [backfillUnavailable, setBackfillUnavailable] = useState(false);

  const isMountedRef = useRef(true);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    setShowNutritionDetails(false);
    setBackfillBusy(false);
    setBackfillError(null);
    setBackfillUnavailable(false);
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
  }, [product.barcode]);

  const evaluated = useMemo(() => evaluateNutrition(product), [product]);
  const isNumericBarcode = /^\d{7,14}$/.test(product.barcode);
  const hasAnyPortionCap = evaluated.trafficLights.some((t) => t.exceededServingCap);

  const handleLoadNutrition = async () => {
    if (!isNumericBarcode || backfillBusy) return;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setBackfillBusy(true);
    setBackfillError(null);
    setBackfillUnavailable(false);

    try {
      const res = await fetch(`/api/product/${encodeURIComponent(product.barcode)}`, {
        signal: controller.signal,
      });
      const data = (await res.json()) as {
        found?: boolean;
        error?: string;
        product?: ProductData | null;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load nutrition facts.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      if (!data.found || !data.product?.nutrition) {
        setBackfillUnavailable(true);
        return;
      }

      onUpdateProduct({
        ...product,
        quantity: product.quantity || data.product.quantity || '',
        categories: product.categories || data.product.categories || '',
        categoriesTags:
          product.categoriesTags && product.categoriesTags.length > 0
            ? product.categoriesTags
            : data.product.categoriesTags,
        nutrition: data.product.nutrition,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setBackfillError(
          err instanceof Error ? err.message : 'Could not fetch nutrition details right now.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setBackfillBusy(false);
      }
    }
  };

  if (!evaluated.hasNutrition) {
    if (!isNumericBarcode) return null;

    return (
      <div className="bg-white rounded-2xl p-4 border border-[#EAE4D9] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
              Nutrition &amp; Traffic Lights
            </h3>
            <p className="text-[11px] text-[#646E68] mt-0.5">
              {backfillUnavailable
                ? 'No nutrition facts listed on Open Food Facts for this item.'
                : 'Nutrition facts were not saved on this older scan.'}
            </p>
          </div>
          {!backfillUnavailable && (
            <button
              type="button"
              disabled={backfillBusy}
              onClick={handleLoadNutrition}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
            >
              {backfillBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#146C43]" />
              )}
              <span>{backfillBusy ? 'Loading...' : 'Load nutrition'}</span>
            </button>
          )}
        </div>
        {backfillError && (
          <p role="alert" className="text-[11px] text-[#9E3E14] font-medium">
            {backfillError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-[#EAE4D9] overflow-hidden">
      {/* Collapsible Summary Header */}
      <button
        type="button"
        aria-expanded={showNutritionDetails}
        onClick={() => setShowNutritionDetails((prev) => !prev)}
        className="w-full min-h-[44px] px-4 py-3.5 text-left hover:bg-[#FAF7F2]/60 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#146C43]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
              Nutrition
            </h3>
            <span className="text-[11px] text-[#646E68] truncate">
              · Per {evaluated.effectiveBasis}
              {evaluated.servingSize ? ` · Serving ${evaluated.servingSize}` : ''}
            </span>
          </div>
          <span className="text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 shrink-0">
            {showNutritionDetails ? 'Hide details' : 'Full breakdown'}
            {showNutritionDetails ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </div>

        {/* Whole-Pack & Per-100 Calorie Headline */}
        {(evaluated.fullPackEnergy || evaluated.per100Energy.kcal !== null) && (
          <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            {evaluated.fullPackEnergy && evaluated.fullPackEnergy.kcal !== null ? (
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1 text-base font-extrabold text-[#1E2421] tabular-nums">
                  <Flame className="w-4 h-4 text-[#C85A28] shrink-0" />
                  {evaluated.fullPackEnergy.kcal} kcal
                </span>
                <span className="text-xs font-semibold text-[#2F3733]">
                  full {evaluated.fullPackEnergy.packLabel} pack
                </span>
                {evaluated.fullPackEnergy.perItemKcal !== null &&
                  evaluated.fullPackEnergy.perItemLabel && (
                    <span className="text-[11px] font-semibold text-[#146C43] tabular-nums">
                      · {evaluated.fullPackEnergy.perItemKcal} kcal per{' '}
                      {evaluated.fullPackEnergy.perItemLabel}
                    </span>
                  )}
              </div>
            ) : (
              <div className="flex items-baseline gap-1.5">
                <span className="inline-flex items-center gap-1 text-base font-extrabold text-[#1E2421] tabular-nums">
                  <Flame className="w-4 h-4 text-[#C85A28] shrink-0" />
                  {evaluated.per100Energy.kcal} kcal
                </span>
                <span className="text-xs font-semibold text-[#646E68]">
                  per {evaluated.effectiveBasis}
                </span>
              </div>
            )}

            {evaluated.fullPackEnergy && evaluated.per100Energy.kcal !== null && (
              <span className="text-[11px] text-[#646E68] tabular-nums">
                {evaluated.per100Energy.kcal} kcal per {evaluated.effectiveBasis}
              </span>
            )}
          </div>
        )}

        {/* Positive Protein / Fibre Callouts */}
        {evaluated.positiveClaims.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {evaluated.positiveClaims.map((claim) => (
              <span
                key={claim.label}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#E7F2EC] border border-[#146C43]/25 text-[#146C43] text-[11px] font-bold"
              >
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                {claim.label}
              </span>
            ))}
          </div>
        )}

        {/* 4 UK Traffic-Light Tiles */}
        <div className="grid grid-cols-4 gap-1.5 mt-3">
          {evaluated.trafficLights.map((item) => (
            <div
              key={item.key}
              className={`rounded-xl border px-2 py-2 text-center ${trafficLightClasses(
                item.color
              )}`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wide opacity-90 truncate">
                {item.shortLabel}
              </div>
              <div className="text-xs font-extrabold tabular-nums mt-0.5">
                {item.per100Value !== null
                  ? formatNutrientGrams(item.per100Value, item.key === 'salt' ? 2 : 1)
                  : '—'}
              </div>
              <div className="text-[10px] font-extrabold mt-0.5">
                {item.shortRatingLabel || 'N/A'}
                {item.exceededServingCap ? '*' : ''}
              </div>
            </div>
          ))}
        </div>
      </button>

      {/* Expanded Full Breakdown Table */}
      {showNutritionDetails && (
        <div className="border-t border-[#EAE4D9] bg-[#FAF7F2]/50 px-4 py-3.5 space-y-3">
          {/* Energy Strip */}
          <div className="bg-white rounded-xl border border-[#EAE4D9] p-3 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {evaluated.fullPackEnergy && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                  Full {evaluated.fullPackEnergy.packLabel}
                </div>
                <div className="text-sm font-extrabold text-[#1E2421] tabular-nums mt-0.5">
                  {evaluated.fullPackEnergy.kcal !== null
                    ? `${evaluated.fullPackEnergy.kcal} kcal`
                    : '—'}
                </div>
                {evaluated.fullPackEnergy.kj !== null && (
                  <div className="text-[11px] text-[#646E68] tabular-nums">
                    {evaluated.fullPackEnergy.kj} kJ
                  </div>
                )}
              </div>
            )}

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                Per {evaluated.effectiveBasis}
              </div>
              <div className="text-sm font-extrabold text-[#1E2421] tabular-nums mt-0.5">
                {evaluated.per100Energy.kcal !== null
                  ? `${evaluated.per100Energy.kcal} kcal`
                  : '—'}
              </div>
              {evaluated.per100Energy.kj !== null && (
                <div className="text-[11px] text-[#646E68] tabular-nums">
                  {evaluated.per100Energy.kj} kJ
                </div>
              )}
            </div>

            {evaluated.perServingEnergy && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#646E68] truncate">
                  {evaluated.servingSize ? `Serving (${evaluated.servingSize})` : 'Per Serving'}
                </div>
                <div className="text-sm font-extrabold text-[#1E2421] tabular-nums mt-0.5">
                  {evaluated.perServingEnergy.kcal !== null
                    ? `${evaluated.perServingEnergy.kcal} kcal`
                    : '—'}
                </div>
                {evaluated.perServingEnergy.kj !== null && (
                  <div className="text-[11px] text-[#646E68] tabular-nums">
                    {evaluated.perServingEnergy.kj} kJ
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 8-Row Breakdown Table */}
          <div className="bg-white rounded-xl border border-[#EAE4D9] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EAE4D9] text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                  <th className="py-2 pl-3 pr-2">Nutrient</th>
                  <th className="py-2 px-2 text-right whitespace-nowrap">
                    Per {evaluated.effectiveBasis}
                  </th>
                  {evaluated.hasPerServingColumn && (
                    <th className="py-2 px-2 text-right whitespace-nowrap">Serving</th>
                  )}
                  {evaluated.hasFullPackColumn && (
                    <th className="py-2 px-2 text-right whitespace-nowrap">Full Pack</th>
                  )}
                  <th className="py-2 pl-2 pr-3 text-right">Daily Guide</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE3] text-xs">
                {evaluated.rows.map((row) => {
                  const decimals = row.key === 'salt' ? 2 : 1;
                  const formatCell = (val: number | null, secondaryKj?: number | null) => {
                    if (val === null && (secondaryKj === null || secondaryKj === undefined)) {
                      return '—';
                    }
                    if (row.unit === 'kcal') {
                      return val !== null ? `${val} kcal` : `${secondaryKj} kJ`;
                    }
                    return formatNutrientGrams(val, decimals);
                  };

                  return (
                    <tr key={row.key}>
                      <td
                        className={`py-2 pl-3 pr-2 text-[#1E2421] ${
                          row.indent ? 'pl-5 text-[#646E68] font-medium' : 'font-semibold'
                        }`}
                      >
                        {row.label}
                      </td>
                      <td className="py-2 px-2 text-right font-semibold text-[#1E2421] tabular-nums whitespace-nowrap">
                        {formatCell(row.per100Value, row.per100SecondaryKj)}
                      </td>
                      {evaluated.hasPerServingColumn && (
                        <td className="py-2 px-2 text-right text-[#646E68] tabular-nums whitespace-nowrap">
                          {formatCell(row.perServingValue, row.perServingSecondaryKj)}
                        </td>
                      )}
                      {evaluated.hasFullPackColumn && (
                        <td className="py-2 px-2 text-right text-[#2F3733] font-medium tabular-nums whitespace-nowrap">
                          {formatCell(row.fullPackValue, row.fullPackSecondaryKj)}
                        </td>
                      )}
                      <td className="py-2 pl-2 pr-3 text-right whitespace-nowrap">
                        {row.trafficLight && row.trafficLight.ratingLabel ? (
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${trafficLightClasses(
                              row.trafficLight.color
                            )}`}
                          >
                            {row.trafficLight.ratingLabel}
                          </span>
                        ) : row.positiveClaim ? (
                          <span className="inline-block px-1.5 py-0.5 rounded-md border bg-[#E7F2EC] border-[#146C43]/25 text-[#146C43] text-[10px] font-bold">
                            {row.positiveClaim.level === 'high' ? 'High' : 'Source'}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#8C948F]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="text-[11px] text-[#646E68] leading-snug">
            Food Standards Agency thresholds applied per {evaluated.effectiveBasis} (
            {evaluated.isDrink ? 'drinks' : 'solid foods'}).
            {hasAnyPortionCap
              ? ' *Rated High because a single declared serving exceeds the per-portion cap.'
              : ''}
          </p>
        </div>
      )}
    </div>
  );
};
