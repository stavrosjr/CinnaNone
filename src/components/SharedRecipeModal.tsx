import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Clock,
  Heart,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { analyzeIngredientText, formatTriggerDisplayNames } from '../lib/allergenEngine';
import { sanitizeRecipePhotoUrl } from '../lib/imageUtils';
import { formatScaledIngredient } from '../lib/recipeScale';
import {
  classifyRecipeCategory,
  hasMeaningfulRecipeConversion,
  isIngredientAlreadyVegetarian,
  isNaturallyVeganIngredient,
  resolveIngredientTextForVariation,
  resolveStepEntriesForVariation,
} from '../lib/recipeUtils';
import { DietaryCheckPanel } from './DietaryCheckPanel';
import { DietaryTicks } from './StatusBadge';
import type {
  DietaryPreference,
  DietarySuitability,
  MeasurementUnitDefault,
  RecipeBookStatus,
  RecipeVariationOption,
  SavedRecipe,
  UserProfile,
} from '../types/allergen';

interface SharedRecipeModalProps {
  isOpen: boolean;
  recipe: SavedRecipe | null;
  isLoading: boolean;
  error: string | null;
  activeProfile: UserProfile;
  defaultMeasurementUnit: MeasurementUnitDefault;
  recipeDietaryFlag?: DietaryPreference;
  onSaveToBook: (recipe: SavedRecipe, status: RecipeBookStatus) => void;
  onClose: () => void;
}

export const SharedRecipeModal: React.FC<SharedRecipeModalProps> = ({
  isOpen,
  recipe,
  isLoading,
  error,
  activeProfile,
  defaultMeasurementUnit,
  recipeDietaryFlag = 'none',
  onSaveToBook,
  onClose,
}) => {
  const [servingsOverride, setServingsOverride] = useState<number | null>(null);
  const [unitViewOverride, setUnitViewOverride] = useState<'uk' | 'original' | null>(null);
  const [variation, setVariation] = useState<RecipeVariationOption>('all');
  const [photoBroken, setPhotoBroken] = useState(false);

  const safePhotoUrl = useMemo(
    () => sanitizeRecipePhotoUrl(recipe?.photoUrl),
    [recipe?.photoUrl]
  );
  const displayPhotoUrl = !photoBroken ? safePhotoUrl : undefined;

  useEffect(() => {
    setPhotoBroken(false);
  }, [recipe?.id, recipe?.photoUrl]);

  const baseServings = Math.max(1, recipe?.servings || 2);
  const targetServings = servingsOverride ?? baseServings;
  const hasUkConversion = Boolean(recipe && hasMeaningfulRecipeConversion(recipe));
  const unitView = unitViewOverride ?? defaultMeasurementUnit;
  const showOriginal = unitView === 'original' && hasUkConversion;

  const hasVariations = Boolean(
    recipe &&
      (recipe.ingredients.some((i) => i.variation === 'meat' || i.variation === 'veg') ||
        recipe.stepVariations?.some((v) => v === 'meat' || v === 'veg'))
  );
  const activeVariation: RecipeVariationOption = hasVariations ? variation : 'all';

  const visibleIngredients = useMemo(() => {
    if (!recipe) return [];
    if (activeVariation === 'all') return recipe.ingredients;
    return recipe.ingredients.filter(
      (ing) => !ing.variation || ing.variation === 'all' || ing.variation === activeVariation
    );
  }, [recipe, activeVariation]);

  const visibleSteps = useMemo(() => {
    if (!recipe) return [];
    const raw =
      showOriginal && recipe.originalSteps && recipe.originalSteps.length > 0
        ? recipe.originalSteps
        : recipe.steps;
    return resolveStepEntriesForVariation(raw, recipe.stepVariations, activeVariation);
  }, [recipe, showOriginal, activeVariation]);

  const safety = useMemo(() => {
    if (!recipe) return null;
    const text = [
      recipe.title,
      ...visibleIngredients.map((ing) => {
        const resolved = resolveIngredientTextForVariation(ing.item, activeVariation, ing);
        return `${ing.amount} ${resolved}`;
      }),
    ].join(', ');
    const mainAnalysis = analyzeIngredientText(text, activeProfile, {
      includeCulinaryAmbiguity: true,
    });
    const nonVegIngs =
      activeVariation === 'veg'
        ? []
        : visibleIngredients.filter((i) => !isIngredientAlreadyVegetarian(i));
    const dietarySuitability: DietarySuitability = {
      ...mainAnalysis.dietarySuitability,
      nonVegetarianTerms: [...mainAnalysis.dietarySuitability.nonVegetarianTerms],
      nonVeganOnlyTerms: [...mainAnalysis.dietarySuitability.nonVeganOnlyTerms],
    };
    if (nonVegIngs.length > 0 && dietarySuitability.vegetarianStatus !== 'non_vegetarian') {
      dietarySuitability.vegetarianStatus = 'non_vegetarian';
      dietarySuitability.veganStatus = 'non_vegan';
      for (const nv of nonVegIngs) {
        if (
          nv.item &&
          !dietarySuitability.nonVegetarianTerms.some(
            (t) => t.toLowerCase() === nv.item.trim().toLowerCase()
          )
        ) {
          dietarySuitability.nonVegetarianTerms.push(nv.item.trim());
        }
      }
      dietarySuitability.summary = `Not vegetarian or vegan${
        dietarySuitability.nonVegetarianTerms.length > 0
          ? ` (contains ${dietarySuitability.nonVegetarianTerms.join(', ')})`
          : ''
      }.`;
    }

    let dietaryMismatchReason: string | null = null;
    if (
      recipeDietaryFlag === 'vegetarian' &&
      dietarySuitability.vegetarianStatus === 'non_vegetarian'
    ) {
      dietaryMismatchReason =
        dietarySuitability.nonVegetarianTerms.length > 0
          ? `Not vegetarian (${dietarySuitability.nonVegetarianTerms.join(', ')})`
          : 'Not vegetarian';
    } else if (
      recipeDietaryFlag === 'vegetarian' &&
      dietarySuitability.vegetarianStatus === 'maybe_vegetarian'
    ) {
      dietaryMismatchReason = 'May not be vegetarian';
    } else if (
      recipeDietaryFlag === 'vegan' &&
      dietarySuitability.veganStatus === 'non_vegan'
    ) {
      const terms = [
        ...dietarySuitability.nonVegetarianTerms,
        ...dietarySuitability.nonVeganOnlyTerms,
      ];
      dietaryMismatchReason =
        terms.length > 0 ? `Not vegan (${terms.join(', ')})` : 'Not vegan';
    } else if (
      recipeDietaryFlag === 'vegan' &&
      dietarySuitability.veganStatus === 'maybe_vegan'
    ) {
      dietaryMismatchReason = 'May not be vegan';
    }

    const swapText =
      activeVariation === 'all'
        ? visibleIngredients
            .filter((i) => !isIngredientAlreadyVegetarian(i) && !isNaturallyVeganIngredient(i.item))
            .map((i) => i.vegetarianSwap)
            .join(', ')
        : '';
    const swapAnalysis = analyzeIngredientText(swapText, activeProfile);
    const allergenMainMatches = mainAnalysis.matches.filter((m) => m.triggerKind !== 'dietary');
    const allergenSwapMatches = swapAnalysis.matches.filter((m) => m.triggerKind !== 'dietary');
    return {
      isSafe: allergenMainMatches.length === 0 && !dietaryMismatchReason,
      matchedNames: Array.from(
        new Set([
          ...formatTriggerDisplayNames(allergenMainMatches),
          ...formatTriggerDisplayNames(allergenSwapMatches),
          ...(dietaryMismatchReason ? [dietaryMismatchReason] : []),
        ])
      ),
      dietarySuitability,
    };
  }, [recipe, visibleIngredients, activeVariation, activeProfile, recipeDietaryFlag]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shared-recipe-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-2xl lg:max-w-3xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2]">
          <div className="min-w-0">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#146C43]">
              Shared Recipe
            </div>
            <h2
              id="shared-recipe-modal-title"
              className="text-sm font-extrabold text-[#1E2421] truncate"
            >
              {recipe?.title || (isLoading ? 'Loading shared recipe...' : 'Shared Recipe')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shared recipe"
            className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {isLoading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-xs text-[#646E68]">
              <Loader2 className="w-6 h-6 animate-spin text-[#146C43]" />
              <span>Opening shared recipe...</span>
            </div>
          ) : error || !recipe ? (
            <div className="rounded-2xl bg-[#C85A28]/10 border border-[#C85A28]/30 p-4 text-center space-y-2">
              <p className="text-xs font-bold text-[#9E3E14]">
                {error || 'This shared recipe link is no longer available.'}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
              >
                Close
              </button>
            </div>
          ) : (
            <>
              {displayPhotoUrl && (
                <div className="overflow-hidden rounded-2xl border border-[#EAE4D9] bg-[#FAF7F2]">
                  <img
                    src={displayPhotoUrl}
                    alt={recipe.title}
                    referrerPolicy="no-referrer"
                    onError={() => setPhotoBroken(true)}
                    className="w-full aspect-[16/9] max-h-[220px] sm:max-h-[280px] object-cover block"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold text-[#646E68]">
                  <span className="text-[#146C43]">{classifyRecipeCategory(recipe)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3" />
                    {recipe.prepTimeMinutes + recipe.cookTimeMinutes} mins
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Users className="w-3 h-3" />
                    Serves {targetServings}
                  </span>
                </div>
                {recipe.summary && (
                  <p className="text-xs text-[#646E68] leading-relaxed">{recipe.summary}</p>
                )}

                {safety && (
                  <div className="pt-1 space-y-1.5">
                    <div>
                      {safety.isSafe && safety.matchedNames.length === 0 ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#146C43]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Checked Safe for {activeProfile.name}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9E3E14]">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          Alert ({activeProfile.name}): {safety.matchedNames.join(', ')}
                        </span>
                      )}
                    </div>
                    {recipeDietaryFlag !== 'none' && (
                      <>
                        <DietaryTicks suitability={safety.dietarySuitability} compact />
                        <DietaryCheckPanel
                          title={recipe.title}
                          ingredients={visibleIngredients.map((i) =>
                            [i.amount, resolveIngredientTextForVariation(i.item, activeVariation, i)]
                              .filter(Boolean)
                              .join(' ')
                          )}
                          profile={activeProfile}
                          suitability={safety.dietarySuitability}
                          compact
                        />
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Portion Size Scaler */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#1E2421] tabular-nums">
                  <Users className="w-4 h-4 text-[#146C43]" />
                  <span>Portions: {targetServings}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={targetServings <= 1}
                    onClick={() => setServingsOverride(Math.max(1, targetServings - 1))}
                    aria-label="Decrease portions"
                    className="min-w-[36px] min-h-[36px] rounded-xl bg-white border border-[#DDD6C9] disabled:opacity-40 flex items-center justify-center"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={targetServings >= 24}
                    onClick={() => setServingsOverride(Math.min(24, targetServings + 1))}
                    aria-label="Increase portions"
                    className="min-w-[36px] min-h-[36px] rounded-xl bg-white border border-[#DDD6C9] disabled:opacity-40 flex items-center justify-center"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  {targetServings !== baseServings && (
                    <button
                      type="button"
                      onClick={() => setServingsOverride(baseServings)}
                      className="min-h-[36px] px-2 rounded-xl text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {/* Optional UK / Original toggle */}
              {hasUkConversion && (
                <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#FFF7ED] border border-[#C85A28]/25 px-3 py-2">
                  <span className="text-xs font-extrabold text-[#9E3E14]">Measurements</span>
                  <div className="inline-flex rounded-xl bg-white border border-[#C85A28]/20 p-0.5">
                    <button
                      type="button"
                      onClick={() => setUnitViewOverride('uk')}
                      className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold ${
                        !showOriginal ? 'bg-[#146C43] text-white' : 'text-[#646E68]'
                      }`}
                    >
                      UK
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnitViewOverride('original')}
                      className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold ${
                        showOriginal ? 'bg-[#C85A28] text-white' : 'text-[#646E68]'
                      }`}
                    >
                      Original
                    </button>
                  </div>
                </div>
              )}

              {/* Optional Meat / Veg toggle */}
              {hasVariations && (
                <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2">
                  <span className="text-xs font-extrabold text-[#1E2421]">Recipe Version:</span>
                  <div className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5">
                    {(
                      [
                        { id: 'all', label: 'All Options' },
                        { id: 'meat', label: 'Meat' },
                        { id: 'veg', label: 'Vegetarian' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setVariation(opt.id)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold ${
                          activeVariation === opt.id
                            ? 'bg-white text-[#146C43] shadow-2xs'
                            : 'text-[#646E68]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="sm:grid sm:grid-cols-12 sm:gap-4 sm:items-start space-y-4 sm:space-y-0">
                {/* Ingredients */}
                <div className="sm:col-span-5 space-y-1.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                    Ingredients
                  </h3>
                  <div className="rounded-2xl border border-[#EAE4D9] divide-y divide-[#F1ECE3]">
                    {visibleIngredients.map((ing, idx) => {
                      const baseAmt =
                        showOriginal && ing.originalAmount ? ing.originalAmount : ing.amount;
                      const rawName = showOriginal && ing.originalItem ? ing.originalItem : ing.item;
                      const resolvedName = resolveIngredientTextForVariation(
                        rawName,
                        activeVariation,
                        ing
                      );
                      const scaled = formatScaledIngredient(
                        baseAmt,
                        resolvedName,
                        baseServings,
                        targetServings
                      );
                      return (
                        <div key={`${ing.item}-${idx}`} className="px-3 py-2 text-xs text-[#1E2421]">
                          {scaled.amount && (
                            <span className="font-extrabold text-[#146C43] tabular-nums mr-1.5">
                              {scaled.amount}
                            </span>
                          )}
                          <span className="font-semibold">{scaled.item}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Steps */}
                <div className="sm:col-span-7 space-y-1.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                    {showOriginal ? 'Original Steps' : 'Steps'}
                  </h3>
                  <ol className="rounded-2xl border border-[#EAE4D9] divide-y divide-[#F1ECE3]">
                    {visibleSteps.map((entry, idx) => (
                      <li key={idx} className="p-3 flex items-start gap-2.5 text-xs">
                        <span className="w-5 h-5 rounded-full bg-[#146C43] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                          {idx + 1}
                        </span>
                        <span className="text-[#2F3733] leading-relaxed">{entry.stepText}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Modal Footer */}
        {recipe && !isLoading && !error && (
          <div className="px-4 py-3 border-t border-[#EAE4D9] bg-[#FAF7F2] flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSaveToBook({ ...recipe, photoUrl: safePhotoUrl }, 'saved')}
              className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <span>Save to Book</span>
            </button>
            <button
              type="button"
              onClick={() => onSaveToBook({ ...recipe, photoUrl: safePhotoUrl }, 'favourite')}
              aria-label="Save as Favourite"
              title="Save as Favourite"
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-[#FFF4EE] border border-[#DDD6C9] text-[#C85A28] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Heart className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Favourite</span>
            </button>
            <button
              type="button"
              onClick={() => onSaveToBook({ ...recipe, photoUrl: safePhotoUrl }, 'try_later')}
              aria-label="Save as Try Later"
              title="Save as Try Later"
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[#146C43] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Try Later</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
