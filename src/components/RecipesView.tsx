import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  Bookmark,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Heart,
  ImagePlus,
  LayoutGrid,
  Leaf,
  Link2,
  List,
  ListChecks,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Sun,
  Timer,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  analyzeIngredientText,
  analyzeProduct,
  classifyProductType,
  FOOD_PRODUCT_TYPES,
  formatTriggerDisplayNames,
  isNonFoodProduct,
  isNonFoodTermOrTitle,
} from '../lib/allergenEngine';
import { fetchApiJson } from '../lib/apiClient';
import {
  deleteSharedRecipeFromCloud,
  publishSharedRecipeToCloud,
} from '../lib/firestoreStore';
import { prepareImageForOcr } from '../lib/imageUtils';
import { InAppCameraModal } from './InAppCameraModal';
import { formatScaledIngredient } from '../lib/recipeScale';
import { scrollPageToTop, scrollToElementTop } from '../lib/scrollUtils';
import { useWakeLock } from '../lib/useWakeLock';
import {
  classifyRecipeCategory,
  encodeSharedRecipeUrlParam,
  formatRecipeAsPlainText,
  isCopycatRecipe,
  isGenericPlaceholderSwap,
  isIngredientAlreadyVegetarian,
  isNaturallyMeatOrFishIngredient,
  isNaturallyVeganIngredient,
  normalizeRecipeCategory,
  normalizeVegetarianSwapDisplay,
  resolveIngredientTextForVariation,
  resolveStepEntriesForVariation,
} from '../lib/recipeUtils';
import {
  loadRecipeViewMode,
  loadSharedRecipeIdsMap,
  removeSharedRecipeId,
  saveRecipeViewMode,
  saveSharedRecipeId,
} from '../lib/storage';
import { CookingTimersPanel } from './CookingTimersPanel';
import { DietaryCheckPanel } from './DietaryCheckPanel';
import { DietaryFlagToggle } from './DietaryFlagToggle';
import { DietaryTicks } from './StatusBadge';
import {
  computeEffectiveRemaining,
  extractStepDurations,
  formatTimerClock,
} from '../lib/cookingTimers';
import {
  RECIPE_CATEGORIES,
  type CookingTimer,
  type DietaryPreference,
  type DietarySuitability,
  type MeasurementUnitDefault,
  type PantryMark,
  type ProductType,
  type RecipeBookStatus,
  type RecipeCategory,
  type RecipeChecklistItem,
  type RecipeDietarySwapMode,
  type RecipeIngredientItem,
  type RecipeMealFocus,
  type RecipeSuggestion,
  type RecipeVariationOption,
  type SavedRecipe,
  type ScanHistoryItem,
  type ShoppingListItem,
  type UserProfile,
} from '../types/allergen';

interface RecipesViewProps {
  activeProfile: UserProfile;
  history: ScanHistoryItem[];
  pantryMarks: Record<string, PantryMark>;
  shoppingList: ShoppingListItem[];
  checklist: RecipeChecklistItem[];
  onChangeChecklist: React.Dispatch<React.SetStateAction<RecipeChecklistItem[]>>;
  recipeBook: SavedRecipe[];
  defaultMeasurementUnit: MeasurementUnitDefault;
  onChangeDefaultMeasurementUnit: (unit: MeasurementUnitDefault) => void;
  recipeDietaryFlag: DietaryPreference;
  onChangeRecipeDietaryFlag: (preference: DietaryPreference) => void;
  pendingBookOpen?: { recipeId: string; category?: RecipeCategory; nonce: number } | null;
  onConsumePendingBookOpen?: () => void;
  signedInUid?: string | null;
  onSaveRecipeToBook: (recipe: SavedRecipe) => void;
  onDeleteRecipeFromBook: (recipeId: string) => void;
  onOpenProfile: () => void;
  onOpenShoppingList: () => void;
  cookingTimers: CookingTimer[];
  timerNowMs: number;
  onCreateTimer: (params: {
    name: string;
    totalSeconds: number;
    recipeTitle?: string;
    stepKey?: string;
  }) => void;
  onTogglePauseTimer: (timerId: string) => void;
  onAddMinuteToTimer: (timerId: string) => void;
  onResetTimer: (timerId: string) => void;
  onRenameTimer: (timerId: string, nextName: string) => void;
  onDeleteTimer: (timerId: string) => void;
  onClearFinishedTimers: () => void;
}

const RECIPES_SESSION_KEY = 'cinnanone_recipes_session_v1';

const MEAL_FOCUS_OPTIONS: Array<{ id: RecipeMealFocus; label: string }> = [
  { id: 'any', label: 'Any Meal' },
  { id: 'quick', label: 'Quick (<25m)' },
  { id: 'one_pot', label: 'One-Pot' },
  { id: 'sweet', label: 'Sweet & Baking' },
];

interface StagedImportFile {
  id: string;
  fileName: string;
  mimeType: string;
  imageBase64?: string;
  textContent?: string;
}

interface CustomIngredientDraft {
  amount: string;
  item: string;
  section: string;
  variation: RecipeVariationOption;
  isPlantBased: boolean;
  vegetarianSwap: string;
  veganSwap: string;
}

interface CustomStepDraft {
  text: string;
  variation: RecipeVariationOption;
}

interface CustomRecipeDraft {
  id?: string;
  title: string;
  summary: string;
  category: RecipeCategory;
  prepTimeMinutes: string;
  cookTimeMinutes: string;
  servings: string;
  bookStatus: RecipeBookStatus;
  source: SavedRecipe['source'];
  sourceUrl?: string;
  hasNonUkOrigin?: boolean;
  originalTemperatureNote?: string;
  originalSteps?: string[];
  notes: string;
  ingredients: CustomIngredientDraft[];
  steps: CustomStepDraft[];
  savedAt?: string;
}

function createEmptyIngredientDraft(): CustomIngredientDraft {
  return {
    amount: '',
    item: '',
    section: '',
    variation: 'all',
    isPlantBased: true,
    vegetarianSwap: '',
    veganSwap: '',
  };
}

function createEmptyStepDraft(): CustomStepDraft {
  return {
    text: '',
    variation: 'all',
  };
}

function createEmptyCustomDraft(): CustomRecipeDraft {
  return {
    title: '',
    summary: '',
    category: 'Mains & Dinners',
    prepTimeMinutes: '10',
    cookTimeMinutes: '20',
    servings: '2',
    bookStatus: 'favourite',
    source: 'custom',
    notes: '',
    ingredients: [createEmptyIngredientDraft(), createEmptyIngredientDraft()],
    steps: [createEmptyStepDraft()],
  };
}

function filterIngredientsByVariation(
  ingredients: RecipeIngredientItem[],
  variation: RecipeVariationOption
): RecipeIngredientItem[] {
  if (variation === 'all') return ingredients;
  return ingredients.filter(
    (ing) => !ing.variation || ing.variation === 'all' || ing.variation === variation
  );
}

function recipeHasVariations(recipe: RecipeSuggestion): boolean {
  return (
    recipe.ingredients.some((i) => i.variation === 'meat' || i.variation === 'veg') ||
    Boolean(recipe.stepVariations?.some((v) => v === 'meat' || v === 'veg'))
  );
}

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isAlreadyWordedAsCovered(ingredientName: string, basket: string[]): boolean {
  const ingLower = normalizeKey(ingredientName);
  if (!ingLower || ingLower === 'water' || ingLower === 'tap water' || ingLower === 'boiling water') {
    return true;
  }
  return basket.some((b) => {
    const bLower = normalizeKey(b);
    if (!bLower) return false;
    return ingLower.includes(bLower) || bLower.includes(ingLower);
  });
}

function isRealSwapText(text: string): boolean {
  return !isGenericPlaceholderSwap(text);
}

function resolveVegetarianAlternativeLabel(
  ing: RecipeIngredientItem,
  displayText?: string
): string | null {
  const sourceItem = displayText || ing.item;
  if (isNaturallyVeganIngredient(sourceItem) || isIngredientAlreadyVegetarian(ing)) {
    return null;
  }
  if (isRealSwapText(ing.vegetarianSwap)) {
    return normalizeVegetarianSwapDisplay(ing.vegetarianSwap);
  }
  const fallbackResolved = resolveIngredientTextForVariation(sourceItem, 'veg', ing);
  if (
    fallbackResolved &&
    normalizeKey(fallbackResolved) !== normalizeKey(sourceItem)
  ) {
    return `Use ${fallbackResolved}`;
  }
  return null;
}

function resolveIngredientForMode(
  ing: RecipeIngredientItem,
  mode: RecipeDietarySwapMode,
  displayAmount?: string
): { name: string; amount: string } {
  const amount = (displayAmount ?? ing.amount).trim();
  if (mode === 'standard') {
    return { name: ing.item.trim(), amount };
  }
  if (isNaturallyVeganIngredient(ing.item) || isIngredientAlreadyVegetarian(ing)) {
    return { name: ing.item.trim(), amount };
  }
  const resolved = resolveIngredientTextForVariation(ing.item, 'veg', ing);
  return { name: resolved || ing.item.trim(), amount };
}

function formatHostname(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

const MAX_RECIPE_UPLOAD_BYTES = 12 * 1024 * 1024;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function hasNonEmptyDataUrlPayload(dataUrl: string): boolean {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx !== -1 && dataUrl.slice(commaIdx + 1).trim().length > 8;
}

function readFileAsDataUrl(file: File, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('File reading cancelled.', 'AbortError'));
      return;
    }
    const reader = new FileReader();
    const onAbort = () => {
      try {
        reader.abort();
      } catch {
        // Ignore abort errors
      }
      reject(new DOMException('File reading cancelled.', 'AbortError'));
    };
    const cleanup = () => {
      reader.onload = null;
      reader.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      cleanup();
      if (hasNonEmptyDataUrlPayload(result)) {
        resolve(result);
      } else {
        reject(new Error('EMPTY_DATA_URL'));
      }
    };
    reader.onerror = () => {
      cleanup();
      reject(new Error('Failed to load the selected file.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    reader.readAsDataURL(file);
  });
}

async function prepareRecipeUploadPayload(
  file: File,
  signal?: AbortSignal
): Promise<{
  imageBase64?: string;
  mimeType: string;
  fileName: string;
  textContent?: string;
}> {
  if (signal?.aborted) {
    throw new DOMException('Recipe import cancelled.', 'AbortError');
  }
  const lowerName = file.name.toLowerCase();
  const rawType = (file.type || '').toLowerCase();

  if (file.size > MAX_RECIPE_UPLOAD_BYTES) {
    throw new Error('That file is over 12 MB. Please choose a smaller PDF, document, or photo.');
  }

  const isTextLike =
    rawType.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.html') ||
    lowerName.endsWith('.htm');

  if (isTextLike) {
    const textContent = await file.text();
    if (signal?.aborted) {
      throw new DOMException('Recipe import cancelled.', 'AbortError');
    }
    if (!textContent.trim()) {
      throw new Error(`"${file.name}" appears to be empty.`);
    }
    return {
      textContent: textContent.slice(0, 60_000),
      mimeType:
        rawType ||
        (lowerName.endsWith('.html') || lowerName.endsWith('.htm') ? 'text/html' : 'text/plain'),
      fileName: file.name,
    };
  }

  const isPdfOrDoc =
    rawType === 'application/pdf' ||
    rawType === 'application/rtf' ||
    rawType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.pdf') ||
    lowerName.endsWith('.rtf') ||
    lowerName.endsWith('.docx');

  if (isPdfOrDoc) {
    const inferredMime =
      rawType && rawType !== 'application/octet-stream'
        ? rawType
        : lowerName.endsWith('.pdf')
          ? 'application/pdf'
          : lowerName.endsWith('.docx')
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/rtf';

    let dataUrl = '';
    try {
      dataUrl = await readFileAsDataUrl(file, signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      const buf = await file.arrayBuffer();
      if (signal?.aborted) {
        throw new DOMException('Recipe import cancelled.', 'AbortError');
      }
      if (buf.byteLength > 0) {
        dataUrl = `data:${inferredMime};base64,${arrayBufferToBase64(buf)}`;
      }
    }

    if (!hasNonEmptyDataUrlPayload(dataUrl)) {
      throw new Error(
        `Could not read "${file.name}" (it looked empty). Make sure it is downloaded locally on your device and try again.`
      );
    }

    return {
      imageBase64: dataUrl,
      mimeType: inferredMime,
      fileName: file.name,
    };
  }

  const prepared = await prepareImageForOcr(file, 1500, 0.84, signal);
  if (!hasNonEmptyDataUrlPayload(prepared.imageBase64)) {
    throw new Error(`Could not read "${file.name}". Please try another photo or screenshot.`);
  }
  return {
    imageBase64: prepared.imageBase64,
    mimeType: prepared.mimeType,
    fileName: file.name,
  };
}

function loadRecipesSession(): {
  dishQuery: string;
  selectedIngredients: string[];
  mealFocus: RecipeMealFocus;
  recipes: RecipeSuggestion[];
} {
  try {
    const raw = sessionStorage.getItem(RECIPES_SESSION_KEY);
    if (!raw) return { dishQuery: '', selectedIngredients: [], mealFocus: 'any', recipes: [] };
    const parsed = JSON.parse(raw) as {
      dishQuery?: unknown;
      selectedIngredients?: unknown;
      mealFocus?: unknown;
      recipes?: unknown;
    };
    const dishQuery = typeof parsed.dishQuery === 'string' ? parsed.dishQuery : '';
    const selectedIngredients = Array.isArray(parsed.selectedIngredients)
      ? parsed.selectedIngredients.filter(
          (s): s is string => typeof s === 'string' && !isNonFoodTermOrTitle(s)
        )
      : [];
    const mealFocus: RecipeMealFocus =
      parsed.mealFocus === 'quick' ||
      parsed.mealFocus === 'one_pot' ||
      parsed.mealFocus === 'sweet'
        ? parsed.mealFocus
        : 'any';
    const recipes = Array.isArray(parsed.recipes)
      ? (parsed.recipes as RecipeSuggestion[])
      : [];
    return { dishQuery, selectedIngredients, mealFocus, recipes };
  } catch {
    return { dishQuery: '', selectedIngredients: [], mealFocus: 'any', recipes: [] };
  }
}

interface RecipeSafetyEntry {
  mainVerdictSafe: boolean;
  mainMatchedNames: string[];
  swapMatchedNames: string[];
  dietarySuitability: DietarySuitability;
  dietaryMismatchReason: string | null;
}

const EMPTY_BASKET: string[] = [];

interface ExpandedRecipeBodyProps {
  variant: 'find' | 'book';
  recipe: RecipeSuggestion;
  activeProfile: UserProfile;
  recipeDietaryFlag: DietaryPreference;
  safety?: RecipeSafetyEntry;
  activeMode: RecipeDietarySwapMode;
  addedNotice?: string;
  targetServings: number;
  activeVariation: RecipeVariationOption;
  hasVariations: boolean;
  checklistNameSet: Set<string>;
  coveredBasket: string[];
  unitView: MeasurementUnitDefault;
  savedStatus?: RecipeBookStatus | null;
  isCopycat?: boolean;
  isAppending?: boolean;
  confirmRemove?: boolean;
  onSaveSuggestion: (recipe: RecipeSuggestion, status: RecipeBookStatus) => void;
  onChangeBookStatus: (recipe: SavedRecipe, nextStatus: RecipeBookStatus) => void;
  onOpenShare: (recipe: RecipeSuggestion | SavedRecipe) => void;
  onTriggerAppend: (recipeId: string) => void;
  onEditRecipe: (recipe: SavedRecipe) => void;
  onToggleConfirmRemove: (recipeId: string) => void;
  onConfirmDelete: (recipeId: string) => void;
  onCancelRemove: () => void;
  onUpdateServings: (recipe: RecipeSuggestion, nextServings: number) => void;
  onChangeUnitView: (recipeId: string, unit: MeasurementUnitDefault) => void;
  onChangeVariation: (recipeId: string, variation: RecipeVariationOption) => void;
  onChangeSwapMode: (recipeId: string, mode: RecipeDietarySwapMode) => void;
  onAddNeeded: (recipe: RecipeSuggestion, coverBasket: string[]) => void;
  onOpenChecklist: () => void;
  onAddSingleToChecklist: (
    name: string,
    amount: string,
    recipeTitle: string,
    mode: RecipeDietarySwapMode
  ) => void;
  cookingTimers?: CookingTimer[];
  timerNowMs?: number;
  onStartStepTimer?: (
    stepIndex: number,
    durationIndex: number,
    durationSeconds: number,
    durationLabel: string,
    recipeTitle: string
  ) => void;
  onTogglePauseTimer?: (timerId: string) => void;
  onAddMinuteToTimer?: (timerId: string) => void;
  onDeleteTimer?: (timerId: string) => void;
}

const ExpandedRecipeBody = React.memo(function ExpandedRecipeBody({
  variant,
  recipe,
  activeProfile,
  recipeDietaryFlag,
  safety,
  activeMode,
  addedNotice,
  targetServings,
  activeVariation,
  hasVariations,
  checklistNameSet,
  coveredBasket,
  unitView,
  savedStatus,
  isCopycat = false,
  isAppending = false,
  confirmRemove = false,
  onSaveSuggestion,
  onChangeBookStatus,
  onOpenShare,
  onTriggerAppend,
  onEditRecipe,
  onToggleConfirmRemove,
  onConfirmDelete,
  onCancelRemove,
  onUpdateServings,
  onChangeUnitView,
  onChangeVariation,
  onChangeSwapMode,
  onAddNeeded,
  onOpenChecklist,
  onAddSingleToChecklist,
  cookingTimers = [],
  timerNowMs = 0,
  onStartStepTimer,
  onTogglePauseTimer,
  onAddMinuteToTimer,
  onDeleteTimer,
}: ExpandedRecipeBodyProps) {
  const savedRecipe = variant === 'book' ? (recipe as SavedRecipe) : null;
  const baseServings = Math.max(1, recipe.servings || 2);
  const isScaled = targetServings !== baseServings;

  const hasUkConversion = useMemo(
    () =>
      variant === 'book' &&
      (Boolean(savedRecipe?.hasNonUkOrigin) ||
        recipe.ingredients.some((i) => Boolean(i.isUkConverted)) ||
        Boolean(savedRecipe?.originalSteps && savedRecipe.originalSteps.length > 0)),
    [variant, savedRecipe, recipe.ingredients]
  );

  const showOriginal = unitView === 'original' && hasUkConversion;
  const activeSteps =
    showOriginal && savedRecipe?.originalSteps && savedRecipe.originalSteps.length > 0
      ? savedRecipe.originalSteps
      : recipe.steps;

  const visibleIngredients = useMemo(
    () => filterIngredientsByVariation(recipe.ingredients, activeVariation),
    [recipe.ingredients, activeVariation]
  );

  const visibleStepEntries = useMemo(
    () => resolveStepEntriesForVariation(activeSteps, recipe.stepVariations, activeVariation),
    [activeSteps, recipe.stepVariations, activeVariation]
  );

  const dietaryIngredientsList = useMemo(
    () =>
      visibleIngredients.map((i) =>
        [i.amount, resolveIngredientTextForVariation(i.item, activeVariation, i)]
          .filter(Boolean)
          .join(' ')
      ),
    [visibleIngredients, activeVariation]
  );

  const ingredientRows = useMemo(
    () =>
      visibleIngredients.map((ing, idx) => {
        const currentSection = ing.section?.trim() || '';
        const prevSection =
          idx > 0 ? visibleIngredients[idx - 1].section?.trim() || '' : '';
        const showSectionHeader =
          variant === 'book' && Boolean(currentSection) && currentSection !== prevSection;

        const displayBaseAmount =
          showOriginal && ing.originalAmount ? ing.originalAmount : ing.amount;
        const rawDisplayItem =
          showOriginal && ing.originalItem ? ing.originalItem : ing.item;
        const resolvedDisplayItem = resolveIngredientTextForVariation(
          rawDisplayItem,
          activeVariation,
          ing
        );
        const scaledDisplay = formatScaledIngredient(
          displayBaseAmount,
          resolvedDisplayItem,
          baseServings,
          targetServings
        );

        const resolvedListItem = resolveIngredientTextForVariation(
          ing.item,
          activeVariation,
          ing
        );
        const scaledForList =
          displayBaseAmount === ing.amount && rawDisplayItem === ing.item
            ? scaledDisplay
            : formatScaledIngredient(ing.amount, resolvedListItem, baseServings, targetServings);
        const resolvedForList = resolveIngredientForMode(
          { ...ing, item: scaledForList.item },
          activeMode,
          scaledForList.amount
        );

        const vegAlternative =
          activeVariation === 'all'
            ? resolveVegetarianAlternativeLabel(ing, ing.item)
            : null;
        const inBasket =
          variant === 'find'
            ? isAlreadyWordedAsCovered(resolvedDisplayItem, coveredBasket)
            : false;
        const isVegFriendly =
          activeVariation === 'veg' || isIngredientAlreadyVegetarian(ing);

        return {
          ing,
          idx,
          currentSection,
          showSectionHeader,
          scaledDisplay,
          resolvedForList,
          vegAlternative,
          inBasket,
          isVegFriendly,
        };
      }),
    [
      visibleIngredients,
      variant,
      showOriginal,
      activeVariation,
      baseServings,
      targetServings,
      activeMode,
      coveredBasket,
    ]
  );

  return (
    <div className="space-y-4">
      {variant === 'find' ? (
        <>
          {safety && recipeDietaryFlag !== 'none' && (
            <DietaryCheckPanel
              title={recipe.title}
              ingredients={dietaryIngredientsList}
              profile={activeProfile}
              suitability={safety.dietarySuitability}
              compact
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSaveSuggestion(recipe, 'favourite')}
              aria-pressed={savedStatus === 'favourite'}
              title={
                savedStatus === 'favourite'
                  ? 'Click again to remove from Favourites'
                  : 'Save to Favourites'
              }
              className={`flex-1 min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                savedStatus === 'favourite'
                  ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#B04819]'
                  : 'bg-white hover:bg-[#FAF7F2] border-[#DDD6C9] text-[#1E2421]'
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 ${
                  savedStatus === 'favourite' ? 'fill-[#C85A28] text-[#C85A28]' : ''
                }`}
              />
              <span>{savedStatus === 'favourite' ? 'In Favourites' : 'Favourite'}</span>
            </button>

            <button
              type="button"
              onClick={() => onSaveSuggestion(recipe, 'try_later')}
              aria-pressed={savedStatus === 'try_later'}
              title={
                savedStatus === 'try_later'
                  ? 'Click again to remove from Try Later'
                  : 'Save to Try Later'
              }
              className={`flex-1 min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                savedStatus === 'try_later'
                  ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                  : 'bg-white hover:bg-[#FAF7F2] border-[#DDD6C9] text-[#1E2421]'
              }`}
            >
              <Bookmark
                className={`w-3.5 h-3.5 ${savedStatus === 'try_later' ? 'fill-[#146C43]' : ''}`}
              />
              <span>{savedStatus === 'try_later' ? 'Saved Later' : 'Try Later'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenShare(recipe)}
              aria-label={`Share ${recipe.title}`}
              className="min-h-[44px] px-3 py-1.5 rounded-xl border border-[#DDD6C9] bg-white hover:bg-[#EFEAE1] text-[#146C43] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          </div>
        </>
      ) : savedRecipe ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5">
              <button
                type="button"
                onClick={() => onChangeBookStatus(savedRecipe, 'favourite')}
                aria-pressed={savedRecipe.bookStatus === 'favourite'}
                title={
                  savedRecipe.bookStatus === 'favourite'
                    ? 'Click again to remove from Recipe Book'
                    : 'Move to Favourites'
                }
                className={`min-h-[38px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                  savedRecipe.bookStatus === 'favourite'
                    ? 'bg-white text-[#B04819] shadow-2xs'
                    : 'text-[#646E68]'
                }`}
              >
                <Heart
                  className={`w-3 h-3 ${
                    savedRecipe.bookStatus === 'favourite'
                      ? 'fill-[#C85A28] text-[#C85A28]'
                      : ''
                  }`}
                />
                Favourite
              </button>
              <button
                type="button"
                onClick={() => onChangeBookStatus(savedRecipe, 'try_later')}
                aria-pressed={savedRecipe.bookStatus === 'try_later'}
                title={
                  savedRecipe.bookStatus === 'try_later'
                    ? 'Click again to remove from Recipe Book'
                    : 'Move to Try Later'
                }
                className={`min-h-[38px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                  savedRecipe.bookStatus === 'try_later'
                    ? 'bg-white text-[#146C43] shadow-2xs'
                    : 'text-[#646E68]'
                }`}
              >
                <Bookmark
                  className={`w-3 h-3 ${
                    savedRecipe.bookStatus === 'try_later' ? 'fill-[#146C43]' : ''
                  }`}
                />
                Try Later
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenShare(savedRecipe)}
                aria-label={`Share ${savedRecipe.title}`}
                title="Share recipe link or copy text"
                className="min-h-[40px] px-2.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] flex items-center justify-center gap-1 text-[11px] font-bold text-[#146C43] whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>Share</span>
              </button>
              <button
                type="button"
                disabled={isAppending}
                onClick={() => onTriggerAppend(savedRecipe.id)}
                aria-label={`Add photo or PDF page to ${savedRecipe.title}`}
                title="Add another screenshot, photo, or PDF page to this recipe"
                className="min-h-[40px] px-2.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] flex items-center justify-center gap-1 text-[11px] font-bold text-[#146C43] disabled:opacity-55 whitespace-nowrap"
              >
                {isAppending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isAppending ? 'Merging...' : 'Add Page'}</span>
              </button>
              {savedRecipe.sourceUrl && (
                <a
                  href={savedRecipe.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open original recipe webpage"
                  className="min-w-[40px] min-h-[40px] rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] flex items-center justify-center text-[#146C43]"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
              <button
                type="button"
                onClick={() => onEditRecipe(savedRecipe)}
                aria-label={`Edit ${savedRecipe.title}`}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] flex items-center justify-center text-[#1E2421]"
              >
                <Edit3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onToggleConfirmRemove(savedRecipe.id)}
                aria-label={`Delete ${savedRecipe.title} from Recipe Book`}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-white hover:bg-[#C85A28]/10 border border-[#DDD6C9] flex items-center justify-center text-[#9E3E14]"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {confirmRemove && (
            <div
              role="alert"
              className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5"
            >
              <span className="text-xs font-semibold text-[#8A320C]">
                Remove &ldquo;{savedRecipe.title}&rdquo; from your Recipe Book?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onConfirmDelete(savedRecipe.id)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C85A28] text-white text-xs font-bold hover:brightness-110 whitespace-nowrap"
                >
                  Remove
                </button>
                <button
                  type="button"
                  onClick={onCancelRemove}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-[#DDD6C9] text-[#1E2421] text-xs font-semibold hover:bg-[#FAF7F2] whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {safety && recipeDietaryFlag !== 'none' && (
            <DietaryCheckPanel
              title={savedRecipe.title}
              ingredients={dietaryIngredientsList}
              profile={activeProfile}
              suitability={safety.dietarySuitability}
              compact
            />
          )}
        </>
      ) : null}

      <div className="md:grid md:grid-cols-12 md:gap-5 md:items-start space-y-4 md:space-y-0">
        <div className="md:col-span-5 space-y-3.5">
          {variant === 'book' && hasUkConversion && (
            <div className="rounded-2xl bg-[#FFF7ED] border border-[#C85A28]/25 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#9E3E14]">
                  UK Kitchen Localization
                </span>
                <div className="inline-flex rounded-xl bg-white border border-[#C85A28]/20 p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeUnitView(recipe.id, 'uk')}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                      !showOriginal
                        ? 'bg-[#146C43] text-white'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    UK Converted
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeUnitView(recipe.id, 'original')}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                      showOriginal
                        ? 'bg-[#C85A28] text-white'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    Original
                  </button>
                </div>
              </div>
              {savedRecipe?.originalTemperatureNote && (
                <p className="text-[11px] font-semibold text-[#646E68]">
                  {savedRecipe.originalTemperatureNote}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white border border-[#EAE4D9] px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-[#146C43] shrink-0" />
              <div className="text-xs font-extrabold text-[#1E2421] tabular-nums">
                Portions: {targetServings}
                {isScaled && (
                  <span className="ml-1.5 text-[11px] font-semibold text-[#146C43]">
                    ({(targetServings / baseServings).toFixed(2).replace(/\.?0+$/, '')}× of{' '}
                    {baseServings})
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onUpdateServings(recipe, targetServings - 1)}
                disabled={targetServings <= 1}
                aria-label="Decrease portions"
                className="min-w-[36px] min-h-[36px] rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-40 border border-[#DDD6C9] flex items-center justify-center text-[#1E2421] transition-colors"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUpdateServings(recipe, targetServings + 1)}
                disabled={targetServings >= 24}
                aria-label="Increase portions"
                className="min-w-[36px] min-h-[36px] rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-40 border border-[#DDD6C9] flex items-center justify-center text-[#1E2421] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUpdateServings(recipe, baseServings * 2)}
                disabled={baseServings * 2 > 24}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-40 border border-[#DDD6C9] text-[11px] font-bold text-[#1E2421] tabular-nums"
              >
                2×
              </button>
              {isScaled && (
                <button
                  type="button"
                  onClick={() => onUpdateServings(recipe, baseServings)}
                  aria-label="Reset portions to original"
                  className="min-h-[36px] px-2 rounded-xl text-[11px] font-bold text-[#146C43] hover:bg-[#E7F2EC] inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
            </div>
          </div>

          {hasVariations && (
            <div className="bg-white rounded-2xl border border-[#EAE4D9] p-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#1E2421]">Recipe Version:</span>
              <div
                role="group"
                aria-label="Choose Meat or Vegetarian version"
                className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5"
              >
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
                    aria-pressed={activeVariation === opt.id}
                    onClick={() => onChangeVariation(recipe.id, opt.id)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                      activeVariation === opt.id
                        ? opt.id === 'meat'
                          ? 'bg-white text-[#9E3E14] shadow-2xs'
                          : opt.id === 'veg'
                            ? 'bg-white text-[#146C43] shadow-2xs'
                            : 'bg-white text-[#1E2421] shadow-2xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-[#EAE4D9] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#1E2421]">
                {variant === 'find'
                  ? 'Add needed ingredients as:'
                  : 'Add ingredients to Shopping List as:'}
              </span>
              <div className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5">
                {(
                  [
                    { id: 'standard', label: 'Standard' },
                    { id: 'vegetarian', label: 'Vegetarian' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onChangeSwapMode(recipe.id, m.id)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                      (activeMode === 'vegan' ? 'vegetarian' : activeMode) === m.id
                        ? 'bg-white text-[#146C43] shadow-2xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onAddNeeded(recipe, coveredBasket)}
              className="w-full min-h-[44px] py-2 px-3 rounded-xl bg-[#E7F2EC] hover:bg-[#D5E9DE] border border-[#146C43]/25 text-[#146C43] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <ListChecks className="w-4 h-4" />
              <span>
                {variant === 'find'
                  ? 'Add Needed Items to Shopping List'
                  : 'Add Ingredients to Shopping List'}
              </span>
            </button>

            {addedNotice && (
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#146C43]">
                <span>{addedNotice}</span>
                <button
                  type="button"
                  onClick={onOpenChecklist}
                  className="font-extrabold underline shrink-0"
                >
                  Open List
                </button>
              </div>
            )}
          </div>

          {variant === 'book' && isCopycat && savedRecipe?.notes && (
            <div className="rounded-2xl bg-[#E7F2EC]/80 border border-[#146C43]/25 px-3 py-2.5 text-xs space-y-1">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#146C43] flex items-center gap-1.5">
                <Leaf className="w-3.5 h-3.5 shrink-0" />
                <span>Allergy &amp; Dietary Safe Swaps</span>
              </div>
              <p className="text-[#1E2421] leading-relaxed">{savedRecipe.notes}</p>
            </div>
          )}

          {ingredientRows.length > 0 ? (
            <div className="space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                {variant === 'find'
                  ? activeVariation === 'all'
                    ? 'Ingredients & Vegetarian Alternatives'
                    : activeVariation === 'meat'
                      ? 'Ingredients (Meat)'
                      : 'Ingredients (Vegetarian)'
                  : 'Ingredients'}
              </h4>
              <div className="bg-white rounded-2xl border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden">
                {ingredientRows.map(
                  ({
                    ing,
                    idx,
                    currentSection,
                    showSectionHeader,
                    scaledDisplay,
                    resolvedForList,
                    vegAlternative,
                    inBasket,
                    isVegFriendly,
                  }) => {
                    const alreadyInChecklist = checklistNameSet.has(
                      normalizeKey(resolvedForList.name)
                    );
                    const showSwapBox = Boolean(vegAlternative);

                    return (
                      <React.Fragment key={`${ing.item}-${idx}`}>
                        {showSectionHeader && (
                          <div className="bg-[#FAF7F2] px-3 py-2 text-[11px] font-extrabold uppercase tracking-wider text-[#146C43]">
                            {currentSection}
                          </div>
                        )}
                        <div
                          className={`p-3 space-y-2 ${
                            variant === 'book' && !showOriginal && ing.isUkConverted
                              ? 'bg-[#FFFDF8]'
                              : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#1E2421]">
                                {scaledDisplay.amount ? (
                                  <span className="tabular-nums font-extrabold text-[#146C43] mr-1.5">
                                    {scaledDisplay.amount}
                                  </span>
                                ) : null}
                                <span>{scaledDisplay.item}</span>
                                {activeVariation === 'all' &&
                                  (ing.variation === 'meat' || ing.variation === 'veg') && (
                                    <span
                                      className={`ml-1.5 inline-block px-1.5 py-0.5 rounded-md text-[10px] font-extrabold align-middle ${
                                        ing.variation === 'meat'
                                          ? 'bg-[#FFF4EE] text-[#9E3E14] border border-[#C85A28]/25'
                                          : 'bg-[#E7F2EC] text-[#146C43] border border-[#146C43]/25'
                                      }`}
                                    >
                                      {ing.variation === 'meat' ? 'Meat' : 'Vegetarian'}
                                    </span>
                                  )}
                              </div>

                              {variant === 'find' && (
                                <div className="text-[11px] text-[#646E68] mt-0.5">
                                  {inBasket
                                    ? 'In your basket'
                                    : isVegFriendly
                                      ? 'Vegetarian'
                                      : showSwapBox
                                        ? 'Vegetarian alternative below'
                                        : 'Meat option'}
                                </div>
                              )}

                              {variant === 'book' && !showOriginal && ing.isUkConverted && (
                                <div className="text-[11px] font-semibold text-[#B04819] mt-0.5">
                                  {ing.ukEquivalentNote || 'UK converted'}
                                  {ing.originalAmount || ing.originalItem
                                    ? ` (was ${[ing.originalAmount, ing.originalItem]
                                        .filter(Boolean)
                                        .join(' ')})`
                                    : ''}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                onAddSingleToChecklist(
                                  resolvedForList.name,
                                  resolvedForList.amount,
                                  recipe.title,
                                  activeMode
                                )
                              }
                              aria-label={`Add ${resolvedForList.name} to shopping list`}
                              className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors ${
                                alreadyInChecklist
                                  ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                                  : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                              }`}
                            >
                              {alreadyInChecklist ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>Listed</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3 h-3" />
                                  <span>List</span>
                                </>
                              )}
                            </button>
                          </div>

                          {showSwapBox && vegAlternative && (
                            <div className="rounded-xl bg-[#E7F2EC]/70 border border-[#146C43]/20 px-2.5 py-1.5 text-[11px]">
                              <span className="font-extrabold text-[#146C43] inline-flex items-center gap-1">
                                <Leaf className="w-3 h-3" />
                                Vegetarian alternative:
                              </span>{' '}
                              <span className="text-[#1E2421]">{vegAlternative}</span>
                            </div>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  }
                )}
              </div>
            </div>
          ) : variant === 'book' ? (
            <div className="rounded-2xl bg-white border border-dashed border-[#DDD6C9] px-3.5 py-3 text-xs text-[#646E68] flex items-center justify-between gap-2">
              <span>No ingredients saved yet.</span>
              <button
                type="button"
                onClick={() => onTriggerAppend(recipe.id)}
                className="font-extrabold text-[#146C43] hover:underline shrink-0"
              >
                Add Ingredients Photo
              </button>
            </div>
          ) : null}
        </div>

        <div className="md:col-span-7 space-y-3.5">
          {visibleStepEntries.length > 0 ? (
            <div className="space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                {showOriginal ? 'Original Steps' : 'Steps'}
              </h4>
              <ol className="bg-white rounded-2xl border border-[#EAE4D9] divide-y divide-[#F1ECE3]">
                {visibleStepEntries.map((entry, idx) => {
                  const detectedDurations = extractStepDurations(entry.stepText);
                  return (
                    <li key={idx} className="p-3 flex items-start gap-2.5 text-xs">
                      <span className="w-5 h-5 rounded-full bg-[#146C43] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-2">
                        {variant === 'book' &&
                          activeVariation === 'all' &&
                          (entry.variation === 'meat' || entry.variation === 'veg') && (
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                                entry.variation === 'meat'
                                  ? 'bg-[#FFF4EE] text-[#9E3E14] border border-[#C85A28]/25'
                                  : 'bg-[#E7F2EC] text-[#146C43] border border-[#146C43]/25'
                              }`}
                            >
                              {entry.variation === 'meat' ? 'Meat option' : 'Vegetarian option'}
                            </span>
                          )}
                        <p className="text-[#2F3733] leading-relaxed">{entry.stepText}</p>
                        {detectedDurations.length > 0 && onStartStepTimer && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {detectedDurations.map((detectedDuration, dIdx) => {
                              const stepKey = `${recipe.id}_step_${idx}_${dIdx}`;
                              const linkedTimer = cookingTimers.find((t) => t.stepKey === stepKey);

                              if (linkedTimer) {
                                const remaining = computeEffectiveRemaining(
                                  linkedTimer,
                                  timerNowMs || Date.now()
                                );
                                const isFinished =
                                  linkedTimer.status === 'finished' || remaining <= 0;
                                const isPaused = linkedTimer.status === 'paused' && !isFinished;

                                if (isFinished) {
                                  return (
                                    <div
                                      key={stepKey}
                                      className="inline-flex items-center gap-1"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => onDeleteTimer?.(linkedTimer.id)}
                                        className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#C85A28] hover:brightness-110 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 transition-colors tabular-nums"
                                      >
                                        <Timer className="w-3.5 h-3.5 shrink-0" />
                                        <span>Done ({detectedDuration.label}) · Stop</span>
                                      </button>
                                      {onAddMinuteToTimer && (
                                        <button
                                          type="button"
                                          onClick={() => onAddMinuteToTimer(linkedTimer.id)}
                                          className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FFF4EE] border border-[#C85A28]/45 text-[#9E3E14] text-[11px] font-bold tabular-nums hover:bg-[#FFE6D8]"
                                        >
                                          +1m
                                        </button>
                                      )}
                                    </div>
                                  );
                                }

                                return (
                                  <div
                                    key={stepKey}
                                    className="inline-flex items-center rounded-xl border overflow-hidden border-[#146C43]/35 bg-[#E7F2EC]/70"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => onTogglePauseTimer?.(linkedTimer.id)}
                                      aria-pressed={!isPaused}
                                      className={`min-h-[34px] px-2.5 py-1 text-[11px] font-extrabold inline-flex items-center gap-1.5 transition-colors tabular-nums ${
                                        isPaused
                                          ? 'bg-[#FAF7F2] text-[#4B544F] hover:bg-[#EFEAE1]'
                                          : 'bg-[#146C43] text-white hover:bg-[#198251]'
                                      }`}
                                    >
                                      <Timer className="w-3.5 h-3.5 shrink-0" />
                                      <span>
                                        {isPaused
                                          ? `Paused ${formatTimerClock(remaining)} · Resume`
                                          : `${formatTimerClock(remaining)} · Pause`}
                                      </span>
                                    </button>
                                    {onDeleteTimer && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteTimer(linkedTimer.id)}
                                        aria-label={`Stop ${detectedDuration.label} step timer`}
                                        title="Stop and remove timer"
                                        className="min-h-[34px] px-2 bg-white hover:bg-[#FFF4EE] text-[#646E68] hover:text-[#B04819] border-l border-[#146C43]/20 flex items-center justify-center transition-colors"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              }

                              return (
                                <button
                                  key={stepKey}
                                  type="button"
                                  onClick={() =>
                                    onStartStepTimer(
                                      idx,
                                      dIdx,
                                      detectedDuration.seconds,
                                      detectedDuration.label,
                                      recipe.title
                                    )
                                  }
                                  className="min-h-[34px] px-2.5 py-1 rounded-xl border bg-[#FAF7F2] hover:bg-[#E7F2EC] border-[#DDD6C9] hover:border-[#146C43]/40 text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors tabular-nums"
                                >
                                  <Timer className="w-3.5 h-3.5 shrink-0" />
                                  <span>Start {detectedDuration.label} timer</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : variant === 'book' ? (
            <div className="rounded-2xl bg-white border border-dashed border-[#DDD6C9] px-3.5 py-3 text-xs text-[#646E68] flex items-center justify-between gap-2">
              <span>No method steps saved yet.</span>
              <button
                type="button"
                onClick={() => onTriggerAppend(recipe.id)}
                className="font-extrabold text-[#146C43] hover:underline shrink-0"
              >
                Add Directions Photo
              </button>
            </div>
          ) : null}

          {variant === 'book' && savedRecipe?.notes && !isCopycat && (
            <div className="rounded-2xl bg-white border border-[#EAE4D9] px-3 py-2.5 text-xs text-[#646E68]">
              <span className="font-extrabold text-[#1E2421]">Notes: </span>
              {savedRecipe.notes}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

export const RecipesView: React.FC<RecipesViewProps> = ({
  activeProfile,
  history,
  pantryMarks,
  shoppingList,
  checklist,
  onChangeChecklist,
  recipeBook,
  defaultMeasurementUnit,
  onChangeDefaultMeasurementUnit,
  recipeDietaryFlag,
  onChangeRecipeDietaryFlag,
  pendingBookOpen,
  onConsumePendingBookOpen,
  signedInUid,
  onSaveRecipeToBook,
  onDeleteRecipeFromBook,
  onOpenProfile,
  onOpenShoppingList,
  cookingTimers,
  timerNowMs,
  onCreateTimer,
  onTogglePauseTimer,
  onAddMinuteToTimer,
  onResetTimer,
  onRenameTimer,
  onDeleteTimer,
  onClearFinishedTimers,
}) => {
  const initialSession = useMemo(() => loadRecipesSession(), []);
  const [subTab, setSubTab] = useState<'find' | 'book'>('find');
  const [cookTimersOpen, setCookTimersOpen] = useState(false);

  // Find Recipes state
  const [dishQuery, setDishQuery] = useState(initialSession.dishQuery);
  const [selectedIngredients, setSelectedIngredients] = useState<string[]>(
    initialSession.selectedIngredients
  );
  const [typedInput, setTypedInput] = useState('');
  const [mealFocus, setMealFocus] = useState<RecipeMealFocus>(initialSession.mealFocus);
  const [recipes, setRecipes] = useState<RecipeSuggestion[]>(initialSession.recipes);
  const [focusedRecipeTarget, setFocusedRecipeTarget] = useState<{
    id: string;
    source: 'find' | 'book';
  } | null>(null);
  const [recipeSwapMode, setRecipeSwapMode] = useState<Record<string, RecipeDietarySwapMode>>({});
  const [scaledServingsById, setScaledServingsById] = useState<Record<string, number>>({});
  const [addedNoticeByRecipe, setAddedNoticeByRecipe] = useState<Record<string, string>>({});

  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(initialSession.recipes.length > 0);
  const [inventoryDrawerOpen, setInventoryDrawerOpen] = useState(false);
  const [inventorySearchQuery, setInventorySearchQuery] = useState('');

  // Recipe Book state
  const [bookFilter, setBookFilter] = useState<'all' | 'favourite' | 'try_later' | 'copycat'>('all');
  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [bookCategoryFilter, setBookCategoryFilter] = useState<RecipeCategory | 'All'>('All');
  const [bookViewMode, setBookViewMode] = useState<'list' | 'tiles'>(() => loadRecipeViewMode());
  const [bookPage, setBookPage] = useState(1);
  const [bookActionPanel, setBookActionPanel] = useState<'none' | 'url' | 'ocr'>('none');
  const [importUrlInput, setImportUrlInput] = useState('');
  const [isImportingUrl, setIsImportingUrl] = useState(false);
  const [isImportingOcr, setIsImportingOcr] = useState(false);
  const [isStagingFiles, setIsStagingFiles] = useState(false);
  const [stagedImportFiles, setStagedImportFiles] = useState<StagedImportFile[]>([]);
  const [stagedCustomTitle, setStagedCustomTitle] = useState('');
  const [recipeCameraOpen, setRecipeCameraOpen] = useState(false);
  const [isAppendingRecipeId, setIsAppendingRecipeId] = useState<string | null>(null);
  const [importingFileName, setImportingFileName] = useState<string | null>(null);
  const [bookImportError, setBookImportError] = useState<string | null>(null);
  const [bookNotice, setBookNotice] = useState<string | null>(null);
  const [isRecipeEditorOpen, setIsRecipeEditorOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState<CustomRecipeDraft>(createEmptyCustomDraft);
  const [customFormError, setCustomFormError] = useState<string | null>(null);
  const [unitViewByRecipeId, setUnitViewByRecipeId] = useState<Record<string, 'uk' | 'original'>>({});
  const [variationViewByRecipeId, setVariationViewByRecipeId] = useState<
    Record<string, RecipeVariationOption>
  >({});
  const [confirmRemoveBookId, setConfirmRemoveBookId] = useState<string | null>(null);

  // Cross-user Recipe Share Modal state
  const [sharedIdsByRecipeId, setSharedIdsByRecipeId] = useState<Record<string, string>>(() =>
    loadSharedRecipeIdsMap()
  );
  const [shareModalContext, setShareModalContext] = useState<{
    recipe: RecipeSuggestion | SavedRecipe;
    servings: number;
    variation: RecipeVariationOption;
    unitView: 'uk' | 'original';
  } | null>(null);
  const [shareLinkUrl, setShareLinkUrl] = useState<string | null>(null);
  const [shareCloudId, setShareCloudId] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareCopiedNotice, setShareCopiedNotice] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const appendFileInputRef = useRef<HTMLInputElement | null>(null);
  const appendTargetIdRef = useRef<string | null>(null);
  const bookListTopRef = useRef<HTMLDivElement | null>(null);
  const pendingBookPageScrollRef = useRef(false);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const savedBackgroundScrollYRef = useRef<number | null>(null);
  const skipScrollRestoreOnCloseRef = useRef(false);
  const wasFocusedReaderOpenRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      importAbortRef.current?.abort();
      importAbortRef.current = null;
    };
  }, []);

  const isInitialSubTabRef = useRef(true);
  useLayoutEffect(() => {
    if (isInitialSubTabRef.current) {
      isInitialSubTabRef.current = false;
      return;
    }
    scrollPageToTop();
  }, [subTab]);

  useEffect(() => {
    saveRecipeViewMode(bookViewMode);
  }, [bookViewMode]);

  useEffect(() => {
    setBookPage(1);
  }, [bookFilter, bookCategoryFilter, bookSearchQuery, bookViewMode]);

  useEffect(() => {
    setUnitViewByRecipeId({});
  }, [defaultMeasurementUnit]);

  const openFocusedRecipe = useCallback(
    (id: string, source: 'find' | 'book') => {
      if (savedBackgroundScrollYRef.current === null && typeof window !== 'undefined') {
        savedBackgroundScrollYRef.current =
          window.scrollY || document.documentElement?.scrollTop || 0;
      }
      skipScrollRestoreOnCloseRef.current = false;
      setConfirmRemoveBookId(null);
      setFocusedRecipeTarget({ id, source });
    },
    []
  );

  const closeFocusedRecipe = useCallback((options?: { skipScrollRestore?: boolean }) => {
    if (options?.skipScrollRestore) {
      skipScrollRestoreOnCloseRef.current = true;
    }
    setConfirmRemoveBookId(null);
    setFocusedRecipeTarget(null);
  }, []);

  useEffect(() => {
    if (!pendingBookOpen) return;
    setSubTab('book');
    const isCopycatOpen = !pendingBookOpen.category || pendingBookOpen.category === 'Copycat Recipes';
    setBookFilter(isCopycatOpen ? 'copycat' : 'all');
    setBookSearchQuery('');
    setBookCategoryFilter(isCopycatOpen ? 'All' : pendingBookOpen.category || 'All');
    setBookPage(1);
    openFocusedRecipe(pendingBookOpen.recipeId, 'book');
    setBookNotice(isCopycatOpen ? 'Copycat recipe saved in Copycats.' : 'Recipe opened in Recipe Book.');
    onConsumePendingBookOpen?.();
  }, [pendingBookOpen, onConsumePendingBookOpen, openFocusedRecipe]);

  const hasAnyOverlayModalOpen = Boolean(
    focusedRecipeTarget ||
      isRecipeEditorOpen ||
      shareModalContext ||
      recipeCameraOpen ||
      inventoryDrawerOpen ||
      bookActionPanel !== 'none'
  );

  useEffect(() => {
    if (!hasAnyOverlayModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [hasAnyOverlayModalOpen]);

  useLayoutEffect(() => {
    const isOpen = Boolean(focusedRecipeTarget);
    if (wasFocusedReaderOpenRef.current && !isOpen) {
      const savedY = savedBackgroundScrollYRef.current;
      const shouldSkip = skipScrollRestoreOnCloseRef.current;
      savedBackgroundScrollYRef.current = null;
      skipScrollRestoreOnCloseRef.current = false;
      if (!shouldSkip && typeof savedY === 'number' && typeof window !== 'undefined') {
        try {
          window.scrollTo({ top: savedY, left: 0, behavior: 'instant' as ScrollBehavior });
        } catch {
          window.scrollTo(0, savedY);
        }
      }
    }
    wasFocusedReaderOpenRef.current = isOpen;
  }, [focusedRecipeTarget]);

  useEffect(() => {
    if (!focusedRecipeTarget) return;
    readerScrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [focusedRecipeTarget?.id, focusedRecipeTarget?.source]);

  useEffect(() => {
    if (!focusedRecipeTarget || isRecipeEditorOpen || shareModalContext || recipeCameraOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeFocusedRecipe();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    focusedRecipeTarget,
    isRecipeEditorOpen,
    shareModalContext,
    recipeCameraOpen,
    closeFocusedRecipe,
  ]);

  useEffect(() => {
    if (!isRecipeEditorOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsRecipeEditorOpen(false);
        setCustomFormError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isRecipeEditorOpen]);

  useEffect(() => {
    if (!shareModalContext) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShareModalContext(null);
        setShareError(null);
        setShareCopiedNotice(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shareModalContext]);

  useEffect(() => {
    if (!inventoryDrawerOpen && bookActionPanel === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (inventoryDrawerOpen) {
        setInventoryDrawerOpen(false);
        return;
      }
      if (bookActionPanel !== 'none') {
        setBookActionPanel('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [inventoryDrawerOpen, bookActionPanel]);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        RECIPES_SESSION_KEY,
        JSON.stringify({ dishQuery, selectedIngredients, mealFocus, recipes })
      );
    } catch {
      // Ignore sessionStorage quota issues
    }
  }, [dishQuery, selectedIngredients, mealFocus, recipes]);

  const activeTriggers = useMemo(
    () => activeProfile.triggers.filter((t) => t.enabled),
    [activeProfile.triggers]
  );

  // Pull ALL safe foods from Scan History / Pantry Marks + Price Watch, grouped by food category
  const inventoryItems = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ label: string; category: ProductType; source: 'history' | 'watch' }> = [];

    for (const item of history) {
      const mark = pantryMarks[item.barcode]?.status || item.pantryMark || 'none';
      if (mark === 'avoid') continue;

      const analysis = analyzeProduct(item.product, activeProfile);
      if (analysis.isNonFood || isNonFoodProduct(item.product)) continue;

      const isAllowed =
        analysis.verdict === 'safe' ||
        (mark === 'safe' && analysis.verdict !== 'avoid' && analysis.verdict !== 'hidden_risk');

      if (!isAllowed) continue;

      const cleanName = item.productName.trim();
      const key = normalizeKey(cleanName);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      const category = item.product.customProductType || classifyProductType(item.product);
      list.push({ label: cleanName, category, source: 'history' });
    }

    for (const item of shoppingList) {
      const cleanName = item.title.trim();
      const key = normalizeKey(cleanName);
      if (!key || seen.has(key)) continue;
      if (isNonFoodTermOrTitle(`${item.title} ${item.brand || ''}`)) continue;

      const check = analyzeIngredientText(`${item.title} ${item.brand || ''}`, activeProfile);
      if (check.verdict === 'avoid' || check.verdict === 'hidden_risk') continue;

      seen.add(key);
      const category = classifyProductType({
        name: cleanName,
        categories: '',
      });
      list.push({ label: cleanName, category, source: 'watch' });
    }

    return list;
  }, [history, pantryMarks, shoppingList, activeProfile]);

  useEffect(() => {
    const nonFoodNames = new Set(
      history
        .filter((item) => isNonFoodProduct(item.product))
        .map((item) => normalizeKey(item.productName))
    );
    setSelectedIngredients((prev) => {
      const filtered = prev.filter(
        (ing) => !isNonFoodTermOrTitle(ing) && !nonFoodNames.has(normalizeKey(ing))
      );
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [history]);

  const filteredInventoryGroups = useMemo(() => {
    const q = inventorySearchQuery.trim().toLowerCase();
    const byCat = new Map<ProductType, Array<{ label: string; category: ProductType }>>();
    for (const pt of FOOD_PRODUCT_TYPES) {
      byCat.set(pt, []);
    }
    for (const entry of inventoryItems) {
      if (
        q &&
        !entry.label.toLowerCase().includes(q) &&
        !entry.category.toLowerCase().includes(q)
      ) {
        continue;
      }
      const bucket = byCat.get(entry.category) || byCat.get('Other');
      bucket?.push({ label: entry.label, category: entry.category });
    }
    return FOOD_PRODUCT_TYPES.map((category) => ({
      category,
      items: byCat.get(category) || [],
    })).filter((g) => g.items.length > 0);
  }, [inventoryItems, inventorySearchQuery]);

  const selectedInventoryCount = useMemo(() => {
    const invKeys = new Set(inventoryItems.map((i) => normalizeKey(i.label)));
    return selectedIngredients.filter((ing) => invKeys.has(normalizeKey(ing))).length;
  }, [inventoryItems, selectedIngredients]);

  const selectedSet = useMemo(
    () => new Set(selectedIngredients.map(normalizeKey)),
    [selectedIngredients]
  );

  const toggleBasketIngredient = (label: string) => {
    const clean = label.trim();
    if (!clean || isNonFoodTermOrTitle(clean)) return;
    const key = normalizeKey(clean);
    setSelectedIngredients((prev) => {
      if (prev.some((p) => normalizeKey(p) === key)) {
        return prev.filter((p) => normalizeKey(p) !== key);
      }
      if (prev.length >= 25) return prev;
      return [...prev, clean];
    });
  };

  const handleAddTypedIngredients = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = typedInput
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (parts.length === 0) return;

    const foodParts = parts.filter((part) => !isNonFoodTermOrTitle(part));
    if (foodParts.length === 0) {
      setError(
        'Recipes can only use food and drink ingredients — toiletries, oral care, and medicines are excluded.'
      );
      return;
    }

    setError(null);
    setSelectedIngredients((prev) => {
      const existingKeys = new Set(prev.map(normalizeKey));
      const next = [...prev];
      for (const part of foodParts) {
        const key = normalizeKey(part);
        if (!existingKeys.has(key) && next.length < 25) {
          existingKeys.add(key);
          next.push(part);
        }
      }
      return next;
    });
    setTypedInput('');
  };

  const triggerPayload = useMemo(
    () =>
      activeTriggers.map((t) => ({
        name: t.name,
        kind: t.kind,
        keywords: [
          ...t.directKeywords,
          ...t.hiddenRiskKeywords,
          ...(t.customAliases || []),
        ].slice(0, 18),
      })),
    [activeTriggers]
  );

  const handleStartStepTimer = useCallback(
    (
      stepIndex: number,
      durationIndex: number,
      durationSeconds: number,
      durationLabel: string,
      recipeTitle: string
    ) => {
      const targetId = focusedRecipeTarget?.id || 'recipe';
      const stepKey = `${targetId}_step_${stepIndex}_${durationIndex}`;
      onCreateTimer({
        name: `Step ${stepIndex + 1} · ${recipeTitle.slice(0, 26)} (${durationLabel})`,
        totalSeconds: durationSeconds,
        recipeTitle,
        stepKey,
      });
    },
    [focusedRecipeTarget?.id, onCreateTimer]
  );

  const handleFindRecipes = async () => {
    const cleanDish = dishQuery.trim();
    if ((cleanDish.length < 2 && selectedIngredients.length === 0) || isGenerating) return;
    if (cleanDish && isNonFoodTermOrTitle(cleanDish)) {
      setError('Please enter a food dish or drink name — non-food items cannot be used.');
      return;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setError(null);
    setIsGenerating(true);
    setHasSearched(true);

    try {
      const { res, data } = await fetchApiJson<{
        recipes?: RecipeSuggestion[];
        error?: string;
      }>('/api/recipes/find', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dishQuery: cleanDish || undefined,
          ingredients: selectedIngredients,
          mealFocus,
          dietaryPreference: recipeDietaryFlag,
          triggers: triggerPayload,
        }),
        signal: controller.signal,
        fallbackError: 'Could not generate recipes right now.',
      });
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate recipes right now.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      const list = Array.isArray(data.recipes) ? data.recipes : [];
      setRecipes(list);
      setFocusedRecipeTarget(null);
      setAddedNoticeByRecipe({});
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to find recipes right now. Please try again.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsGenerating(false);
      }
    }
  };

  // Independent local allergen verification across both generated & saved Recipe Book items,
  // cached per (recipe object reference, selected variation) while profile & dietary flag stay unchanged.
  const safetyCacheRef = useRef<{
    profile: UserProfile | null;
    dietaryFlag: DietaryPreference | null;
    entries: Map<
      string,
      {
        recipe: RecipeSuggestion;
        variation: RecipeVariationOption;
        value: RecipeSafetyEntry;
      }
    >;
  }>({
    profile: null,
    dietaryFlag: null,
    entries: new Map(),
  });

  const recipeSafetyMap = useMemo(() => {
    const cache = safetyCacheRef.current;
    if (cache.profile !== activeProfile || cache.dietaryFlag !== recipeDietaryFlag) {
      cache.profile = activeProfile;
      cache.dietaryFlag = recipeDietaryFlag;
      cache.entries.clear();
    }

    const map = new Map<string, RecipeSafetyEntry>();
    const activeIds = new Set<string>();

    const allRecipes: RecipeSuggestion[] = [...recipes, ...recipeBook];
    for (const recipe of allRecipes) {
      activeIds.add(recipe.id);
      const selectedVariation = variationViewByRecipeId[recipe.id] || 'all';
      const cached = cache.entries.get(recipe.id);
      if (cached && cached.recipe === recipe && cached.variation === selectedVariation) {
        map.set(recipe.id, cached.value);
        continue;
      }

      const activeIngs = filterIngredientsByVariation(recipe.ingredients, selectedVariation);
      const mainText = [
        recipe.title,
        ...activeIngs.map((i) => {
          const resolved = resolveIngredientTextForVariation(i.item, selectedVariation, i);
          return `${i.amount} ${resolved}`;
        }),
      ].join(', ');
      const mainAnalysis = analyzeIngredientText(mainText, activeProfile, {
        includeCulinaryAmbiguity: true,
      });

      const nonVegIngs =
        selectedVariation === 'veg'
          ? []
          : activeIngs.filter((i) => !isIngredientAlreadyVegetarian(i));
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
        selectedVariation === 'all'
          ? activeIngs
              .filter((i) => !isIngredientAlreadyVegetarian(i) && !isNaturallyVeganIngredient(i.item))
              .map((i) => i.vegetarianSwap)
              .join(', ')
          : '';
      const swapAnalysis = analyzeIngredientText(swapText, activeProfile);

      const allergenMainMatches = mainAnalysis.matches.filter((m) => m.triggerKind !== 'dietary');
      const allergenSwapMatches = swapAnalysis.matches.filter((m) => m.triggerKind !== 'dietary');

      const computed: RecipeSafetyEntry = {
        mainVerdictSafe: allergenMainMatches.length === 0 && !dietaryMismatchReason,
        mainMatchedNames: formatTriggerDisplayNames(allergenMainMatches),
        swapMatchedNames: formatTriggerDisplayNames(allergenSwapMatches),
        dietarySuitability,
        dietaryMismatchReason,
      };
      cache.entries.set(recipe.id, {
        recipe,
        variation: selectedVariation,
        value: computed,
      });
      map.set(recipe.id, computed);
    }

    for (const key of cache.entries.keys()) {
      if (!activeIds.has(key)) cache.entries.delete(key);
    }

    return map;
  }, [recipes, recipeBook, activeProfile, variationViewByRecipeId, recipeDietaryFlag]);

  const savedRecipeById = useMemo(() => {
    const map = new Map<string, SavedRecipe>();
    for (const r of recipeBook) {
      map.set(r.id, r);
    }
    return map;
  }, [recipeBook]);

  const savedByTitleKey = useMemo(() => {
    const map = new Map<string, SavedRecipe>();
    for (const r of recipeBook) {
      map.set(normalizeKey(r.title), r);
    }
    return map;
  }, [recipeBook]);

  const getTargetServings = (recipe: RecipeSuggestion): number => {
    const custom = scaledServingsById[recipe.id];
    return typeof custom === 'number' && custom >= 1 ? custom : Math.max(1, recipe.servings || 2);
  };

  const updateTargetServings = useCallback((recipe: RecipeSuggestion, nextServings: number) => {
    const clamped = Math.min(24, Math.max(1, Math.round(nextServings)));
    setScaledServingsById((prev) => ({ ...prev, [recipe.id]: clamped }));
  }, []);

  const handleSaveSuggestionToBook = useCallback(
    (suggestion: RecipeSuggestion, status: RecipeBookStatus) => {
      const existing =
        savedRecipeById.get(suggestion.id) || savedByTitleKey.get(normalizeKey(suggestion.title));
      if (existing && existing.bookStatus === status) {
        onDeleteRecipeFromBook(existing.id);
        return;
      }
      const now = new Date().toISOString();
      const saved: SavedRecipe = {
        ...(existing || {}),
        ...suggestion,
        id: existing ? existing.id : suggestion.id,
        bookStatus: status,
        source: existing?.source || 'ai',
        savedAt: existing?.savedAt || now,
        updatedAt: now,
      };
      onSaveRecipeToBook(saved);
    },
    [savedRecipeById, savedByTitleKey, onDeleteRecipeFromBook, onSaveRecipeToBook]
  );

  const handleChangeBookStatus = useCallback(
    (recipe: SavedRecipe, nextStatus: RecipeBookStatus) => {
      if (recipe.bookStatus === nextStatus) {
        setConfirmRemoveBookId((prev) => (prev === recipe.id ? null : recipe.id));
        return;
      }
      setConfirmRemoveBookId((prev) => (prev === recipe.id ? null : prev));
      onSaveRecipeToBook({
        ...recipe,
        bookStatus: nextStatus,
        updatedAt: new Date().toISOString(),
      });
    },
    [onSaveRecipeToBook]
  );

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawInput = importUrlInput.trim();
    if (!rawInput || isImportingUrl) return;
    const url = /^https?:\/\//i.test(rawInput) ? rawInput : `https://${rawInput}`;
    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 35_000);

    setBookImportError(null);
    setBookNotice(null);
    setIsImportingUrl(true);

    try {
      const { res, data } = await fetchApiJson<{ recipe?: SavedRecipe; error?: string }>(
        '/api/recipes/import-url',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, triggers: triggerPayload }),
          signal: controller.signal,
          fallbackError: 'Could not import that recipe URL.',
        }
      );
      if (!res.ok || !data.recipe) {
        throw new Error(data.error || 'Could not import that recipe URL.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      onSaveRecipeToBook(data.recipe);
      setImportUrlInput('');
      setBookActionPanel('none');
      setBookFilter('try_later');
      openFocusedRecipe(data.recipe.id, 'book');
      setBookNotice(
        data.recipe.hasNonUkOrigin
          ? `Saved "${data.recipe.title}" to Try Later with UK measurements & ingredient swaps applied.`
          : `Saved "${data.recipe.title}" to Try Later.`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) return;
      if (isMountedRef.current) {
        setBookImportError(
          timedOut
            ? 'Recipe import timed out. Please try again.'
            : err instanceof Error
              ? err.message
              : 'Could not import recipe from that URL.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsImportingUrl(false);
      }
    }
  };

  const handleStageOcrFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (selectedFiles.length === 0 || isStagingFiles || isImportingOcr) return;

    const remainingSlots = Math.max(0, 6 - stagedImportFiles.length);
    if (remainingSlots === 0) {
      setBookImportError('You can combine up to 6 photos or files at a time.');
      return;
    }

    const filesToProcess = selectedFiles.slice(0, remainingSlots);
    setBookImportError(null);
    setBookNotice(null);
    setIsStagingFiles(true);

    try {
      const preparedItems: StagedImportFile[] = [];
      for (const file of filesToProcess) {
        const payload = await prepareRecipeUploadPayload(file);
        if (!isMountedRef.current) return;
        preparedItems.push({
          id: `stg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          imageBase64: payload.imageBase64,
          textContent: payload.textContent,
        });
      }
      if (!isMountedRef.current) return;

      setStagedImportFiles((prev) => [...prev, ...preparedItems].slice(0, 6));
      if (selectedFiles.length > remainingSlots) {
        setBookImportError('Added the first 6 files (maximum per combined import).');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setBookImportError(
          err instanceof Error
            ? err.message
            : 'Could not read one of the selected files. Please try again.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsStagingFiles(false);
      }
    }
  };

  const moveStagedImportFile = (index: number, delta: -1 | 1) => {
    setStagedImportFiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const removeStagedImportFile = (id: string) => {
    setStagedImportFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleExtractStagedFiles = async () => {
    if (stagedImportFiles.length === 0 || isImportingOcr || isStagingFiles) return;

    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 65_000);

    setBookImportError(null);
    setBookNotice(null);
    setIsImportingOcr(true);
    setImportingFileName(
      stagedImportFiles.length === 1
        ? stagedImportFiles[0].fileName
        : `${stagedImportFiles.length} staged files`
    );

    try {
      const payloadBody = JSON.stringify({
        files: stagedImportFiles.map((f) => ({
          imageBase64: f.imageBase64,
          textContent: f.textContent,
          mimeType: f.mimeType,
          fileName: f.fileName,
        })),
        customTitle: stagedCustomTitle.trim() || undefined,
        triggers: triggerPayload,
      });
      if (payloadBody.length > 24_000_000) {
        throw new Error(
          'Those files are too large combined. Try extracting the first few pages first, then use "Add Page" on the saved recipe.'
        );
      }

      const { res, data } = await fetchApiJson<{ recipe?: SavedRecipe; error?: string }>(
        '/api/recipes/import-ocr',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payloadBody,
          signal: controller.signal,
          fallbackError: 'Could not extract a recipe from those files.',
        }
      );
      if (!res.ok || !data.recipe) {
        throw new Error(data.error || 'Could not extract a recipe from those files.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      onSaveRecipeToBook(data.recipe);
      setStagedImportFiles([]);
      setStagedCustomTitle('');
      setBookActionPanel('none');
      setBookFilter('try_later');
      openFocusedRecipe(data.recipe.id, 'book');
      const partialNote =
        data.recipe.steps.length === 0
          ? ' Use "Add Page" on the recipe card to append method screenshots later.'
          : data.recipe.ingredients.length === 0
            ? ' Use "Add Page" on the recipe card to append ingredients later.'
            : '';
      setBookNotice(
        (data.recipe.hasNonUkOrigin
          ? `Imported "${data.recipe.title}" to Try Later with US/non-UK measurements converted to UK.`
          : `Imported "${data.recipe.title}" and saved it to Try Later.`) + partialNote
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) return;
      if (isMountedRef.current) {
        setBookImportError(
          timedOut
            ? 'Recipe extraction timed out. Try fewer or smaller photos/PDFs.'
            : err instanceof Error
              ? err.message
              : 'Could not read a recipe from those files.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsImportingOcr(false);
        setImportingFileName(null);
      }
    }
  };

  const triggerAppendToRecipe = (recipeId: string) => {
    if (isAppendingRecipeId || isImportingOcr) return;
    appendTargetIdRef.current = recipeId;
    appendFileInputRef.current?.click();
  };

  const handleAppendFilesToRecipe = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []).slice(0, 5);
    e.target.value = '';
    const targetId = appendTargetIdRef.current;
    appendTargetIdRef.current = null;
    if (!targetId || selectedFiles.length === 0) return;

    const existingRecipe = savedRecipeById.get(targetId);
    if (!existingRecipe) return;

    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 65_000);

    setBookImportError(null);
    setBookNotice(null);
    setIsAppendingRecipeId(targetId);

    try {
      const preparedFiles = [];
      for (const file of selectedFiles) {
        const payload = await prepareRecipeUploadPayload(file, controller.signal);
        if (!isMountedRef.current || controller.signal.aborted) return;
        preparedFiles.push(payload);
      }

      const payloadBody = JSON.stringify({
        files: preparedFiles,
        existingRecipe,
        triggers: triggerPayload,
      });
      if (payloadBody.length > 24_000_000) {
        throw new Error('Those files are too large together. Try adding fewer pages at once.');
      }

      const { res, data } = await fetchApiJson<{ recipe?: SavedRecipe; error?: string }>(
        '/api/recipes/import-ocr',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payloadBody,
          signal: controller.signal,
          fallbackError: 'Could not merge those files into the recipe.',
        }
      );
      if (!res.ok || !data.recipe) {
        throw new Error(data.error || 'Could not merge those files into the recipe.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      const merged: SavedRecipe = {
        ...data.recipe,
        id: existingRecipe.id,
        bookStatus: existingRecipe.bookStatus,
        sourceUrl: existingRecipe.sourceUrl || data.recipe.sourceUrl,
        notes: existingRecipe.notes || data.recipe.notes,
        savedAt: existingRecipe.savedAt,
        updatedAt: new Date().toISOString(),
      };

      onSaveRecipeToBook(merged);
      openFocusedRecipe(merged.id, 'book');

      if (isRecipeEditorOpen && customDraft.id === merged.id) {
        openCustomComposer(merged);
      }

      setBookNotice(`Merged new page details into "${merged.title}".`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) return;
      if (isMountedRef.current) {
        setBookImportError(
          timedOut
            ? 'Merging new pages timed out. Please try a smaller photo or PDF.'
            : err instanceof Error
              ? err.message
              : 'Could not merge those files into the recipe.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsAppendingRecipeId(null);
      }
    }
  };

  const openCustomComposer = (recipeToEdit?: SavedRecipe) => {
    setBookImportError(null);
    setCustomFormError(null);
    if (recipeToEdit) {
      setCustomDraft({
        id: recipeToEdit.id,
        title: recipeToEdit.title,
        summary: recipeToEdit.summary,
        category: classifyRecipeCategory(recipeToEdit),
        prepTimeMinutes: String(recipeToEdit.prepTimeMinutes),
        cookTimeMinutes: String(recipeToEdit.cookTimeMinutes),
        servings: String(recipeToEdit.servings),
        bookStatus: recipeToEdit.bookStatus,
        source: recipeToEdit.source,
        sourceUrl: recipeToEdit.sourceUrl,
        hasNonUkOrigin: recipeToEdit.hasNonUkOrigin,
        originalTemperatureNote: recipeToEdit.originalTemperatureNote,
        originalSteps: recipeToEdit.originalSteps,
        notes: recipeToEdit.notes || '',
        ingredients:
          recipeToEdit.ingredients.length > 0
            ? recipeToEdit.ingredients.map((i) => ({
                amount: i.amount,
                item: i.item,
                section: i.section || '',
                variation: i.variation || 'all',
                isPlantBased: i.isPlantBased,
                vegetarianSwap: isRealSwapText(i.vegetarianSwap) ? i.vegetarianSwap : '',
                veganSwap: isRealSwapText(i.veganSwap) ? i.veganSwap : '',
              }))
            : [createEmptyIngredientDraft()],
        steps:
          recipeToEdit.steps.length > 0
            ? recipeToEdit.steps.map((text, idx) => ({
                text,
                variation: recipeToEdit.stepVariations?.[idx] || 'all',
              }))
            : [createEmptyStepDraft()],
        savedAt: recipeToEdit.savedAt,
      });
    } else {
      setCustomDraft(createEmptyCustomDraft());
    }
    setIsRecipeEditorOpen(true);
  };

  const handleSaveCustomDraft = (e: React.FormEvent) => {
    e.preventDefault();
    const title = customDraft.title.trim();
    if (!title) {
      setCustomFormError('Please enter a recipe title.');
      return;
    }

    const cleanedIngredients: RecipeIngredientItem[] = customDraft.ingredients
      .filter((row) => row.item.trim().length > 0)
      .slice(0, 35)
      .map((row) => {
        const isVegSafe = row.isPlantBased && !isNaturallyMeatOrFishIngredient(row.item);
        return {
          item: row.item.trim().slice(0, 120),
          amount: row.amount.trim().slice(0, 60),
          section: row.section.trim().slice(0, 80) || undefined,
          variation: row.variation || 'all',
          isPlantBased: isVegSafe,
          vegetarianSwap: isVegSafe
            ? 'Already vegetarian'
            : row.vegetarianSwap.trim().slice(0, 140) || 'Vegetarian alternative',
          veganSwap: isVegSafe
            ? 'Already vegetarian'
            : row.vegetarianSwap.trim().slice(0, 140) || row.veganSwap.trim().slice(0, 140) || 'Vegetarian alternative',
        };
      });

    const cleanedStepPairs = customDraft.steps
      .map((s) => ({
        text: s.text.replace(/^\d+[.)]\s*/, '').trim().slice(0, 500),
        variation: s.variation || ('all' as RecipeVariationOption),
      }))
      .filter((s) => s.text.length > 0)
      .slice(0, 30);

    if (cleanedIngredients.length === 0 && cleanedStepPairs.length === 0) {
      setCustomFormError('Please add at least one ingredient or cooking step.');
      return;
    }

    const steps = cleanedStepPairs.map((s) => s.text);
    const stepVars = cleanedStepPairs.map((s) => s.variation);

    const prep = Math.min(360, Math.max(0, parseInt(customDraft.prepTimeMinutes, 10) || 0));
    const cook = Math.min(480, Math.max(0, parseInt(customDraft.cookTimeMinutes, 10) || 0));
    const servings = Math.min(24, Math.max(1, parseInt(customDraft.servings, 10) || 2));
    const now = new Date().toISOString();
    const id =
      customDraft.id || `book_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const existing = customDraft.id ? savedRecipeById.get(customDraft.id) : undefined;
    // Preserve original UK/US fields if editing an imported recipe
    const mergedIngredients: RecipeIngredientItem[] = cleanedIngredients.map((ing, idx) => {
      const prevIng = existing?.ingredients[idx];
      if (prevIng && normalizeKey(prevIng.item) === normalizeKey(ing.item)) {
        return {
          ...prevIng,
          ...ing,
        };
      }
      return ing;
    });

    const summary = customDraft.summary.trim().slice(0, 240);
    const category =
      normalizeRecipeCategory(customDraft.category) ||
      classifyRecipeCategory({
        title: title.slice(0, 120),
        summary,
        ingredients: mergedIngredients,
      });

    const saved: SavedRecipe = {
      id,
      title: title.slice(0, 120),
      summary,
      category,
      prepTimeMinutes: prep,
      cookTimeMinutes: cook,
      servings,
      matchedUserIngredients: existing?.matchedUserIngredients || [],
      ingredients: mergedIngredients,
      steps,
      stepVariations: stepVars.some((v) => v !== 'all') ? stepVars : undefined,
      originalSteps: customDraft.originalSteps,
      bookStatus: customDraft.bookStatus,
      source: customDraft.source,
      sourceUrl: customDraft.sourceUrl,
      hasNonUkOrigin: customDraft.hasNonUkOrigin,
      originalTemperatureNote: customDraft.originalTemperatureNote,
      notes: customDraft.notes.trim().slice(0, 400) || undefined,
      savedAt: customDraft.savedAt || now,
      updatedAt: now,
    };

    onSaveRecipeToBook(saved);
    setIsRecipeEditorOpen(false);
    setCustomFormError(null);
    setBookNotice(customDraft.id ? `Updated "${saved.title}".` : `Saved "${saved.title}" to Recipe Book.`);
    openFocusedRecipe(saved.id, 'book');
  };

  const handleOpenShareModal = async (recipe: RecipeSuggestion | SavedRecipe) => {
    const servings = getTargetServings(recipe);
    const hasVariations = recipeHasVariations(recipe);
    const variation: RecipeVariationOption = hasVariations
      ? variationViewByRecipeId[recipe.id] || 'all'
      : 'all';
    const unitView: 'uk' | 'original' = unitViewByRecipeId[recipe.id] || defaultMeasurementUnit;
    const encodedFallbackUrl = `${window.location.origin}/?recipe=${encodeSharedRecipeUrlParam(recipe)}`;

    setShareModalContext({ recipe, servings, variation, unitView });
    setShareCopiedNotice(null);
    setShareError(null);

    if (!signedInUid) {
      setShareCloudId(null);
      setShareLinkUrl(encodedFallbackUrl);
      setShareBusy(false);
      return;
    }

    setShareBusy(true);
    setShareLinkUrl(null);
    setShareCloudId(sharedIdsByRecipeId[recipe.id] || null);
    try {
      const shareId = await publishSharedRecipeToCloud(
        signedInUid,
        recipe,
        sharedIdsByRecipeId[recipe.id]
      );
      if (!isMountedRef.current) return;
      saveSharedRecipeId(recipe.id, shareId);
      setSharedIdsByRecipeId((prev) => ({ ...prev, [recipe.id]: shareId }));
      setShareCloudId(shareId);
      setShareLinkUrl(`${window.location.origin}/?share=${encodeURIComponent(shareId)}`);
    } catch {
      if (!isMountedRef.current) return;
      setShareCloudId(null);
      setShareLinkUrl(encodedFallbackUrl);
      setShareError('Cloud link unavailable right now — using offline share link instead.');
    } finally {
      if (isMountedRef.current) {
        setShareBusy(false);
      }
    }
  };

  const handleStopSharingRecipe = async () => {
    if (!shareModalContext || !shareCloudId) return;
    const recipeId = shareModalContext.recipe.id;
    setShareBusy(true);
    setShareError(null);
    try {
      await deleteSharedRecipeFromCloud(shareCloudId);
      removeSharedRecipeId(recipeId);
      if (!isMountedRef.current) return;
      setSharedIdsByRecipeId((prev) => {
        const next = { ...prev };
        delete next[recipeId];
        return next;
      });
      setShareCloudId(null);
      setShareLinkUrl(
        `${window.location.origin}/?recipe=${encodeSharedRecipeUrlParam(shareModalContext.recipe)}`
      );
      setShareCopiedNotice('Cloud share link removed.');
    } catch {
      if (isMountedRef.current) {
        setShareError('Could not remove cloud share link right now.');
      }
    } finally {
      if (isMountedRef.current) {
        setShareBusy(false);
      }
    }
  };

  const checklistNameSet = useMemo(
    () => new Set(checklist.map((c) => normalizeKey(c.name))),
    [checklist]
  );

  const addSingleToChecklist = useCallback(
    (
      name: string,
      amount: string,
      recipeTitle: string,
      dietaryMode: RecipeDietarySwapMode
    ) => {
      const cleanName = name.trim();
      if (!cleanName) return;
      const key = normalizeKey(cleanName);

      onChangeChecklist((prev) => {
        const existingIdx = prev.findIndex((c) => normalizeKey(c.name) === key);
        if (existingIdx >= 0) {
          return prev.map((c, idx) =>
            idx === existingIdx
              ? { ...c, checked: false, amount: amount || c.amount, dietaryMode }
              : c
          );
        }
        return [
          {
            id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: cleanName,
            amount: amount.trim(),
            recipeTitle,
            dietaryMode,
            checked: false,
            addedAt: new Date().toISOString(),
          },
          ...prev,
        ];
      });
    },
    [onChangeChecklist]
  );

  const recipeUiStateRef = useRef({
    recipeSwapMode,
    variationViewByRecipeId,
    scaledServingsById,
    selectedIngredients,
    unitViewByRecipeId,
    defaultMeasurementUnit,
    sharedIdsByRecipeId,
  });
  recipeUiStateRef.current = {
    recipeSwapMode,
    variationViewByRecipeId,
    scaledServingsById,
    selectedIngredients,
    unitViewByRecipeId,
    defaultMeasurementUnit,
    sharedIdsByRecipeId,
  };

  const handleChangeUnitView = useCallback((recipeId: string, unit: MeasurementUnitDefault) => {
    setUnitViewByRecipeId((prev) => ({ ...prev, [recipeId]: unit }));
  }, []);

  const handleChangeVariation = useCallback((recipeId: string, variation: RecipeVariationOption) => {
    setVariationViewByRecipeId((prev) => ({ ...prev, [recipeId]: variation }));
  }, []);

  const handleChangeSwapMode = useCallback((recipeId: string, mode: RecipeDietarySwapMode) => {
    setRecipeSwapMode((prev) => ({ ...prev, [recipeId]: mode }));
  }, []);

  const handleToggleConfirmRemove = useCallback((recipeId: string) => {
    setConfirmRemoveBookId((prev) => (prev === recipeId ? null : recipeId));
  }, []);

  const handleConfirmDeleteRecipe = useCallback(
    (recipeId: string) => {
      setConfirmRemoveBookId(null);
      setFocusedRecipeTarget((prev) => (prev?.id === recipeId ? null : prev));
      onDeleteRecipeFromBook(recipeId);
    },
    [onDeleteRecipeFromBook]
  );

  const handleCancelRemove = useCallback(() => {
    setConfirmRemoveBookId(null);
  }, []);

  const handleOpenChecklistTab = useCallback(() => {
    closeFocusedRecipe({ skipScrollRestore: true });
    onOpenShoppingList();
  }, [closeFocusedRecipe, onOpenShoppingList]);

  const handleOpenShareStable = useCallback((recipe: RecipeSuggestion | SavedRecipe) => {
    void handleOpenShareModal(recipe);
  }, [signedInUid]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTriggerAppendStable = useCallback((recipeId: string) => {
    triggerAppendToRecipe(recipeId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleEditRecipeStable = useCallback((recipe: SavedRecipe) => {
    openCustomComposer(recipe);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAddNeededForRecipe = useCallback(
    (recipe: RecipeSuggestion, coverBasket?: string[]) => {
      const snap = recipeUiStateRef.current;
      const effectiveBasket = coverBasket ?? snap.selectedIngredients;
      const mode = snap.recipeSwapMode[recipe.id] || 'standard';
      const activeVariation = snap.variationViewByRecipeId[recipe.id] || 'all';
      const baseServings = Math.max(1, recipe.servings || 2);
      const customServings = snap.scaledServingsById[recipe.id];
      const targetServings =
        typeof customServings === 'number' && customServings >= 1 ? customServings : baseServings;

      const neededItems = filterIngredientsByVariation(recipe.ingredients, activeVariation)
        .map((ing) => {
          const resolvedItemName = resolveIngredientTextForVariation(ing.item, activeVariation, ing);
          const scaled = formatScaledIngredient(
            ing.amount,
            resolvedItemName,
            baseServings,
            targetServings
          );
          return resolveIngredientForMode(
            { ...ing, item: scaled.item },
            mode,
            scaled.amount
          );
        })
        .filter((resolved) => !isAlreadyWordedAsCovered(resolved.name, effectiveBasket));

    if (neededItems.length === 0) {
      setAddedNoticeByRecipe((prev) => ({
        ...prev,
        [recipe.id]: 'Everything needed is already covered by your ingredient basket!',
      }));
      return;
    }

    let addedCount = 0;
    onChangeChecklist((prev) => {
      const existingKeys = new Set(prev.map((c) => normalizeKey(c.name)));
      const additions: RecipeChecklistItem[] = [];
      for (const item of neededItems) {
        const key = normalizeKey(item.name);
        if (!key || existingKeys.has(key)) continue;
        existingKeys.add(key);
        addedCount += 1;
        additions.push({
          id: `chk_${Date.now()}_${addedCount}_${Math.random().toString(36).slice(2, 6)}`,
          name: item.name,
          amount: item.amount,
          recipeTitle: recipe.title,
          dietaryMode: mode,
          checked: false,
          addedAt: new Date().toISOString(),
        });
      }
      return additions.length > 0 ? [...additions, ...prev] : prev;
    });

    setAddedNoticeByRecipe((prev) => ({
      ...prev,
      [recipe.id]:
        addedCount > 0
          ? `Added ${addedCount} ${addedCount === 1 ? 'item' : 'items'} (for ${targetServings} ${
              targetServings === 1 ? 'serving' : 'servings'
            }) to your Shopping List.`
          : 'All needed items from this recipe are already on your Shopping List.',
    }));
  }, [onChangeChecklist]);

  const bookCategoryById = useMemo(() => {
    const map = new Map<string, RecipeCategory>();
    for (const r of recipeBook) {
      map.set(r.id, classifyRecipeCategory(r));
    }
    return map;
  }, [recipeBook]);

  const favouriteCount = useMemo(
    () => recipeBook.filter((r) => r.bookStatus === 'favourite').length,
    [recipeBook]
  );
  const tryLaterCount = useMemo(
    () => recipeBook.filter((r) => r.bookStatus === 'try_later').length,
    [recipeBook]
  );
  const copycatCount = useMemo(
    () => recipeBook.filter((r) => isCopycatRecipe(r)).length,
    [recipeBook]
  );

  const bookCategoryCounts = useMemo(() => {
    const map = new Map<RecipeCategory, number>();
    for (const r of recipeBook) {
      if (bookFilter === 'copycat') {
        if (!isCopycatRecipe(r)) continue;
      } else if (bookFilter !== 'all' && r.bookStatus !== bookFilter) {
        continue;
      }
      const cat = bookCategoryById.get(r.id) || classifyRecipeCategory(r);
      map.set(cat, (map.get(cat) || 0) + 1);
    }
    return map;
  }, [recipeBook, bookFilter, bookCategoryById]);

  const availableBookCategories = useMemo(
    () => RECIPE_CATEGORIES.filter((cat) => (bookCategoryCounts.get(cat) || 0) > 0),
    [bookCategoryCounts]
  );

  const filteredBookRecipes = useMemo(() => {
    const q = bookSearchQuery.trim().toLowerCase();
    return recipeBook.filter((r) => {
      if (bookFilter === 'copycat') {
        if (!isCopycatRecipe(r)) return false;
      } else if (bookFilter !== 'all' && r.bookStatus !== bookFilter) {
        return false;
      }
      const cat = bookCategoryById.get(r.id) || classifyRecipeCategory(r);
      if (bookCategoryFilter !== 'All' && cat !== bookCategoryFilter) {
        return false;
      }
      if (q) {
        const hay = [
          r.title,
          r.summary,
          r.notes || '',
          cat,
          ...r.ingredients.map((i) => i.item),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [recipeBook, bookFilter, bookCategoryFilter, bookSearchQuery, bookCategoryById]);

  const bookPageSize = bookViewMode === 'tiles' ? 12 : 10;
  const totalBookPages = Math.max(1, Math.ceil(filteredBookRecipes.length / bookPageSize));
  const safeBookPage = Math.min(bookPage, totalBookPages);
  const paginatedBookRecipes = useMemo(() => {
    const start = (safeBookPage - 1) * bookPageSize;
    return filteredBookRecipes.slice(start, start + bookPageSize);
  }, [filteredBookRecipes, safeBookPage, bookPageSize]);

  useLayoutEffect(() => {
    if (!pendingBookPageScrollRef.current) return;
    pendingBookPageScrollRef.current = false;
    scrollToElementTop(bookListTopRef.current);
  }, [safeBookPage]);

  const focusedRecipe = useMemo(() => {
    if (!focusedRecipeTarget) return null;
    if (focusedRecipeTarget.source === 'find') {
      return recipes.find((r) => r.id === focusedRecipeTarget.id) || null;
    }
    return savedRecipeById.get(focusedRecipeTarget.id) || null;
  }, [focusedRecipeTarget, recipes, savedRecipeById]);

  useEffect(() => {
    if (focusedRecipeTarget && !focusedRecipe) {
      setFocusedRecipeTarget(null);
    }
  }, [focusedRecipeTarget, focusedRecipe]);

  const wakeLock = useWakeLock(Boolean(focusedRecipeTarget && focusedRecipe));

  const focusedReaderMeta = useMemo(() => {
    if (!focusedRecipeTarget || !focusedRecipe) return null;
    const isFind = focusedRecipeTarget.source === 'find';
    const savedRecipe = isFind ? null : (focusedRecipe as SavedRecipe);
    const totalTime = focusedRecipe.prepTimeMinutes + focusedRecipe.cookTimeMinutes;
    const safety = recipeSafetyMap.get(focusedRecipe.id);
    const activeMode = recipeSwapMode[focusedRecipe.id] || 'standard';
    const addedNotice = addedNoticeByRecipe[focusedRecipe.id];
    const targetServings = getTargetServings(focusedRecipe);
    const hasVariations = recipeHasVariations(focusedRecipe);
    const activeVariation: RecipeVariationOption = hasVariations
      ? variationViewByRecipeId[focusedRecipe.id] || 'all'
      : 'all';
    const savedEntry = isFind
      ? savedRecipeById.get(focusedRecipe.id) || savedByTitleKey.get(normalizeKey(focusedRecipe.title))
      : savedRecipe;
    const categoryLabel = savedRecipe
      ? bookCategoryById.get(savedRecipe.id) || classifyRecipeCategory(savedRecipe)
      : null;
    const hasUkConversion = savedRecipe
      ? Boolean(savedRecipe.hasNonUkOrigin) ||
        savedRecipe.ingredients.some((i) => Boolean(i.isUkConverted)) ||
        Boolean(savedRecipe.originalSteps && savedRecipe.originalSteps.length > 0)
      : false;
    const unitView = isFind
      ? defaultMeasurementUnit
      : unitViewByRecipeId[focusedRecipe.id] || defaultMeasurementUnit;
    const showOriginal = unitView === 'original' && hasUkConversion;
    const sourceLabel = savedRecipe
      ? savedRecipe.source === 'url'
        ? formatHostname(savedRecipe.sourceUrl) || 'Web Import'
        : savedRecipe.source === 'ocr'
          ? 'Photo / PDF'
          : savedRecipe.source === 'custom'
            ? 'Custom Recipe'
            : savedRecipe.source === 'copycat'
              ? 'Copycat'
              : 'AI Recipe'
      : 'Recipe Idea';

    return {
      variant: focusedRecipeTarget.source,
      recipe: focusedRecipe,
      savedRecipe,
      totalTime,
      safety,
      activeMode,
      addedNotice,
      targetServings,
      hasVariations,
      activeVariation,
      savedEntry,
      categoryLabel,
      hasUkConversion,
      unitView,
      showOriginal,
      sourceLabel,
    };
  }, [
    focusedRecipeTarget,
    focusedRecipe,
    recipeSafetyMap,
    recipeSwapMode,
    addedNoticeByRecipe,
    scaledServingsById,
    variationViewByRecipeId,
    savedRecipeById,
    savedByTitleKey,
    bookCategoryById,
    defaultMeasurementUnit,
    unitViewByRecipeId,
  ]);

  return (
    <div className="space-y-3.5">
      {/* Main Header & Sub-Tab Switcher */}
      <section className="bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display">
            Recipes
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              role="group"
              aria-label="Default recipe measurement units"
              className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 shrink-0"
            >
              {(
                [
                  { id: 'uk', label: 'UK' },
                  { id: 'original', label: 'US / Orig' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={defaultMeasurementUnit === opt.id}
                  onClick={() => {
                    onChangeDefaultMeasurementUnit(opt.id);
                    setUnitViewByRecipeId({});
                  }}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors whitespace-nowrap ${
                    defaultMeasurementUnit === opt.id
                      ? 'bg-white text-[#146C43] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="pt-2.5 border-t border-[#F1ECE3]">
          <DietaryFlagToggle
            compact
            label="Dietary"
            value={recipeDietaryFlag}
            onChange={onChangeRecipeDietaryFlag}
          />
        </div>

        {/* 2-Tab Segmented Switcher */}
        <div
          role="tablist"
          aria-label="Recipe sections"
          className="grid grid-cols-2 gap-1 p-1 bg-[#EFEAE1] rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'find'}
            onClick={() => setSubTab('find')}
            className={`min-h-[42px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
              subTab === 'find'
                ? 'bg-white text-[#1E2421] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            <ChefHat className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
            <span>Find Recipes</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'book'}
            onClick={() => setSubTab('book')}
            className={`min-h-[42px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap tabular-nums ${
              subTab === 'book'
                ? 'bg-white text-[#1E2421] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
            <span>
              Recipe Book{recipeBook.length > 0 ? ` (${recipeBook.length})` : ''}
            </span>
          </button>
        </div>

        {/* FIND RECIPES INPUTS */}
        {subTab === 'find' && (
          <div className="space-y-3 pt-1">
            {/* Compact Allergy Guard Line */}
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#F1ECE3]">
              <p className="text-xs text-[#646E68] truncate">
                <span className="font-bold text-[#1E2421]">{activeProfile.name}</span>
                {' · '}
                {activeTriggers.length > 0
                  ? `Excluding ${activeTriggers.map((t) => t.name).join(', ')}`
                  : 'No triggers'}
              </p>
              <button
                type="button"
                onClick={onOpenProfile}
                className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-bold text-[#146C43] inline-flex items-center gap-1 shrink-0"
              >
                <SlidersHorizontal className="w-3 h-3" />
                Edit
              </button>
            </div>

            {/* Dish-First Search Bar */}
            <div className="space-y-1.5">
              <label
                htmlFor="recipe-dish-query-input"
                className="block text-xs font-extrabold text-[#1E2421]"
              >
                What do you want to cook?
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="recipe-dish-query-input"
                  type="text"
                  value={dishQuery}
                  onChange={(e) => setDishQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleFindRecipes();
                    }
                  }}
                  placeholder="e.g. Yorkshire puddings, curry, brownies..."
                  className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 pr-8 py-2 text-xs sm:text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                />
                {dishQuery && (
                  <button
                    type="button"
                    onClick={() => setDishQuery('')}
                    aria-label="Clear dish search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-[#EFEAE1] flex items-center justify-center text-[#646E68]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="sm:grid sm:grid-cols-12 sm:gap-4 sm:items-end space-y-3 sm:space-y-0">
              <div className="sm:col-span-6 space-y-2.5">
                {/* Typed Ingredients Input */}
                <form onSubmit={handleAddTypedIngredients} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="recipe-ingredient-input"
                      className="text-xs font-bold text-[#1E2421]"
                    >
                      {dishQuery.trim().length >= 2
                        ? 'Include ingredients (optional)'
                        : 'Ingredients to use'}
                    </label>
                    {inventoryItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setInventoryDrawerOpen(true)}
                        className="text-[11px] font-bold text-[#146C43] hover:underline whitespace-nowrap tabular-nums"
                      >
                        From Saved ({inventoryItems.length})
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="recipe-ingredient-input"
                      type="text"
                      value={typedInput}
                      onChange={(e) => setTypedInput(e.target.value)}
                      placeholder="e.g. chicken breast, garlic, spinach..."
                      className="flex-1 min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    />
                    <button
                      type="submit"
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </form>

                {/* Selected Ingredient Basket */}
                {selectedIngredients.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#646E68]">
                      <span className="font-semibold">
                        Selected ({selectedIngredients.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedIngredients([])}
                        className="font-bold text-[#9E3E14] hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedIngredients.map((ing) => (
                        <button
                          key={ing}
                          type="button"
                          onClick={() => toggleBasketIngredient(ing)}
                          className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#146C43] text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#198251] transition-colors"
                        >
                          <span>{ing}</span>
                          <X className="w-3.5 h-3.5 opacity-90" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-6 space-y-2.5">
                {/* Meal Focus Filter Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {MEAL_FOCUS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMealFocus(opt.id)}
                      className={`min-h-[34px] px-2.5 py-1 rounded-xl text-xs font-bold border transition-colors whitespace-nowrap ${
                        mealFocus === opt.id
                          ? 'bg-[#1E2421] border-[#1E2421] text-white'
                          : 'bg-[#FAF7F2] border-[#E4DDD0] text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Primary CTA */}
                <button
                  type="button"
                  disabled={
                    (dishQuery.trim().length < 2 && selectedIngredients.length === 0) ||
                    isGenerating
                  }
                  onClick={handleFindRecipes}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Finding recipes...</span>
                    </>
                  ) : (
                    <>
                      <ChefHat className="w-4 h-4" />
                      <span>
                        {dishQuery.trim().length >= 2
                          ? `Find ${dishQuery.trim()} Recipes`
                          : 'Find Safe Recipes'}
                      </span>
                    </>
                  )}
                </button>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-xs text-[#9E3E14] font-semibold flex items-center justify-between gap-2"
                  >
                    <span>{error}</span>
                    <button
                      type="button"
                      onClick={handleFindRecipes}
                      className="underline font-extrabold shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* RECIPE BOOK HEADER CONTROLS */}
        {subTab === 'book' && (
          <div className="space-y-3">
            {/* Import URL / Photo OCR / Write Own Actions */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setBookImportError(null);
                  setBookActionPanel('url');
                }}
                className="min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
              >
                <Link2 className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                <span>Import URL</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBookImportError(null);
                  setBookActionPanel('ocr');
                }}
                className="min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
              >
                <Camera className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                <span>Photo / PDF</span>
              </button>

              <button
                type="button"
                onClick={() => openCustomComposer()}
                className="min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
              >
                <Plus className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                <span>Add Custom</span>
              </button>
            </div>

            {/* Hidden input for appending additional photos/PDFs to existing saved recipes */}
            <input
              ref={appendFileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,application/pdf,.txt,.md,.html,.htm,.rtf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={handleAppendFilesToRecipe}
              className="sr-only"
              aria-hidden="true"
            />


            {bookImportError && (
              <div
                role="alert"
                className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3.5 py-2.5 text-xs text-[#9E3E14] font-semibold"
              >
                {bookImportError}
              </div>
            )}

            {bookNotice && (
              <div className="rounded-2xl bg-[#E7F2EC] border border-[#146C43]/25 px-3.5 py-2.5 text-xs text-[#146C43] font-semibold flex items-center justify-between gap-2">
                <span>{bookNotice}</span>
                <button
                  type="button"
                  onClick={() => setBookNotice(null)}
                  className="font-extrabold underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Recipe Book Filter Switcher: All | Favourites | Try Later | Copycats */}
            <div
              role="tablist"
              aria-label="Filter Recipe Book"
              className="grid grid-cols-4 gap-1 p-1 bg-[#EFEAE1] rounded-xl"
            >
              {(
                [
                  { id: 'all', label: `All (${recipeBook.length})` },
                  { id: 'favourite', label: `Favs (${favouriteCount})` },
                  { id: 'try_later', label: `Later (${tryLaterCount})` },
                  { id: 'copycat', label: `Copycats (${copycatCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={bookFilter === tab.id}
                  onClick={() => setBookFilter(tab.id)}
                  className={`min-h-[38px] px-1.5 py-1 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors whitespace-nowrap tabular-nums text-center ${
                    bookFilter === tab.id
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {recipeBook.length > 0 && (
              <div className="space-y-2.5">
                {/* Search & View Mode Row */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={bookSearchQuery}
                      onChange={(e) => setBookSearchQuery(e.target.value)}
                      placeholder="Search recipes or ingredients..."
                      aria-label="Search Recipe Book"
                      className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 pr-3 text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                    />
                  </div>
                  <div
                    role="group"
                    aria-label="Recipe Book layout view"
                    className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => setBookViewMode('list')}
                      aria-pressed={bookViewMode === 'list'}
                      aria-label="List view"
                      className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                        bookViewMode === 'list'
                          ? 'bg-white text-[#1E2421] shadow-2xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      <span>List</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookViewMode('tiles')}
                      aria-pressed={bookViewMode === 'tiles'}
                      aria-label="Tiles view"
                      className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                        bookViewMode === 'tiles'
                          ? 'bg-white text-[#1E2421] shadow-2xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      <span>Tiles</span>
                    </button>
                  </div>
                </div>

                {/* Dish Category Filter Strip */}
                {availableBookCategories.length > 0 && (
                  <div
                    role="group"
                    aria-label="Filter by dish category"
                    className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
                  >
                    <button
                      type="button"
                      onClick={() => setBookCategoryFilter('All')}
                      aria-pressed={bookCategoryFilter === 'All'}
                      className={`shrink-0 min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap ${
                        bookCategoryFilter === 'All'
                          ? 'bg-[#146C43] text-white'
                          : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                      }`}
                    >
                      All Dishes
                    </button>
                    {availableBookCategories.map((cat) => {
                      const active = bookCategoryFilter === cat;
                      const count = bookCategoryCounts.get(cat) || 0;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setBookCategoryFilter(active ? 'All' : cat)}
                          aria-pressed={active}
                          className={`shrink-0 min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap tabular-nums ${
                            active
                              ? 'bg-[#146C43] text-white'
                              : 'bg-[#FAF7F2] border border-[#E4DDD0] text-[#4B544F] hover:bg-[#EFEAE1]'
                          }`}
                        >
                          {cat} ({count})
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* FIND RECIPES RESULTS */}
      {subTab === 'find' && (
        <>
          {isGenerating && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 animate-pulse">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-3xl p-4 border border-[#EAE4D9] space-y-3"
                >
                  <div className="h-5 w-2/3 bg-[#EFEAE1] rounded" />
                  <div className="h-3.5 w-1/2 bg-[#EFEAE1] rounded" />
                  <div className="h-20 bg-[#FAF7F2] rounded-2xl" />
                </div>
              ))}
            </div>
          )}

          {!isGenerating && hasSearched && recipes.length === 0 && !error && (
            <div className="bg-white rounded-3xl p-5 border border-[#EAE4D9] text-center space-y-2">
              <p className="text-sm font-bold text-[#1E2421]">No recipes generated yet</p>
              <p className="text-xs text-[#646E68]">
                Try adding another staple ingredient or loosening your meal focus filter.
              </p>
            </div>
          )}

          {!isGenerating && recipes.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-stretch">
              {recipes.map((recipe) => {
                const totalTime = recipe.prepTimeMinutes + recipe.cookTimeMinutes;
                const safety = recipeSafetyMap.get(recipe.id);
                const targetServings = getTargetServings(recipe);
                const savedEntry =
                  savedRecipeById.get(recipe.id) || savedByTitleKey.get(normalizeKey(recipe.title));

                return (
                  <article
                    key={recipe.id}
                    className="bg-white rounded-3xl border border-[#EAE4D9] shadow-[0_4px_20px_rgba(30,36,33,0.04)] overflow-hidden flex"
                  >
                    <button
                      type="button"
                      onClick={() => openFocusedRecipe(recipe.id, 'find')}
                      className="w-full min-h-[44px] p-4 text-left hover:bg-[#FAF7F2]/60 transition-colors flex flex-col justify-between gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          {savedEntry && (
                            <div className="text-[11px] font-bold text-[#146C43]">
                              {savedEntry.bookStatus === 'favourite' ? 'In Favourites' : 'Saved for Later'}
                            </div>
                          )}
                          <h3 className="text-base font-extrabold text-[#1E2421] leading-snug">
                            {recipe.title}
                          </h3>
                          <p className="text-xs text-[#646E68] leading-relaxed">
                            {recipe.summary}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-[#646E68] tabular-nums pt-0.5">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {totalTime} mins
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Users className="w-3 h-3" />
                              Serves {targetServings}
                            </span>
                            {recipe.matchedUserIngredients.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Uses {recipe.matchedUserIngredients.length} of your items
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <span className="w-8 h-8 rounded-full bg-[#FAF7F2] flex items-center justify-center text-[#1E2421] shrink-0">
                          <ChevronRight className="w-4 h-4" />
                        </span>
                      </div>

                      {/* Local Independent Allergen & Dietary Verification */}
                      {safety && (
                        <div className="space-y-1.5">
                          <div>
                            {safety.mainVerdictSafe && safety.swapMatchedNames.length === 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#146C43]">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                Checked Safe for {activeProfile.name}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9E3E14]">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                Review trigger match:{' '}
                                {[
                                  ...new Set([
                                    ...safety.mainMatchedNames,
                                    ...safety.swapMatchedNames,
                                    ...(safety.dietaryMismatchReason ? [safety.dietaryMismatchReason] : []),
                                  ]),
                                ].join(', ')}
                              </span>
                            )}
                          </div>
                          {recipeDietaryFlag !== 'none' && (
                            <DietaryTicks suitability={safety.dietarySuitability} compact />
                          )}
                        </div>
                      )}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* RECIPE BOOK VIEW (FAVOURITES, TRY LATER, URL IMPORT, PHOTO OCR, CUSTOM RECIPES, UK EQUIVALENTS) */}
      {subTab === 'book' && (
        <>
          {filteredBookRecipes.length === 0 ? (
            <div className="bg-white rounded-3xl p-6 border border-[#EAE4D9] text-center space-y-2.5">
              <BookOpen className="w-7 h-7 text-[#8C948F] mx-auto" />
              <div className="text-sm font-bold text-[#1E2421]">
                {bookFilter === 'copycat'
                  ? 'No copycat recipes saved yet'
                  : recipeBook.length === 0
                    ? 'Your Recipe Book is empty'
                    : 'No matching recipes found'}
              </div>
              <p className="text-xs text-[#646E68] max-w-xs mx-auto">
                {bookFilter === 'copycat'
                  ? 'Scan any food product in the Scan tab and tap Create Copycat Recipe to save a homemade version here.'
                  : recipeBook.length === 0
                    ? 'Import a recipe from any website link, scan a cookbook photo with OCR, write your own, or save recipes from Find Recipes.'
                    : 'Try clearing your search or switching category filters.'}
              </p>
              {recipeBook.length > 0 && (bookCategoryFilter !== 'All' || bookSearchQuery.trim() || bookFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setBookFilter('all');
                    setBookCategoryFilter('All');
                    setBookSearchQuery('');
                  }}
                  className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#146C43] hover:bg-[#EFEAE1]"
                >
                  {bookFilter === 'copycat' ? 'View All Recipes' : 'Clear filters'}
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                ref={bookListTopRef}
                className={
                  bookViewMode === 'tiles'
                    ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 items-stretch'
                    : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-stretch'
                }
              >
                {paginatedBookRecipes.map((recipe) => {
                  const isTileMode = bookViewMode === 'tiles';
                  const totalTime = recipe.prepTimeMinutes + recipe.cookTimeMinutes;
                  const safety = recipeSafetyMap.get(recipe.id);
                  const targetServings = getTargetServings(recipe);
                  const categoryLabel = bookCategoryById.get(recipe.id) || classifyRecipeCategory(recipe);
                  const hasUkConversion =
                    Boolean(recipe.hasNonUkOrigin) ||
                    recipe.ingredients.some((i) => Boolean(i.isUkConverted)) ||
                    Boolean(recipe.originalSteps && recipe.originalSteps.length > 0);
                  const unitView = unitViewByRecipeId[recipe.id] || defaultMeasurementUnit;
                  const showOriginal = unitView === 'original' && hasUkConversion;

                  const sourceLabel =
                    recipe.source === 'url'
                      ? formatHostname(recipe.sourceUrl) || 'Web Import'
                      : recipe.source === 'ocr'
                        ? 'Photo / PDF'
                        : recipe.source === 'custom'
                          ? 'Custom Recipe'
                          : recipe.source === 'copycat'
                            ? 'Copycat'
                            : 'AI Recipe';

                  return (
                    <article
                      key={recipe.id}
                      className={`bg-white border border-[#EAE4D9] shadow-[0_4px_20px_rgba(30,36,33,0.04)] overflow-hidden flex ${
                        isTileMode ? 'rounded-2xl' : 'rounded-3xl'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openFocusedRecipe(recipe.id, 'book')}
                        className={`w-full min-h-[44px] text-left hover:bg-[#FAF7F2]/60 transition-colors flex flex-col justify-between ${
                          isTileMode ? 'p-3 gap-2' : 'p-4 gap-2.5'
                        }`}
                      >
                        {isTileMode ? (
                          <>
                            <div className="space-y-1">
                              <div className="text-[10px] font-bold text-[#646E68] truncate">
                                <span className="text-[#146C43]">
                                  {recipe.bookStatus === 'favourite' ? 'Favourite' : 'Try Later'}
                                </span>
                                {' · '}
                                <span>{categoryLabel}</span>
                              </div>
                              <h3 className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                                {recipe.title}
                              </h3>
                            </div>
                            <div className="space-y-1">
                              <div className="text-[10px] font-semibold text-[#646E68] tabular-nums">
                                {totalTime}m · Serves {targetServings}
                              </div>
                              {safety && (
                                <div className="space-y-1">
                                  <div>
                                    {safety.mainVerdictSafe && safety.swapMatchedNames.length === 0 ? (
                                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#146C43]">
                                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                                        Safe
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#9E3E14]">
                                        <AlertTriangle className="w-3 h-3 shrink-0" />
                                        {safety.dietaryMismatchReason && safety.mainMatchedNames.length === 0
                                          ? 'Dietary alert'
                                          : 'Trigger alert'}
                                      </span>
                                    )}
                                  </div>
                                  {recipeDietaryFlag !== 'none' && (
                                    <DietaryTicks suitability={safety.dietarySuitability} compact />
                                  )}
                                </div>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-bold text-[#646E68]">
                                  <span className="text-[#146C43]">
                                    {recipe.bookStatus === 'favourite' ? 'Favourite' : 'Try Later'}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{categoryLabel}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{sourceLabel}</span>
                                  {hasUkConversion && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-[#B04819]">
                                        {showOriginal ? 'Original Units' : 'UK Converted'}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <h3 className="text-base font-extrabold text-[#1E2421] leading-snug">
                                  {recipe.title}
                                </h3>
                                {recipe.summary && (
                                  <p className="text-xs text-[#646E68] leading-relaxed">
                                    {recipe.summary}
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-[#646E68] tabular-nums pt-0.5">
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    {totalTime} mins
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1">
                                    <Users className="w-3 h-3" />
                                    Serves {targetServings}
                                  </span>
                                </div>
                              </div>
                              <span className="w-8 h-8 rounded-full bg-[#FAF7F2] flex items-center justify-center text-[#1E2421] shrink-0">
                                <ChevronRight className="w-4 h-4" />
                              </span>
                            </div>

                            {/* Allergy & Dietary Check Strip */}
                            {safety && (
                              <div className="space-y-1.5">
                                <div>
                                  {safety.mainVerdictSafe && safety.swapMatchedNames.length === 0 ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#146C43]">
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      Checked Safe for {activeProfile.name}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9E3E14]">
                                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                      Alert ({activeProfile.name}):{' '}
                                      {[
                                        ...new Set([
                                          ...safety.mainMatchedNames,
                                          ...safety.swapMatchedNames,
                                          ...(safety.dietaryMismatchReason ? [safety.dietaryMismatchReason] : []),
                                        ]),
                                      ].join(', ')}
                                    </span>
                                  )}
                                </div>
                                {recipeDietaryFlag !== 'none' && (
                                  <DietaryTicks suitability={safety.dietarySuitability} compact />
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </button>
                    </article>
                  );
                })}
              </div>

              {/* Recipe Book Pagination */}
              {totalBookPages > 1 && (
                <div className="bg-white rounded-2xl border border-[#EAE4D9] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#646E68] tabular-nums">
                    Showing {(safeBookPage - 1) * bookPageSize + 1}–
                    {Math.min(safeBookPage * bookPageSize, filteredBookRecipes.length)} of{' '}
                    {filteredBookRecipes.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeBookPage <= 1}
                      onClick={() => {
                        pendingBookPageScrollRef.current = true;
                        setBookPage((p) => Math.max(1, p - 1));
                      }}
                      aria-label="Previous recipe page"
                      className="min-h-[36px] px-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] disabled:opacity-40 text-xs font-bold text-[#1E2421] inline-flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>
                    <span className="text-[11px] font-bold text-[#1E2421] px-1.5 tabular-nums">
                      {safeBookPage} / {totalBookPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeBookPage >= totalBookPages}
                      onClick={() => {
                        pendingBookPageScrollRef.current = true;
                        setBookPage((p) => Math.min(totalBookPages, p + 1));
                      }}
                      aria-label="Next recipe page"
                      className="min-h-[36px] px-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] disabled:opacity-40 text-xs font-bold text-[#1E2421] inline-flex items-center gap-1"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* FULL-SCREEN FOCUSED RECIPE READER */}
      {focusedReaderMeta && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="focused-recipe-reader-title"
          className="fixed inset-0 z-40 bg-[#FAF7F2] flex flex-col overflow-hidden"
        >
          {/* Sticky Compact Reader Header */}
          <div className="shrink-0 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#EAE4D9]">
            <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => closeFocusedRecipe()}
                aria-label="Back to recipes"
                className="min-h-[44px] min-w-[44px] px-2.5 sm:px-3 rounded-xl hover:bg-[#EFEAE1] active:scale-[0.98] text-[#1E2421] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>Back</span>
              </button>

              <div className="min-w-0 flex-1 text-center px-1">
                <h2
                  id="focused-recipe-reader-title"
                  className="text-xs sm:text-sm font-extrabold text-[#1E2421] truncate leading-tight"
                >
                  {focusedReaderMeta.recipe.title}
                </h2>
                <div className="text-[11px] font-semibold text-[#646E68] truncate tabular-nums">
                  {focusedReaderMeta.totalTime} mins · Serves {focusedReaderMeta.targetServings}
                  {focusedReaderMeta.savedEntry
                    ? ` · ${
                        focusedReaderMeta.savedEntry.bookStatus === 'favourite'
                          ? 'Favourite'
                          : 'Try Later'
                      }`
                    : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCookTimersOpen((prev) => !prev)}
                  aria-expanded={cookTimersOpen}
                  className={`md:hidden min-h-[44px] px-2.5 rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1 shrink-0 transition-colors tabular-nums whitespace-nowrap ${
                    cookTimersOpen
                      ? 'bg-[#146C43] border-[#146C43] text-white'
                      : cookingTimers.some((t) => t.status === 'finished')
                        ? 'bg-[#FFF1EB] border-[#C85A28]/50 text-[#9E3E14]'
                        : cookingTimers.length > 0
                          ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                          : 'bg-white border-[#DDD6C9] text-[#1E2421]'
                  }`}
                >
                  <Timer className="w-3.5 h-3.5 shrink-0" />
                  <span>{cookingTimers.length > 0 ? cookingTimers.length : 'Timers'}</span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={wakeLock.enabled}
                  onClick={wakeLock.toggle}
                  title={
                    wakeLock.enabled
                      ? 'Screen will stay awake while reading this recipe'
                      : 'Keep your screen awake while cooking'
                  }
                  className={`min-h-[44px] px-2.5 sm:px-3.5 rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors whitespace-nowrap ${
                    wakeLock.enabled
                      ? 'bg-[#146C43] border-[#146C43] text-white shadow-xs'
                      : 'bg-white hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">
                    {wakeLock.enabled ? 'Screen On' : 'Keep On'}
                  </span>
                  <span className="hidden sm:inline">
                    {wakeLock.enabled ? 'Screen Kept On' : 'Keep Screen On'}
                  </span>
                </button>
              </div>
            </div>

            {/* Portrait Mobile Slim Pinned Active Timers Strip Inside Cook Mode */}
            {cookingTimers.length > 0 && !cookTimersOpen && (
              <div className="md:hidden border-t border-[#EAE4D9] bg-white/95 px-3 py-1.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
                {cookingTimers.map((timer) => {
                  const remaining = computeEffectiveRemaining(timer, timerNowMs);
                  const isFinished = timer.status === 'finished';
                  return (
                    <div
                      key={timer.id}
                      className={`shrink-0 px-2 py-0.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 tabular-nums ${
                        isFinished
                          ? 'bg-[#FFF1EB] border-[#C85A28]/55 text-[#9E3E14]'
                          : timer.status === 'running'
                            ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                            : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#646E68]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCookTimersOpen(true)}
                        className="inline-flex items-center gap-1 max-w-[120px] truncate"
                      >
                        {isFinished ? (
                          <Bell className="w-3 h-3 text-[#C85A28] shrink-0" />
                        ) : (
                          <Timer className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">{timer.name}</span>
                        <span className="font-extrabold">
                          {isFinished ? 'Time up' : formatTimerClock(remaining)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onAddMinuteToTimer(timer.id)}
                        aria-label={
                          isFinished
                            ? `Silence alarm and add 1 minute to ${timer.name}`
                            : `Add 1 minute to ${timer.name}`
                        }
                        className="px-1 rounded hover:bg-black/5 text-[10px] font-extrabold shrink-0"
                      >
                        +1m
                      </button>

                      {isFinished && (
                        <button
                          type="button"
                          onClick={() => onDeleteTimer(timer.id)}
                          aria-label={`Stop alarm for ${timer.name}`}
                          className="px-1.5 py-0.5 rounded bg-[#C85A28] text-white text-[10px] font-extrabold inline-flex items-center gap-0.5 shrink-0"
                        >
                          <BellOff className="w-2.5 h-2.5" />
                          <span>Stop</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Reader Scrollable Body */}
          <div
            ref={readerScrollRef}
            className="flex-1 overflow-y-auto overscroll-contain"
          >
            <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 py-4 sm:py-6 pb-10 space-y-4">
              {cookTimersOpen && (
                <div className="md:hidden">
                  <CookingTimersPanel
                    timers={cookingTimers}
                    nowMs={timerNowMs}
                    variant="drawer"
                    defaultRecipeTitle={focusedReaderMeta.recipe.title}
                    onCreateTimer={onCreateTimer}
                    onTogglePauseTimer={onTogglePauseTimer}
                    onAddMinuteToTimer={onAddMinuteToTimer}
                    onResetTimer={onResetTimer}
                    onRenameTimer={onRenameTimer}
                    onDeleteTimer={onDeleteTimer}
                    onClearFinishedTimers={onClearFinishedTimers}
                    onClose={() => setCookTimersOpen(false)}
                  />
                </div>
              )}

              <div className="md:grid md:grid-cols-12 md:gap-5 md:items-start space-y-4 md:space-y-0">
                <div className="md:col-span-8 space-y-4">
                  {wakeLock.errorNotice && (
                    <div
                      role="status"
                      className="rounded-2xl bg-[#FFF7ED] border border-[#C85A28]/30 px-3.5 py-2.5 text-xs font-semibold text-[#9E3E14] flex items-center justify-between gap-2"
                    >
                      <span>{wakeLock.errorNotice}</span>
                      <button
                        type="button"
                        onClick={wakeLock.clearNotice}
                        aria-label="Dismiss keep screen on notice"
                        className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-[#C85A28]/10 flex items-center justify-center shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Recipe Summary Hero Card */}
                  <section className="bg-white rounded-3xl border border-[#EAE4D9] p-4 sm:p-5 shadow-[0_4px_20px_rgba(30,36,33,0.04)] space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-bold text-[#646E68]">
                        {focusedReaderMeta.savedRecipe ? (
                          <>
                            <span className="text-[#146C43]">
                              {focusedReaderMeta.savedRecipe.bookStatus === 'favourite'
                                ? 'Favourite'
                                : 'Try Later'}
                            </span>
                            {focusedReaderMeta.categoryLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{focusedReaderMeta.categoryLabel}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{focusedReaderMeta.sourceLabel}</span>
                            {focusedReaderMeta.hasUkConversion && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#B04819]">
                                  {focusedReaderMeta.showOriginal ? 'Original Units' : 'UK Converted'}
                                </span>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            <span className="text-[#146C43]">Find Recipes</span>
                            {focusedReaderMeta.savedEntry && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#146C43]">
                                  {focusedReaderMeta.savedEntry.bookStatus === 'favourite'
                                    ? 'In Favourites'
                                    : 'Saved for Later'}
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </div>

                      <h3 className="text-lg sm:text-2xl font-extrabold text-[#1E2421] leading-snug">
                        {focusedReaderMeta.recipe.title}
                      </h3>

                      {focusedReaderMeta.recipe.summary && (
                        <p className="text-xs sm:text-sm text-[#646E68] leading-relaxed">
                          {focusedReaderMeta.recipe.summary}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] sm:text-xs font-semibold text-[#646E68] tabular-nums pt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          Prep {focusedReaderMeta.recipe.prepTimeMinutes}m · Cook{' '}
                          {focusedReaderMeta.recipe.cookTimeMinutes}m ({focusedReaderMeta.totalTime}m
                          total)
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          Serves {focusedReaderMeta.targetServings}
                        </span>
                        {focusedReaderMeta.variant === 'find' &&
                          focusedReaderMeta.recipe.matchedUserIngredients.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Uses {focusedReaderMeta.recipe.matchedUserIngredients.length} of your
                                items
                              </span>
                            </>
                          )}
                      </div>
                    </div>

                    {focusedReaderMeta.safety && (
                      <div className="pt-2 border-t border-[#F1ECE3] space-y-1.5">
                        <div>
                          {focusedReaderMeta.safety.mainVerdictSafe &&
                          focusedReaderMeta.safety.swapMatchedNames.length === 0 ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#146C43]">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              Checked Safe for {activeProfile.name}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#9E3E14]">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              {focusedReaderMeta.variant === 'find'
                                ? 'Review trigger match: '
                                : `Alert (${activeProfile.name}): `}
                              {[
                                ...new Set([
                                  ...focusedReaderMeta.safety.mainMatchedNames,
                                  ...focusedReaderMeta.safety.swapMatchedNames,
                                  ...(focusedReaderMeta.safety.dietaryMismatchReason
                                    ? [focusedReaderMeta.safety.dietaryMismatchReason]
                                    : []),
                                ]),
                              ].join(', ')}
                            </span>
                          )}
                        </div>
                        {recipeDietaryFlag !== 'none' && (
                          <DietaryTicks
                            suitability={focusedReaderMeta.safety.dietarySuitability}
                            compact
                          />
                        )}
                      </div>
                    )}
                  </section>

                  <ExpandedRecipeBody
                    variant={focusedReaderMeta.variant}
                    recipe={focusedReaderMeta.recipe}
                    activeProfile={activeProfile}
                    recipeDietaryFlag={recipeDietaryFlag}
                    safety={focusedReaderMeta.safety}
                    activeMode={focusedReaderMeta.activeMode}
                    addedNotice={focusedReaderMeta.addedNotice}
                    targetServings={focusedReaderMeta.targetServings}
                    activeVariation={focusedReaderMeta.activeVariation}
                    hasVariations={focusedReaderMeta.hasVariations}
                    checklistNameSet={checklistNameSet}
                    coveredBasket={
                      focusedReaderMeta.variant === 'find' ? selectedIngredients : EMPTY_BASKET
                    }
                    unitView={focusedReaderMeta.unitView}
                    savedStatus={
                      focusedReaderMeta.variant === 'find'
                        ? focusedReaderMeta.savedEntry?.bookStatus ?? null
                        : undefined
                    }
                    isCopycat={
                      focusedReaderMeta.savedRecipe
                        ? isCopycatRecipe(focusedReaderMeta.savedRecipe)
                        : false
                    }
                    isAppending={
                      focusedReaderMeta.savedRecipe
                        ? isAppendingRecipeId === focusedReaderMeta.savedRecipe.id
                        : false
                    }
                    confirmRemove={
                      focusedReaderMeta.savedRecipe
                        ? confirmRemoveBookId === focusedReaderMeta.savedRecipe.id
                        : false
                    }
                    onSaveSuggestion={handleSaveSuggestionToBook}
                    onChangeBookStatus={handleChangeBookStatus}
                    onOpenShare={handleOpenShareStable}
                    onTriggerAppend={handleTriggerAppendStable}
                    onEditRecipe={handleEditRecipeStable}
                    onToggleConfirmRemove={handleToggleConfirmRemove}
                    onConfirmDelete={handleConfirmDeleteRecipe}
                    onCancelRemove={handleCancelRemove}
                    onUpdateServings={updateTargetServings}
                    onChangeUnitView={handleChangeUnitView}
                    onChangeVariation={handleChangeVariation}
                    onChangeSwapMode={handleChangeSwapMode}
                    onAddNeeded={handleAddNeededForRecipe}
                    onOpenChecklist={handleOpenChecklistTab}
                    onAddSingleToChecklist={addSingleToChecklist}
                    cookingTimers={cookingTimers}
                    timerNowMs={timerNowMs}
                    onStartStepTimer={handleStartStepTimer}
                    onTogglePauseTimer={onTogglePauseTimer}
                    onAddMinuteToTimer={onAddMinuteToTimer}
                    onDeleteTimer={onDeleteTimer}
                  />
                </div>

                {/* Landscape / Tablet+ Pinned Side Column for Cooking Timers */}
                <aside
                  aria-label="Pinned cooking timers"
                  className="hidden md:block md:col-span-4 md:sticky md:top-4"
                >
                  <CookingTimersPanel
                    timers={cookingTimers}
                    nowMs={timerNowMs}
                    variant="sidebar"
                    defaultRecipeTitle={focusedReaderMeta.recipe.title}
                    onCreateTimer={onCreateTimer}
                    onTogglePauseTimer={onTogglePauseTimer}
                    onAddMinuteToTimer={onAddMinuteToTimer}
                    onResetTimer={onResetTimer}
                    onRenameTimer={onRenameTimer}
                    onDeleteTimer={onDeleteTimer}
                    onClearFinishedTimers={onClearFinishedTimers}
                  />
                </aside>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FOCUSED POP-UP RECIPE EDITOR MODAL */}
      {isRecipeEditorOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recipe-editor-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsRecipeEditorOpen(false);
              setCustomFormError(null);
            }
          }}
        >
          <form
            onSubmit={handleSaveCustomDraft}
            className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Modal Sticky Header */}
            <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2]">
              <div className="min-w-0">
                <h2
                  id="recipe-editor-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  {customDraft.id ? `Edit Recipe` : 'Write Your Own Recipe'}
                </h2>
                {customDraft.id && (
                  <p className="text-[11px] text-[#646E68] truncate">
                    {customDraft.title || 'Imported Recipe'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsRecipeEditorOpen(false);
                  setCustomFormError(null);
                }}
                aria-label="Close recipe editor"
                className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-4 overflow-y-auto space-y-4 flex-1">
              {customDraft.id && (
                <div className="rounded-2xl bg-[#E7F2EC]/60 border border-[#146C43]/25 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] text-[#1E2421]">
                    <span className="font-extrabold">Missing part of this recipe?</span> Append
                    another screenshot, photo, or PDF page to merge it in automatically.
                  </div>
                  <button
                    type="button"
                    disabled={isAppendingRecipeId === customDraft.id}
                    onClick={() => triggerAppendToRecipe(customDraft.id!)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#146C43]/30 text-[#146C43] text-[11px] font-extrabold inline-flex items-center gap-1.5 shrink-0"
                  >
                    {isAppendingRecipeId === customDraft.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Merging...</span>
                      </>
                    ) : (
                      <>
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>Append Photo / PDF</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              <div className="space-y-2">
                <input
                  type="text"
                  value={customDraft.title}
                  onChange={(e) =>
                    setCustomDraft((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="Recipe title (e.g. Mam's Carrot Cake)"
                  aria-label="Recipe title"
                  className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs font-semibold text-[#1E2421] outline-none"
                />
                <input
                  type="text"
                  value={customDraft.summary}
                  onChange={(e) =>
                    setCustomDraft((prev) => ({ ...prev, summary: e.target.value }))
                  }
                  placeholder="Short description (optional)"
                  aria-label="Recipe summary"
                  className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-[#646E68] mb-1">
                    Prep (mins)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={360}
                    value={customDraft.prepTimeMinutes}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({ ...prev, prepTimeMinutes: e.target.value }))
                    }
                    className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] rounded-xl px-2.5 text-xs tabular-nums outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-[#646E68] mb-1">
                    Cook (mins)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={480}
                    value={customDraft.cookTimeMinutes}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({ ...prev, cookTimeMinutes: e.target.value }))
                    }
                    className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] rounded-xl px-2.5 text-xs tabular-nums outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-[#646E68] mb-1">
                    Serves
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={customDraft.servings}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({ ...prev, servings: e.target.value }))
                    }
                    className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] rounded-xl px-2.5 text-xs tabular-nums outline-none"
                  />
                </div>
              </div>

              {/* Category & Save section */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="recipe-editor-category"
                    className="block text-[10px] font-bold text-[#646E68] mb-1"
                  >
                    Category
                  </label>
                  <select
                    id="recipe-editor-category"
                    aria-label="Recipe category"
                    value={customDraft.category}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        category: e.target.value as RecipeCategory,
                      }))
                    }
                    className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 text-xs font-semibold text-[#1E2421] outline-none"
                  >
                    {RECIPE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col justify-between">
                  <span className="block text-[10px] font-bold text-[#646E68] mb-1">
                    Save in
                  </span>
                  <div className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5">
                    {(
                      [
                        { id: 'favourite', label: 'Favourites' },
                        { id: 'try_later', label: 'Try Later' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setCustomDraft((prev) => ({ ...prev, bookStatus: opt.id }))
                        }
                        className={`flex-1 min-h-[36px] px-3 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                          customDraft.bookStatus === opt.id
                            ? 'bg-white text-[#146C43] shadow-2xs'
                            : 'text-[#646E68]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Dynamic Ingredients */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#1E2421]">Ingredients</span>
                  <button
                    type="button"
                    onClick={() =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        ingredients: [...prev.ingredients, createEmptyIngredientDraft()],
                      }))
                    }
                    className="min-h-[34px] px-2 text-[11px] font-bold text-[#146C43] hover:underline inline-flex items-center gap-0.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add ingredient
                  </button>
                </div>

                <div className="space-y-2">
                  {customDraft.ingredients.map((ing, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 space-y-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={ing.amount}
                          onChange={(e) =>
                            setCustomDraft((prev) => ({
                              ...prev,
                              ingredients: prev.ingredients.map((row, rIdx) =>
                                rIdx === idx ? { ...row, amount: e.target.value } : row
                              ),
                            }))
                          }
                          placeholder="e.g. 200g"
                          aria-label={`Ingredient ${idx + 1} amount`}
                          className="w-24 min-h-[40px] bg-white border border-[#DDD6C9] rounded-xl px-2.5 text-xs outline-none tabular-nums"
                        />
                        <input
                          type="text"
                          value={ing.item}
                          onChange={(e) =>
                            setCustomDraft((prev) => ({
                              ...prev,
                              ingredients: prev.ingredients.map((row, rIdx) =>
                                rIdx === idx ? { ...row, item: e.target.value } : row
                              ),
                            }))
                          }
                          placeholder="Ingredient (e.g. plain flour)"
                          aria-label={`Ingredient ${idx + 1} name`}
                          className="flex-1 min-w-0 min-h-[40px] bg-white border border-[#DDD6C9] rounded-xl px-2.5 text-xs outline-none"
                        />
                        {customDraft.ingredients.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setCustomDraft((prev) => ({
                                ...prev,
                                ingredients: prev.ingredients.filter((_, rIdx) => rIdx !== idx),
                              }))
                            }
                            aria-label="Remove ingredient row"
                            className="min-w-[40px] min-h-[40px] rounded-xl text-[#8C948F] hover:text-[#9E3E14] hover:bg-white flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={ing.section}
                          onChange={(e) =>
                            setCustomDraft((prev) => ({
                              ...prev,
                              ingredients: prev.ingredients.map((row, rIdx) =>
                                rIdx === idx ? { ...row, section: e.target.value } : row
                              ),
                            }))
                          }
                          placeholder="Section (e.g. For the frosting)"
                          aria-label={`Ingredient ${idx + 1} section`}
                          className="flex-1 min-w-[140px] min-h-[34px] bg-white border border-[#DDD6C9] rounded-lg px-2 text-[11px] outline-none"
                        />

                        <div className="inline-flex rounded-lg bg-[#EFEAE1] p-0.5 shrink-0">
                          {(['all', 'meat', 'veg'] as const).map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() =>
                                setCustomDraft((prev) => ({
                                  ...prev,
                                  ingredients: prev.ingredients.map((row, rIdx) =>
                                    rIdx === idx ? { ...row, variation: v } : row
                                  ),
                                }))
                              }
                              className={`min-h-[28px] px-2 rounded-md text-[10px] font-bold transition-colors ${
                                ing.variation === v
                                  ? 'bg-white text-[#1E2421] shadow-2xs'
                                  : 'text-[#646E68]'
                              }`}
                            >
                              {v === 'all' ? 'All' : v === 'meat' ? 'Meat' : 'Veg'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 text-[11px]">
                        <label className="inline-flex items-center gap-1.5 font-semibold text-[#646E68] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ing.isPlantBased}
                            onChange={(e) =>
                              setCustomDraft((prev) => ({
                                ...prev,
                                ingredients: prev.ingredients.map((row, rIdx) =>
                                  rIdx === idx
                                    ? { ...row, isPlantBased: e.target.checked }
                                    : row
                                ),
                              }))
                            }
                            className="accent-[#146C43]"
                          />
                          Already vegetarian
                        </label>
                      </div>
                      {!ing.isPlantBased && (
                        <div>
                          <input
                            type="text"
                            value={ing.vegetarianSwap}
                            onChange={(e) =>
                              setCustomDraft((prev) => ({
                                ...prev,
                                ingredients: prev.ingredients.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, vegetarianSwap: e.target.value } : row
                                ),
                              }))
                            }
                            placeholder="Optional vegetarian alternative"
                            className="w-full min-h-[36px] bg-white border border-[#DDD6C9] rounded-lg px-2.5 text-[11px] outline-none"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Dynamic Method Steps */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#1E2421]">Method Steps</span>
                  <button
                    type="button"
                    onClick={() =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        steps: [...prev.steps, createEmptyStepDraft()],
                      }))
                    }
                    className="min-h-[34px] px-2 text-[11px] font-bold text-[#146C43] hover:underline inline-flex items-center gap-0.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add step
                  </button>
                </div>

                <div className="space-y-2">
                  {customDraft.steps.map((step, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-[#146C43] tabular-nums">
                          Step {idx + 1}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <div className="inline-flex rounded-lg bg-[#EFEAE1] p-0.5">
                            {(['all', 'meat', 'veg'] as const).map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() =>
                                  setCustomDraft((prev) => ({
                                    ...prev,
                                    steps: prev.steps.map((row, sIdx) =>
                                      sIdx === idx ? { ...row, variation: v } : row
                                    ),
                                  }))
                                }
                                className={`min-h-[28px] px-2 rounded-md text-[10px] font-bold transition-colors ${
                                  step.variation === v
                                    ? 'bg-white text-[#1E2421] shadow-2xs'
                                    : 'text-[#646E68]'
                                }`}
                              >
                                {v === 'all' ? 'All' : v === 'meat' ? 'Meat' : 'Veg'}
                              </button>
                            ))}
                          </div>
                          {customDraft.steps.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setCustomDraft((prev) => ({
                                  ...prev,
                                  steps: prev.steps.filter((_, sIdx) => sIdx !== idx),
                                }))
                              }
                              aria-label={`Remove step ${idx + 1}`}
                              className="min-w-[34px] min-h-[34px] rounded-lg text-[#8C948F] hover:text-[#9E3E14] hover:bg-white flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        value={step.text}
                        onChange={(e) =>
                          setCustomDraft((prev) => ({
                            ...prev,
                            steps: prev.steps.map((row, sIdx) =>
                              sIdx === idx ? { ...row, text: e.target.value } : row
                            ),
                          }))
                        }
                        placeholder="Describe this cooking step..."
                        aria-label={`Step ${idx + 1} instructions`}
                        className="w-full bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl p-2.5 text-xs text-[#1E2421] outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <input
                type="text"
                value={customDraft.notes}
                onChange={(e) =>
                  setCustomDraft((prev) => ({ ...prev, notes: e.target.value }))
                }
                placeholder="Personal notes or allergy tips (optional)"
                aria-label="Personal notes"
                className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] rounded-xl px-3 py-2 text-xs outline-none"
              />

              {customFormError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-xs font-semibold text-[#9E3E14]"
                >
                  {customFormError}
                </div>
              )}
            </div>

            {/* Modal Sticky Footer */}
            <div className="px-4 py-3 border-t border-[#EAE4D9] bg-[#FAF7F2] flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsRecipeEditorOpen(false);
                  setCustomFormError(null);
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#1E2421] hover:bg-[#EFEAE1]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[44px] py-2 px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold transition-colors"
              >
                {customDraft.id ? 'Save Changes' : 'Save to Recipe Book'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Share Recipe Modal */}
      {shareModalContext && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-recipe-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShareModalContext(null);
              setShareError(null);
              setShareCopiedNotice(null);
            }
          }}
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2]">
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#146C43]">
                  Share Recipe
                </div>
                <h3
                  id="share-recipe-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  {shareModalContext.recipe.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShareModalContext(null);
                  setShareError(null);
                  setShareCopiedNotice(null);
                }}
                aria-label="Close share dialog"
                className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3.5">
              <p className="text-xs text-[#646E68] leading-relaxed">
                Send this link so another user can open it in CinnaNone, see live allergen checks against their own profile, and save it to their Recipe Book.
              </p>

              <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2 text-[11px] font-semibold text-[#1E2421] tabular-nums">
                Active view: Serves {shareModalContext.servings}
                {shareModalContext.variation !== 'all'
                  ? ` · ${shareModalContext.variation === 'meat' ? 'Meat' : 'Vegetarian'}`
                  : ''}
                {` · ${shareModalContext.unitView === 'original' ? 'Original Units' : 'UK Units'}`}
              </div>

              {shareBusy && !shareLinkUrl ? (
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] px-3.5 py-4 flex items-center justify-center gap-2 text-xs font-semibold text-[#646E68]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#146C43]" />
                  <span>Creating share link...</span>
                </div>
              ) : shareLinkUrl ? (
                <div className="space-y-2">
                  <div className="rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] px-3 py-2 text-[11px] text-[#4B544F] font-mono break-all line-clamp-2">
                    {shareLinkUrl}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.share({
                              title: shareModalContext.recipe.title,
                              text: `Check out this recipe in CinnaNone: ${shareModalContext.recipe.title}`,
                              url: shareLinkUrl,
                            });
                          } catch {
                            // User cancelled share sheet
                          }
                        }}
                        className="sm:col-span-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Share2 className="w-4 h-4" />
                        <span>Share via Device</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(shareLinkUrl);
                          setShareCopiedNotice('Share link copied to clipboard.');
                        } catch {
                          setShareError('Could not access clipboard on this device.');
                        }
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-[#E7F2EC] hover:bg-[#D5E9DE] border border-[#146C43]/25 text-[#146C43] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Copy Share Link</span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        const plain = formatRecipeAsPlainText(shareModalContext.recipe, {
                          servings: shareModalContext.servings,
                          variation: shareModalContext.variation,
                          unitView: shareModalContext.unitView,
                          scaleAmount: formatScaledIngredient,
                        });
                        try {
                          await navigator.clipboard.writeText(plain);
                          setShareCopiedNotice('Formatted recipe text copied.');
                        } catch {
                          setShareError('Could not access clipboard on this device.');
                        }
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Recipe Text</span>
                    </button>
                  </div>
                </div>
              ) : null}

              {shareError && (
                <div className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-xs font-semibold text-[#9E3E14]">
                  {shareError}
                </div>
              )}

              {shareCopiedNotice && (
                <div className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/25 px-3 py-2 text-xs font-bold text-[#146C43] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{shareCopiedNotice}</span>
                </div>
              )}

              {signedInUid && shareCloudId && (
                <div className="pt-2 border-t border-[#EAE4D9] flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#646E68]">
                    Cloud link is live and public to anyone with the URL.
                  </span>
                  <button
                    type="button"
                    disabled={shareBusy}
                    onClick={() => void handleStopSharingRecipe()}
                    className="min-h-[36px] px-3 rounded-xl border border-[#C85A28]/30 text-[#9E3E14] hover:bg-[#C85A28]/10 text-[11px] font-bold whitespace-nowrap shrink-0"
                  >
                    Stop Sharing
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Saved & Scanned Inventory Picker Modal */}
      {inventoryDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="saved-inventory-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setInventoryDrawerOpen(false);
            }
          }}
        >
          <div className="w-full sm:max-w-lg max-h-[85vh] bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2] shrink-0">
              <div className="min-w-0">
                <h3
                  id="saved-inventory-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  Saved &amp; Scanned Inventory ({inventoryItems.length})
                </h3>
                {selectedInventoryCount > 0 && (
                  <p className="text-[11px] font-semibold text-[#146C43] tabular-nums">
                    {selectedInventoryCount} selected for recipe search
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInventoryDrawerOpen(false)}
                aria-label="Close saved inventory"
                className="min-w-[40px] min-h-[40px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  autoFocus
                  value={inventorySearchQuery}
                  onChange={(e) => setInventorySearchQuery(e.target.value)}
                  placeholder="Filter saved or scanned items..."
                  aria-label="Filter saved or scanned inventory items"
                  className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 pr-3 text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                />
              </div>

              {filteredInventoryGroups.length === 0 ? (
                <p className="text-xs text-[#646E68] py-4 text-center">
                  No matching items in your saved inventory.
                </p>
              ) : (
                <div className="space-y-3">
                  {filteredInventoryGroups.map((group) => (
                    <div key={group.category} className="space-y-1.5">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#646E68]">
                        {group.category} ({group.items.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {group.items.map((food) => {
                          const isSelected = selectedSet.has(normalizeKey(food.label));
                          return (
                            <button
                              key={`${group.category}-${food.label}`}
                              type="button"
                              onClick={() => toggleBasketIngredient(food.label)}
                              className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                                isSelected
                                  ? 'bg-[#E7F2EC] border-[#146C43] text-[#146C43] font-bold'
                                  : 'bg-[#FAF7F2] border-[#E4DDD0] text-[#2F3733] hover:bg-[#EFEAE1]'
                              }`}
                            >
                              {isSelected ? (
                                <Check className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <Plus className="w-3.5 h-3.5 shrink-0 text-[#646E68]" />
                              )}
                              <span className="truncate max-w-[200px]">{food.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-[#EAE4D9] bg-[#FAF7F2] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setInventoryDrawerOpen(false)}
                className="min-h-[40px] px-5 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* URL Import Modal */}
      {bookActionPanel === 'url' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="url-import-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setBookActionPanel('none');
            }
          }}
        >
          <form
            onSubmit={handleImportUrl}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2]">
              <h3
                id="url-import-modal-title"
                className="text-sm font-extrabold text-[#1E2421]"
              >
                Import Recipe URL
              </h3>
              <button
                type="button"
                onClick={() => setBookActionPanel('none')}
                aria-label="Close URL import"
                className="min-w-[40px] min-h-[40px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-[#646E68]">
                Checks allergens against {activeProfile.name} and converts measurements to UK units automatically.
              </p>
              <input
                id="recipe-url-import"
                type="text"
                inputMode="url"
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                required
                value={importUrlInput}
                onChange={(e) => setImportUrlInput(e.target.value)}
                placeholder="https://www.bbcgoodfood.com/recipes/..."
                aria-label="Recipe website link"
                className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
              />
              {bookImportError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-xs text-[#9E3E14] font-semibold"
                >
                  {bookImportError}
                </div>
              )}
            </div>
            <div className="px-4 py-3 border-t border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBookActionPanel('none')}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isImportingUrl || !importUrlInput.trim()}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {isImportingUrl ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Importing...</span>
                  </>
                ) : (
                  <span>Import Recipe</span>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Photo / PDF / File OCR Modal */}
      {bookActionPanel === 'ocr' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ocr-import-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setBookActionPanel('none');
            }
          }}
        >
          <div className="w-full sm:max-w-md max-h-[88vh] bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2] shrink-0">
              <h3
                id="ocr-import-modal-title"
                className="text-sm font-extrabold text-[#1E2421]"
              >
                Scan Photo or PDF Recipe
              </h3>
              <button
                type="button"
                onClick={() => {
                  setBookActionPanel('none');
                  setStagedImportFiles([]);
                  setStagedCustomTitle('');
                }}
                aria-label="Close recipe upload"
                className="min-w-[40px] min-h-[40px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              <p className="text-xs text-[#646E68]">
                Stage photos, screenshots, PDFs, or text files—combine multi-page recipes into one.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isImportingOcr || isStagingFiles || stagedImportFiles.length >= 6}
                  onClick={() => {
                    setBookImportError(null);
                    setBookNotice(null);
                    setRecipeCameraOpen(true);
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  {isStagingFiles ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Camera className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {stagedImportFiles.length > 0 ? 'Add Photo' : 'Take Photo'}
                  </span>
                </button>

                <label
                  className={`min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isImportingOcr || isStagingFiles || stagedImportFiles.length >= 6
                      ? 'opacity-55 pointer-events-none'
                      : ''
                  }`}
                >
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf,application/pdf,.txt,.md,.html,.htm,.rtf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    disabled={isImportingOcr || isStagingFiles || stagedImportFiles.length >= 6}
                    onChange={handleStageOcrFiles}
                    className="sr-only"
                  />
                  {isStagingFiles ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#146C43]" />
                  ) : (
                    <>
                      <ImagePlus className="w-4 h-4 text-[#146C43] shrink-0" />
                      <FileText className="w-4 h-4 text-[#C85A28] shrink-0" />
                    </>
                  )}
                  <span className="truncate">
                    {stagedImportFiles.length > 0 ? 'Add Files' : 'Choose Files'}
                  </span>
                </label>
              </div>

              {stagedImportFiles.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-[#F1ECE3]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-[#1E2421] tabular-nums">
                      Staged Pages ({stagedImportFiles.length}/6)
                    </span>
                    <button
                      type="button"
                      disabled={isImportingOcr}
                      onClick={() => {
                        setStagedImportFiles([]);
                        setStagedCustomTitle('');
                      }}
                      className="text-[11px] font-bold text-[#9E3E14] hover:underline"
                    >
                      Clear all
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {stagedImportFiles.map((file, idx) => (
                      <div
                        key={file.id}
                        className="flex items-center gap-2 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-1.5"
                      >
                        {file.imageBase64 && file.mimeType.startsWith('image/') ? (
                          <img
                            src={file.imageBase64}
                            alt={file.fileName}
                            className="w-9 h-9 rounded-lg object-cover border border-[#DDD6C9] shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-[#FFF4EE] border border-[#C85A28]/25 flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4 text-[#C85A28]" />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-bold text-[#1E2421] truncate">
                            Page {idx + 1}: {file.fileName}
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {stagedImportFiles.length > 1 && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0 || isImportingOcr}
                                onClick={() => moveStagedImportFile(idx, -1)}
                                aria-label={`Move ${file.fileName} up`}
                                className="min-w-[30px] min-h-[30px] rounded-lg text-[#646E68] hover:text-[#1E2421] disabled:opacity-30 flex items-center justify-center"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === stagedImportFiles.length - 1 || isImportingOcr}
                                onClick={() => moveStagedImportFile(idx, 1)}
                                aria-label={`Move ${file.fileName} down`}
                                className="min-w-[30px] min-h-[30px] rounded-lg text-[#646E68] hover:text-[#1E2421] disabled:opacity-30 flex items-center justify-center"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={isImportingOcr}
                            onClick={() => removeStagedImportFile(file.id)}
                            aria-label={`Remove ${file.fileName}`}
                            className="min-w-[30px] min-h-[30px] rounded-lg text-[#8C948F] hover:text-[#9E3E14] flex items-center justify-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <input
                    type="text"
                    value={stagedCustomTitle}
                    onChange={(e) => setStagedCustomTitle(e.target.value)}
                    disabled={isImportingOcr}
                    placeholder="Optional recipe title"
                    aria-label="Optional recipe title"
                    className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 text-xs text-[#1E2421] outline-none"
                  />

                  <button
                    type="button"
                    disabled={isImportingOcr || isStagingFiles}
                    onClick={handleExtractStagedFiles}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    {isImportingOcr ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>
                          {importingFileName
                            ? `Reading ${importingFileName}...`
                            : 'Extracting Recipe...'}
                        </span>
                      </>
                    ) : (
                      <span>
                        {stagedImportFiles.length > 1
                          ? `Extract & Combine (${stagedImportFiles.length} Files)`
                          : 'Extract & Save Recipe'}
                      </span>
                    )}
                  </button>
                </div>
              )}

              {bookImportError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-xs text-[#9E3E14] font-semibold"
                >
                  {bookImportError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <InAppCameraModal
        isOpen={recipeCameraOpen}
        title="Take Recipe Photo"
        subtitle="Frame the ingredients or recipe page clearly, then tap Capture."
        maxEdge={1280}
        quality={0.82}
        onCapture={(prepared) => {
          setStagedImportFiles((prev) => {
            if (prev.length >= 6) return prev;
            return [
              ...prev,
              {
                id: `stg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                fileName: `Recipe Photo ${prev.length + 1}.jpg`,
                mimeType: prepared.mimeType,
                imageBase64: prepared.imageBase64,
              },
            ];
          });
        }}
        onClose={() => setRecipeCameraOpen(false)}
      />
    </div>
  );
};
