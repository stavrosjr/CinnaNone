import React from 'react';
import { AlertTriangle, Check, CheckCircle2, HelpCircle, Minus, X, XCircle } from 'lucide-react';
import { formatFlaggedSummary, formatTriggerDisplayNames } from '../lib/allergenEngine';
import type { AnalysisResult, DietarySuitability, ScanVerdict } from '../types/allergen';

export const DietaryTicks: React.FC<{
  suitability: DietarySuitability;
  compact?: boolean;
}> = ({ suitability, compact = false }) => {
  const isVeg =
    suitability.vegetarianStatus === 'vegetarian' || suitability.veganStatus === 'vegan';
  const isNotVeg = suitability.vegetarianStatus === 'non_vegetarian';
  const isMaybeVeg = suitability.vegetarianStatus === 'maybe_vegetarian';

  const isVegan = suitability.veganStatus === 'vegan';
  const isNotVegan = suitability.veganStatus === 'non_vegan';
  const isMaybeVegan = suitability.veganStatus === 'maybe_vegan';

  const badgeSize = compact
    ? 'px-1.5 py-0.5 text-[10px] gap-1'
    : 'px-2.5 py-1 text-xs gap-1.5';
  const iconSize = compact ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-md font-bold whitespace-nowrap ${badgeSize} ${
          isVeg
            ? 'bg-[#E7F2EC] text-[#146C43]'
            : isNotVeg
              ? 'bg-[#C85A28]/10 text-[#9E3E14]'
              : isMaybeVeg
                ? 'bg-amber-500/15 text-amber-900 border border-amber-500/30'
                : 'bg-[#F3EFE8] text-[#7A827D]'
        }`}
      >
        {isVeg ? (
          <Check className={`${iconSize} stroke-[2.75] shrink-0`} />
        ) : isNotVeg ? (
          <X className={`${iconSize} stroke-[2.5] shrink-0`} />
        ) : isMaybeVeg ? (
          <AlertTriangle className={`${iconSize} stroke-[2.25] shrink-0`} />
        ) : (
          <Minus className={`${iconSize} shrink-0`} />
        )}
        <span>{isMaybeVeg ? 'May not be Veg' : 'Vegetarian'}</span>
      </span>

      <span
        className={`inline-flex items-center rounded-md font-bold whitespace-nowrap ${badgeSize} ${
          isVegan
            ? 'bg-[#E7F2EC] text-[#146C43]'
            : isNotVegan
              ? 'bg-[#C85A28]/10 text-[#9E3E14]'
              : isMaybeVegan
                ? 'bg-amber-500/15 text-amber-900 border border-amber-500/30'
                : 'bg-[#F3EFE8] text-[#7A827D]'
        }`}
      >
        {isVegan ? (
          <Check className={`${iconSize} stroke-[2.75] shrink-0`} />
        ) : isNotVegan ? (
          <X className={`${iconSize} stroke-[2.5] shrink-0`} />
        ) : isMaybeVegan ? (
          <AlertTriangle className={`${iconSize} stroke-[2.25] shrink-0`} />
        ) : (
          <Minus className={`${iconSize} shrink-0`} />
        )}
        <span>{isMaybeVegan ? 'May not be Vegan' : 'Vegan'}</span>
      </span>
    </div>
  );
};

export const StatusBadge: React.FC<{ status: ScanVerdict }> = ({ status }) => {
  if (status === 'avoid') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#C85A28]/15 text-[#B04819] text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
        <XCircle className="w-3 h-3 shrink-0" />
        Avoid
      </span>
    );
  }
  if (status === 'hidden_risk' || status === 'may_contain') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Caution
      </span>
    );
  }
  if (status === 'unknown') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#EFEAE1] text-[#646E68] text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
        <HelpCircle className="w-3 h-3 shrink-0" />
        No List
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E7F2EC] text-[#146C43] text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
      <CheckCircle2 className="w-3 h-3 shrink-0" />
      Safe
    </span>
  );
};

export const ResultBanner: React.FC<{ analysis: AnalysisResult }> = ({ analysis }) => {
  const { verdict, matches } = analysis;
  const directMatches = matches.filter((m) => m.severity === 'direct');
  const hasDirectCinnamon = directMatches.some(
    (m) => m.triggerId === 'cinnamon' || m.triggerName.toLowerCase().includes('cinnamon')
  );
  const directTriggerList = Array.from(new Set(directMatches.map((m) => m.triggerName)));
  const displayNames = formatTriggerDisplayNames(matches);
  const flaggedSummary = formatFlaggedSummary(matches);

  let wrapperClass = 'bg-[#146C43] text-white';
  let Icon = CheckCircle2;
  let headline = 'SAFE — All Clear';
  let subheadline = 'No flagged ingredients found for your profile.';

  if (verdict === 'avoid') {
    wrapperClass = 'bg-[#C85A28] text-white';
    Icon = XCircle;
    const nonDietaryDirect = directMatches.filter((m) => m.triggerKind !== 'dietary');
    if (nonDietaryDirect.length === 0 && directMatches.length > 0) {
      headline = `AVOID — ${directTriggerList[0]}`;
      subheadline = directMatches[0]?.note || flaggedSummary;
    } else {
      const primaryName = nonDietaryDirect[0]?.triggerName || directTriggerList[0] || displayNames[0] || 'Flagged Item';
      headline = hasDirectCinnamon
        ? 'AVOID — Contains Cinnamon'
        : `AVOID — Contains ${primaryName}`;
      subheadline = flaggedSummary || `Flagged: ${displayNames.join(', ')}`;
    }
  } else if (verdict === 'hidden_risk') {
    wrapperClass = 'bg-amber-500 text-[#1E2421]';
    Icon = AlertTriangle;
    const onlyDietaryCaution = matches.length > 0 && matches.every((m) => m.triggerKind === 'dietary');
    if (onlyDietaryCaution) {
      headline = `CAUTION — ${displayNames[0] || 'Dietary Check Needed'}`;
      subheadline = matches[0]?.note || flaggedSummary;
    } else {
      headline = 'CAUTION — Possible Match';
      subheadline = flaggedSummary
        ? `${flaggedSummary} · General spice or blend terms — check the pack.`
        : 'Contains general spice or blend terms — check the pack.';
    }
  } else if (verdict === 'may_contain') {
    wrapperClass = 'bg-amber-500 text-[#1E2421]';
    Icon = AlertTriangle;
    headline = `CAUTION — ${displayNames.join(', ') || 'Possible Trace'}`;
    subheadline = flaggedSummary
      ? `${flaggedSummary} · Factory trace warning — check the pack.`
      : 'Factory trace warning matches your profile.';
  } else if (verdict === 'unknown') {
    wrapperClass = 'bg-[#EFEAE1] text-[#1E2421]';
    Icon = HelpCircle;
    headline = 'Ingredients Missing';
    subheadline = 'No ingredient list saved for this item yet — check the pack.';
  }

  return (
    <div className={`${wrapperClass} rounded-2xl p-3.5 flex items-start gap-3 shadow-xs`}>
      <Icon className="w-6 h-6 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <h3 className="text-sm font-extrabold leading-tight">{headline}</h3>
        <p className="text-xs opacity-90 mt-0.5 leading-snug">{subheadline}</p>
      </div>
    </div>
  );
};
