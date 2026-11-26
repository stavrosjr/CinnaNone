import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Leaf,
  Loader2,
  RefreshCw,
  SearchCheck,
  XCircle,
} from 'lucide-react';
import { fetchApiJson } from '../lib/apiClient';
import {
  buildAiDietaryCheckCacheKey,
  loadAiDietaryCheckCache,
  saveAiDietaryCheckResult,
} from '../lib/storage';
import type {
  AiDietaryCheckResult,
  AiDietaryFindingStatus,
  DietarySuitability,
  UserProfile,
} from '../types/allergen';

interface DietaryCheckPanelProps {
  title?: string;
  ingredients: string[];
  profile: UserProfile;
  suitability: DietarySuitability;
  compact?: boolean;
}

function formatFindingBadge(status: AiDietaryFindingStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'not_vegetarian':
      return {
        label: 'Not Vegetarian',
        className: 'bg-[#C85A28]/12 text-[#9E3E14]',
      };
    case 'not_vegan':
      return {
        label: 'Not Vegan',
        className: 'bg-[#C85A28]/10 text-[#9E3E14]',
      };
    case 'maybe_not_vegetarian':
      return {
        label: 'May not be Veg',
        className: 'bg-amber-500/15 text-amber-900',
      };
    case 'maybe_not_vegan':
      return {
        label: 'May not be Vegan',
        className: 'bg-amber-500/15 text-amber-900',
      };
    default:
      return {
        label: 'Vegetarian & Vegan',
        className: 'bg-[#E7F2EC] text-[#146C43]',
      };
  }
}

export const DietaryReasonsList: React.FC<{
  suitability: DietarySuitability;
}> = ({ suitability }) => {
  const definiteReasons = suitability.definiteReasons || [];
  const ambiguousReasons = suitability.ambiguousReasons || [];

  if (definiteReasons.length === 0 && ambiguousReasons.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1 pt-1">
      {definiteReasons.map((item, idx) => (
        <div
          key={`def-${item.term}-${idx}`}
          className="flex items-start gap-1.5 text-[11px] text-[#8A320C] leading-snug"
        >
          <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#C85A28]" />
          <span>
            <strong className="font-bold capitalize">{item.term}:</strong> {item.reason}
          </span>
        </div>
      ))}
      {ambiguousReasons.map((item, idx) => (
        <div
          key={`amb-${item.term}-${idx}`}
          className="flex items-start gap-1.5 text-[11px] text-amber-900 leading-snug"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
          <span>
            <strong className="font-bold capitalize">{item.term}:</strong> {item.reason}
          </span>
        </div>
      ))}
    </div>
  );
};

export const DietaryCheckPanel: React.FC<DietaryCheckPanelProps> = ({
  title = '',
  ingredients,
  profile,
  suitability,
  compact = false,
}) => {
  const cleanIngredients = ingredients.map((i) => i.trim()).filter(Boolean);
  const triggerNames = profile.triggers.filter((t) => t.enabled).map((t) => t.name);
  const cacheKey = buildAiDietaryCheckCacheKey(title, cleanIngredients, triggerNames);

  const [aiResult, setAiResult] = useState<AiDietaryCheckResult | null>(() => {
    const cache = loadAiDietaryCheckCache();
    return cache[cacheKey] || null;
  });
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cache = loadAiDietaryCheckCache();
    setAiResult(cache[cacheKey] || null);
    setError(null);
  }, [cacheKey]);

  const handleRunAiCheck = async (forceRefresh = false) => {
    if (cleanIngredients.length === 0) return;

    if (!forceRefresh) {
      const cache = loadAiDietaryCheckCache();
      if (cache[cacheKey]) {
        setAiResult(cache[cacheKey]);
        setError(null);
        return;
      }
    }

    setIsChecking(true);
    setError(null);
    try {
      const activeTriggers = profile.triggers
        .filter((t) => t.enabled)
        .map((t) => ({
          name: t.name,
          kind: t.kind,
          keywords: [...t.directKeywords, ...(t.customAliases || [])].slice(0, 18),
        }));

      const { res, data } = await fetchApiJson<AiDietaryCheckResult & { error?: string }>(
        '/api/recipes/dietary-check',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            ingredients: cleanIngredients.slice(0, 40),
            triggers: activeTriggers,
          }),
          fallbackError: 'Could not run the AI dietary check right now.',
        }
      );

      if (!res.ok) {
        throw new Error(data.error || 'Could not run the AI dietary check right now.');
      }

      const normalized: AiDietaryCheckResult = {
        vegetarianStatus:
          data.vegetarianStatus === 'non_vegetarian' || data.vegetarianStatus === 'maybe_vegetarian'
            ? data.vegetarianStatus
            : 'vegetarian',
        veganStatus:
          data.veganStatus === 'non_vegan' || data.veganStatus === 'maybe_vegan'
            ? data.veganStatus
            : 'vegan',
        summary: String(data.summary || '').trim(),
        findings: Array.isArray(data.findings) ? data.findings : [],
        checkedAt: data.checkedAt || new Date().toISOString(),
      };

      saveAiDietaryCheckResult(cacheKey, normalized);
      setAiResult(normalized);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not run the AI dietary check right now.'
      );
    } finally {
      setIsChecking(false);
    }
  };

  const flaggedFindings = aiResult
    ? aiResult.findings.filter((f) => f.status !== 'suitable')
    : [];

  return (
    <div
      className={`rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] ${
        compact ? 'p-3' : 'p-3.5'
      } space-y-2.5`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#646E68]">
            Hidden Animal &amp; Brand Check
          </div>
          <p className="text-xs text-[#2F3733] font-medium leading-snug">
            {suitability.summary}
          </p>
        </div>

        <button
          type="button"
          onClick={() => handleRunAiCheck(Boolean(aiResult))}
          disabled={isChecking || cleanIngredients.length === 0}
          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          {isChecking ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Checking...</span>
            </>
          ) : aiResult ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Re-check with AI</span>
            </>
          ) : (
            <>
              <SearchCheck className="w-3.5 h-3.5 shrink-0" />
              <span>AI Deep Dietary Check</span>
            </>
          )}
        </button>
      </div>

      <DietaryReasonsList suitability={suitability} />

      {error && (
        <div className="rounded-xl bg-[#C85A28]/10 border border-[#C85A28]/25 px-3 py-2 text-xs text-[#9E3E14] flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => handleRunAiCheck(true)}
            className="font-extrabold underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {aiResult && (
        <div className="rounded-xl bg-white border border-[#EAE4D9] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap ${
                  aiResult.vegetarianStatus === 'vegetarian'
                    ? 'bg-[#E7F2EC] text-[#146C43]'
                    : aiResult.vegetarianStatus === 'non_vegetarian'
                      ? 'bg-[#C85A28]/10 text-[#9E3E14]'
                      : 'bg-amber-500/15 text-amber-900'
                }`}
              >
                {aiResult.vegetarianStatus === 'vegetarian' ? (
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                ) : aiResult.vegetarianStatus === 'non_vegetarian' ? (
                  <XCircle className="w-3 h-3 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                )}
                <span>
                  AI:{' '}
                  {aiResult.vegetarianStatus === 'vegetarian'
                    ? 'Vegetarian'
                    : aiResult.vegetarianStatus === 'non_vegetarian'
                      ? 'Not Vegetarian'
                      : 'May not be Vegetarian'}
                </span>
              </span>

              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap ${
                  aiResult.veganStatus === 'vegan'
                    ? 'bg-[#E7F2EC] text-[#146C43]'
                    : aiResult.veganStatus === 'non_vegan'
                      ? 'bg-[#C85A28]/10 text-[#9E3E14]'
                      : 'bg-amber-500/15 text-amber-900'
                }`}
              >
                {aiResult.veganStatus === 'vegan' ? (
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                ) : aiResult.veganStatus === 'non_vegan' ? (
                  <XCircle className="w-3 h-3 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                )}
                <span>
                  AI:{' '}
                  {aiResult.veganStatus === 'vegan'
                    ? 'Vegan'
                    : aiResult.veganStatus === 'non_vegan'
                      ? 'Not Vegan'
                      : 'May not be Vegan'}
                </span>
              </span>
            </div>
          </div>

          {aiResult.summary && (
            <p className="text-xs text-[#2F3733] leading-relaxed">{aiResult.summary}</p>
          )}

          {flaggedFindings.length > 0 ? (
            <div className="divide-y divide-[#F1ECE3] border-t border-[#F1ECE3] pt-1">
              {flaggedFindings.map((finding, idx) => {
                const badge = formatFindingBadge(finding.status);
                return (
                  <div key={`${finding.ingredient}-${idx}`} className="py-2 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-extrabold text-[#1E2421]">
                        {finding.ingredient}
                      </span>
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#646E68] leading-snug">{finding.reason}</p>
                    {finding.vegetarianAlternative && (
                      <p className="text-[11px] font-semibold text-[#146C43] inline-flex items-center gap-1">
                        <Leaf className="w-3 h-3 shrink-0" />
                        <span>Vegetarian alternative: {finding.vegetarianAlternative}</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] font-semibold text-[#146C43]">
              No hidden animal ingredients or brand-dependent risks flagged across these ingredients.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
