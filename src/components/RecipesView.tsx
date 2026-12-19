import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  Bookmark,
  BookOpen,
  Calendar,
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
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Heart,
  ImagePlus,
  Images,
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
  ShoppingBasket,
  SlidersHorizontal,
  Sparkles,
  Star,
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
import { showActionToast } from '../lib/actionToast';
import {
  compressBase64DishPhoto,
  prepareImageForOcr,
  prepareRecipeDishPhoto,
  sanitizeRecipePhotoUrl,
} from '../lib/imageUtils';
import { CompactSortButton, type CompactSortOption } from './CompactSortButton';
import { InAppCameraModal } from './InAppCameraModal';
import { MassAddPhotosModal } from './MassAddPhotosModal';
import { APP_VERSION } from '../lib/appVersion';
import {
  downloadCinnaNoneBackup,
  isCinnaNoneJsonFile,
  looksLikeJsonText,
  parseCinnaNoneRecipeFile,
} from '../lib/cinnanoneFileImport';
import {
  parseRecipeTextLocal,
  recognizeFilesWithTesseract,
} from '../lib/localRecipeOcr';
import { formatScaledIngredient } from '../lib/recipeScale';
import { scrollPageToTop, scrollToElementTop } from '../lib/scrollUtils';
import { useBackHandler } from '../lib/useBackNavigation';
import { useWakeLock } from '../lib/useWakeLock';
import {
  classifyRecipeCategory,
  encodeSharedRecipeUrlParam,
  formatRecipeAsPlainText,
  hasMeaningfulRecipeConversion,
  isCopycatRecipe,
  isGenericPlaceholderSwap,
  isIngredientAlreadyVegetarian,
  isMeaningfulIngredientConversion,
  isNaturallyMeatOrFishIngredient,
  isNaturallyVeganIngredient,
  normalizeRecipeCategory,
  normalizeVegetarianSwapDisplay,
  resolveIngredientTextForVariation,
  resolveStepEntriesForVariation,
} from '../lib/recipeUtils';
import {
  buildAiDietaryCheckCacheKey,
  getFamilyMemberColorStyle,
  loadAiDietaryCheckCache,
  loadRecipeSortOrder,
  loadRecipeViewMode,
  loadSharedRecipeIdsMap,
  removeSharedRecipeId,
  saveRecipeSortOrder,
  saveRecipeViewMode,
  saveSharedRecipeId,
  type RecipeBookSortOrder,
  type RecipeBookViewMode,
} from '../lib/storage';
import { CookingTimersPanel } from './CookingTimersPanel';
import { DietaryCheckPanel } from './DietaryCheckPanel';
import { DietaryFlagToggle } from './DietaryFlagToggle';
import { ReaderIconAction, RecipeThumbnail } from './RecipeThumbnail';
import { DietaryTicks } from './StatusBadge';
import {
  computeEffectiveRemaining,
  extractStepDurations,
  formatTimerClock,
} from '../lib/cookingTimers';
import {
  RECIPE_CATEGORIES,
  type AiDietaryCheckResult,
  type CookingTimer,
  type DietaryPreference,
  type DietarySuitability,
  type FamilyListItem,
  type HouseholdMemberProfile,
  type HouseholdMemberTag,
  type JoinedFamilyListRef,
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
  type RestockItem,
  type SavedRecipe,
  type ScanHistoryItem,
  type ShoppingListItem,
  type UserProfile,
} from '../types/allergen';

const MAX_RECIPE_IMPORT_PAGES = 15;
const OCR_COMBINE_BATCH_SIZE = 3;

function stripPhotoForOcrMerge(recipe: SavedRecipe): Omit<SavedRecipe, 'photoUrl'> {
  const { photoUrl: _omitPhoto, ...rest } = recipe;
  return rest;
}

interface RecipesViewProps {
  activeProfile: UserProfile;
  history: ScanHistoryItem[];
  pantryMarks: Record<string, PantryMark>;
  shoppingList: ShoppingListItem[];
  checklist: RecipeChecklistItem[];
  onChangeChecklist: React.Dispatch<React.SetStateAction<RecipeChecklistItem[]>>;
  restockList?: RestockItem[];
  onUpdateRestockItem?: (itemId: string, patch: Partial<RestockItem>) => void;
  onRemoveRestockItem?: (itemId: string) => void;
  activeFamilyList?: JoinedFamilyListRef | null;
  familyItems?: FamilyListItem[];
  onUpsertFamilyItem?: (listId: string, item: FamilyListItem) => Promise<void>;
  onDeleteFamilyItem?: (listId: string, itemId: string) => Promise<void>;
  householdMembers?: HouseholdMemberProfile[];
  householdName?: string | null;
  householdId?: string | null;
  onCreateHouseholdFoodEvent?: (params: {
    title: string;
    date: string;
    assignedMemberId?: string;
    assignedMemberName?: string;
    memberColour?: string;
    recipeId?: string;
    recipeTitle?: string;
    notes?: string;
  }) => Promise<void>;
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

interface QueuedJsonRecipe {
  queueId: string;
  recipe: SavedRecipe;
  isDuplicate: boolean;
  duplicateReason?: 'book' | 'batch';
  hasPhoto: boolean;
}

function normalizeRecipeTitleKey(title: string): string {
  return String(title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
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
  rating?: number;
  taggedMembers?: HouseholdMemberTag[];
  source: SavedRecipe['source'];
  sourceUrl?: string;
  photoUrl?: string;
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
    bookStatus: 'saved',
    rating: undefined,
    taggedMembers: [],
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

  const isImageLike =
    rawType.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif|tiff?)$/i.test(lowerName);

  if (!isImageLike) {
    throw new Error(
      `"${file.name}" isn't a supported recipe file. Please choose a photo, PDF, text/Word doc, or CinnaNone JSON bundle (.cinnanone.json / .json).`
    );
  }

  const prepared = await prepareImageForOcr(file, 1800, 0.9, signal);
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

interface RecipeShopPopupItem {
  kind: 'family' | 'checklist' | 'restock';
  id: string;
  name: string;
  amount: string;
  quantityCount: number;
  checked: boolean;
  recipeTitle: string;
  addedByName?: string;
  canDelete: boolean;
  rawFamily?: FamilyListItem;
  rawChecklist?: RecipeChecklistItem;
  rawRestock?: RestockItem;
}

const EMPTY_BASKET: string[] = [];

type FindRecipeSortOrder = 'default' | RecipeBookSortOrder;

type RecipeSortOptionItem<T extends string> = CompactSortOption<T>;

const BOOK_SORT_OPTIONS: ReadonlyArray<RecipeSortOptionItem<RecipeBookSortOrder>> = [
  { value: 'newest', label: 'Newest saved', shortLabel: 'Newest' },
  { value: 'oldest', label: 'Oldest saved', shortLabel: 'Oldest' },
  { value: 'highest_rated', label: 'Highest rated', shortLabel: 'Top rated' },
  { value: 'title_asc', label: 'Name (A–Z)', shortLabel: 'A–Z' },
  { value: 'title_desc', label: 'Name (Z–A)', shortLabel: 'Z–A' },
  { value: 'time_asc', label: 'Quickest cook time', shortLabel: 'Quickest' },
  { value: 'time_desc', label: 'Longest cook time', shortLabel: 'Longest' },
];

const FIND_SORT_OPTIONS: ReadonlyArray<RecipeSortOptionItem<FindRecipeSortOrder>> = [
  { value: 'default', label: 'Best match', shortLabel: 'Best match' },
  { value: 'title_asc', label: 'Name (A–Z)', shortLabel: 'A–Z' },
  { value: 'title_desc', label: 'Name (Z–A)', shortLabel: 'Z–A' },
  { value: 'time_asc', label: 'Quickest cook time', shortLabel: 'Quickest' },
  { value: 'time_desc', label: 'Longest cook time', shortLabel: 'Longest' },
  { value: 'newest', label: 'Newest saved', shortLabel: 'Newest' },
  { value: 'oldest', label: 'Oldest saved', shortLabel: 'Oldest' },
];

function parseSavedTimestampMs(savedAt?: string): number {
  if (!savedAt) return 0;
  const parsed = Date.parse(savedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}


interface ExpandedRecipeBodyProps {
  variant: 'find' | 'book';
  recipe: RecipeSuggestion;
  activeMode: RecipeDietarySwapMode;
  addedNotice?: string;
  targetServings: number;
  activeVariation: RecipeVariationOption;
  hasVariations: boolean;
  checklistNameSet: Set<string>;
  activeShopListLabel: string;
  recipeListCount: number;
  coveredBasket: string[];
  unitView: MeasurementUnitDefault;
  isCopycat?: boolean;
  onTriggerAppend: (recipeId: string) => void;
  onUpdateServings: (recipe: RecipeSuggestion, nextServings: number) => void;
  onChangeUnitView: (recipeId: string, unit: MeasurementUnitDefault) => void;
  onChangeVariation: (recipeId: string, variation: RecipeVariationOption) => void;
  onChangeSwapMode: (recipeId: string, mode: RecipeDietarySwapMode) => void;
  onAddNeeded: (recipe: RecipeSuggestion, coverBasket: string[]) => void;
  onOpenAddIngredientsPicker: (recipe: RecipeSuggestion, coverBasket: string[]) => void;
  onOpenRecipeShopList: (recipe: RecipeSuggestion, coverBasket: string[]) => void;
  onOpenChecklist: () => void;
  onAddSingleToChecklist: (
    name: string,
    amount: string,
    recipeTitle: string,
    mode: RecipeDietarySwapMode,
    recipeId?: string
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
  activeMode,
  addedNotice,
  targetServings,
  activeVariation,
  hasVariations,
  checklistNameSet,
  activeShopListLabel,
  recipeListCount,
  coveredBasket,
  unitView,
  isCopycat = false,
  onTriggerAppend,
  onUpdateServings,
  onChangeUnitView,
  onChangeVariation,
  onChangeSwapMode,
  onAddNeeded,
  onOpenAddIngredientsPicker,
  onOpenRecipeShopList,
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
      hasMeaningfulRecipeConversion({
        ingredients: recipe.ingredients,
        steps: recipe.steps,
        originalSteps: savedRecipe?.originalSteps,
        originalTemperatureNote: savedRecipe?.originalTemperatureNote,
      }),
    [variant, savedRecipe, recipe.ingredients, recipe.steps]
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

  const missingFromBasketCount = useMemo(() => {
    if (variant !== 'find' || coveredBasket.length === 0) return 0;
    return ingredientRows.filter((row) => !row.inBasket).length;
  }, [variant, coveredBasket.length, ingredientRows]);

  const inBasketCount = useMemo(() => {
    if (variant !== 'find' || coveredBasket.length === 0) return 0;
    return ingredientRows.filter((row) => row.inBasket).length;
  }, [variant, coveredBasket.length, ingredientRows]);

  return (
    <div className="relative z-10 bg-[#FAF7F2] md:rounded-t-2xl md:pt-1.5 md:pb-6 md:shadow-[0_-12px_24px_-16px_rgba(30,36,33,0.2)]">
      <div className="md:grid md:grid-cols-12 md:gap-3.5 md:items-stretch space-y-3 md:space-y-0">
        {/* Unified Ingredients Card (Shopping Bar + Scaling/Swaps Controls + Tight Rows) */}
        <div className="md:col-span-6 lg:col-span-5 flex flex-col space-y-1.5">
          <div className="flex items-center justify-between gap-2 px-0.5 md:sticky md:top-[var(--reader-sticky-top,54px)] md:z-10 md:bg-[#FAF7F2]/95 md:backdrop-blur-xs md:py-1">
            <h4 className="text-xs font-extrabold tracking-tight text-[#1E2421]">
              {variant === 'find'
                ? activeVariation === 'all'
                  ? 'Ingredients & Veg Alternatives'
                  : activeVariation === 'meat'
                    ? 'Ingredients (Meat)'
                    : 'Ingredients (Vegetarian)'
                : 'Ingredients'}
            </h4>
            {ingredientRows.length > 0 && (
              <span className="text-[11px] font-medium text-[#646E68] tabular-nums">
                {ingredientRows.length} {ingredientRows.length === 1 ? 'item' : 'items'}
              </span>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#EAE4D9] overflow-hidden">
            {/* Compact Add All Ingredients & Recipe List Strip */}
            {ingredientRows.length > 0 && (
              <div className="bg-[#FAF7F2]/65 border-b border-[#F1ECE3] px-2.5 sm:px-3 py-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#646E68] truncate">
                    Shopping list:{' '}
                    <strong className="font-bold text-[#146C43]">{activeShopListLabel}</strong>
                  </span>
                  {variant === 'find' && inBasketCount > 0 && missingFromBasketCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onAddNeeded(recipe, coveredBasket)}
                      className="font-bold text-[#146C43] hover:underline shrink-0 tabular-nums"
                    >
                      + Missing only ({missingFromBasketCount})
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      variant === 'book'
                        ? onOpenAddIngredientsPicker(recipe, EMPTY_BASKET)
                        : onAddNeeded(recipe, EMPTY_BASKET)
                    }
                    className="flex-1 min-h-[38px] sm:min-h-[40px] py-1.5 px-3 rounded-xl bg-[#146C43] hover:bg-[#198251] active:scale-[0.99] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <ListChecks className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {variant === 'book' ? 'Add Ingredients to List' : 'Add All Ingredients'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenRecipeShopList(recipe, coveredBasket)}
                    className="min-h-[38px] sm:min-h-[40px] py-1.5 px-2.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap tabular-nums shrink-0"
                  >
                    <ShoppingBasket className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
                    <span>
                      Recipe List{recipeListCount > 0 ? ` (${recipeListCount})` : ''}
                    </span>
                  </button>
                </div>

                {addedNotice && (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#146C43]"
                  >
                    <span>{addedNotice}</span>
                    <button
                      type="button"
                      onClick={onOpenChecklist}
                      className="font-bold underline shrink-0"
                    >
                      Open Shop
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Controls & Hairline Ingredient Rows */}
            <div className="divide-y divide-[#F1ECE3]">
              {variant === 'book' && hasUkConversion && (
                <div className="bg-[#FFF7ED]/70 px-3 py-1.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#9E3E14]">Units</span>
                    <div className="inline-flex rounded-lg bg-white border border-[#C85A28]/20 p-0.5">
                      <button
                        type="button"
                        onClick={() => onChangeUnitView(recipe.id, 'uk')}
                        className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                          !showOriginal
                            ? 'bg-[#146C43] text-white'
                            : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        UK
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeUnitView(recipe.id, 'original')}
                        className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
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
                    <p className="text-[11px] font-medium text-[#646E68]">
                      {savedRecipe.originalTemperatureNote}
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Users className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
                  <div className="text-xs font-bold text-[#1E2421] tabular-nums truncate">
                    Portions: {targetServings}
                    {isScaled && (
                      <span className="ml-1 text-[11px] font-semibold text-[#146C43]">
                        ({(targetServings / baseServings).toFixed(2).replace(/\.?0+$/, '')}×)
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onUpdateServings(recipe, targetServings - 1)}
                    disabled={targetServings <= 1}
                    aria-label="Decrease portions"
                    className="w-8 h-8 rounded-lg bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-40 border border-[#DDD6C9] flex items-center justify-center text-[#1E2421] transition-colors"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateServings(recipe, targetServings + 1)}
                    disabled={targetServings >= 24}
                    aria-label="Increase portions"
                    className="w-8 h-8 rounded-lg bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-40 border border-[#DDD6C9] flex items-center justify-center text-[#1E2421] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateServings(recipe, baseServings * 2)}
                    disabled={baseServings * 2 > 24}
                    className="h-8 px-2 rounded-lg bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-40 border border-[#DDD6C9] text-[11px] font-bold text-[#1E2421] tabular-nums"
                  >
                    2×
                  </button>
                  {isScaled && (
                    <button
                      type="button"
                      onClick={() => onUpdateServings(recipe, baseServings)}
                      aria-label="Reset portions to original"
                      title="Reset to original servings"
                      className="h-8 px-1.5 rounded-lg text-[11px] font-bold text-[#146C43] hover:bg-[#E7F2EC] inline-flex items-center gap-0.5"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              {hasVariations && (
                <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1E2421]">Version</span>
                  <div
                    role="group"
                    aria-label="Choose Meat or Vegetarian version"
                    className="inline-flex rounded-lg bg-[#EFEAE1] p-0.5"
                  >
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'meat', label: 'Meat' },
                        { id: 'veg', label: 'Veg' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={activeVariation === opt.id}
                        onClick={() => onChangeVariation(recipe.id, opt.id)}
                        className={`min-h-[28px] px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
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

              <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1E2421]">Ingredient swaps</span>
                <div className="inline-flex rounded-lg bg-[#EFEAE1] p-0.5 shrink-0">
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
                      className={`min-h-[28px] px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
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

              {variant === 'book' && isCopycat && savedRecipe?.notes && (
                <div className="bg-[#E7F2EC]/65 px-3 py-2 text-xs space-y-0.5">
                  <div className="text-[11px] font-bold text-[#146C43] flex items-center gap-1">
                    <Leaf className="w-3 h-3 shrink-0" />
                    <span>Allergy &amp; dietary safe swaps</span>
                  </div>
                  <p className="text-[#1E2421] text-[11px] leading-snug">{savedRecipe.notes}</p>
                </div>
              )}

              {ingredientRows.length > 0 ? (
                ingredientRows.map(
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
                          <div className="bg-[#FAF7F2] px-3 py-1.5 text-[11px] font-bold text-[#146C43]">
                            {currentSection}
                          </div>
                        )}
                        <div
                          className={`px-3 py-2 space-y-1 ${
                            variant === 'book' && !showOriginal && isMeaningfulIngredientConversion(ing)
                              ? 'bg-[#FFFDF8]'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 leading-snug">
                              <div className="text-xs font-medium text-[#1E2421]">
                                {scaledDisplay.amount ? (
                                  <span className="tabular-nums font-bold text-[#146C43] mr-1.5">
                                    {scaledDisplay.amount}
                                  </span>
                                ) : null}
                                <span>{scaledDisplay.item}</span>
                                {activeVariation === 'all' &&
                                  (ing.variation === 'meat' || ing.variation === 'veg') && (
                                    <span
                                      className={`ml-1.5 text-[10px] font-bold ${
                                        ing.variation === 'meat'
                                          ? 'text-[#9E3E14]'
                                          : 'text-[#146C43]'
                                      }`}
                                    >
                                      · {ing.variation === 'meat' ? 'Meat' : 'Veg'}
                                    </span>
                                  )}
                              </div>

                              {variant === 'find' && (
                                <div className="text-[11px] text-[#646E68]">
                                  {inBasket
                                    ? 'In your basket'
                                    : isVegFriendly
                                      ? 'Vegetarian'
                                      : showSwapBox
                                        ? 'Vegetarian alternative below'
                                        : 'Meat option'}
                                </div>
                              )}

                              {variant === 'book' && !showOriginal && isMeaningfulIngredientConversion(ing) && (
                                <div className="text-[11px] font-medium text-[#B04819]">
                                  {(ing.ukEquivalentNote || '')
                                    .replace(/^UK\s+swap\s+for\s+/i, 'Converted from ')
                                    .replace(/^(?:UK\s+|British\s+)?(?:term|word|name)\s+for\s+/i, 'Converted from ')
                                    .replace(/^UK\s+metric\s+for\s+/i, 'Metric for ')
                                    .replace(/^UK\s+/i, '')
                                    .trim() || 'Converted'}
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
                                  activeMode,
                                  recipe.id
                                )
                              }
                              aria-pressed={alreadyInChecklist}
                              title={
                                alreadyInChecklist
                                  ? `Remove ${resolvedForList.name} from ${activeShopListLabel}`
                                  : `Add ${resolvedForList.name} to ${activeShopListLabel}`
                              }
                              aria-label={
                                alreadyInChecklist
                                  ? `Remove ${resolvedForList.name} from ${activeShopListLabel}`
                                  : `Add ${resolvedForList.name} to ${activeShopListLabel}`
                              }
                              className={`min-h-[30px] px-2 py-0.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-0.5 shrink-0 transition-colors whitespace-nowrap ${
                                alreadyInChecklist
                                  ? 'bg-[#E7F2EC] text-[#146C43] hover:bg-[#D5E9DE]'
                                  : 'text-[#146C43] hover:bg-[#E7F2EC]/80'
                              }`}
                            >
                              {alreadyInChecklist ? (
                                <>
                                  <Check className="w-3 h-3 shrink-0" />
                                  <span>Added</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3 h-3 shrink-0" />
                                  <span>List</span>
                                </>
                              )}
                            </button>
                          </div>

                          {showSwapBox && vegAlternative && (
                            <div className="text-[11px] text-[#146C43] flex items-center gap-1 leading-snug">
                              <Leaf className="w-3 h-3 shrink-0" />
                              <span>
                                <strong className="font-semibold">Veg swap:</strong>{' '}
                                <span className="text-[#2F3733]">{vegAlternative}</span>
                              </span>
                            </div>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  }
                )
              ) : variant === 'book' ? (
                <div className="px-3.5 py-3 text-xs text-[#646E68] flex items-center justify-between gap-2">
                  <span>No ingredients saved yet.</span>
                  <button
                    type="button"
                    onClick={() => onTriggerAppend(recipe.id)}
                    className="font-bold text-[#146C43] hover:underline shrink-0"
                  >
                    Add Ingredients Photo
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Method Column scrolling smoothly alongside Ingredients */}
        <div className="md:col-span-6 lg:col-span-7 flex flex-col space-y-1.5">
          {visibleStepEntries.length > 0 ? (
            <>
              <div className="flex items-center justify-between gap-2 px-0.5 md:sticky md:top-[var(--reader-sticky-top,54px)] md:z-10 md:bg-[#FAF7F2]/95 md:backdrop-blur-xs md:py-1">
                <h4 className="text-xs font-extrabold tracking-tight text-[#1E2421]">
                  {showOriginal ? 'Original Method' : 'Method'}
                </h4>
                <span className="text-[11px] font-medium text-[#646E68] tabular-nums">
                  {visibleStepEntries.length} {visibleStepEntries.length === 1 ? 'step' : 'steps'}
                </span>
              </div>
              <div className="space-y-2.5">
                <ol className="bg-white rounded-2xl border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden">
                {visibleStepEntries.map((entry, idx) => {
                  const detectedDurations = extractStepDurations(entry.stepText);
                  return (
                    <li key={idx} className="px-3 py-2.5 flex items-start gap-2.5 text-xs">
                      <span className="w-5 h-5 rounded-full bg-[#146C43] text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {variant === 'book' &&
                          activeVariation === 'all' &&
                          (entry.variation === 'meat' || entry.variation === 'veg') && (
                            <span
                              className={`block text-[10px] font-bold ${
                                entry.variation === 'meat'
                                  ? 'text-[#9E3E14]'
                                  : 'text-[#146C43]'
                              }`}
                            >
                              {entry.variation === 'meat' ? 'Meat option' : 'Vegetarian option'}
                            </span>
                          )}
                        <p className="text-[#2F3733] leading-snug sm:leading-relaxed">
                          {entry.stepText}
                        </p>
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
                                        className="min-h-[30px] px-2.5 py-0.5 rounded-lg bg-[#C85A28] hover:brightness-110 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors tabular-nums"
                                      >
                                        <Timer className="w-3 h-3 shrink-0" />
                                        <span>Done ({detectedDuration.label}) · Stop</span>
                                      </button>
                                      {onAddMinuteToTimer && (
                                        <button
                                          type="button"
                                          onClick={() => onAddMinuteToTimer(linkedTimer.id)}
                                          className="min-h-[30px] px-2 py-0.5 rounded-lg bg-[#FFF4EE] border border-[#C85A28]/45 text-[#9E3E14] text-[11px] font-bold tabular-nums hover:bg-[#FFE6D8]"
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
                                    className="inline-flex items-center rounded-lg border overflow-hidden border-[#146C43]/35 bg-[#E7F2EC]/70"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => onTogglePauseTimer?.(linkedTimer.id)}
                                      aria-pressed={!isPaused}
                                      className={`min-h-[30px] px-2.5 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 transition-colors tabular-nums ${
                                        isPaused
                                          ? 'bg-[#FAF7F2] text-[#4B544F] hover:bg-[#EFEAE1]'
                                          : 'bg-[#146C43] text-white hover:bg-[#198251]'
                                      }`}
                                    >
                                      <Timer className="w-3 h-3 shrink-0" />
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
                                        className="min-h-[30px] px-2 bg-white hover:bg-[#FFF4EE] text-[#646E68] hover:text-[#B04819] border-l border-[#146C43]/20 flex items-center justify-center transition-colors"
                                      >
                                        <X className="w-3 h-3" />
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
                                  className="min-h-[30px] px-2.5 py-0.5 rounded-lg border bg-[#FAF7F2] hover:bg-[#E7F2EC] border-[#DDD6C9] hover:border-[#146C43]/40 text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1 transition-colors tabular-nums"
                                >
                                  <Timer className="w-3 h-3 shrink-0" />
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
                {variant === 'book' && savedRecipe?.notes && !isCopycat && (
                  <div className="rounded-2xl bg-white border border-[#EAE4D9] px-3 py-2.5 text-xs text-[#646E68]">
                    <span className="font-extrabold text-[#1E2421]">Notes: </span>
                    {savedRecipe.notes}
                  </div>
                )}
              </div>
            </>
          ) : variant === 'book' ? (
            <div className="space-y-3">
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
              {savedRecipe?.notes && !isCopycat && (
                <div className="rounded-2xl bg-white border border-[#EAE4D9] px-3 py-2.5 text-xs text-[#646E68]">
                  <span className="font-extrabold text-[#1E2421]">Notes: </span>
                  {savedRecipe.notes}
                </div>
              )}
            </div>
          ) : null}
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
  restockList = [],
  onUpdateRestockItem,
  onRemoveRestockItem,
  activeFamilyList = null,
  familyItems = [],
  onUpsertFamilyItem,
  onDeleteFamilyItem,
  householdMembers = [],
  householdName = null,
  householdId = null,
  onCreateHouseholdFoodEvent,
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
  const [subTab, setSubTab] = useState<'find' | 'book'>('book');
  const [showImportMenu, setShowImportMenu] = useState(false);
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
  const [recipeListModalTarget, setRecipeListModalTarget] = useState<{
    recipe: RecipeSuggestion;
    coverBasket: string[];
  } | null>(null);
  const [ingredientPickerState, setIngredientPickerState] = useState<{
    recipe: RecipeSuggestion;
    targetServings: number;
    dietaryMode: RecipeDietarySwapMode;
    items: Array<{ id: string; name: string; amount: string; checked: boolean }>;
    selectedMemberId: string;
    eventDate: string;
    isSubmitting: boolean;
    error: string | null;
  } | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(initialSession.recipes.length > 0);
  const [inventoryDrawerOpen, setInventoryDrawerOpen] = useState(false);
  const [inventorySearchQuery, setInventorySearchQuery] = useState('');

  // Find & Recipe Book state
  const [findSortOrder, setFindSortOrder] = useState<FindRecipeSortOrder>('default');
  const [bookFilter, setBookFilter] = useState<'all' | 'favourite' | 'try_later' | 'copycat'>('all');
  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [bookCategoryFilter, setBookCategoryFilter] = useState<RecipeCategory | 'All'>('All');
  const [showBookFilters, setShowBookFilters] = useState(false);
  const [bookViewMode, setBookViewMode] = useState<RecipeBookViewMode>(() => loadRecipeViewMode());
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [bookSortOrder, setBookSortOrder] = useState<RecipeBookSortOrder>(() =>
    loadRecipeSortOrder()
  );
  const [bookPage, setBookPage] = useState(1);
  const [bookActionPanel, setBookActionPanel] = useState<'none' | 'url' | 'ocr'>('none');
  const [importUrlInput, setImportUrlInput] = useState('');
  const [isImportingUrl, setIsImportingUrl] = useState(false);
  const [isImportingOcr, setIsImportingOcr] = useState(false);
  const [isStagingFiles, setIsStagingFiles] = useState(false);
  const [stagedImportFiles, setStagedImportFiles] = useState<StagedImportFile[]>([]);
  const [stagedCustomTitle, setStagedCustomTitle] = useState('');
  const [recipeCameraOpen, setRecipeCameraOpen] = useState(false);
  const [cameraTarget, setCameraTarget] = useState<
    'ocr' | 'append_ocr' | 'reader_photo' | 'editor_photo'
  >('ocr');
  const [readerPhotoPickerOpen, setReaderPhotoPickerOpen] = useState(false);
  const [readerDetailsCollapsed, setReaderDetailsCollapsed] = useState(false);
  const [readerStickyTopPx, setReaderStickyTopPx] = useState(54);
  const [isMassPhotoOpen, setIsMassPhotoOpen] = useState(false);
  const [massPhotoInitialRecipeId, setMassPhotoInitialRecipeId] = useState<string | null>(null);
  const [dietaryAccordionOpen, setDietaryAccordionOpen] = useState(false);
  const [readerAiDietaryResult, setReaderAiDietaryResult] = useState<AiDietaryCheckResult | null>(
    null
  );
  const [isSavingDishPhoto, setIsSavingDishPhoto] = useState(false);
  const [brokenPhotoKeys, setBrokenPhotoKeys] = useState<Record<string, true>>({});
  const [jsonQueue, setJsonQueue] = useState<QueuedJsonRecipe[]>([]);
  const [jsonImportWarnings, setJsonImportWarnings] = useState<string[]>([]);
  const [jsonShelf, setJsonShelf] = useState<RecipeBookStatus>('saved');
  const [isParsingJsonFiles, setIsParsingJsonFiles] = useState(false);
  const [isDragOverImport, setIsDragOverImport] = useState(false);
  const [isAppendingRecipeId, setIsAppendingRecipeId] = useState<string | null>(null);
  const [appendProgressText, setAppendProgressText] = useState<string | null>(null);
  const [appendError, setAppendError] = useState<string | null>(null);
  const [importingFileName, setImportingFileName] = useState<string | null>(null);
  const [ocrScanMode, setOcrScanMode] = useState<'auto' | 'deep' | 'local'>('auto');
  const [ocrImportTab, setOcrImportTab] = useState<'files' | 'paste'>('files');
  const [pastedRecipeText, setPastedRecipeText] = useState('');
  const [pastedRecipeTitle, setPastedRecipeTitle] = useState('');
  const [ocrBatchMode, setOcrBatchMode] = useState<'combine' | 'separate'>('combine');
  const [ocrProgressText, setOcrProgressText] = useState<string | null>(null);
  const [ocrBatchProgress, setOcrBatchProgress] = useState<{
    current: number;
    total: number;
    pageRange: string;
  } | null>(null);
  const [lastOcrAttemptMode, setLastOcrAttemptMode] = useState<'auto' | 'deep' | 'local'>('auto');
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
    photoUrl?: string;
    servings: number;
    variation: RecipeVariationOption;
    unitView: 'uk' | 'original';
  } | null>(null);
  const [shareLinkUrl, setShareLinkUrl] = useState<string | null>(null);
  const [shareCloudId, setShareCloudId] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareIncludePhoto, setShareIncludePhoto] = useState(true);
  const [sharePhotoUpdating, setSharePhotoUpdating] = useState(false);
  const [shareCopiedNotice, setShareCopiedNotice] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const shareRequestIdRef = useRef(0);

  const isMountedRef = useRef(true);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const appendFileInputRef = useRef<HTMLInputElement | null>(null);
  const appendTargetIdRef = useRef<string | null>(null);
  const dishPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const dishPhotoTargetRef = useRef<'reader' | 'editor'>('reader');
  const bookListTopRef = useRef<HTMLDivElement | null>(null);
  const pendingBookPageScrollRef = useRef(false);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const readerMainScrollRef = useRef<HTMLDivElement | null>(null);
  const readerStickyBarRef = useRef<HTMLDivElement | null>(null);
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
    saveRecipeSortOrder(bookSortOrder);
  }, [bookSortOrder]);

  useEffect(() => {
    setBookPage(1);
  }, [bookFilter, bookCategoryFilter, bookSearchQuery, bookViewMode, bookSortOrder]);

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
      setReaderPhotoPickerOpen(false);
      setDietaryAccordionOpen(false);
      setReaderAiDietaryResult(null);
      setAppendError(null);
      setFocusedRecipeTarget({ id, source });
    },
    []
  );

  const closeFocusedRecipe = useCallback((options?: { skipScrollRestore?: boolean }) => {
    if (options?.skipScrollRestore) {
      skipScrollRestoreOnCloseRef.current = true;
    }
    setConfirmRemoveBookId(null);
    setReaderPhotoPickerOpen(false);
    setDietaryAccordionOpen(false);
    setReaderAiDietaryResult(null);
    setAppendError(null);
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
      recipeListModalTarget ||
      ingredientPickerState ||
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
    readerMainScrollRef.current?.scrollTo({ top: 0, left: 0 });
    setReaderDetailsCollapsed(false);
  }, [focusedRecipeTarget?.id, focusedRecipeTarget?.source]);

  useEffect(() => {
    if (!focusedRecipeTarget) return;
    const el = readerStickyBarRef.current;
    if (!el) return;
    const updateHeight = () => {
      const next = Math.max(48, Math.round(el.getBoundingClientRect().height));
      setReaderStickyTopPx(next);
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [focusedRecipeTarget, dietaryAccordionOpen, readerAiDietaryResult]);

  useEffect(() => {
    if (!focusedRecipeTarget) return;
    if (
      readerPhotoPickerOpen ||
      confirmRemoveBookId === focusedRecipeTarget.id ||
      isAppendingRecipeId === focusedRecipeTarget.id ||
      Boolean(appendError)
    ) {
      setReaderDetailsCollapsed(false);
      readerMainScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
  }, [
    focusedRecipeTarget,
    readerPhotoPickerOpen,
    confirmRemoveBookId,
    isAppendingRecipeId,
    appendError,
  ]);

  useEffect(() => {
    if (!recipeListModalTarget && !ingredientPickerState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (ingredientPickerState && !ingredientPickerState.isSubmitting) {
          setIngredientPickerState(null);
        } else if (recipeListModalTarget) {
          setRecipeListModalTarget(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [recipeListModalTarget, ingredientPickerState]);

  useEffect(() => {
    if (
      !focusedRecipeTarget ||
      recipeListModalTarget ||
      ingredientPickerState ||
      isRecipeEditorOpen ||
      shareModalContext ||
      recipeCameraOpen
    ) {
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
    recipeListModalTarget,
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
    setReaderPhotoPickerOpen(false);
  }, [focusedRecipeTarget?.id, focusedRecipeTarget?.source]);

  useBackHandler(subTab === 'find', () => setSubTab('book'), 15);
  useBackHandler(Boolean(focusedRecipeTarget), () => closeFocusedRecipe(), 20);
  useBackHandler(showImportMenu, () => setShowImportMenu(false), 22);
  useBackHandler(showBookFilters, () => setShowBookFilters(false), 22);
  useBackHandler(cookTimersOpen, () => setCookTimersOpen(false), 25);
  useBackHandler(inventoryDrawerOpen, () => setInventoryDrawerOpen(false), 30);
  useBackHandler(bookActionPanel !== 'none', () => setBookActionPanel('none'), 30);
  useBackHandler(
    isRecipeEditorOpen,
    () => {
      setIsRecipeEditorOpen(false);
      setCustomFormError(null);
    },
    35
  );
  useBackHandler(
    Boolean(shareModalContext),
    () => {
      setShareModalContext(null);
      setShareError(null);
      setShareCopiedNotice(null);
    },
    35
  );
  useBackHandler(Boolean(recipeListModalTarget), () => setRecipeListModalTarget(null), 35);
  useBackHandler(
    Boolean(ingredientPickerState && !ingredientPickerState.isSubmitting),
    () => setIngredientPickerState(null),
    35
  );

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
      if (status === 'saved' && existing) {
        onDeleteRecipeFromBook(existing.id);
        return;
      }
      const nextStatus: RecipeBookStatus =
        existing && existing.bookStatus === status ? 'saved' : status;
      const now = new Date().toISOString();
      const saved: SavedRecipe = {
        ...(existing || {}),
        ...suggestion,
        id: existing ? existing.id : suggestion.id,
        bookStatus: nextStatus,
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
      const resolvedStatus: RecipeBookStatus =
        recipe.bookStatus === nextStatus ? 'saved' : nextStatus;
      setConfirmRemoveBookId((prev) => (prev === recipe.id ? null : prev));
      onSaveRecipeToBook({
        ...recipe,
        bookStatus: resolvedStatus,
        updatedAt: new Date().toISOString(),
      });
      if (resolvedStatus === 'saved') {
        showActionToast({
          message:
            recipe.bookStatus === 'favourite'
              ? 'Cleared Favourite flag'
              : 'Cleared Try Later flag',
          tone: 'neutral',
        });
      }
    },
    [onSaveRecipeToBook]
  );

  const handleRateRecipe = useCallback(
    (recipe: SavedRecipe, star: number) => {
      const clamped = Math.min(5, Math.max(1, Math.round(star)));
      const nextRating = recipe.rating === clamped ? undefined : clamped;
      onSaveRecipeToBook({
        ...recipe,
        rating: nextRating,
        updatedAt: new Date().toISOString(),
      });
      showActionToast({
        message: nextRating
          ? `Rated ${nextRating} of 5 star${nextRating === 1 ? '' : 's'}`
          : 'Rating cleared',
        tone: nextRating ? 'success' : 'neutral',
      });
    },
    [onSaveRecipeToBook]
  );

  const handleToggleRecipeMemberTag = useCallback(
    (recipe: SavedRecipe, member: HouseholdMemberProfile) => {
      const existing = Array.isArray(recipe.taggedMembers) ? recipe.taggedMembers : [];
      const isTagged = existing.some((t) => t.memberId === member.memberId);
      const nextTagged: HouseholdMemberTag[] = isTagged
        ? existing.filter((t) => t.memberId !== member.memberId)
        : [...existing, { memberId: member.memberId, name: member.name }];
      onSaveRecipeToBook({
        ...recipe,
        taggedMembers: nextTagged.length > 0 ? nextTagged : undefined,
        updatedAt: new Date().toISOString(),
      });
      showActionToast({
        message: isTagged ? `Removed ${member.name} tag` : `Tagged for ${member.name}`,
        tone: isTagged ? 'neutral' : 'success',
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
      setBookFilter('all');
      openFocusedRecipe(data.recipe.id, 'book');
      setBookNotice(
        data.recipe.hasNonUkOrigin
          ? `Saved "${data.recipe.title}" to Recipe Book with metric measurements & ingredient conversions applied.`
          : `Saved "${data.recipe.title}" to Recipe Book.`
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

  const markPhotoBroken = useCallback((recipeId: string, url: string) => {
    const key = `${recipeId}:${url}`;
    setBrokenPhotoKeys((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);

  const getDisplayPhotoUrl = useCallback(
    (recipeId: string, rawUrl?: string): string | undefined => {
      const safe = sanitizeRecipePhotoUrl(rawUrl);
      if (!safe) return undefined;
      return brokenPhotoKeys[`${recipeId}:${safe}`] ? undefined : safe;
    },
    [brokenPhotoKeys]
  );

  const handleAssignReaderPhoto = useCallback(
    (
      recipe: SavedRecipe,
      nextPhotoUrl: string | undefined,
      meta?: { matchedSourceUrl?: string; sourceLabel?: string }
    ) => {
      const prevPhotoUrl = sanitizeRecipePhotoUrl(recipe.photoUrl);
      const nextSafe = sanitizeRecipePhotoUrl(nextPhotoUrl);
      const existingSourceUrl = String(recipe.sourceUrl || '').trim();
      const rawMatchedSource = String(meta?.matchedSourceUrl || '').trim();
      let linkedSourceUrl: string | undefined;
      if (nextSafe && !existingSourceUrl && rawMatchedSource && rawMatchedSource.length <= 500) {
        try {
          const parsed = new URL(rawMatchedSource);
          if (parsed.protocol === 'https:') {
            linkedSourceUrl = parsed.toString().slice(0, 500);
          }
        } catch {
          // Ignore malformed optional link
        }
      }

      const updated: SavedRecipe = {
        ...recipe,
        photoUrl: nextSafe,
        ...(linkedSourceUrl ? { sourceUrl: linkedSourceUrl } : {}),
        updatedAt: new Date().toISOString(),
      };
      onSaveRecipeToBook(updated);
      setReaderPhotoPickerOpen(false);

      if (nextSafe) {
        setBrokenPhotoKeys((prev) => {
          const key = `${recipe.id}:${nextSafe}`;
          if (!prev[key]) return prev;
          const copy = { ...prev };
          delete copy[key];
          return copy;
        });
        showActionToast({
          message: linkedSourceUrl
            ? `Photo saved · linked ${meta?.sourceLabel || 'recipe site'}`
            : 'Dish photo updated',
          tone: 'success',
        });
      } else if (prevPhotoUrl) {
        showActionToast({
          message: 'Dish photo removed',
          tone: 'neutral',
          undoLabel: 'Undo',
          onUndo: () => {
            onSaveRecipeToBook({
              ...updated,
              photoUrl: prevPhotoUrl,
              updatedAt: new Date().toISOString(),
            });
          },
        });
      }
    },
    [onSaveRecipeToBook]
  );

  const triggerDishPhotoPicker = (target: 'reader' | 'editor') => {
    dishPhotoTargetRef.current = target;
    dishPhotoInputRef.current?.click();
  };

  const openDishCamera = (target: 'reader_photo' | 'editor_photo') => {
    setCameraTarget(target);
    setRecipeCameraOpen(true);
  };

  const handleDishPhotoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isSavingDishPhoto) return;

    const target = dishPhotoTargetRef.current;
    setIsSavingDishPhoto(true);
    try {
      const compressedDataUrl = await prepareRecipeDishPhoto(file);
      if (!isMountedRef.current) return;
      if (target === 'editor') {
        setCustomDraft((prev) => ({ ...prev, photoUrl: compressedDataUrl }));
        showActionToast({ message: 'Dish photo attached', tone: 'success' });
      } else if (focusedRecipeTarget?.source === 'book') {
        const saved = savedRecipeById.get(focusedRecipeTarget.id);
        if (saved) {
          handleAssignReaderPhoto(saved, compressedDataUrl);
        }
      }
    } catch (err) {
      if (isMountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not prepare that dish photo. Try a different image.';
        if (target === 'editor') {
          setCustomFormError(msg);
        } else {
          showActionToast({ message: msg, tone: 'error' });
        }
      }
    } finally {
      if (isMountedRef.current) {
        setIsSavingDishPhoto(false);
      }
    }
  };

  const handleQueueJsonRecipes = (
    recipes: SavedRecipe[],
    warnings: string[]
  ) => {
    const existingTitleKeys = new Set(
      recipeBook.map((r) => normalizeRecipeTitleKey(r.title)).filter(Boolean)
    );
    const seenBatchKeys = new Set(
      jsonQueue.map((q) => normalizeRecipeTitleKey(q.recipe.title)).filter(Boolean)
    );

    const newItems: QueuedJsonRecipe[] = [];
    for (const recipe of recipes) {
      const key = normalizeRecipeTitleKey(recipe.title);
      const dupInBook = key.length > 0 && existingTitleKeys.has(key);
      const dupInBatch = !dupInBook && key.length > 0 && seenBatchKeys.has(key);
      if (key) seenBatchKeys.add(key);

      newItems.push({
        queueId: `jsonq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        recipe,
        isDuplicate: dupInBook || dupInBatch,
        duplicateReason: dupInBook ? 'book' : dupInBatch ? 'batch' : undefined,
        hasPhoto: Boolean(sanitizeRecipePhotoUrl(recipe.photoUrl)),
      });
    }

    setJsonQueue((prev) => [...prev, ...newItems]);
    setJsonImportWarnings((prev) => [...prev, ...warnings].slice(0, 8));
  };

  const handleParseJsonFiles = async (files: File[]) => {
    if (files.length === 0 || isParsingJsonFiles) return;
    setBookImportError(null);
    setBookNotice(null);
    setIsParsingJsonFiles(true);

    try {
      const parsedRecipes: SavedRecipe[] = [];
      const collectedWarnings: string[] = [];
      const errors: string[] = [];

      for (const file of files) {
        const result = await parseCinnaNoneRecipeFile(file);
        if (!isMountedRef.current) return;
        if (!result.ok) {
          errors.push(result.error || `Could not parse "${file.name}".`);
        } else {
          parsedRecipes.push(...result.recipes);
          collectedWarnings.push(...result.warnings);
        }
      }

      if (parsedRecipes.length > 0) {
        handleQueueJsonRecipes(parsedRecipes, collectedWarnings);
      }
      if (errors.length > 0) {
        setBookImportError(errors.join(' '));
      }
    } catch (err) {
      if (isMountedRef.current) {
        setBookImportError(
          err instanceof Error
            ? err.message
            : 'Could not read that JSON recipe file. Please check the file and try again.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsParsingJsonFiles(false);
      }
    }
  };

  const handleImportJsonQueue = () => {
    if (jsonQueue.length === 0) return;

    const toImport = jsonQueue.filter((item) => !item.isDuplicate);
    const skippedCount = jsonQueue.length - toImport.length;

    if (toImport.length === 0) {
      setJsonQueue([]);
      setJsonImportWarnings([]);
      setBookActionPanel('none');
      const msg =
        skippedCount === 1
          ? 'Skipped 1 duplicate recipe already in your Recipe Book.'
          : `Skipped all ${skippedCount} duplicate recipes already in your Recipe Book.`;
      setBookNotice(msg);
      showActionToast({ message: msg, tone: 'neutral' });
      return;
    }

    let lastSavedRecipe: SavedRecipe | null = null;
    for (const entry of toImport) {
      const finalStatus: RecipeBookStatus =
        jsonShelf === 'saved' ? entry.recipe.bookStatus || 'saved' : jsonShelf;
      const finalRecipe: SavedRecipe = {
        ...entry.recipe,
        bookStatus: finalStatus,
        updatedAt: new Date().toISOString(),
      };
      onSaveRecipeToBook(finalRecipe);
      lastSavedRecipe = finalRecipe;
    }

    const parts: string[] = [
      `Imported ${toImport.length} ${toImport.length === 1 ? 'recipe' : 'recipes'}`,
    ];
    if (skippedCount > 0) {
      parts.push(`skipped ${skippedCount} ${skippedCount === 1 ? 'duplicate' : 'duplicates'}`);
    }
    const summaryText = `${parts.join(' · ')}.`;

    setJsonQueue([]);
    setJsonImportWarnings([]);
    setOcrImportTab('files');
    setBookActionPanel('none');
    setBookNotice(summaryText);
    showActionToast({ message: summaryText, tone: 'success' });

    if (toImport.length === 1 && lastSavedRecipe) {
      setBookFilter(
        lastSavedRecipe.bookStatus === 'favourite'
          ? 'favourite'
          : lastSavedRecipe.bookStatus === 'try_later'
            ? 'try_later'
            : 'all'
      );
      openFocusedRecipe(lastSavedRecipe.id, 'book');
    } else {
      setBookFilter('all');
    }
  };

  const handleExportRecipeBackup = () => {
    if (recipeBook.length === 0) {
      showActionToast({ message: 'No saved recipes to back up yet.', tone: 'neutral' });
      return;
    }
    try {
      const { fileName, count } = downloadCinnaNoneBackup(recipeBook, APP_VERSION);
      const msg = `Backed up ${count} ${count === 1 ? 'recipe' : 'recipes'} to ${fileName}.`;
      setBookNotice(msg);
      showActionToast({ message: msg, tone: 'success' });
    } catch {
      const errMsg = 'Could not create recipe backup file on this device.';
      setBookImportError(errMsg);
      showActionToast({ message: errMsg, tone: 'warning' });
    }
  };

  const handleImportFilesList = async (selectedFiles: File[]) => {
    if (
      selectedFiles.length === 0 ||
      isStagingFiles ||
      isImportingOcr ||
      isParsingJsonFiles
    ) {
      return;
    }

    const jsonFiles = selectedFiles.filter(isCinnaNoneJsonFile);
    const regularFiles = selectedFiles.filter((f) => !isCinnaNoneJsonFile(f));

    if (jsonFiles.length > 0) {
      if (regularFiles.length === 0) {
        setStagedImportFiles([]);
        setStagedCustomTitle('');
      }
      await handleParseJsonFiles(jsonFiles);
      if (regularFiles.length === 0) return;
    }

    const remainingSlots = Math.max(0, MAX_RECIPE_IMPORT_PAGES - stagedImportFiles.length);
    if (remainingSlots === 0) {
      setBookImportError(
        `You can combine up to ${MAX_RECIPE_IMPORT_PAGES} photos or files at a time.`
      );
      return;
    }

    const filesToProcess = regularFiles.slice(0, remainingSlots);
    setBookImportError(null);
    setBookNotice(null);
    setIsStagingFiles(true);

    try {
      const preparedItems: StagedImportFile[] = [];
      for (const file of filesToProcess) {
        // Yield briefly between files so mobile browsers never freeze when staging 10–15 photos
        await new Promise((r) => setTimeout(r, 0));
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

      setStagedImportFiles((prev) =>
        [...prev, ...preparedItems].slice(0, MAX_RECIPE_IMPORT_PAGES)
      );
      if (regularFiles.length > remainingSlots) {
        setBookImportError(
          `Added the first ${MAX_RECIPE_IMPORT_PAGES} files (maximum per combined import).`
        );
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

  const handleStageOcrFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    await handleImportFilesList(selectedFiles);
  };

  const handleParsePastedRecipeText = async () => {
    const trimmed = pastedRecipeText.trim();
    if (trimmed.length < 10) {
      setBookImportError('Paste the recipe text or CinnaNone JSON first.');
      return;
    }
    setBookImportError(null);
    setBookNotice(null);

    if (looksLikeJsonText(trimmed)) {
      const result = await parseCinnaNoneRecipeFile(trimmed);
      if (!result.ok) {
        setBookImportError(result.error || 'Invalid recipe JSON.');
        return;
      }
      setPastedRecipeText('');
      setPastedRecipeTitle('');
      setOcrImportTab('files');
      handleQueueJsonRecipes(result.recipes, result.warnings);
      return;
    }

    const recipe = parseRecipeTextLocal(trimmed, {
      customTitle: pastedRecipeTitle.trim() || undefined,
      source: 'custom',
    });
    if (recipe.ingredients.length === 0 && recipe.steps.length === 0) {
      setBookImportError('Could not detect any ingredients or method steps in that text.');
      return;
    }
    onSaveRecipeToBook(recipe);
    setPastedRecipeText('');
    setPastedRecipeTitle('');
    setOcrImportTab('files');
    setBookActionPanel('none');
    setBookFilter('all');
    openFocusedRecipe(recipe.id, 'book');
    setBookNotice(
      `Imported "${recipe.title}" from pasted text (${recipe.ingredients.length} ingredients, ${recipe.steps.length} steps, no AI used).`
    );
    showActionToast({
      message: `Imported "${recipe.title}"`,
      tone: 'success',
    });
  };

  const handleExtractStagedFiles = async (overrideMode?: 'auto' | 'deep' | 'local') => {
    if (stagedImportFiles.length === 0 || isImportingOcr || isStagingFiles) return;

    const effectiveMode: 'auto' | 'deep' | 'local' = overrideMode ?? ocrScanMode;
    if (overrideMode) {
      setOcrScanMode(overrideMode);
    }
    setLastOcrAttemptMode(effectiveMode);

    const runSeparate = stagedImportFiles.length > 1 && ocrBatchMode === 'separate';
    const perRequestTimeoutMs = 68_000;

    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    let timedOut = false;
    let timeoutId: number | null = null;
    const progressTimers: number[] = [];

    const clearProgressTimers = () => {
      while (progressTimers.length > 0) {
        const id = progressTimers.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
    };

    const scheduleStepHints = (prefix: string) => {
      clearProgressTimers();
      if (effectiveMode === 'local') {
        setOcrProgressText(`${prefix}Preparing on-device OCR...`);
      } else if (effectiveMode === 'deep') {
        setOcrProgressText(`${prefix}Pass 1: Transcribing text & columns...`);
        progressTimers.push(
          window.setTimeout(() => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setOcrProgressText(`${prefix}Pass 2: Verifying ingredients & steps...`);
            }
          }, 9_500)
        );
        progressTimers.push(
          window.setTimeout(() => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setOcrProgressText(`${prefix}Checking units & allergy-safe swaps...`);
            }
          }, 22_000)
        );
      } else {
        setOcrProgressText(`${prefix}Reading recipe layout & text...`);
        progressTimers.push(
          window.setTimeout(() => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setOcrProgressText(`${prefix}Converting units & checking swaps...`);
            }
          }, 6_500)
        );
        progressTimers.push(
          window.setTimeout(() => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setOcrProgressText(`${prefix}Running deeper text pass...`);
            }
          }, 18_000)
        );
      }
    };

    const armTimeout = () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timedOut = false;
      timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, perRequestTimeoutMs);
    };

    setBookImportError(null);
    setBookNotice(null);
    setOcrBatchProgress(null);
    setIsImportingOcr(true);

    try {
      if (effectiveMode === 'local') {
        setOcrProgressText('Starting on-device OCR (no AI)...');
        const ocrOutputs = await recognizeFilesWithTesseract(stagedImportFiles, {
          signal: controller.signal,
          onProgress: (txt) => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setOcrProgressText(txt);
            }
          },
        });
        if (!isMountedRef.current || controller.signal.aborted) return;

        if (runSeparate) {
          const savedRecipes: SavedRecipe[] = [];
          const failedIds = new Set<string>();
          for (const out of ocrOutputs) {
            const parsed = parseRecipeTextLocal(out.text, { source: 'ocr' });
            if (parsed.ingredients.length === 0 && parsed.steps.length === 0) {
              failedIds.add(out.file.id);
              continue;
            }
            onSaveRecipeToBook(parsed);
            savedRecipes.push(parsed);
          }
          if (savedRecipes.length > 0 && failedIds.size === 0) {
            setStagedImportFiles([]);
            setStagedCustomTitle('');
            setBookActionPanel('none');
            setBookFilter('all');
            openFocusedRecipe(savedRecipes[savedRecipes.length - 1].id, 'book');
            setBookNotice(
              `Saved ${savedRecipes.length} separate recipes using on-device OCR (no AI).`
            );
            showActionToast({
              message: `Imported ${savedRecipes.length} recipes (no AI)`,
              tone: 'success',
            });
          } else if (savedRecipes.length > 0) {
            setStagedImportFiles((prev) => prev.filter((f) => failedIds.has(f.id)));
            setBookFilter('all');
            setBookNotice(
              `Saved ${savedRecipes.length} recipe${savedRecipes.length === 1 ? '' : 's'} using on-device OCR.`
            );
            setBookImportError(
              `${failedIds.size} file${failedIds.size === 1 ? '' : 's'} had no readable recipe text. Try Paste Text (Google Lens) or AI scan.`
            );
          } else {
            throw new Error(
              'On-device OCR could not find readable recipe text. Try Paste Text (Google Lens) for stylized or pastel cards.'
            );
          }
          return;
        }

        const combinedText = ocrOutputs
          .map((o) => o.text.trim())
          .filter(Boolean)
          .join('\n\n');
        const recipe = parseRecipeTextLocal(combinedText, {
          customTitle: stagedCustomTitle.trim() || undefined,
          source: 'ocr',
        });
        if (recipe.ingredients.length === 0 && recipe.steps.length === 0) {
          throw new Error(
            'On-device OCR could not read enough recipe text from those pages. Try Paste Text (Google Lens) or crop closer.'
          );
        }
        onSaveRecipeToBook(recipe);
        setStagedImportFiles([]);
        setStagedCustomTitle('');
        setBookActionPanel('none');
        setBookFilter('all');
        openFocusedRecipe(recipe.id, 'book');
        setBookNotice(
          `Imported "${recipe.title}" using on-device OCR (${recipe.ingredients.length} ingredients, ${recipe.steps.length} steps, no AI). You can tidy any text with Edit.`
        );
        showActionToast({
          message: `Imported "${recipe.title}" (no AI)`,
          tone: 'success',
        });
        return;
      }

      if (runSeparate) {
        const queue = [...stagedImportFiles];
        const savedRecipes: SavedRecipe[] = [];
        const failedIds = new Set<string>();
        let lastErrorMessage = '';

        for (let idx = 0; idx < queue.length; idx++) {
          const item = queue[idx];
          if (controller.signal.aborted) break;
          setImportingFileName(`${idx + 1} of ${queue.length}: ${item.fileName}`);
          setOcrBatchProgress({
            current: idx + 1,
            total: queue.length,
            pageRange: item.fileName,
          });
          scheduleStepHints(`Card ${idx + 1}/${queue.length} · `);
          armTimeout();

          const payloadBody = JSON.stringify({
            files: [
              {
                imageBase64: item.imageBase64,
                textContent: item.textContent,
                mimeType: item.mimeType,
                fileName: item.fileName,
              },
            ],
            triggers: triggerPayload,
            mode: effectiveMode,
          });
          if (payloadBody.length > 24_000_000) {
            failedIds.add(item.id);
            lastErrorMessage = `"${item.fileName}" is too large to process.`;
            continue;
          }

          try {
            const { res, data } = await fetchApiJson<{
              recipe?: SavedRecipe;
              scanMode?: 'direct' | 'deep';
              error?: string;
            }>('/api/recipes/import-ocr', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: payloadBody,
              signal: controller.signal,
              fallbackError: `Could not extract "${item.fileName}".`,
            });
            if (!res.ok || !data.recipe) {
              failedIds.add(item.id);
              lastErrorMessage = data.error || `Could not extract "${item.fileName}".`;
              continue;
            }
            if (!isMountedRef.current || controller.signal.aborted) return;
            onSaveRecipeToBook(data.recipe);
            savedRecipes.push(data.recipe);
          } catch (itemErr) {
            if (itemErr instanceof DOMException && itemErr.name === 'AbortError' && !timedOut) {
              return;
            }
            failedIds.add(item.id);
            lastErrorMessage = timedOut
              ? `"${item.fileName}" timed out. Try AI Deep Scan or retry it on its own.`
              : itemErr instanceof Error
                ? itemErr.message
                : `Could not extract "${item.fileName}".`;
          }
        }

        if (!isMountedRef.current) return;

        if (savedRecipes.length > 0 && failedIds.size === 0) {
          setStagedImportFiles([]);
          setStagedCustomTitle('');
          setBookActionPanel('none');
          setBookFilter('all');
          openFocusedRecipe(savedRecipes[savedRecipes.length - 1].id, 'book');
          const names = savedRecipes.map((r) => `"${r.title}"`).join(', ');
          setBookNotice(
            `Saved ${savedRecipes.length} separate recipes to Recipe Book: ${names}.`
          );
        } else if (savedRecipes.length > 0) {
          setStagedImportFiles((prev) => prev.filter((f) => failedIds.has(f.id)));
          setBookFilter('all');
          setBookNotice(
            `Saved ${savedRecipes.length} recipe${savedRecipes.length === 1 ? '' : 's'} to Recipe Book.`
          );
          setBookImportError(
            `${failedIds.size} file${failedIds.size === 1 ? '' : 's'} could not be read: ${lastErrorMessage}`
          );
        } else {
          throw new Error(
            lastErrorMessage || 'Could not extract recipes from those files.'
          );
        }
        return;
      }

      // Combine mode: automatically batch into chunks of OCR_COMBINE_BATCH_SIZE (3 pages)
      // so 4–15 page imports stay fast, small in memory, and never lock up or time out.
      const totalPages = stagedImportFiles.length;
      const chunks: StagedImportFile[][] = [];
      for (let i = 0; i < totalPages; i += OCR_COMBINE_BATCH_SIZE) {
        chunks.push(stagedImportFiles.slice(i, i + OCR_COMBINE_BATCH_SIZE));
      }

      let accumulatedRecipe: SavedRecipe | null = null;
      let usedDeepInAnyBatch = false;
      let processedPagesCount = 0;

      for (let batchIdx = 0; batchIdx < chunks.length; batchIdx++) {
        if (controller.signal.aborted) return;
        const batch = chunks[batchIdx];
        const startPage = batchIdx * OCR_COMBINE_BATCH_SIZE + 1;
        const endPage = startPage + batch.length - 1;
        const rangeLabel =
          batch.length === 1 ? `Page ${startPage}` : `Pages ${startPage}–${endPage}`;

        setImportingFileName(
          chunks.length === 1
            ? batch.length === 1
              ? batch[0].fileName
              : `${totalPages} staged pages`
            : `Batch ${batchIdx + 1} of ${chunks.length} (${rangeLabel} of ${totalPages})`
        );
        if (chunks.length > 1) {
          setOcrBatchProgress({
            current: batchIdx + 1,
            total: chunks.length,
            pageRange: `${rangeLabel} of ${totalPages}`,
          });
        }
        scheduleStepHints(
          chunks.length > 1 ? `Batch ${batchIdx + 1}/${chunks.length} · ` : ''
        );
        armTimeout();

        const existingForMerge: Omit<SavedRecipe, 'photoUrl'> | undefined = accumulatedRecipe
          ? stripPhotoForOcrMerge(accumulatedRecipe)
          : undefined;
        const payloadBody: string = JSON.stringify({
          files: batch.map((f) => ({
            imageBase64: f.imageBase64,
            textContent: f.textContent,
            mimeType: f.mimeType,
            fileName: f.fileName,
          })),
          existingRecipe: existingForMerge,
          customTitle: stagedCustomTitle.trim() || undefined,
          triggers: triggerPayload,
          mode: effectiveMode,
        });

        if (payloadBody.length > 22_000_000) {
          throw new Error(
            `${rangeLabel} is too large to send at once. Try retaking at lower resolution or splitting fewer PDFs.`
          );
        }

        try {
          const ocrResult: {
            res: Response;
            data: {
              recipe?: SavedRecipe;
              scanMode?: 'direct' | 'deep';
              error?: string;
            };
          } = await fetchApiJson<{
            recipe?: SavedRecipe;
            scanMode?: 'direct' | 'deep';
            error?: string;
          }>('/api/recipes/import-ocr', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payloadBody,
            signal: controller.signal,
            fallbackError: `Could not extract ${rangeLabel.toLowerCase()}.`,
          });
          const { res, data } = ocrResult;

          if (!res.ok || !data.recipe) {
            throw new Error(data.error || `Could not extract ${rangeLabel.toLowerCase()}.`);
          }
          if (!isMountedRef.current || controller.signal.aborted) return;

          if (data.scanMode === 'deep') usedDeepInAnyBatch = true;
          accumulatedRecipe = accumulatedRecipe
            ? {
                ...data.recipe,
                id: accumulatedRecipe.id,
                bookStatus: accumulatedRecipe.bookStatus,
                savedAt: accumulatedRecipe.savedAt,
                updatedAt: new Date().toISOString(),
              }
            : data.recipe;
          processedPagesCount = endPage;
        } catch (batchErr) {
          if (batchErr instanceof DOMException && batchErr.name === 'AbortError' && !timedOut) {
            // User explicitly cancelled — if we already merged earlier batches, save partial progress!
            if (accumulatedRecipe && isMountedRef.current) {
              onSaveRecipeToBook(accumulatedRecipe);
              setStagedImportFiles((prev) => prev.slice(processedPagesCount));
              setBookNotice(
                `Cancelled after ${processedPagesCount} of ${totalPages} pages — saved "${accumulatedRecipe.title}" so far.`
              );
            }
            return;
          }
          if (accumulatedRecipe && isMountedRef.current) {
            onSaveRecipeToBook(accumulatedRecipe);
            setStagedImportFiles((prev) => prev.slice(processedPagesCount));
            const reason = timedOut
              ? `${rangeLabel} timed out.`
              : batchErr instanceof Error
                ? batchErr.message
                : `Could not read ${rangeLabel}.`;
            setBookNotice(
              `Saved "${accumulatedRecipe.title}" with pages 1–${processedPagesCount}.`
            );
            setBookImportError(
              `${reason} Remaining ${totalPages - processedPagesCount} page${
                totalPages - processedPagesCount === 1 ? '' : 's'
              } kept staged — open the saved recipe and use Append Page to merge them.`
            );
            return;
          }
          throw batchErr;
        }
      }

      if (!accumulatedRecipe || !isMountedRef.current || controller.signal.aborted) return;

      onSaveRecipeToBook(accumulatedRecipe);
      setStagedImportFiles([]);
      setStagedCustomTitle('');
      setBookActionPanel('none');
      setBookFilter('all');
      openFocusedRecipe(accumulatedRecipe.id, 'book');
      const partialNote =
        accumulatedRecipe.steps.length === 0
          ? ' Use "Add Page" on the recipe card to append method screenshots later.'
          : accumulatedRecipe.ingredients.length === 0
            ? ' Use "Add Page" on the recipe card to append ingredients later.'
            : '';
      const deepNote = usedDeepInAnyBatch ? ' (via AI Deep Scan)' : '';
      setBookNotice(
        (accumulatedRecipe.hasNonUkOrigin
          ? `Imported "${accumulatedRecipe.title}" (${totalPages} ${totalPages === 1 ? 'page' : 'pages'}) with converted metric measurements${deepNote}.`
          : `Imported "${accumulatedRecipe.title}" (${totalPages} ${totalPages === 1 ? 'page' : 'pages'}) to Recipe Book${deepNote}.`) +
          partialNote
      );
      showActionToast({
        message: `Imported "${accumulatedRecipe.title}"`,
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) return;
      if (isMountedRef.current) {
        setBookImportError(
          timedOut
            ? 'Recipe extraction timed out. Tap Try Again or switch on AI Deep Scan for styled recipe cards.'
            : err instanceof Error
              ? err.message
              : 'Could not read a recipe from those files.'
        );
      }
    } finally {
      clearProgressTimers();
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsImportingOcr(false);
        setImportingFileName(null);
        setOcrProgressText(null);
        setOcrBatchProgress(null);
      }
    }
  };

  const triggerAppendToRecipe = (recipeId: string) => {
    if (isAppendingRecipeId || isImportingOcr) return;
    setAppendError(null);
    appendTargetIdRef.current = recipeId;
    appendFileInputRef.current?.click();
  };

  const triggerAppendCameraToRecipe = (recipeId: string) => {
    if (isAppendingRecipeId || isImportingOcr) return;
    setAppendError(null);
    appendTargetIdRef.current = recipeId;
    setCameraTarget('append_ocr');
    setRecipeCameraOpen(true);
  };

  const appendPreparedPagesToRecipe = async (
    targetId: string,
    preparedFiles: Array<{
      fileName: string;
      mimeType: string;
      imageBase64?: string;
      textContent?: string;
    }>
  ) => {
    const existingRecipe = savedRecipeById.get(targetId);
    if (!existingRecipe || preparedFiles.length === 0) return;

    const limitedFiles = preparedFiles.slice(0, MAX_RECIPE_IMPORT_PAGES);
    const chunks: typeof limitedFiles[] = [];
    for (let i = 0; i < limitedFiles.length; i += OCR_COMBINE_BATCH_SIZE) {
      chunks.push(limitedFiles.slice(i, i + OCR_COMBINE_BATCH_SIZE));
    }

    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    let timedOut = false;
    let timeoutId: number | null = null;

    const armTimeout = () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timedOut = false;
      timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 68_000);
    };

    setBookImportError(null);
    setAppendError(null);
    setBookNotice(null);
    setIsAppendingRecipeId(targetId);

    let currentMerged: SavedRecipe = existingRecipe;
    let mergedPagesCount = 0;

    try {
      for (let b = 0; b < chunks.length; b++) {
        if (controller.signal.aborted) return;
        const batch = chunks[b];
        const startPage = b * OCR_COMBINE_BATCH_SIZE + 1;
        const endPage = startPage + batch.length - 1;
        setAppendProgressText(
          chunks.length === 1
            ? `Merging ${limitedFiles.length} ${limitedFiles.length === 1 ? 'page' : 'pages'}...`
            : `Merging batch ${b + 1}/${chunks.length} (pages ${startPage}–${endPage} of ${limitedFiles.length})...`
        );
        armTimeout();

        // Strip photoUrl from existingRecipe so large base64 dish photos never bloat or break OCR merge requests
        const payloadBody = JSON.stringify({
          files: batch,
          existingRecipe: stripPhotoForOcrMerge(currentMerged),
          triggers: triggerPayload,
        });
        if (payloadBody.length > 22_000_000) {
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

        currentMerged = {
          ...data.recipe,
          id: existingRecipe.id,
          bookStatus: existingRecipe.bookStatus,
          rating: existingRecipe.rating,
          category: existingRecipe.category || data.recipe.category,
          sourceUrl: existingRecipe.sourceUrl || data.recipe.sourceUrl,
          photoUrl: sanitizeRecipePhotoUrl(existingRecipe.photoUrl || data.recipe.photoUrl),
          notes: existingRecipe.notes || data.recipe.notes,
          savedAt: existingRecipe.savedAt,
          updatedAt: new Date().toISOString(),
        };
        mergedPagesCount = endPage;
        onSaveRecipeToBook(currentMerged);
      }

      if (!isMountedRef.current) return;

      openFocusedRecipe(currentMerged.id, 'book');
      if (isRecipeEditorOpen && customDraft.id === currentMerged.id) {
        openCustomComposer(currentMerged);
      }

      const msg = `Merged ${mergedPagesCount} new ${
        mergedPagesCount === 1 ? 'page' : 'pages'
      } into "${currentMerged.title}".`;
      setBookNotice(msg);
      showActionToast({ message: msg, tone: 'success' });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) {
        if (mergedPagesCount > 0 && isMountedRef.current) {
          showActionToast({
            message: `Stopped after merging ${mergedPagesCount} of ${limitedFiles.length} pages`,
            tone: 'neutral',
          });
        }
        return;
      }
      if (isMountedRef.current) {
        const errMsg = timedOut
          ? 'Merging new pages timed out. Please try a clearer or smaller photo.'
          : err instanceof Error
            ? err.message
            : 'Could not merge those files into the recipe.';
        const fullErr =
          mergedPagesCount > 0
            ? `Merged first ${mergedPagesCount} page${mergedPagesCount === 1 ? '' : 's'}, then hit an error: ${errMsg}`
            : errMsg;
        setAppendError(fullErr);
        setBookImportError(fullErr);
        showActionToast({ message: 'Could not append page — check details', tone: 'error' });
      }
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsAppendingRecipeId(null);
        setAppendProgressText(null);
      }
    }
  };

  const handleAppendFilesToRecipe = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []).slice(0, MAX_RECIPE_IMPORT_PAGES);
    e.target.value = '';
    const targetId = appendTargetIdRef.current;
    appendTargetIdRef.current = null;
    if (!targetId || selectedFiles.length === 0) return;

    setAppendError(null);
    setIsAppendingRecipeId(targetId);
    setAppendProgressText(`Preparing ${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'}...`);

    try {
      const preparedFiles = [];
      for (const file of selectedFiles) {
        await new Promise((r) => setTimeout(r, 0));
        const payload = await prepareRecipeUploadPayload(file);
        if (!isMountedRef.current) return;
        preparedFiles.push(payload);
      }
      await appendPreparedPagesToRecipe(targetId, preparedFiles);
    } catch (err) {
      if (isMountedRef.current) {
        const msg =
          err instanceof Error ? err.message : 'Could not read the selected file(s).';
        setAppendError(msg);
        setBookImportError(msg);
        setIsAppendingRecipeId(null);
        setAppendProgressText(null);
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
        rating: recipeToEdit.rating,
        taggedMembers: Array.isArray(recipeToEdit.taggedMembers)
          ? recipeToEdit.taggedMembers
          : [],
        source: recipeToEdit.source,
        sourceUrl: recipeToEdit.sourceUrl,
        photoUrl: sanitizeRecipePhotoUrl(recipeToEdit.photoUrl),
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
      rating:
        typeof customDraft.rating === 'number' &&
        customDraft.rating >= 1 &&
        customDraft.rating <= 5
          ? Math.round(customDraft.rating)
          : undefined,
      taggedMembers:
        customDraft.taggedMembers && customDraft.taggedMembers.length > 0
          ? customDraft.taggedMembers
          : undefined,
      source: customDraft.source,
      sourceUrl: customDraft.sourceUrl,
      photoUrl: sanitizeRecipePhotoUrl(customDraft.photoUrl),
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

  const resolveShareablePhotoUrl = useCallback(
    (recipe: RecipeSuggestion | SavedRecipe): string | undefined => {
      const direct = sanitizeRecipePhotoUrl((recipe as Partial<SavedRecipe>).photoUrl);
      if (direct) return direct;
      const savedMatch = recipeBook.find((r) => r.id === recipe.id);
      return sanitizeRecipePhotoUrl(savedMatch?.photoUrl);
    },
    [recipeBook]
  );

  const buildOfflineShareUrl = (
    recipe: RecipeSuggestion | SavedRecipe,
    photoUrl: string | undefined,
    includePhoto: boolean
  ) =>
    `${window.location.origin}/?recipe=${encodeSharedRecipeUrlParam(
      { ...recipe, photoUrl },
      { includePhoto }
    )}`;

  const handleOpenShareModal = async (recipe: RecipeSuggestion | SavedRecipe) => {
    const reqId = ++shareRequestIdRef.current;
    const servings = getTargetServings(recipe);
    const hasVariations = recipeHasVariations(recipe);
    const variation: RecipeVariationOption = hasVariations
      ? variationViewByRecipeId[recipe.id] || 'all'
      : 'all';
    const unitView: 'uk' | 'original' = unitViewByRecipeId[recipe.id] || defaultMeasurementUnit;
    const photoUrl = resolveShareablePhotoUrl(recipe);
    const recipeWithPhoto = photoUrl ? { ...recipe, photoUrl } : recipe;
    const hasPhoto = Boolean(photoUrl);
    const isInlinePhoto = Boolean(photoUrl && /^data:image\//i.test(photoUrl));
    const encodedFallbackUrl = buildOfflineShareUrl(recipe, photoUrl, hasPhoto);

    setShareModalContext({ recipe: recipeWithPhoto, photoUrl, servings, variation, unitView });
    setShareIncludePhoto(signedInUid ? hasPhoto : hasPhoto && !isInlinePhoto);
    setSharePhotoUpdating(false);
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
        recipeWithPhoto,
        sharedIdsByRecipeId[recipe.id],
        { includePhoto: hasPhoto }
      );
      if (!isMountedRef.current || shareRequestIdRef.current !== reqId) return;
      saveSharedRecipeId(recipe.id, shareId);
      setSharedIdsByRecipeId((prev) => ({ ...prev, [recipe.id]: shareId }));
      setShareCloudId(shareId);
      setShareLinkUrl(`${window.location.origin}/?share=${encodeURIComponent(shareId)}`);
    } catch {
      if (!isMountedRef.current || shareRequestIdRef.current !== reqId) return;
      setShareCloudId(null);
      setShareIncludePhoto(hasPhoto && !isInlinePhoto);
      setShareLinkUrl(encodedFallbackUrl);
      setShareError('Cloud link unavailable right now — using offline share link instead.');
    } finally {
      if (isMountedRef.current && shareRequestIdRef.current === reqId) {
        setShareBusy(false);
      }
    }
  };

  const handleToggleSharePhoto = async (nextValue: boolean) => {
    if (!shareModalContext || shareBusy || sharePhotoUpdating) return;
    const photoUrl = shareModalContext.photoUrl;
    if (!photoUrl) return;
    const isInlinePhoto = /^data:image\//i.test(photoUrl);

    if (signedInUid && shareCloudId) {
      const reqId = ++shareRequestIdRef.current;
      const previousValue = shareIncludePhoto;
      setShareIncludePhoto(nextValue);
      setSharePhotoUpdating(true);
      setShareError(null);
      setShareCopiedNotice(null);
      try {
        await publishSharedRecipeToCloud(
          signedInUid,
          { ...shareModalContext.recipe, photoUrl },
          shareCloudId,
          { includePhoto: nextValue }
        );
        if (!isMountedRef.current || shareRequestIdRef.current !== reqId) return;
        setShareCopiedNotice(
          nextValue ? 'Photo added to shared link.' : 'Photo removed from shared link.'
        );
      } catch {
        if (!isMountedRef.current || shareRequestIdRef.current !== reqId) return;
        setShareIncludePhoto(previousValue);
        setShareError('Could not update the photo setting on this shared link right now.');
      } finally {
        if (isMountedRef.current && shareRequestIdRef.current === reqId) {
          setSharePhotoUpdating(false);
        }
      }
      return;
    }

    if (isInlinePhoto) return;
    setShareIncludePhoto(nextValue);
    setShareLinkUrl(buildOfflineShareUrl(shareModalContext.recipe, photoUrl, nextValue));
    setShareError(null);
    setShareCopiedNotice(
      nextValue ? 'Photo included in share link.' : 'Photo removed from share link.'
    );
  };

  const handleStopSharingRecipe = async () => {
    if (!shareModalContext || !shareCloudId) return;
    const reqId = ++shareRequestIdRef.current;
    const recipeId = shareModalContext.recipe.id;
    const photoUrl = shareModalContext.photoUrl;
    const isInlinePhoto = Boolean(photoUrl && /^data:image\//i.test(photoUrl));
    setShareBusy(true);
    setShareError(null);
    try {
      await deleteSharedRecipeFromCloud(shareCloudId);
      removeSharedRecipeId(recipeId);
      if (!isMountedRef.current || shareRequestIdRef.current !== reqId) return;
      setSharedIdsByRecipeId((prev) => {
        const next = { ...prev };
        delete next[recipeId];
        return next;
      });
      setShareCloudId(null);
      const nextOfflineInclude = shareIncludePhoto && !isInlinePhoto;
      setShareIncludePhoto(nextOfflineInclude);
      setShareLinkUrl(
        buildOfflineShareUrl(shareModalContext.recipe, photoUrl, nextOfflineInclude)
      );
      setShareCopiedNotice('Cloud share link removed.');
    } catch {
      if (isMountedRef.current && shareRequestIdRef.current === reqId) {
        setShareError('Could not remove cloud share link right now.');
      }
    } finally {
      if (isMountedRef.current && shareRequestIdRef.current === reqId) {
        setShareBusy(false);
      }
    }
  };

  const isFamilyShopTarget = Boolean(activeFamilyList && signedInUid);
  const activeShopListLabel = useMemo(() => {
    if (isFamilyShopTarget && activeFamilyList) {
      return activeFamilyList.role === 'owner'
        ? activeFamilyList.title
        : `${activeFamilyList.title} (My List)`;
    }
    return 'Personal Shopping List';
  }, [isFamilyShopTarget, activeFamilyList]);

  const checklistNameSet = useMemo(() => {
    if (isFamilyShopTarget) {
      return new Set(
        familyItems.filter((fi) => !fi.checked).map((fi) => normalizeKey(fi.name))
      );
    }
    const set = new Set<string>();
    for (const c of checklist) {
      if (!c.checked) set.add(normalizeKey(c.name));
    }
    for (const r of restockList) {
      if (!r.bought) set.add(normalizeKey(r.name));
    }
    return set;
  }, [isFamilyShopTarget, familyItems, checklist, restockList]);

  const getRecipeShopEntries = useCallback(
    (recipe: RecipeSuggestion): RecipeShopPopupItem[] => {
      const recipeTitleKey = normalizeKey(recipe.title);
      const ingredientKeys = new Set<string>();
      for (const ing of recipe.ingredients) {
        const baseKey = normalizeKey(ing.item);
        if (baseKey) ingredientKeys.add(baseKey);
        const vegText = resolveIngredientTextForVariation(ing.item, 'veg', ing);
        if (vegText) ingredientKeys.add(normalizeKey(vegText));
        const meatText = resolveIngredientTextForVariation(ing.item, 'meat', ing);
        if (meatText) ingredientKeys.add(normalizeKey(meatText));
      }

      if (isFamilyShopTarget) {
        return familyItems
          .filter((fi) => {
            const rt = normalizeKey(fi.recipeTitle || '');
            if (rt && rt === recipeTitleKey) return true;
            if (!rt && ingredientKeys.has(normalizeKey(fi.name))) return true;
            return false;
          })
          .map((fi) => ({
            kind: 'family' as const,
            id: fi.itemId,
            name: fi.name,
            amount: fi.amount || '',
            quantityCount: Math.max(1, fi.quantityCount || 1),
            checked: Boolean(fi.checked),
            recipeTitle: fi.recipeTitle || '',
            addedByName: fi.addedByName,
            canDelete: Boolean(
              signedInUid && (fi.ownerUid === signedInUid || fi.addedByUid === signedInUid)
            ),
            rawFamily: fi,
          }));
      }

      const matchedRestock = restockList.filter((r) =>
        ingredientKeys.has(normalizeKey(r.name))
      );
      const restockActiveKeys = new Set(
        restockList.filter((r) => !r.bought).map((r) => normalizeKey(r.name))
      );
      const restockBoughtKeys = new Set(
        restockList.filter((r) => r.bought).map((r) => normalizeKey(r.name))
      );

      const matchedChecklist = checklist
        .filter((ci) => {
          const key = normalizeKey(ci.name);
          if (!ci.checked && restockActiveKeys.has(key)) return false;
          if (ci.checked && restockBoughtKeys.has(key)) return false;
          const rt = normalizeKey(ci.recipeTitle || '');
          if (rt && rt === recipeTitleKey) return true;
          if (!rt && ingredientKeys.has(key)) return true;
          return false;
        })
        .map((ci) => ({
          kind: 'checklist' as const,
          id: ci.id,
          name: ci.name,
          amount: ci.amount || '',
          quantityCount: Math.max(1, ci.quantityCount || 1),
          checked: Boolean(ci.checked),
          recipeTitle: ci.recipeTitle || '',
          canDelete: true,
          rawChecklist: ci,
        }));

      const mappedRestock = matchedRestock.map((r) => ({
        kind: 'restock' as const,
        id: r.id,
        name: r.name,
        amount: r.packSize || '',
        quantityCount: Math.max(1, r.quantityCount || 1),
        checked: Boolean(r.bought),
        recipeTitle: '',
        canDelete: true,
        rawRestock: r,
      }));

      return [...matchedChecklist, ...mappedRestock].sort((a, b) => {
        if (a.checked !== b.checked) return a.checked ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
    },
    [isFamilyShopTarget, familyItems, checklist, restockList, signedInUid]
  );

  const recipeUiStateRef = useRef({
    recipeSwapMode,
    variationViewByRecipeId,
    scaledServingsById,
    selectedIngredients,
    unitViewByRecipeId,
    defaultMeasurementUnit,
    sharedIdsByRecipeId,
    isFamilyShopTarget,
    activeFamilyList,
    activeShopListLabel,
    familyItems,
    checklist,
    restockList,
    signedInUid,
    savedRecipeById,
  });
  recipeUiStateRef.current = {
    recipeSwapMode,
    variationViewByRecipeId,
    scaledServingsById,
    selectedIngredients,
    unitViewByRecipeId,
    defaultMeasurementUnit,
    sharedIdsByRecipeId,
    isFamilyShopTarget,
    activeFamilyList,
    activeShopListLabel,
    familyItems,
    checklist,
    restockList,
    signedInUid,
    savedRecipeById,
  };

  const addSingleToChecklist = useCallback(
    (
      name: string,
      amount: string,
      recipeTitle: string,
      dietaryMode: RecipeDietarySwapMode,
      recipeId?: string
    ) => {
      const cleanName = name.trim();
      if (!cleanName) return;
      const key = normalizeKey(cleanName);
      const snap = recipeUiStateRef.current;
      const savedRecipeMatch = recipeId ? snap.savedRecipeById.get(recipeId) : undefined;
      const singleTag =
        savedRecipeMatch?.taggedMembers && savedRecipeMatch.taggedMembers.length === 1
          ? savedRecipeMatch.taggedMembers[0]
          : undefined;

      if (snap.isFamilyShopTarget && snap.activeFamilyList && snap.signedInUid) {
        const existingActive = snap.familyItems.find(
          (fi) => !fi.checked && normalizeKey(fi.name) === key
        );
        if (existingActive) {
          const canDelete =
            existingActive.ownerUid === snap.signedInUid ||
            existingActive.addedByUid === snap.signedInUid;
          if (!canDelete) {
            if (recipeId) {
              setAddedNoticeByRecipe((prev) => ({
                ...prev,
                [recipeId]: `Added by ${existingActive.addedByName || 'another member'} — open Shop to cross off.`,
              }));
            }
            return;
          }
          void onDeleteFamilyItem?.(snap.activeFamilyList.listId, existingActive.itemId);
          return;
        }

        const nowIso = new Date().toISOString();
        void onUpsertFamilyItem?.(snap.activeFamilyList.listId, {
          listId: snap.activeFamilyList.listId,
          itemId: `fam_${snap.signedInUid.slice(0, 8)}_chk_${Date.now()}_${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          ownerUid: snap.activeFamilyList.ownerUid,
          addedByUid: snap.signedInUid,
          addedByName: snap.activeFamilyList.displayName,
          addedByColor: snap.activeFamilyList.colorKey,
          name: cleanName,
          amount: amount.trim(),
          quantityCount: 1,
          note: '',
          recipeTitle,
          forMemberId: singleTag?.memberId,
          forMemberName: singleTag?.name,
          checked: false,
          checkedByName: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        return;
      }

      const activeChecklistMatch = snap.checklist.some(
        (c) => !c.checked && normalizeKey(c.name) === key
      );
      const activeRestockMatches = snap.restockList.filter(
        (r) => !r.bought && normalizeKey(r.name) === key
      );

      if (activeChecklistMatch || activeRestockMatches.length > 0) {
        if (activeChecklistMatch) {
          onChangeChecklist((prev) =>
            prev.filter((c) => !(!c.checked && normalizeKey(c.name) === key))
          );
        }
        for (const r of activeRestockMatches) {
          onRemoveRestockItem?.(r.id);
        }
        return;
      }

      onChangeChecklist((prev) => {
        const existingIdx = prev.findIndex((c) => normalizeKey(c.name) === key);
        if (existingIdx >= 0) {
          return prev.map((c, idx) =>
            idx === existingIdx
              ? {
                  ...c,
                  checked: false,
                  amount: amount || c.amount,
                  recipeTitle: recipeTitle || c.recipeTitle,
                  dietaryMode,
                  forMemberId: singleTag?.memberId ?? c.forMemberId,
                  forMemberName: singleTag?.name ?? c.forMemberName,
                }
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
            forMemberId: singleTag?.memberId,
            forMemberName: singleTag?.name,
            checked: false,
            addedAt: new Date().toISOString(),
          },
          ...prev,
        ];
      });
    },
    [onChangeChecklist, onDeleteFamilyItem, onRemoveRestockItem, onUpsertFamilyItem]
  );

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
    setRecipeListModalTarget(null);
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

  const handleOpenRecipeShopList = useCallback(
    (recipe: RecipeSuggestion, coverBasket: string[]) => {
      setRecipeListModalTarget({ recipe, coverBasket });
    },
    []
  );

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

      const savedRecipeMatch = snap.savedRecipeById.get(recipe.id);
      const taggedList =
        savedRecipeMatch?.taggedMembers ?? (recipe as Partial<SavedRecipe>).taggedMembers;
      const singleTag = taggedList && taggedList.length === 1 ? taggedList[0] : undefined;
      const matchedMemberProfile = singleTag
        ? householdMembers.find((m) => m.memberId === singleTag.memberId)
        : undefined;
      const singleTagColor = matchedMemberProfile
        ? getFamilyMemberColorStyle(matchedMemberProfile.colour || matchedMemberProfile.colorKey)
            .swatchHex
        : undefined;

      if (snap.isFamilyShopTarget && snap.activeFamilyList && snap.signedInUid) {
        const existingActiveKeys = new Set(
          snap.familyItems.filter((fi) => !fi.checked).map((fi) => normalizeKey(fi.name))
        );
        let addedCount = 0;
        const baseNow = Date.now();

        for (const item of neededItems) {
          const key = normalizeKey(item.name);
          if (!key || existingActiveKeys.has(key)) continue;
          existingActiveKeys.add(key);
          addedCount += 1;
          const nowIso = new Date().toISOString();
          void onUpsertFamilyItem?.(snap.activeFamilyList.listId, {
            listId: snap.activeFamilyList.listId,
            itemId: `fam_${snap.signedInUid.slice(0, 8)}_chk_${baseNow}_${addedCount}_${Math.random()
              .toString(36)
              .slice(2, 6)}`,
            ownerUid: snap.activeFamilyList.ownerUid,
            addedByUid: snap.signedInUid,
            addedByName: snap.activeFamilyList.displayName,
            addedByColor: snap.activeFamilyList.colorKey,
            name: item.name,
            amount: item.amount,
            quantityCount: 1,
            note: '',
            recipeTitle: recipe.title,
            forMemberId: singleTag?.memberId,
            forMemberName: singleTag?.name,
            assignedMemberId: singleTag?.memberId,
            assignedMemberName: singleTag?.name,
            memberColour: singleTagColor,
            checked: false,
            checkedByName: '',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }

        setAddedNoticeByRecipe((prev) => ({
          ...prev,
          [recipe.id]:
            addedCount > 0
              ? `Added ${addedCount} ${addedCount === 1 ? 'item' : 'items'} (for ${targetServings} ${
                  targetServings === 1 ? 'serving' : 'servings'
                }) to ${snap.activeShopListLabel}.`
              : effectiveBasket.length === 0
                ? `All ingredients are already on ${snap.activeShopListLabel}.`
                : `All needed items are already on ${snap.activeShopListLabel}.`,
        }));
        return;
      }

      const activeRestockKeys = new Set(
        snap.restockList.filter((r) => !r.bought).map((r) => normalizeKey(r.name))
      );
      const existingActiveChecklistKeys = new Set(
        snap.checklist.filter((c) => !c.checked).map((c) => normalizeKey(c.name))
      );
      let addedCount = 0;
      const additions: RecipeChecklistItem[] = [];
      const seenNewKeys = new Set<string>();

      for (const item of neededItems) {
        const key = normalizeKey(item.name);
        if (
          !key ||
          seenNewKeys.has(key) ||
          existingActiveChecklistKeys.has(key) ||
          activeRestockKeys.has(key)
        ) {
          continue;
        }
        seenNewKeys.add(key);
        addedCount += 1;
        additions.push({
          id: `chk_${Date.now()}_${addedCount}_${Math.random().toString(36).slice(2, 6)}`,
          name: item.name,
          amount: item.amount,
          recipeTitle: recipe.title,
          dietaryMode: mode,
          forMemberId: singleTag?.memberId,
          forMemberName: singleTag?.name,
          memberColour: singleTagColor,
          checked: false,
          addedAt: new Date().toISOString(),
        });
      }

      if (additions.length > 0) {
        onChangeChecklist((prev) => {
          const withoutDuplicateChecked = prev.filter(
            (c) => !seenNewKeys.has(normalizeKey(c.name))
          );
          return [...additions, ...withoutDuplicateChecked];
        });
      }

      setAddedNoticeByRecipe((prev) => ({
        ...prev,
        [recipe.id]:
          addedCount > 0
            ? `Added ${addedCount} ${addedCount === 1 ? 'item' : 'items'} (for ${targetServings} ${
                targetServings === 1 ? 'serving' : 'servings'
              }) to ${snap.activeShopListLabel}.`
            : effectiveBasket.length === 0
              ? `All ingredients are already on ${snap.activeShopListLabel}.`
              : `All needed items are already on ${snap.activeShopListLabel}.`,
      }));
    },
    [onChangeChecklist, onUpsertFamilyItem, householdMembers]
  );

  const handleOpenAddIngredientsPicker = useCallback(
    (recipe: RecipeSuggestion, _coverBasket?: string[]) => {
      const snap = recipeUiStateRef.current;
      const mode = snap.recipeSwapMode[recipe.id] || 'standard';
      const activeVariation = snap.variationViewByRecipeId[recipe.id] || 'all';
      const baseServings = Math.max(1, recipe.servings || 2);
      const customServings = snap.scaledServingsById[recipe.id];
      const targetServings =
        typeof customServings === 'number' && customServings >= 1 ? customServings : baseServings;

      const resolvedIngredients = filterIngredientsByVariation(
        recipe.ingredients,
        activeVariation
      ).map((ing, idx) => {
        const resolvedItemName = resolveIngredientTextForVariation(ing.item, activeVariation, ing);
        const scaled = formatScaledIngredient(
          ing.amount,
          resolvedItemName,
          baseServings,
          targetServings
        );
        const resolved = resolveIngredientForMode(
          { ...ing, item: scaled.item },
          mode,
          scaled.amount
        );
        return {
          id: `ing_${idx}_${normalizeKey(resolved.name).slice(0, 24)}`,
          name: resolved.name,
          amount: resolved.amount,
          checked: true,
        };
      });

      const savedRecipeMatch = snap.savedRecipeById.get(recipe.id);
      const taggedList =
        savedRecipeMatch?.taggedMembers ?? (recipe as Partial<SavedRecipe>).taggedMembers;
      const initialMemberId =
        taggedList && taggedList.length === 1 && householdMembers.some((m) => m.memberId === taggedList[0].memberId)
          ? taggedList[0].memberId
          : '';

      setIngredientPickerState({
        recipe,
        targetServings,
        dietaryMode: mode,
        items: resolvedIngredients,
        selectedMemberId: initialMemberId,
        eventDate: '',
        isSubmitting: false,
        error: null,
      });
    },
    [householdMembers]
  );

  const handleConfirmIngredientPicker = async () => {
    if (!ingredientPickerState || ingredientPickerState.isSubmitting) return;
    const pickedItems = ingredientPickerState.items.filter(
      (item) => item.checked && item.name.trim().length > 0
    );
    if (pickedItems.length === 0) {
      setIngredientPickerState((prev) =>
        prev ? { ...prev, error: 'Tick at least one ingredient to add.' } : null
      );
      return;
    }

    const { recipe, targetServings, dietaryMode, selectedMemberId, eventDate } =
      ingredientPickerState;
    const selectedMember =
      householdMembers.find((m) => m.memberId === selectedMemberId) || null;
    const resolvedMemberColour = selectedMember
      ? getFamilyMemberColorStyle(selectedMember.colour || selectedMember.colorKey).swatchHex
      : undefined;

    setIngredientPickerState((prev) =>
      prev ? { ...prev, isSubmitting: true, error: null } : null
    );

    const snap = recipeUiStateRef.current;

    try {
      let addedCount = 0;

      if (snap.isFamilyShopTarget && snap.activeFamilyList && snap.signedInUid) {
        const existingActiveKeys = new Set(
          snap.familyItems
            .filter((fi) => !fi.checked)
            .map(
              (fi) =>
                `${normalizeKey(fi.name)}::${fi.assignedMemberId || fi.forMemberId || ''}`
            )
        );
        const baseNow = Date.now();
        const writes: Promise<void>[] = [];

        for (const item of pickedItems) {
          const itemKey = `${normalizeKey(item.name)}::${selectedMember?.memberId || ''}`;
          if (!normalizeKey(item.name) || existingActiveKeys.has(itemKey)) continue;
          existingActiveKeys.add(itemKey);
          addedCount += 1;
          const nowIso = new Date().toISOString();
          const upsertPromise = onUpsertFamilyItem?.(snap.activeFamilyList.listId, {
            listId: snap.activeFamilyList.listId,
            itemId: `fam_${snap.signedInUid.slice(0, 8)}_chk_${baseNow}_${addedCount}_${Math.random()
              .toString(36)
              .slice(2, 6)}`,
            ownerUid: snap.activeFamilyList.ownerUid,
            addedByUid: snap.signedInUid,
            addedByName: snap.activeFamilyList.displayName,
            addedByColor: snap.activeFamilyList.colorKey,
            name: item.name,
            amount: item.amount,
            quantityCount: 1,
            note: '',
            recipeTitle: recipe.title,
            forMemberId: selectedMember?.memberId,
            forMemberName: selectedMember?.name,
            assignedMemberId: selectedMember?.memberId,
            assignedMemberName: selectedMember?.name,
            memberColour: resolvedMemberColour,
            checked: false,
            checkedByName: '',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          if (upsertPromise) writes.push(upsertPromise);
        }
        await Promise.all(writes);
      } else {
        const activeRestockKeys = new Set(
          snap.restockList
            .filter((r) => !r.bought)
            .map((r) => `${normalizeKey(r.name)}::${r.forMemberId || ''}`)
        );
        const existingActiveChecklistKeys = new Set(
          snap.checklist
            .filter((c) => !c.checked)
            .map((c) => `${normalizeKey(c.name)}::${c.forMemberId || ''}`)
        );
        const additions: RecipeChecklistItem[] = [];
        const seenNewKeys = new Set<string>();

        for (const item of pickedItems) {
          const nameKey = normalizeKey(item.name);
          const scopedKey = `${nameKey}::${selectedMember?.memberId || ''}`;
          if (
            !nameKey ||
            seenNewKeys.has(scopedKey) ||
            existingActiveChecklistKeys.has(scopedKey) ||
            activeRestockKeys.has(scopedKey)
          ) {
            continue;
          }
          seenNewKeys.add(scopedKey);
          addedCount += 1;
          additions.push({
            id: `chk_${Date.now()}_${addedCount}_${Math.random().toString(36).slice(2, 6)}`,
            name: item.name,
            amount: item.amount,
            recipeTitle: recipe.title,
            dietaryMode,
            forMemberId: selectedMember?.memberId,
            forMemberName: selectedMember?.name,
            memberColour: resolvedMemberColour,
            checked: false,
            addedAt: new Date().toISOString(),
          });
        }

        if (additions.length > 0) {
          onChangeChecklist((prev) => {
            const withoutDuplicateChecked = prev.filter(
              (c) =>
                !seenNewKeys.has(`${normalizeKey(c.name)}::${c.forMemberId || ''}`)
            );
            return [...additions, ...withoutDuplicateChecked];
          });
        }
      }

      let createdEvent = false;
      if (eventDate && householdId && snap.signedInUid && onCreateHouseholdFoodEvent) {
        await onCreateHouseholdFoodEvent({
          title: selectedMember ? `${recipe.title} (${selectedMember.name})` : recipe.title,
          date: eventDate,
          assignedMemberId: selectedMember?.memberId,
          assignedMemberName: selectedMember?.name,
          memberColour: resolvedMemberColour,
          recipeId: recipe.id,
          recipeTitle: recipe.title,
          notes: `${pickedItems.length} ${
            pickedItems.length === 1 ? 'ingredient' : 'ingredients'
          } (${targetServings} ${targetServings === 1 ? 'serving' : 'servings'})`,
        });
        createdEvent = true;
      }

      if (!isMountedRef.current) return;

      const forPersonSuffix = selectedMember ? ` for ${selectedMember.name}` : '';
      const eventSuffix = createdEvent ? ` · Added meal event (${eventDate})` : '';
      const noticeMsg =
        addedCount > 0
          ? `Added ${addedCount} ${addedCount === 1 ? 'ingredient' : 'ingredients'}${forPersonSuffix} to ${snap.activeShopListLabel}${eventSuffix}.`
          : createdEvent
            ? `Those ingredients were already on ${snap.activeShopListLabel} · Added meal event (${eventDate}).`
            : `Selected ingredients are already on ${snap.activeShopListLabel}.`;

      setAddedNoticeByRecipe((prev) => ({
        ...prev,
        [recipe.id]: noticeMsg,
      }));
      showActionToast({
        message: noticeMsg,
        tone: 'success',
      });
      setIngredientPickerState(null);
    } catch (err) {
      if (!isMountedRef.current) return;
      setIngredientPickerState((prev) =>
        prev
          ? {
              ...prev,
              isSubmitting: false,
              error:
                err instanceof Error
                  ? err.message
                  : 'Could not add ingredients to the shopping list.',
            }
          : null
      );
    }
  };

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

  const sortedFindRecipes = useMemo(() => {
    if (findSortOrder === 'default') return recipes;
    const indexed = recipes.map((item, index) => ({
      item,
      index,
      savedEntry: savedRecipeById.get(item.id) || savedByTitleKey.get(normalizeKey(item.title)),
    }));
    indexed.sort((a, b) => {
      if (findSortOrder === 'title_asc') {
        return (
          a.item.title.trim().localeCompare(b.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) || a.index - b.index
        );
      }
      if (findSortOrder === 'title_desc') {
        return (
          b.item.title.trim().localeCompare(a.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) || a.index - b.index
        );
      }
      if (findSortOrder === 'time_asc') {
        const totalA = a.item.prepTimeMinutes + a.item.cookTimeMinutes;
        const totalB = b.item.prepTimeMinutes + b.item.cookTimeMinutes;
        return (
          totalA - totalB ||
          a.item.title.trim().localeCompare(b.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) ||
          a.index - b.index
        );
      }
      if (findSortOrder === 'time_desc') {
        const totalA = a.item.prepTimeMinutes + a.item.cookTimeMinutes;
        const totalB = b.item.prepTimeMinutes + b.item.cookTimeMinutes;
        return (
          totalB - totalA ||
          a.item.title.trim().localeCompare(b.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) ||
          a.index - b.index
        );
      }
      const savedMsA = parseSavedTimestampMs(a.savedEntry?.savedAt);
      const savedMsB = parseSavedTimestampMs(b.savedEntry?.savedAt);
      if (findSortOrder === 'newest') {
        if (savedMsA > 0 && savedMsB > 0) return savedMsB - savedMsA || a.index - b.index;
        if (savedMsA > 0) return -1;
        if (savedMsB > 0) return 1;
        return a.index - b.index;
      }
      if (findSortOrder === 'oldest') {
        if (savedMsA > 0 && savedMsB > 0) return savedMsA - savedMsB || a.index - b.index;
        if (savedMsA > 0) return -1;
        if (savedMsB > 0) return 1;
        return a.index - b.index;
      }
      return a.index - b.index;
    });
    return indexed.map((entry) => entry.item);
  }, [recipes, findSortOrder, savedRecipeById, savedByTitleKey]);

  const filteredBookRecipes = useMemo(() => {
    const q = bookSearchQuery.trim().toLowerCase();
    const filteredWithIndex = recipeBook
      .map((item, index) => ({ item, index }))
      .filter(({ item: r }) => {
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
            ...(r.taggedMembers || []).map((t) => t.name),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    filteredWithIndex.sort((a, b) => {
      if (bookSortOrder === 'oldest') {
        return (
          parseSavedTimestampMs(a.item.savedAt) - parseSavedTimestampMs(b.item.savedAt) ||
          b.index - a.index
        );
      }
      if (bookSortOrder === 'highest_rated') {
        const ratingA = typeof a.item.rating === 'number' ? a.item.rating : 0;
        const ratingB = typeof b.item.rating === 'number' ? b.item.rating : 0;
        return (
          ratingB - ratingA ||
          parseSavedTimestampMs(b.item.savedAt) - parseSavedTimestampMs(a.item.savedAt) ||
          a.index - b.index
        );
      }
      if (bookSortOrder === 'title_asc') {
        return (
          a.item.title.trim().localeCompare(b.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) || a.index - b.index
        );
      }
      if (bookSortOrder === 'title_desc') {
        return (
          b.item.title.trim().localeCompare(a.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) || a.index - b.index
        );
      }
      if (bookSortOrder === 'time_asc') {
        const totalA = a.item.prepTimeMinutes + a.item.cookTimeMinutes;
        const totalB = b.item.prepTimeMinutes + b.item.cookTimeMinutes;
        return (
          totalA - totalB ||
          a.item.title.trim().localeCompare(b.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) ||
          a.index - b.index
        );
      }
      if (bookSortOrder === 'time_desc') {
        const totalA = a.item.prepTimeMinutes + a.item.cookTimeMinutes;
        const totalB = b.item.prepTimeMinutes + b.item.cookTimeMinutes;
        return (
          totalB - totalA ||
          a.item.title.trim().localeCompare(b.item.title.trim(), undefined, {
            sensitivity: 'base',
          }) ||
          a.index - b.index
        );
      }
      return (
        parseSavedTimestampMs(b.item.savedAt) - parseSavedTimestampMs(a.item.savedAt) ||
        a.index - b.index
      );
    });

    return filteredWithIndex.map((entry) => entry.item);
  }, [
    recipeBook,
    bookFilter,
    bookCategoryFilter,
    bookSearchQuery,
    bookCategoryById,
    bookSortOrder,
  ]);

  const missingPhotoRecipeCount = useMemo(
    () => recipeBook.filter((r) => !sanitizeRecipePhotoUrl(r.photoUrl)).length,
    [recipeBook]
  );

  const groupedBookCategories = useMemo(() => {
    const groups = new Map<RecipeCategory, SavedRecipe[]>();
    for (const recipe of filteredBookRecipes) {
      const cat = bookCategoryById.get(recipe.id) || classifyRecipeCategory(recipe);
      const list = groups.get(cat);
      if (list) list.push(recipe);
      else groups.set(cat, [recipe]);
    }
    const ordered: Array<{ category: RecipeCategory; recipes: SavedRecipe[] }> = [];
    for (const cat of RECIPE_CATEGORIES) {
      const list = groups.get(cat);
      if (list && list.length > 0) {
        ordered.push({ category: cat, recipes: list });
        groups.delete(cat);
      }
    }
    for (const [cat, list] of groups.entries()) {
      if (list.length > 0) ordered.push({ category: cat, recipes: list });
    }
    return ordered;
  }, [filteredBookRecipes, bookCategoryById]);

  const bookPageSize = bookViewMode === 'tiles' ? 16 : 14;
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
      ? hasMeaningfulRecipeConversion(savedRecipe)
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

    const recipeShopCount = getRecipeShopEntries(focusedRecipe).length;
    const dietaryIngredientsList = filterIngredientsByVariation(
      focusedRecipe.ingredients,
      activeVariation
    ).map((i) =>
      [i.amount, resolveIngredientTextForVariation(i.item, activeVariation, i)]
        .filter(Boolean)
        .join(' ')
    );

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
      recipeShopCount,
      dietaryIngredientsList,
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
    getRecipeShopEntries,
  ]);

  const recipeListPopupEntries = useMemo(
    () => (recipeListModalTarget ? getRecipeShopEntries(recipeListModalTarget.recipe) : []),
    [recipeListModalTarget, getRecipeShopEntries]
  );

  const handleTogglePopupShopItem = (entry: RecipeShopPopupItem) => {
    if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
      const nextChecked = !entry.rawFamily.checked;
      void onUpsertFamilyItem?.(activeFamilyList.listId, {
        ...entry.rawFamily,
        checked: nextChecked,
        checkedByName: nextChecked ? activeFamilyList.displayName : '',
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    if (entry.kind === 'restock' && entry.rawRestock) {
      onUpdateRestockItem?.(entry.rawRestock.id, { bought: !entry.rawRestock.bought });
      return;
    }
    if (entry.kind === 'checklist') {
      onChangeChecklist((prev) =>
        prev.map((c) => (c.id === entry.id ? { ...c, checked: !c.checked } : c))
      );
    }
  };

  const handleRemovePopupShopItem = (entry: RecipeShopPopupItem) => {
    if (!entry.canDelete) return;
    if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
      void onDeleteFamilyItem?.(activeFamilyList.listId, entry.rawFamily.itemId);
      return;
    }
    if (entry.kind === 'restock' && entry.rawRestock) {
      onRemoveRestockItem?.(entry.rawRestock.id);
      return;
    }
    if (entry.kind === 'checklist') {
      onChangeChecklist((prev) => prev.filter((c) => c.id !== entry.id));
    }
  };

  const handleClearCheckedPopupItems = () => {
    const removableChecked = recipeListPopupEntries.filter((e) => e.checked && e.canDelete);
    if (removableChecked.length === 0) return;

    const checklistIdsToRemove = new Set<string>();
    for (const entry of removableChecked) {
      if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
        void onDeleteFamilyItem?.(activeFamilyList.listId, entry.rawFamily.itemId);
      } else if (entry.kind === 'restock' && entry.rawRestock) {
        onRemoveRestockItem?.(entry.rawRestock.id);
      } else if (entry.kind === 'checklist') {
        checklistIdsToRemove.add(entry.id);
      }
    }
    if (checklistIdsToRemove.size > 0) {
      onChangeChecklist((prev) => prev.filter((c) => !checklistIdsToRemove.has(c.id)));
    }
  };

  useEffect(() => {
    if (!focusedReaderMeta) {
      setReaderAiDietaryResult(null);
      return;
    }
    const cleanIngs = focusedReaderMeta.dietaryIngredientsList
      .map((i) => i.trim())
      .filter(Boolean);
    const triggerNames = activeProfile.triggers.filter((t) => t.enabled).map((t) => t.name);
    const cacheKey = buildAiDietaryCheckCacheKey(
      focusedReaderMeta.recipe.title,
      cleanIngs,
      triggerNames
    );
    const cache = loadAiDietaryCheckCache();
    setReaderAiDietaryResult(cache[cacheKey] || null);
  }, [focusedReaderMeta, activeProfile]);

  const bookActiveFiltersCount =
    (bookFilter !== 'all' ? 1 : 0) +
    (bookCategoryFilter !== 'All' ? 1 : 0) +
    (recipeDietaryFlag !== 'none' ? 1 : 0) +
    (defaultMeasurementUnit !== 'uk' ? 1 : 0);

  return (
    <div className="space-y-3">
      {/* Main Header & Compact Controls */}
      <section className="bg-white rounded-3xl p-3 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display truncate tabular-nums">
            {subTab === 'book' ? (
              <>
                Recipe Book
                {recipeBook.length > 0 && (
                  <span className="text-[#646E68] font-bold text-sm ml-1">
                    ({recipeBook.length})
                  </span>
                )}
              </>
            ) : (
              'Find Recipes'
            )}
          </h2>
          {subTab === 'book' ? (
            <button
              type="button"
              onClick={() => {
                setShowImportMenu(false);
                setShowBookFilters(false);
                setSubTab('find');
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#E7F2EC] hover:bg-[#D7E9DF] border border-[#146C43]/25 text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap"
            >
              <ChefHat className="w-3.5 h-3.5 shrink-0" />
              <span>Find Recipes</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setShowImportMenu(false);
                setShowBookFilters(false);
                setSubTab('book');
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap tabular-nums"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
              <span>
                Recipe Book{recipeBook.length > 0 ? ` (${recipeBook.length})` : ''}
              </span>
            </button>
          )}
        </div>

        {/* FIND RECIPES INPUTS */}
        {subTab === 'find' && (
          <div className="space-y-2.5 pt-0.5">
            {/* Compact Allergy Guard Line */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F1ECE3]">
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

            {/* Full-Width Dish Search Bar + Always-Expanded Search Options */}
            <div className="space-y-2.5">
              <div className="relative w-full">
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
                  aria-label="What do you want to cook?"
                  placeholder="What do you want to cook? (e.g. curry, brownies...)"
                  className={`w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 ${
                    dishQuery ? 'pr-8' : 'pr-3'
                  } py-2 text-xs sm:text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none`}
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

              <div className="pt-2 border-t border-[#F1ECE3] sm:grid sm:grid-cols-12 sm:gap-4 sm:items-start space-y-2.5 sm:space-y-0">
                  <div className="sm:col-span-12 pb-2 border-b border-[#F1ECE3]">
                    <DietaryFlagToggle
                      compact
                      label="Dietary"
                      value={recipeDietaryFlag}
                      onChange={onChangeRecipeDietaryFlag}
                    />
                  </div>
                  <div className="sm:col-span-6 space-y-2">
                    <form onSubmit={handleAddTypedIngredients} className="space-y-1">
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
                          className="flex-1 min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 py-1.5 text-xs text-[#1E2421] outline-none"
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </div>
                    </form>

                    {selectedIngredients.length > 0 && (
                      <div className="space-y-1">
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
                              className="min-h-[32px] px-2.5 py-1 rounded-xl bg-[#146C43] text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#198251] transition-colors"
                            >
                              <span>{ing}</span>
                              <X className="w-3.5 h-3.5 opacity-90" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-6 space-y-1.5">
                    <span className="block text-xs font-bold text-[#1E2421]">Meal focus</span>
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
                  </div>
                </div>

              {/* Primary CTA */}
              <button
                type="button"
                disabled={
                  (dishQuery.trim().length < 2 && selectedIngredients.length === 0) ||
                  isGenerating
                }
                onClick={handleFindRecipes}
                className="w-full min-h-[42px] py-2 px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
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
        )}

        {/* RECIPE BOOK HEADER CONTROLS */}
        {subTab === 'book' && (
          <div className="space-y-2">

            {bookImportError && bookActionPanel === 'none' && (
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

            {recipeBook.length === 0 ? (
              /* Empty book: show Import / Add buttons directly */
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBookImportError(null);
                    setBookActionPanel('url');
                  }}
                  className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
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
                  className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
                >
                  <Camera className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                  <span>Photo / File</span>
                </button>

                <button
                  type="button"
                  onClick={() => openCustomComposer()}
                  className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                  <span>Add Custom</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {/* Single-row Search + Add/Import + Filters + Sort + List/Tiles */}
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      inputMode="search"
                      value={bookSearchQuery}
                      onChange={(e) => setBookSearchQuery(e.target.value)}
                      placeholder="Search recipes..."
                      aria-label="Search Recipe Book"
                      className={`w-full min-h-[38px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-8 ${
                        bookSearchQuery ? 'pr-7' : 'pr-2'
                      } text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none`}
                    />
                    {bookSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setBookSearchQuery('')}
                        aria-label="Clear recipe search"
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowImportMenu((prev) => {
                        const next = !prev;
                        if (next) setShowBookFilters(false);
                        return next;
                      });
                    }}
                    aria-expanded={showImportMenu}
                    aria-label="Add or import recipe"
                    title="Add or import recipe"
                    className={`min-h-[38px] min-w-[38px] px-2 sm:px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 transition-colors whitespace-nowrap ${
                      showImportMenu
                        ? 'bg-[#146C43] border-[#146C43] text-white'
                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#146C43]'
                    }`}
                  >
                    {showImportMenu ? (
                      <X className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden sm:inline">Add</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowBookFilters((prev) => {
                        const next = !prev;
                        if (next) setShowImportMenu(false);
                        return next;
                      });
                    }}
                    aria-expanded={showBookFilters}
                    aria-label={
                      bookActiveFiltersCount > 0
                        ? `Filters, dietary and units (${bookActiveFiltersCount} active)`
                        : 'Filters, dietary and units'
                    }
                    title="Filters, dietary & units"
                    className={`min-h-[38px] min-w-[38px] px-2 sm:px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 transition-colors whitespace-nowrap tabular-nums ${
                      showBookFilters || bookActiveFiltersCount > 0
                        ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Filters</span>
                    {bookActiveFiltersCount > 0 && (
                      <span className="text-[10px] font-extrabold leading-none">
                        <span className="sm:hidden">{bookActiveFiltersCount}</span>
                        <span className="hidden sm:inline">({bookActiveFiltersCount})</span>
                      </span>
                    )}
                  </button>

                  <CompactSortButton
                    value={bookSortOrder}
                    defaultValue="newest"
                    options={BOOK_SORT_OPTIONS}
                    onChange={setBookSortOrder}
                    ariaLabel="Sort Recipe Book"
                    minHeightClass="min-h-[38px]"
                    compactOnMobile
                  />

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
                      title="List view"
                      className={`min-h-[34px] px-1.5 sm:px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                        bookViewMode === 'list'
                          ? 'bg-white text-[#1E2421] shadow-2xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">List</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookViewMode('tiles')}
                      aria-pressed={bookViewMode === 'tiles'}
                      aria-label="Tiles view"
                      title="Tiles view"
                      className={`min-h-[34px] px-1.5 sm:px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                        bookViewMode === 'tiles'
                          ? 'bg-white text-[#1E2421] shadow-2xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Tiles</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookViewMode('categories')}
                      aria-pressed={bookViewMode === 'categories'}
                      aria-label="Categories view"
                      title="Categories view"
                      className={`min-h-[34px] px-1.5 sm:px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                        bookViewMode === 'categories'
                          ? 'bg-white text-[#1E2421] shadow-2xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Categories</span>
                    </button>
                  </div>
                </div>

                {/* Expandable Add / Import options drawer */}
                {showImportMenu && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-2 border-t border-[#F1ECE3]">
                    <button
                      type="button"
                      onClick={() => {
                        setShowImportMenu(false);
                        setBookImportError(null);
                        setBookActionPanel('url');
                      }}
                      className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
                    >
                      <Link2 className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                      <span>Import URL</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowImportMenu(false);
                        setBookImportError(null);
                        setBookActionPanel('ocr');
                      }}
                      className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                      <span>Photo / File</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowImportMenu(false);
                        openCustomComposer();
                      }}
                      className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                      <span>Add Custom</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowImportMenu(false);
                        setMassPhotoInitialRecipeId(null);
                        setIsMassPhotoOpen(true);
                      }}
                      className="min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421] tabular-nums"
                    >
                      <Images className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                      <span>
                        Mass Photos
                        {missingPhotoRecipeCount > 0 ? ` (${missingPhotoRecipeCount})` : ''}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={recipeBook.length === 0}
                      onClick={() => {
                        setShowImportMenu(false);
                        handleExportRecipeBackup();
                      }}
                      className="col-span-2 sm:col-span-1 min-h-[38px] px-2 py-1 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-50 border-[#DDD6C9] text-[#1E2421]"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                      <span>Backup</span>
                    </button>
                  </div>
                )}

                {!showBookFilters && (bookActiveFiltersCount > 0 || bookSortOrder !== 'newest') && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68] px-0.5">
                    <span className="truncate">
                      Showing:{' '}
                      <strong className="text-[#146C43]">
                        {[
                          bookFilter !== 'all'
                            ? bookFilter === 'favourite'
                              ? 'Favourites'
                              : bookFilter === 'try_later'
                                ? 'Try Later'
                                : 'Copycats'
                            : '',
                          bookCategoryFilter !== 'All' ? bookCategoryFilter : '',
                          recipeDietaryFlag === 'vegetarian'
                            ? 'Vegetarian'
                            : recipeDietaryFlag === 'vegan'
                              ? 'Vegan'
                              : '',
                          defaultMeasurementUnit !== 'uk' ? 'Original units' : '',
                          bookSortOrder !== 'newest'
                            ? `Sorted: ${
                                BOOK_SORT_OPTIONS.find((opt) => opt.value === bookSortOrder)
                                  ?.label || ''
                              }`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setBookFilter('all');
                        setBookCategoryFilter('All');
                        setBookSortOrder('newest');
                        onChangeRecipeDietaryFlag('none');
                        onChangeDefaultMeasurementUnit('uk');
                        setUnitViewByRecipeId({});
                      }}
                      className="font-bold text-[#9E3E14] hover:underline shrink-0"
                    >
                      Reset
                    </button>
                  </div>
                )}

                {showBookFilters && (
                  <div className="space-y-2.5 pt-2 border-t border-[#F1ECE3]">
                    {/* Recipe Book Filter Switcher: All | Favourites | Try Later | Copycats */}
                    <div
                      role="tablist"
                      aria-label="Filter Recipe Book"
                      className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#EFEAE1] rounded-xl"
                    >
                      {(
                        [
                          { id: 'all', label: `All (${recipeBook.length})` },
                          { id: 'favourite', label: `Favourites (${favouriteCount})` },
                          { id: 'try_later', label: `Try Later (${tryLaterCount})` },
                          { id: 'copycat', label: `Copycats (${copycatCount})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={bookFilter === tab.id}
                          onClick={() => setBookFilter(tab.id)}
                          className={`min-h-[38px] sm:min-h-[34px] px-2 py-1 rounded-lg text-xs sm:text-[11px] font-bold transition-colors whitespace-nowrap tabular-nums text-center ${
                            bookFilter === tab.id
                              ? 'bg-white text-[#1E2421] shadow-2xs'
                              : 'text-[#646E68] hover:text-[#1E2421]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {/* Dish Category Filter Strip */}
                    {availableBookCategories.length > 0 && (
                      <div
                        role="group"
                        aria-label="Filter by dish category"
                        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
                      >
                        <button
                          type="button"
                          onClick={() => setBookCategoryFilter('All')}
                          aria-pressed={bookCategoryFilter === 'All'}
                          className={`shrink-0 min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap ${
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
                              className={`shrink-0 min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-bold transition-colors whitespace-nowrap tabular-nums ${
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

                    {/* Dietary & Measurement Preferences */}
                    <div className="pt-2 border-t border-[#F1ECE3] space-y-2">
                      <DietaryFlagToggle
                        compact
                        label="Dietary"
                        value={recipeDietaryFlag}
                        onChange={onChangeRecipeDietaryFlag}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-[#646E68] truncate">
                          Shop target:{' '}
                          <strong className="text-[#146C43]">{activeShopListLabel}</strong>
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-bold text-[#4B544F]">Units</span>
                          <div
                            role="group"
                            aria-label="Default recipe measurement units"
                            className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 shrink-0"
                          >
                            {(
                              [
                                { id: 'uk', label: 'UK' },
                                { id: 'original', label: 'Original' },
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
                                className={`min-h-[30px] px-2.5 py-0.5 rounded-lg text-[10px] font-bold transition-colors whitespace-nowrap ${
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
                    </div>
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

          {!isGenerating && sortedFindRecipes.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 min-w-0 text-xs text-[#646E68] tabular-nums">
                  <span className="font-bold text-[#1E2421] whitespace-nowrap">
                    {sortedFindRecipes.length}{' '}
                    {sortedFindRecipes.length === 1 ? 'recipe' : 'recipes'}
                  </span>
                  {findSortOrder !== 'default' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-semibold text-[#146C43]">
                        {FIND_SORT_OPTIONS.find((opt) => opt.value === findSortOrder)?.shortLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFindSortOrder('default')}
                        className="font-bold text-[#9E3E14] hover:underline shrink-0"
                      >
                        Reset
                      </button>
                    </>
                  )}
                </div>
                <CompactSortButton
                  value={findSortOrder}
                  defaultValue="default"
                  options={FIND_SORT_OPTIONS}
                  onChange={setFindSortOrder}
                  ariaLabel="Sort recipe results"
                  minHeightClass="min-h-[36px]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-stretch">
              {sortedFindRecipes.map((recipe) => {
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
                              {savedEntry.bookStatus === 'favourite'
                                ? 'In Favourites'
                                : savedEntry.bookStatus === 'try_later'
                                  ? 'Try Later'
                                  : 'In Recipe Book'}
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
          ) : bookViewMode === 'categories' ? (
            <div ref={bookListTopRef} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-semibold text-[#646E68] tabular-nums">
                <span>
                  {groupedBookCategories.length}{' '}
                  {groupedBookCategories.length === 1 ? 'category' : 'categories'} ·{' '}
                  {filteredBookRecipes.length}{' '}
                  {filteredBookRecipes.length === 1 ? 'recipe' : 'recipes'}
                </span>
                {groupedBookCategories.length > 1 && (() => {
                  const allCollapsed = groupedBookCategories.every(
                    (g) => Boolean(collapsedCategories[g.category])
                  );
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (allCollapsed) {
                          setCollapsedCategories({});
                        } else {
                          const next: Record<string, boolean> = {};
                          for (const g of groupedBookCategories) {
                            next[g.category] = true;
                          }
                          setCollapsedCategories(next);
                        }
                      }}
                      className="font-bold text-[#146C43] hover:underline"
                    >
                      {allCollapsed ? 'Expand all' : 'Collapse all'}
                    </button>
                  );
                })()}
              </div>

              {groupedBookCategories.map(({ category, recipes: catRecipes }) => {
                const isCollapsed = Boolean(collapsedCategories[category]);
                return (
                  <section
                    key={category}
                    className="bg-white rounded-2xl border border-[#EAE4D9] overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsedCategories((prev) => ({
                          ...prev,
                          [category]: !prev[category],
                        }))
                      }
                      className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#FAF7F2]/80 hover:bg-[#EFEAE1]/70 flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FolderOpen className="w-4 h-4 text-[#146C43] shrink-0" />
                        <h3 className="text-xs sm:text-sm font-extrabold font-display text-[#1E2421] truncate">
                          {category}
                        </h3>
                        <span className="text-[11px] font-bold text-[#646E68] tabular-nums shrink-0">
                          ({catRecipes.length})
                        </span>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-[#646E68] shrink-0 transition-transform duration-150 ${
                          isCollapsed ? '-rotate-90' : ''
                        }`}
                      />
                    </button>

                    {!isCollapsed && (
                      <div className="divide-y divide-[#F1ECE3] border-t border-[#F1ECE3]">
                        {catRecipes.map((recipe) => {
                          const totalTime = recipe.prepTimeMinutes + recipe.cookTimeMinutes;
                          const safety = recipeSafetyMap.get(recipe.id);
                          const targetServings = getTargetServings(recipe);
                          const cardPhotoUrl = getDisplayPhotoUrl(recipe.id, recipe.photoUrl);
                          const isSafe =
                            !safety ||
                            (safety.mainVerdictSafe && safety.swapMatchedNames.length === 0);
                          const alertDetails =
                            safety && !isSafe
                              ? [
                                  ...new Set([
                                    ...safety.mainMatchedNames,
                                    ...safety.swapMatchedNames,
                                    ...(safety.dietaryMismatchReason
                                      ? [safety.dietaryMismatchReason]
                                      : []),
                                  ]),
                                ].join(', ')
                              : '';
                          const safetyTooltip = !safety
                            ? ''
                            : isSafe
                              ? `Checked safe for ${activeProfile.name}`
                              : `Alert (${activeProfile.name}): ${alertDetails}`;
                          const isFavourite = recipe.bookStatus === 'favourite';
                          const isTryLater = recipe.bookStatus === 'try_later';

                          return (
                            <article
                              key={recipe.id}
                              className="flex items-center hover:bg-[#FAF7F2]/60 transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => openFocusedRecipe(recipe.id, 'book')}
                                className="flex-1 min-w-0 min-h-[44px] pl-3 pr-1.5 py-2 text-left flex items-center gap-2.5"
                              >
                                <RecipeThumbnail
                                  photoUrl={cardPhotoUrl}
                                  title={recipe.title}
                                  category={category}
                                  variant="list"
                                  onPhotoError={
                                    cardPhotoUrl
                                      ? () => markPhotoBroken(recipe.id, cardPhotoUrl)
                                      : undefined
                                  }
                                />
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <h4 className="text-[13px] font-bold text-[#1E2421] leading-tight truncate">
                                    {recipe.title}
                                  </h4>
                                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#646E68] tabular-nums min-w-0">
                                    <span className="truncate">
                                      {totalTime}m · Serves {targetServings}
                                    </span>
                                    {typeof recipe.rating === 'number' && recipe.rating >= 1 && (
                                      <span
                                        aria-label={`Rated ${recipe.rating} out of 5 stars`}
                                        className="inline-flex items-center gap-0.5 font-bold text-[#B45309] shrink-0"
                                      >
                                        <Star className="w-2.5 h-2.5 fill-[#D97706] text-[#D97706]" />
                                        <span>{recipe.rating}</span>
                                      </span>
                                    )}
                                  </div>
                                  {recipe.taggedMembers && recipe.taggedMembers.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                      {recipe.taggedMembers.map((tag) => {
                                        const matchedMember = householdMembers.find(
                                          (m) => m.memberId === tag.memberId
                                        );
                                        const cStyle = getFamilyMemberColorStyle(
                                          matchedMember?.colour || matchedMember?.colorKey
                                        );
                                        return (
                                          <span
                                            key={tag.memberId}
                                            style={{
                                              backgroundColor: cStyle.softBadgeRgba,
                                              color: cStyle.textHex,
                                              borderColor: `${cStyle.swatchHex}55`,
                                            }}
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold border"
                                          >
                                            <span
                                              aria-hidden="true"
                                              className="w-1.5 h-1.5 rounded-full shrink-0"
                                              style={{ backgroundColor: cStyle.swatchHex }}
                                            />
                                            For {tag.name}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              </button>
                              <div className="flex items-center gap-0.5 pr-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleChangeBookStatus(recipe, 'favourite')}
                                  aria-pressed={isFavourite}
                                  aria-label={
                                    isFavourite
                                      ? `Remove ${recipe.title} from Favourites`
                                      : `Add ${recipe.title} to Favourites`
                                  }
                                  title={isFavourite ? 'Remove from Favourites' : 'Favourite'}
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                                    isFavourite
                                      ? 'bg-[#C85A28]/12 text-[#C85A28]'
                                      : 'text-[#8C948F] hover:text-[#C85A28] hover:bg-[#FAF7F2]'
                                  }`}
                                >
                                  <Heart
                                    className={`w-3.5 h-3.5 ${isFavourite ? 'fill-[#C85A28]' : ''}`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleChangeBookStatus(recipe, 'try_later')}
                                  aria-pressed={isTryLater}
                                  aria-label={
                                    isTryLater
                                      ? `Remove ${recipe.title} from Try Later`
                                      : `Save ${recipe.title} to Try Later`
                                  }
                                  title={isTryLater ? 'Remove from Try Later' : 'Try Later'}
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                                    isTryLater
                                      ? 'bg-[#E7F2EC] text-[#146C43]'
                                      : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#FAF7F2]'
                                  }`}
                                >
                                  <Bookmark
                                    className={`w-3.5 h-3.5 ${isTryLater ? 'fill-[#146C43]' : ''}`}
                                  />
                                </button>
                                {safety &&
                                  (isSafe ? (
                                    <span
                                      title={safetyTooltip}
                                      aria-label={safetyTooltip}
                                      className="inline-flex items-center text-[#146C43] pl-0.5"
                                    >
                                      <CheckCircle2 className="w-4 h-4" />
                                    </span>
                                  ) : (
                                    <span
                                      title={safetyTooltip}
                                      aria-label={safetyTooltip}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#9E3E14] pl-0.5"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                      <span className="hidden sm:inline">Alert</span>
                                    </span>
                                  ))}
                                <ChevronRight
                                  aria-hidden="true"
                                  className="w-4 h-4 text-[#8C948F] hidden sm:block"
                                />
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <>
              <div
                ref={bookListTopRef}
                className={
                  bookViewMode === 'tiles'
                    ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 items-stretch'
                    : 'grid grid-cols-1 lg:grid-cols-2 gap-1.5 items-stretch'
                }
              >
                {paginatedBookRecipes.map((recipe) => {
                  const isTileMode = bookViewMode === 'tiles';
                  const totalTime = recipe.prepTimeMinutes + recipe.cookTimeMinutes;
                  const safety = recipeSafetyMap.get(recipe.id);
                  const targetServings = getTargetServings(recipe);
                  const categoryLabel = bookCategoryById.get(recipe.id) || classifyRecipeCategory(recipe);
                  const cardPhotoUrl = getDisplayPhotoUrl(recipe.id, recipe.photoUrl);
                  const isSafe =
                    !safety ||
                    (safety.mainVerdictSafe && safety.swapMatchedNames.length === 0);
                  const alertDetails =
                    safety && !isSafe
                      ? [
                          ...new Set([
                            ...safety.mainMatchedNames,
                            ...safety.swapMatchedNames,
                            ...(safety.dietaryMismatchReason ? [safety.dietaryMismatchReason] : []),
                          ]),
                        ].join(', ')
                      : '';
                  const safetyTooltip = !safety
                    ? ''
                    : isSafe
                      ? `Checked safe for ${activeProfile.name}`
                      : `Alert (${activeProfile.name}): ${alertDetails}`;

                  const isFavourite = recipe.bookStatus === 'favourite';
                  const isTryLater = recipe.bookStatus === 'try_later';

                  return (
                    <article
                      key={recipe.id}
                      className={`relative bg-white border border-[#EAE4D9] rounded-2xl overflow-hidden flex hover:border-[#DDD6C9] transition-colors ${
                        isTileMode ? '' : 'items-center'
                      }`}
                    >
                      {isTileMode ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openFocusedRecipe(recipe.id, 'book')}
                            className="w-full min-h-[44px] text-left hover:bg-[#FAF7F2]/70 active:scale-[0.995] transition-colors p-0 flex flex-col"
                          >
                            <RecipeThumbnail
                              photoUrl={cardPhotoUrl}
                              title={recipe.title}
                              category={categoryLabel}
                              variant="tile"
                              bookStatus={recipe.bookStatus}
                              hideStatusBadge
                              onPhotoError={
                                cardPhotoUrl
                                  ? () => markPhotoBroken(recipe.id, cardPhotoUrl)
                                  : undefined
                              }
                            />
                            <div className="p-2.5 flex flex-col justify-between gap-1.5 flex-1 w-full">
                              <h3 className="text-xs font-bold text-[#1E2421] leading-snug line-clamp-2">
                                {recipe.title}
                              </h3>
                              {recipe.taggedMembers && recipe.taggedMembers.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {recipe.taggedMembers.map((tag) => {
                                    const matchedMember = householdMembers.find(
                                      (m) => m.memberId === tag.memberId
                                    );
                                    const cStyle = getFamilyMemberColorStyle(
                                      matchedMember?.colour || matchedMember?.colorKey
                                    );
                                    return (
                                      <span
                                        key={tag.memberId}
                                        style={{
                                          backgroundColor: cStyle.softBadgeRgba,
                                          color: cStyle.textHex,
                                          borderColor: `${cStyle.swatchHex}55`,
                                        }}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold border"
                                      >
                                        <span
                                          aria-hidden="true"
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={{ backgroundColor: cStyle.swatchHex }}
                                        />
                                        For {tag.name}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium text-[#646E68] tabular-nums pt-0.5">
                                <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                  <span>{totalTime}m</span>
                                  {typeof recipe.rating === 'number' && recipe.rating >= 1 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        aria-label={`Rated ${recipe.rating} out of 5 stars`}
                                        className="inline-flex items-center gap-0.5 font-bold text-[#B45309] shrink-0"
                                      >
                                        <Star className="w-2.5 h-2.5 fill-[#D97706] text-[#D97706]" />
                                        <span>{recipe.rating}</span>
                                      </span>
                                    </>
                                  )}
                                </span>
                                {safety &&
                                  (isSafe ? (
                                    <span
                                      title={safetyTooltip}
                                      aria-label={safetyTooltip}
                                      className="inline-flex items-center text-[#146C43] shrink-0"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    </span>
                                  ) : (
                                    <span
                                      title={safetyTooltip}
                                      aria-label={safetyTooltip}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#9E3E14] shrink-0"
                                    >
                                      <AlertTriangle className="w-3 h-3 shrink-0" />
                                      <span>Alert</span>
                                    </span>
                                  ))}
                              </div>
                            </div>
                          </button>
                          <div
                            role="group"
                            aria-label={`Quick flags for ${recipe.title}`}
                            className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1"
                          >
                            <button
                              type="button"
                              onClick={() => handleChangeBookStatus(recipe, 'favourite')}
                              aria-pressed={isFavourite}
                              aria-label={
                                isFavourite
                                  ? `Remove ${recipe.title} from Favourites`
                                  : `Add ${recipe.title} to Favourites`
                              }
                              title={isFavourite ? 'Remove from Favourites' : 'Favourite'}
                              className={`w-7 h-7 rounded-full border backdrop-blur-xs shadow-xs flex items-center justify-center transition-colors ${
                                isFavourite
                                  ? 'bg-white border-[#C85A28]/40 text-[#C85A28]'
                                  : 'bg-white/85 hover:bg-white border-[#EAE4D9]/90 text-[#4B544F] hover:text-[#C85A28]'
                              }`}
                            >
                              <Heart
                                className={`w-3.5 h-3.5 ${isFavourite ? 'fill-[#C85A28]' : ''}`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChangeBookStatus(recipe, 'try_later')}
                              aria-pressed={isTryLater}
                              aria-label={
                                isTryLater
                                  ? `Remove ${recipe.title} from Try Later`
                                  : `Save ${recipe.title} to Try Later`
                              }
                              title={isTryLater ? 'Remove from Try Later' : 'Try Later'}
                              className={`w-7 h-7 rounded-full border backdrop-blur-xs shadow-xs flex items-center justify-center transition-colors ${
                                isTryLater
                                  ? 'bg-white border-[#146C43]/40 text-[#146C43]'
                                  : 'bg-white/85 hover:bg-white border-[#EAE4D9]/90 text-[#4B544F] hover:text-[#146C43]'
                              }`}
                            >
                              <Bookmark
                                className={`w-3.5 h-3.5 ${isTryLater ? 'fill-[#146C43]' : ''}`}
                              />
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openFocusedRecipe(recipe.id, 'book')}
                            className="flex-1 min-w-0 min-h-[44px] pl-2.5 pr-1.5 py-2 text-left hover:bg-[#FAF7F2]/70 active:scale-[0.995] transition-colors flex items-center gap-2.5"
                          >
                            <RecipeThumbnail
                              photoUrl={cardPhotoUrl}
                              title={recipe.title}
                              category={categoryLabel}
                              variant="list"
                              onPhotoError={
                                cardPhotoUrl
                                  ? () => markPhotoBroken(recipe.id, cardPhotoUrl)
                                  : undefined
                              }
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <h3 className="text-[13px] sm:text-sm font-bold text-[#1E2421] leading-tight truncate">
                                {recipe.title}
                              </h3>
                              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#646E68] tabular-nums min-w-0">
                                <span className="truncate">
                                  {totalTime}m · Serves {targetServings} · {categoryLabel}
                                </span>
                                {typeof recipe.rating === 'number' && recipe.rating >= 1 && (
                                  <span
                                    aria-label={`Rated ${recipe.rating} out of 5 stars`}
                                    className="inline-flex items-center gap-0.5 font-bold text-[#B45309] shrink-0"
                                  >
                                    <Star className="w-2.5 h-2.5 fill-[#D97706] text-[#D97706]" />
                                    <span>{recipe.rating}</span>
                                  </span>
                                )}
                              </div>
                              {recipe.taggedMembers && recipe.taggedMembers.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {recipe.taggedMembers.map((tag) => {
                                    const matchedMember = householdMembers.find(
                                      (m) => m.memberId === tag.memberId
                                    );
                                    const cStyle = getFamilyMemberColorStyle(
                                      matchedMember?.colour || matchedMember?.colorKey
                                    );
                                    return (
                                      <span
                                        key={tag.memberId}
                                        style={{
                                          backgroundColor: cStyle.softBadgeRgba,
                                          color: cStyle.textHex,
                                          borderColor: `${cStyle.swatchHex}55`,
                                        }}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold border"
                                      >
                                        <span
                                          aria-hidden="true"
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={{ backgroundColor: cStyle.swatchHex }}
                                        />
                                        For {tag.name}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </button>
                          <div className="flex items-center gap-0.5 sm:gap-1 pr-2 shrink-0">
                            <div
                              role="group"
                              aria-label={`Quick flags for ${recipe.title}`}
                              className="inline-flex items-center gap-0.5"
                            >
                              <button
                                type="button"
                                onClick={() => handleChangeBookStatus(recipe, 'favourite')}
                                aria-pressed={isFavourite}
                                aria-label={
                                  isFavourite
                                    ? `Remove ${recipe.title} from Favourites`
                                    : `Add ${recipe.title} to Favourites`
                                }
                                title={isFavourite ? 'Remove from Favourites' : 'Favourite'}
                                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                                  isFavourite
                                    ? 'bg-[#C85A28]/12 text-[#C85A28]'
                                    : 'text-[#8C948F] hover:text-[#C85A28] hover:bg-[#FAF7F2]'
                                }`}
                              >
                                <Heart
                                  className={`w-3.5 h-3.5 ${isFavourite ? 'fill-[#C85A28]' : ''}`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleChangeBookStatus(recipe, 'try_later')}
                                aria-pressed={isTryLater}
                                aria-label={
                                  isTryLater
                                    ? `Remove ${recipe.title} from Try Later`
                                    : `Save ${recipe.title} to Try Later`
                                }
                                title={isTryLater ? 'Remove from Try Later' : 'Try Later'}
                                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                                  isTryLater
                                    ? 'bg-[#E7F2EC] text-[#146C43]'
                                    : 'text-[#8C948F] hover:text-[#146C43] hover:bg-[#FAF7F2]'
                                }`}
                              >
                                <Bookmark
                                  className={`w-3.5 h-3.5 ${isTryLater ? 'fill-[#146C43]' : ''}`}
                                />
                              </button>
                            </div>
                            {safety &&
                              (isSafe ? (
                                <span
                                  title={safetyTooltip}
                                  aria-label={safetyTooltip}
                                  className="inline-flex items-center text-[#146C43] pl-0.5"
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                </span>
                              ) : (
                                <span
                                  title={safetyTooltip}
                                  aria-label={safetyTooltip}
                                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#9E3E14] pl-0.5"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  <span className="hidden sm:inline">Alert</span>
                                </span>
                              ))}
                            <ChevronRight
                              aria-hidden="true"
                              className="w-4 h-4 text-[#8C948F] hidden sm:block"
                            />
                          </div>
                        </>
                      )}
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
                  {focusedReaderMeta.savedEntry && focusedReaderMeta.savedEntry.bookStatus !== 'saved'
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

          {/* Reader Body: single vertical scroll on mobile; unified scroll-over hero with pinned Cooking Timers on tablet+ */}
          <div
            ref={readerScrollRef}
            className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden overscroll-contain"
          >
            <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 py-2 sm:py-2.5 pb-10 md:pb-0 md:h-full md:flex md:flex-col md:min-h-0 space-y-2.5 md:space-y-0">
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

              <div className="md:flex-1 md:min-h-0 md:grid md:grid-cols-12 md:gap-3.5 space-y-2.5 md:space-y-0">
                <div
                  ref={readerMainScrollRef}
                  style={{ ['--reader-sticky-top' as string]: `${readerStickyTopPx}px` }}
                  className="md:col-span-8 lg:col-span-9 md:h-full md:min-h-0 md:overflow-y-auto md:overscroll-contain md:pr-0.5 flex flex-col gap-2"
                >
                  {wakeLock.errorNotice && (
                    <div
                      role="status"
                      className="rounded-2xl bg-[#FFF7ED] border border-[#C85A28]/30 px-3.5 py-2.5 text-xs font-semibold text-[#9E3E14] flex items-center justify-between gap-2 shrink-0"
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

                  {(() => {
                    const saved = focusedReaderMeta.savedRecipe;
                    const heroPhoto = saved
                      ? getDisplayPhotoUrl(saved.id, saved.photoUrl)
                      : undefined;
                    const isAppending = saved ? isAppendingRecipeId === saved.id : false;
                    const confirmRemove = saved ? confirmRemoveBookId === saved.id : false;
                    const findSavedStatus =
                      focusedReaderMeta.variant === 'find'
                        ? focusedReaderMeta.savedEntry?.bookStatus ?? null
                        : null;
                    const safety = focusedReaderMeta.safety;
                    const aiAllergenTriggers = (readerAiDietaryResult?.allergenFindings || [])
                      .flatMap((af) => af.matchedTriggers)
                      .filter(Boolean);
                    const hasAiAllergenAlert =
                      readerAiDietaryResult?.allergenStatus === 'contains_trigger' ||
                      readerAiDietaryResult?.allergenStatus === 'possible_trigger' ||
                      aiAllergenTriggers.length > 0;
                    const isSafe = safety
                      ? safety.mainVerdictSafe &&
                        safety.swapMatchedNames.length === 0 &&
                        !hasAiAllergenAlert
                      : true;
                    const alertSummary =
                      safety && !isSafe
                        ? [
                            ...new Set([
                              ...safety.mainMatchedNames,
                              ...safety.swapMatchedNames,
                              ...aiAllergenTriggers.map((t) => `${t} (AI)`),
                              ...(safety.dietaryMismatchReason
                                ? [safety.dietaryMismatchReason]
                                : []),
                            ]),
                          ].join(', ')
                        : '';
                    const dietShortLabel =
                      safety && recipeDietaryFlag !== 'none'
                        ? safety.dietarySuitability.veganStatus === 'vegan'
                          ? 'Vegan'
                          : safety.dietarySuitability.vegetarianStatus === 'vegetarian'
                            ? 'Vegetarian'
                            : safety.dietarySuitability.vegetarianStatus === 'maybe_vegetarian'
                              ? 'Check veg'
                              : 'Not vegetarian'
                        : null;
                    const heroShouldStick =
                      !readerDetailsCollapsed &&
                      !dietaryAccordionOpen &&
                      !readerPhotoPickerOpen &&
                      !confirmRemove &&
                      !isAppending &&
                      !appendError;

                    const handleToggleDetails = () => {
                      if (readerDetailsCollapsed) {
                        setReaderDetailsCollapsed(false);
                        readerMainScrollRef.current?.scrollTo({
                          top: 0,
                          left: 0,
                          behavior: 'smooth',
                        });
                        readerScrollRef.current?.scrollTo({
                          top: 0,
                          left: 0,
                          behavior: 'smooth',
                        });
                      } else {
                        setReaderDetailsCollapsed(true);
                      }
                    };

                    return (
                      <>
                        {/* Slim Pinned Action Bar (+ Pinned Allergen Alert ONLY when unsafe) */}
                        <div
                          ref={readerStickyBarRef}
                          className="sticky top-0 z-30 bg-[#FAF7F2]/95 backdrop-blur-md -mx-0.5 px-0.5 pt-0.5 pb-1 space-y-1.5"
                        >
                          <div className="bg-white rounded-2xl border border-[#EAE4D9] px-2 sm:px-2.5 py-1 flex items-center justify-between gap-1.5 overflow-visible">
                            {saved ? (
                              <>
                                <div
                                  className="inline-flex items-center gap-1 shrink-0"
                                  role="group"
                                  aria-label="Optional recipe flags"
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleChangeBookStatus(saved, 'favourite')}
                                    aria-pressed={saved.bookStatus === 'favourite'}
                                    title={
                                      saved.bookStatus === 'favourite'
                                        ? 'Turn off Favourite flag'
                                        : 'Flag as Favourite'
                                    }
                                    className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                                      saved.bookStatus === 'favourite'
                                        ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#B04819]'
                                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#4B544F]'
                                    }`}
                                  >
                                    <Heart
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        saved.bookStatus === 'favourite'
                                          ? 'fill-[#C85A28] text-[#C85A28]'
                                          : ''
                                      }`}
                                    />
                                    <span className="hidden min-[400px]:inline">Favourite</span>
                                    <span className="min-[400px]:hidden">Fav</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleChangeBookStatus(saved, 'try_later')}
                                    aria-pressed={saved.bookStatus === 'try_later'}
                                    title={
                                      saved.bookStatus === 'try_later'
                                        ? 'Turn off Try Later flag'
                                        : 'Flag as Try Later'
                                    }
                                    className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                                      saved.bookStatus === 'try_later'
                                        ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#4B544F]'
                                    }`}
                                  >
                                    <Bookmark
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        saved.bookStatus === 'try_later' ? 'fill-[#146C43]' : ''
                                      }`}
                                    />
                                    <span className="hidden min-[400px]:inline">Try Later</span>
                                    <span className="min-[400px]:hidden">Later</span>
                                  </button>
                                </div>

                                <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                                  {!heroPhoto && (
                                    <ReaderIconAction
                                      label="Add photo"
                                      tone="accent"
                                      disabled={isSavingDishPhoto}
                                      onClick={() => {
                                        setReaderDetailsCollapsed(false);
                                        setReaderPhotoPickerOpen((prev) => !prev);
                                      }}
                                    >
                                      <Camera className="w-4 h-4" />
                                    </ReaderIconAction>
                                  )}
                                  <ReaderIconAction
                                    label="Share recipe"
                                    ariaLabel={`Share ${saved.title}`}
                                    tone="accent"
                                    onClick={() => handleOpenShareStable(saved)}
                                  >
                                    <Share2 className="w-4 h-4" />
                                  </ReaderIconAction>
                                  <ReaderIconAction
                                    label={
                                      isAppending ? 'Merging page...' : 'Add photo or PDF page'
                                    }
                                    ariaLabel={`Add photo or PDF page to ${saved.title}`}
                                    tone="accent"
                                    disabled={isAppending}
                                    onClick={() => handleTriggerAppendStable(saved.id)}
                                  >
                                    {isAppending ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <ImagePlus className="w-4 h-4" />
                                    )}
                                  </ReaderIconAction>
                                  {saved.sourceUrl && (
                                    <ReaderIconAction
                                      label="Open original webpage"
                                      tone="accent"
                                      href={saved.sourceUrl}
                                    >
                                      <ExternalLink className="w-4 h-4" />
                                    </ReaderIconAction>
                                  )}
                                  <ReaderIconAction
                                    label="Edit recipe"
                                    ariaLabel={`Edit ${saved.title}`}
                                    tooltipAlign="right"
                                    onClick={() => handleEditRecipeStable(saved)}
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </ReaderIconAction>
                                  <ReaderIconAction
                                    label="Delete recipe"
                                    ariaLabel={`Delete ${saved.title} from Recipe Book`}
                                    tone="danger"
                                    tooltipAlign="right"
                                    onClick={() => handleToggleConfirmRemove(saved.id)}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </ReaderIconAction>
                                  <span
                                    aria-hidden="true"
                                    className="w-px h-5 bg-[#EAE4D9] mx-0.5 shrink-0"
                                  />
                                  <button
                                    type="button"
                                    onClick={handleToggleDetails}
                                    aria-expanded={!readerDetailsCollapsed}
                                    aria-label={
                                      readerDetailsCollapsed
                                        ? 'Show recipe photo and details'
                                        : 'Hide recipe photo and details'
                                    }
                                    title={
                                      readerDetailsCollapsed
                                        ? 'Show photo & details'
                                        : 'Hide photo & details'
                                    }
                                    className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                                      readerDetailsCollapsed
                                        ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#4B544F]'
                                    }`}
                                  >
                                    <span className="hidden sm:inline">
                                      {readerDetailsCollapsed ? 'Show info' : 'Hide info'}
                                    </span>
                                    {readerDetailsCollapsed ? (
                                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                    ) : (
                                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="inline-flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveSuggestionToBook(focusedReaderMeta.recipe, 'saved')
                                    }
                                    aria-pressed={Boolean(findSavedStatus)}
                                    title={
                                      findSavedStatus
                                        ? 'Remove from Recipe Book'
                                        : 'Save to Recipe Book'
                                    }
                                    className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                                      findSavedStatus
                                        ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                                        : 'bg-[#146C43] hover:bg-[#198251] border-[#146C43] text-white'
                                    }`}
                                  >
                                    {findSavedStatus ? (
                                      <>
                                        <Check className="w-3.5 h-3.5" />
                                        <span>Saved</span>
                                      </>
                                    ) : (
                                      <>
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Save</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveSuggestionToBook(
                                        focusedReaderMeta.recipe,
                                        'favourite'
                                      )
                                    }
                                    aria-pressed={findSavedStatus === 'favourite'}
                                    title={
                                      findSavedStatus === 'favourite'
                                        ? 'Clear Favourite flag'
                                        : 'Flag as Favourite'
                                    }
                                    className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                                      findSavedStatus === 'favourite'
                                        ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#B04819]'
                                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#4B544F]'
                                    }`}
                                  >
                                    <Heart
                                      className={`w-3.5 h-3.5 ${
                                        findSavedStatus === 'favourite'
                                          ? 'fill-[#C85A28] text-[#C85A28]'
                                          : ''
                                      }`}
                                    />
                                    <span className="hidden min-[400px]:inline">Favourite</span>
                                    <span className="min-[400px]:hidden">Fav</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveSuggestionToBook(
                                        focusedReaderMeta.recipe,
                                        'try_later'
                                      )
                                    }
                                    aria-pressed={findSavedStatus === 'try_later'}
                                    title={
                                      findSavedStatus === 'try_later'
                                        ? 'Clear Try Later flag'
                                        : 'Flag as Try Later'
                                    }
                                    className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                                      findSavedStatus === 'try_later'
                                        ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#4B544F]'
                                    }`}
                                  >
                                    <Bookmark
                                      className={`w-3.5 h-3.5 ${
                                        findSavedStatus === 'try_later' ? 'fill-[#146C43]' : ''
                                      }`}
                                    />
                                    <span className="hidden min-[400px]:inline">Try Later</span>
                                    <span className="min-[400px]:hidden">Later</span>
                                  </button>
                                </div>
                                <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                                  <ReaderIconAction
                                    label="Share recipe"
                                    ariaLabel={`Share ${focusedReaderMeta.recipe.title}`}
                                    tone="accent"
                                    tooltipAlign="right"
                                    onClick={() =>
                                      handleOpenShareStable(focusedReaderMeta.recipe)
                                    }
                                  >
                                    <Share2 className="w-4 h-4" />
                                  </ReaderIconAction>
                                  <span
                                    aria-hidden="true"
                                    className="w-px h-5 bg-[#EAE4D9] mx-0.5 shrink-0"
                                  />
                                  <button
                                    type="button"
                                    onClick={handleToggleDetails}
                                    aria-expanded={!readerDetailsCollapsed}
                                    aria-label={
                                      readerDetailsCollapsed
                                        ? 'Show recipe details'
                                        : 'Hide recipe details'
                                    }
                                    title={
                                      readerDetailsCollapsed ? 'Show details' : 'Hide details'
                                    }
                                    className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                                      readerDetailsCollapsed
                                        ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                                        : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#E4DDD0] text-[#4B544F]'
                                    }`}
                                  >
                                    <span className="hidden sm:inline">
                                      {readerDetailsCollapsed ? 'Show info' : 'Hide info'}
                                    </span>
                                    {readerDetailsCollapsed ? (
                                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                    ) : (
                                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                  </button>
                                </div>
                              </>
                            )}
                          </div>

                          {/* Allergen / Dietary Alert stays pinned whenever flagged */}
                          {safety && !isSafe && (
                            <div className="rounded-2xl border overflow-hidden bg-[#FFF6F2] border-[#C85A28]/35">
                              <button
                                type="button"
                                onClick={() => setDietaryAccordionOpen((prev) => !prev)}
                                aria-expanded={dietaryAccordionOpen}
                                className="w-full min-h-[40px] px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-[#FFEDE5]/70 transition-colors"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <AlertTriangle className="w-4 h-4 text-[#C85A28] shrink-0" />
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-bold truncate leading-tight text-[#9E3E14]">
                                      Alert ({activeProfile.name}): {alertSummary}
                                    </div>
                                    {safety.dietarySuitability.summary && (
                                      <div className="text-[11px] text-[#646E68] truncate leading-tight mt-0.5">
                                        {safety.dietarySuitability.summary}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <ChevronDown
                                  className={`w-4 h-4 text-[#646E68] shrink-0 transition-transform duration-150 ${
                                    dietaryAccordionOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              </button>

                              {dietaryAccordionOpen && (
                                <div className="border-t border-[#F1ECE3] bg-[#FAF7F2]/85 px-3 py-2.5 space-y-2 max-h-[50vh] overflow-y-auto overscroll-contain">
                                  <div className="text-xs font-semibold text-[#9E3E14] leading-snug">
                                    Flagged for {activeProfile.name}: {alertSummary}
                                  </div>
                                  {recipeDietaryFlag !== 'none' && (
                                    <DietaryTicks suitability={safety.dietarySuitability} compact />
                                  )}
                                  <DietaryCheckPanel
                                    title={focusedReaderMeta.recipe.title}
                                    ingredients={focusedReaderMeta.dietaryIngredientsList}
                                    profile={activeProfile}
                                    suitability={safety.dietarySuitability}
                                    compact
                                    embedded
                                    onResultChange={setReaderAiDietaryResult}
                                  />
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Collapsible & Scroll-Over Recipe Photo + Metadata Hero */}
                        <div
                          aria-hidden={readerDetailsCollapsed}
                          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                            readerDetailsCollapsed
                              ? 'grid-rows-[0fr] opacity-0 pointer-events-none invisible -mt-2'
                              : 'grid-rows-[1fr] opacity-100'
                          } ${
                            heroShouldStick
                              ? 'md:sticky md:top-[var(--reader-sticky-top,54px)] md:z-0'
                              : 'relative z-10'
                          }`}
                        >
                          <div className="overflow-hidden min-h-0">
                            <section className="bg-white rounded-2xl border border-[#EAE4D9] overflow-hidden">
                              {/* Inline Delete Confirmation Banner */}
                              {saved && confirmRemove && (
                                <div
                                  role="alert"
                                  className="bg-[#C85A28]/10 border-b border-[#C85A28]/25 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                                >
                                  <span className="text-xs font-semibold text-[#8A320C]">
                                    Remove &ldquo;{saved.title}&rdquo; from your Recipe Book?
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmDeleteRecipe(saved.id)}
                                      className="min-h-[34px] px-3 py-1 rounded-lg bg-[#C85A28] text-white text-xs font-bold hover:brightness-110 whitespace-nowrap"
                                    >
                                      Remove
                                    </button>
                                    <button
                                      type="button"
                                      onClick={handleCancelRemove}
                                      className="min-h-[34px] px-3 py-1 rounded-lg bg-white border border-[#DDD6C9] text-[#1E2421] text-xs font-semibold hover:bg-[#FAF7F2] whitespace-nowrap"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Dish Photo Banner with Floating Controls Pill */}
                              {saved && heroPhoto && (
                                <div className="relative overflow-hidden bg-[#FAF7F2] border-b border-[#F1ECE3]">
                                  <img
                                    src={heroPhoto}
                                    alt={saved.title}
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    onError={() => markPhotoBroken(saved.id, heroPhoto)}
                                    className="w-full h-40 sm:h-48 md:h-40 lg:h-44 object-cover block"
                                  />
                                  <div className="absolute bottom-2 right-2 inline-flex items-center rounded-full bg-white/92 backdrop-blur-md border border-[#EAE4D9] shadow-sm divide-x divide-[#EAE4D9] overflow-hidden text-[11px] font-bold">
                                    <button
                                      type="button"
                                      disabled={isSavingDishPhoto}
                                      onClick={() => setReaderPhotoPickerOpen((prev) => !prev)}
                                      className="min-h-[32px] px-2.5 py-1 text-[#1E2421] hover:bg-[#FAF7F2] inline-flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-50"
                                    >
                                      <Camera className="w-3 h-3 text-[#146C43] shrink-0" />
                                      <span>Change photo</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSavingDishPhoto}
                                      onClick={() => handleAssignReaderPhoto(saved, undefined)}
                                      aria-label="Remove dish photo"
                                      title="Remove dish photo"
                                      className="min-h-[32px] px-2.5 py-1 text-[#9E3E14] hover:bg-[#FFF4EE] inline-flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-50"
                                    >
                                      <Trash2 className="w-3 h-3 shrink-0" />
                                      <span>Remove</span>
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Inline Photo Source Picker Strip */}
                              {saved && readerPhotoPickerOpen && (
                                <div className="px-3 py-2 bg-[#FAF7F2] border-b border-[#F1ECE3] flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isSavingDishPhoto}
                                    onClick={() => openDishCamera('reader_photo')}
                                    className="min-h-[34px] px-3 rounded-lg bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
                                  >
                                    <Camera className="w-3.5 h-3.5" />
                                    <span>Take Photo</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingDishPhoto}
                                    onClick={() => triggerDishPhotoPicker('reader')}
                                    className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-[#EFEAE1] disabled:opacity-55 border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1.5"
                                  >
                                    {isSavingDishPhoto ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
                                    ) : (
                                      <ImagePlus className="w-3.5 h-3.5 text-[#146C43]" />
                                    )}
                                    <span>{isSavingDishPhoto ? 'Saving...' : 'Choose Photo'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingDishPhoto}
                                    onClick={() => {
                                      setReaderPhotoPickerOpen(false);
                                      setMassPhotoInitialRecipeId(saved.id);
                                      setIsMassPhotoOpen(true);
                                    }}
                                    className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-[#EFEAE1] disabled:opacity-55 border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1.5"
                                  >
                                    <Globe className="w-3.5 h-3.5 text-[#146C43]" />
                                    <span>Web Photo</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReaderPhotoPickerOpen(false)}
                                    className="ml-auto min-h-[34px] px-2 text-[11px] font-bold text-[#646E68] hover:text-[#1E2421]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              )}

                              {saved && (isAppendingRecipeId === saved.id || appendError) && (
                                <div className="px-3 py-2 bg-[#FAF7F2] border-b border-[#F1ECE3] space-y-1.5">
                                  {isAppendingRecipeId === saved.id && (
                                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#146C43]">
                                      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                        <span className="truncate">
                                          {appendProgressText || 'Merging new page...'}
                                        </span>
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => importAbortRef.current?.abort()}
                                        className="font-extrabold text-[#9E3E14] hover:underline shrink-0"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  )}
                                  {appendError && (
                                    <div
                                      role="alert"
                                      className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-2.5 py-1.5 text-[11px] font-semibold text-[#9E3E14] flex items-center justify-between gap-2"
                                    >
                                      <span>{appendError}</span>
                                      <button
                                        type="button"
                                        onClick={() => setAppendError(null)}
                                        aria-label="Dismiss append error"
                                        className="shrink-0"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Compact Metadata & 1-5 Star Rating Footer */}
                              <div className="px-3 py-2 space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                  <div className="text-[11px] font-medium text-[#646E68] tabular-nums truncate min-w-0">
                                    {saved ? (
                                      <>
                                        {focusedReaderMeta.categoryLabel && (
                                          <>
                                            <span>{focusedReaderMeta.categoryLabel}</span>
                                            <span aria-hidden="true"> · </span>
                                          </>
                                        )}
                                        <span>
                                          Prep {focusedReaderMeta.recipe.prepTimeMinutes}m · Cook{' '}
                                          {focusedReaderMeta.recipe.cookTimeMinutes}m
                                        </span>
                                        <span aria-hidden="true"> · </span>
                                        <span>{focusedReaderMeta.sourceLabel}</span>
                                        {focusedReaderMeta.hasUkConversion && (
                                          <>
                                            <span aria-hidden="true"> · </span>
                                            <span className="font-semibold text-[#B04819]">
                                              {focusedReaderMeta.showOriginal
                                                ? 'Original units'
                                                : 'UK units'}
                                            </span>
                                          </>
                                        )}
                                      </>
                                    ) : (
                                      <>
                                        <span className="font-semibold text-[#146C43]">
                                          Find Recipes
                                        </span>
                                        <span aria-hidden="true"> · </span>
                                        <span>
                                          Prep {focusedReaderMeta.recipe.prepTimeMinutes}m · Cook{' '}
                                          {focusedReaderMeta.recipe.cookTimeMinutes}m
                                        </span>
                                        {focusedReaderMeta.recipe.matchedUserIngredients.length >
                                          0 && (
                                          <>
                                            <span aria-hidden="true"> · </span>
                                            <span>
                                              Uses{' '}
                                              {
                                                focusedReaderMeta.recipe.matchedUserIngredients
                                                  .length
                                              }{' '}
                                              of your items
                                            </span>
                                          </>
                                        )}
                                      </>
                                    )}
                                  </div>

                                  {saved && (
                                    <div
                                      role="group"
                                      aria-label="Rate this recipe"
                                      className="inline-flex items-center gap-0.5 shrink-0"
                                    >
                                      {[1, 2, 3, 4, 5].map((star) => {
                                        const currentRating = saved.rating || 0;
                                        const filled = star <= currentRating;
                                        const isActive = currentRating === star;
                                        return (
                                          <button
                                            key={star}
                                            type="button"
                                            onClick={() => handleRateRecipe(saved, star)}
                                            aria-pressed={isActive}
                                            aria-label={
                                              isActive
                                                ? `Clear ${star}-star rating`
                                                : `Rate ${star} out of 5 stars`
                                            }
                                            title={
                                              isActive
                                                ? 'Tap again to clear rating'
                                                : `Rate ${star} of 5`
                                            }
                                            className="w-6 h-6 rounded-md hover:bg-[#FAF7F2] active:scale-95 flex items-center justify-center transition-transform"
                                          >
                                            <Star
                                              className={`w-3.5 h-3.5 transition-colors ${
                                                filled
                                                  ? 'fill-[#D97706] text-[#D97706]'
                                                  : 'text-[#C8C0B2] hover:text-[#D97706]'
                                              }`}
                                            />
                                          </button>
                                        );
                                      })}
                                      <span className="text-[11px] font-semibold text-[#646E68] pl-1 tabular-nums">
                                        {saved.rating ? `${saved.rating}/5` : 'Rate'}
                                      </span>
                                    </div>
                                  )}
                                </div>

                                {focusedReaderMeta.recipe.summary && (
                                  <p className="text-xs text-[#646E68] leading-snug line-clamp-2">
                                    {focusedReaderMeta.recipe.summary}
                                  </p>
                                )}

                                {saved &&
                                  (householdMembers.length > 0 ||
                                    (saved.taggedMembers && saved.taggedMembers.length > 0)) && (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#F1ECE2]">
                                      <span className="text-[11px] font-bold text-[#646E68] pr-0.5">
                                        For:
                                      </span>
                                      {householdMembers.map((member) => {
                                        const isTagged = Boolean(
                                          saved.taggedMembers?.some(
                                            (t) => t.memberId === member.memberId
                                          )
                                        );
                                        const cStyle = getFamilyMemberColorStyle(
                                          member.colour || member.colorKey
                                        );
                                        return (
                                          <button
                                            key={member.memberId}
                                            type="button"
                                            onClick={() =>
                                              handleToggleRecipeMemberTag(saved, member)
                                            }
                                            aria-pressed={isTagged}
                                            style={
                                              isTagged
                                                ? {
                                                    backgroundColor: cStyle.softBadgeRgba,
                                                    color: cStyle.textHex,
                                                    borderColor: cStyle.swatchHex,
                                                  }
                                                : undefined
                                            }
                                            className={`min-h-[28px] px-2.5 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 transition-colors ${
                                              isTagged
                                                ? ''
                                                : 'bg-[#FAF7F2] border-[#E6DFD3] text-[#4B544F] hover:border-[#C8BFB0]'
                                            }`}
                                          >
                                            <span
                                              aria-hidden="true"
                                              className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                                              style={{ backgroundColor: cStyle.swatchHex }}
                                            />
                                            <span>{member.name}</span>
                                            {member.role === 'child' && (
                                              <span className="text-[9px] font-semibold opacity-75">
                                                Child
                                              </span>
                                            )}
                                          </button>
                                        );
                                      })}
                                      {(saved.taggedMembers || [])
                                        .filter(
                                          (t) =>
                                            !householdMembers.some((m) => m.memberId === t.memberId)
                                        )
                                        .map((orphanTag) => (
                                          <span
                                            key={orphanTag.memberId}
                                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-[#FAF7F2] border-[#E6DFD3] text-[#4B544F]"
                                          >
                                            For {orphanTag.name}
                                          </span>
                                        ))}
                                      {householdName && (
                                        <span className="text-[10px] font-medium text-[#7A847D] ml-auto">
                                          {householdName}
                                        </span>
                                      )}
                                    </div>
                                  )}
                              </div>

                              {/* Quiet Dietary Profile Safe Accordion tucked inside collapsible hero */}
                              {safety && isSafe && (
                                <div className="border-t border-[#F1ECE3]">
                                  <button
                                    type="button"
                                    onClick={() => setDietaryAccordionOpen((prev) => !prev)}
                                    aria-expanded={dietaryAccordionOpen}
                                    className="w-full min-h-[38px] px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-[#FAF7F2]/80 transition-colors"
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
                                      <div className="text-[11px] font-bold truncate text-[#1E2421]">
                                        Dietary Profile: Safe
                                        {dietShortLabel
                                          ? ` (${dietShortLabel})`
                                          : ` for ${activeProfile.name}`}
                                        {safety.dietarySuitability.summary && (
                                          <span className="font-normal text-[#646E68]">
                                            {' '}
                                            · {safety.dietarySuitability.summary}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    <ChevronDown
                                      className={`w-3.5 h-3.5 text-[#646E68] shrink-0 transition-transform duration-150 ${
                                        dietaryAccordionOpen ? 'rotate-180' : ''
                                      }`}
                                    />
                                  </button>

                                  {dietaryAccordionOpen && (
                                    <div className="border-t border-[#F1ECE3] bg-[#FAF7F2]/65 px-3 py-2.5 space-y-2">
                                      {recipeDietaryFlag !== 'none' && (
                                        <DietaryTicks
                                          suitability={safety.dietarySuitability}
                                          compact
                                        />
                                      )}
                                      <DietaryCheckPanel
                                        title={focusedReaderMeta.recipe.title}
                                        ingredients={focusedReaderMeta.dietaryIngredientsList}
                                        profile={activeProfile}
                                        suitability={safety.dietarySuitability}
                                        compact
                                        embedded
                                        onResultChange={setReaderAiDietaryResult}
                                      />
                                    </div>
                                  )}
                                </div>
                              )}
                            </section>
                          </div>
                        </div>
                      </>
                    );
                  })()}

                  <ExpandedRecipeBody
                    variant={focusedReaderMeta.variant}
                    recipe={focusedReaderMeta.recipe}
                    activeMode={focusedReaderMeta.activeMode}
                    addedNotice={focusedReaderMeta.addedNotice}
                    targetServings={focusedReaderMeta.targetServings}
                    activeVariation={focusedReaderMeta.activeVariation}
                    hasVariations={focusedReaderMeta.hasVariations}
                    checklistNameSet={checklistNameSet}
                    activeShopListLabel={activeShopListLabel}
                    recipeListCount={focusedReaderMeta.recipeShopCount}
                    coveredBasket={
                      focusedReaderMeta.variant === 'find' ? selectedIngredients : EMPTY_BASKET
                    }
                    unitView={focusedReaderMeta.unitView}
                    isCopycat={
                      focusedReaderMeta.savedRecipe
                        ? isCopycatRecipe(focusedReaderMeta.savedRecipe)
                        : false
                    }
                    onTriggerAppend={handleTriggerAppendStable}
                    onUpdateServings={updateTargetServings}
                    onChangeUnitView={handleChangeUnitView}
                    onChangeVariation={handleChangeVariation}
                    onChangeSwapMode={handleChangeSwapMode}
                    onAddNeeded={handleAddNeededForRecipe}
                    onOpenAddIngredientsPicker={handleOpenAddIngredientsPicker}
                    onOpenRecipeShopList={handleOpenRecipeShopList}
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

                {/* Landscape / Tablet+ Pinned Independently Scrollable Cooking Timers */}
                <aside
                  aria-label="Pinned cooking timers"
                  className="hidden md:block md:col-span-4 lg:col-span-3 md:h-full md:min-h-0 md:overflow-y-auto md:overscroll-contain md:pr-0.5"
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
            className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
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
                <div className="rounded-2xl bg-[#E7F2EC]/60 border border-[#146C43]/25 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] text-[#1E2421] min-w-0 flex-1">
                      <span className="font-extrabold">Missing pages?</span> Append up to{' '}
                      {MAX_RECIPE_IMPORT_PAGES} photos, screenshots, or PDFs — auto-batched and
                      merged cleanly.
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(isAppendingRecipeId)}
                        onClick={() => triggerAppendCameraToRecipe(customDraft.id!)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Take Pages</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(isAppendingRecipeId)}
                        onClick={() => triggerAppendToRecipe(customDraft.id!)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white hover:bg-[#FAF7F2] disabled:opacity-50 border border-[#146C43]/30 text-[#146C43] text-[11px] font-extrabold inline-flex items-center gap-1.5"
                      >
                        {isAppendingRecipeId === customDraft.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Merging...</span>
                          </>
                        ) : (
                          <>
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>Choose Files</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                  {isAppendingRecipeId === customDraft.id && (
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-white/90 border border-[#146C43]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#146C43]">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="truncate">
                          {appendProgressText || 'Merging new pages...'}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => importAbortRef.current?.abort()}
                        className="font-extrabold text-[#9E3E14] hover:underline shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  {appendError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/35 px-2.5 py-1.5 text-[11px] font-semibold text-[#9E3E14] flex items-center justify-between gap-2"
                    >
                      <span>{appendError}</span>
                      <button
                        type="button"
                        onClick={() => setAppendError(null)}
                        aria-label="Dismiss error"
                        className="shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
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

              {/* Optional Dish Photo */}
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 flex items-center gap-3">
                {sanitizeRecipePhotoUrl(customDraft.photoUrl) && (
                  <img
                    src={sanitizeRecipePhotoUrl(customDraft.photoUrl)}
                    alt="Recipe dish preview"
                    className="w-16 h-16 rounded-xl object-cover border border-[#DDD6C9] shrink-0 bg-white"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-[11px] font-extrabold text-[#1E2421]">
                    Dish photo <span className="font-semibold text-[#646E68]">(optional)</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isSavingDishPhoto}
                      onClick={() => openDishCamera('editor_photo')}
                      className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#146C43]" />
                      <span>Take Photo</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSavingDishPhoto}
                      onClick={() => triggerDishPhotoPicker('editor')}
                      className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      {isSavingDishPhoto ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
                      ) : (
                        <ImagePlus className="w-3.5 h-3.5 text-[#146C43]" />
                      )}
                      <span>{customDraft.photoUrl ? 'Change' : 'Choose Photo'}</span>
                    </button>
                    {customDraft.id && (
                      <button
                        type="button"
                        disabled={isSavingDishPhoto}
                        onClick={() => {
                          setMassPhotoInitialRecipeId(customDraft.id!);
                          setIsMassPhotoOpen(true);
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <Globe className="w-3.5 h-3.5 text-[#146C43]" />
                        <span>Web Photo</span>
                      </button>
                    )}
                    {customDraft.photoUrl && (
                      <button
                        type="button"
                        disabled={isSavingDishPhoto}
                        onClick={() =>
                          setCustomDraft((prev) => ({ ...prev, photoUrl: undefined }))
                        }
                        className="min-h-[34px] px-2 rounded-lg text-[11px] font-bold text-[#9E3E14] hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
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
                    Optional flag
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'favourite', label: 'Favourite' },
                        { id: 'try_later', label: 'Try Later' },
                      ] as const
                    ).map((opt) => {
                      const active = customDraft.bookStatus === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setCustomDraft((prev) => ({
                              ...prev,
                              bookStatus: prev.bookStatus === opt.id ? 'saved' : opt.id,
                            }))
                          }
                          className={`min-h-[40px] px-2.5 py-1 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors ${
                            active
                              ? opt.id === 'favourite'
                                ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#B04819]'
                                : 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                              : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#646E68]'
                          }`}
                        >
                          {opt.id === 'favourite' ? (
                            <Heart
                              className={`w-3 h-3 ${active ? 'fill-[#C85A28] text-[#C85A28]' : ''}`}
                            />
                          ) : (
                            <Bookmark
                              className={`w-3 h-3 ${active ? 'fill-[#146C43]' : ''}`}
                            />
                          )}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Optional 1-5 Star Rating */}
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2">
                <span className="text-[11px] font-bold text-[#646E68]">
                  Rating <span className="font-semibold">(optional)</span>
                </span>
                <div className="flex items-center gap-0.5" role="group" aria-label="Recipe rating">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const current = customDraft.rating || 0;
                    const filled = star <= current;
                    const isActive = current === star;
                    return (
                      <button
                        key={star}
                        type="button"
                        aria-pressed={isActive}
                        aria-label={
                          isActive
                            ? `Clear ${star}-star rating`
                            : `Rate ${star} out of 5 stars`
                        }
                        onClick={() =>
                          setCustomDraft((prev) => ({
                            ...prev,
                            rating: prev.rating === star ? undefined : star,
                          }))
                        }
                        className="min-w-[32px] min-h-[32px] rounded-lg hover:bg-white flex items-center justify-center transition-colors"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            filled ? 'fill-[#D97706] text-[#D97706]' : 'text-[#C8C0B2]'
                          }`}
                        />
                      </button>
                    );
                  })}
                  {customDraft.rating ? (
                    <span className="text-[11px] font-bold text-[#B45309] pl-1 tabular-nums">
                      {customDraft.rating}/5
                    </span>
                  ) : null}
                </div>
              </div>

              {householdMembers.length > 0 && (
                <div className="bg-[#FAF7F2] border border-[#EAE4D9] rounded-xl px-3 py-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#4B544F]">
                      Tag household member
                    </span>
                    {householdName && (
                      <span className="text-[10px] font-semibold text-[#646E68]">
                        {householdName}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {householdMembers.map((member) => {
                      const activeTags = customDraft.taggedMembers || [];
                      const isTagged = activeTags.some((t) => t.memberId === member.memberId);
                      const cStyle = getFamilyMemberColorStyle(member.colour || member.colorKey);
                      return (
                        <button
                          key={member.memberId}
                          type="button"
                          aria-pressed={isTagged}
                          onClick={() =>
                            setCustomDraft((prev) => {
                              const current = prev.taggedMembers || [];
                              const exists = current.some((t) => t.memberId === member.memberId);
                              return {
                                ...prev,
                                taggedMembers: exists
                                  ? current.filter((t) => t.memberId !== member.memberId)
                                  : [...current, { memberId: member.memberId, name: member.name }],
                              };
                            })
                          }
                          style={
                            isTagged
                              ? {
                                  backgroundColor: cStyle.softBadgeRgba,
                                  color: cStyle.textHex,
                                  borderColor: cStyle.swatchHex,
                                }
                              : undefined
                          }
                          className={`min-h-[30px] px-2.5 py-1 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 transition-colors ${
                            isTagged
                              ? ''
                              : 'bg-white border-[#E2DACD] text-[#4B544F] hover:border-[#C8BFB0]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                            style={{ backgroundColor: cStyle.swatchHex }}
                          />
                          <span>{member.name}</span>
                          {member.role === 'child' && (
                            <span className="text-[9px] font-semibold opacity-75">Child</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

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
          <div className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl">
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

              {shareModalContext.photoUrl && (() => {
                const thumbUrl = getDisplayPhotoUrl(
                  shareModalContext.recipe.id,
                  shareModalContext.photoUrl
                );
                const isInlinePhoto = /^data:image\//i.test(shareModalContext.photoUrl);
                const inlineOfflineDisabled = !shareBusy && !shareCloudId && isInlinePhoto;
                const toggleDisabled = shareBusy || sharePhotoUpdating || inlineOfflineDisabled;
                const isChecked = shareIncludePhoto && !inlineOfflineDisabled;
                const caption = sharePhotoUpdating
                  ? 'Updating shared link...'
                  : inlineOfflineDisabled
                    ? 'Sign in to include uploaded photos in a short cloud link.'
                    : isChecked
                      ? 'Shown when opened and saved to their Recipe Book.'
                      : 'Hidden from this shared link.';

                return (
                  <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {thumbUrl && (
                        <img
                          src={thumbUrl}
                          alt={shareModalContext.recipe.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            markPhotoBroken(
                              shareModalContext.recipe.id,
                              shareModalContext.photoUrl!
                            )
                          }
                          className={`w-12 h-12 rounded-xl object-cover border border-[#EAE4D9] shrink-0 transition-opacity ${
                            isChecked ? 'opacity-100' : 'opacity-45'
                          }`}
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-[#1E2421] flex items-center gap-1.5">
                          <span>Include recipe photo</span>
                          {sharePhotoUpdating && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43] shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-[#646E68] leading-snug">{caption}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isChecked}
                      aria-label="Include recipe photo"
                      disabled={toggleDisabled}
                      onClick={() => void handleToggleSharePhoto(!isChecked)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0 disabled:opacity-50"
                    >
                      <span
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                          isChecked ? 'bg-[#146C43]' : 'bg-[#CFC8BA]'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                            isChecked ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                );
              })()}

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
          <div className="w-full sm:max-w-lg max-h-[85dvh] bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl flex flex-col overflow-hidden">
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
            className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl"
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
                Checks allergens against {activeProfile.name} and converts cups, °F, and US terms automatically.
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

      {/* Photo / PDF / JSON File Import Modal */}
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
          <div
            className={`w-full sm:max-w-md max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-3xl border shadow-2xl flex flex-col overflow-hidden transition-colors ${
              isDragOverImport ? 'border-[#146C43] ring-2 ring-[#146C43]/30' : 'border-[#EAE4D9]'
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!isDragOverImport) setIsDragOverImport(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setIsDragOverImport(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOverImport(false);
              const droppedFiles = Array.from(e.dataTransfer.files || []);
              if (droppedFiles.length > 0) {
                setOcrImportTab('files');
                void handleImportFilesList(droppedFiles);
              }
            }}
          >
            <div className="px-4 py-3.5 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2] shrink-0">
              <h3
                id="ocr-import-modal-title"
                className="text-sm font-extrabold text-[#1E2421]"
              >
                Import Photo or File
              </h3>
              <button
                type="button"
                onClick={() => {
                  setBookActionPanel('none');
                  setStagedImportFiles([]);
                  setStagedCustomTitle('');
                  setPastedRecipeText('');
                  setPastedRecipeTitle('');
                  setOcrImportTab('files');
                  setJsonQueue([]);
                  setJsonImportWarnings([]);
                  setIsDragOverImport(false);
                }}
                aria-label="Close recipe upload"
                className="min-w-[40px] min-h-[40px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              {jsonQueue.length === 0 && (
                <div
                  role="tablist"
                  aria-label="Recipe import source"
                  className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ocrImportTab === 'files'}
                    disabled={isImportingOcr}
                    onClick={() => {
                      setOcrImportTab('files');
                      setBookImportError(null);
                    }}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                      ocrImportTab === 'files'
                        ? 'bg-white text-[#146C43] border border-[#146C43]/25 shadow-xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    Photos / Files
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ocrImportTab === 'paste'}
                    disabled={isImportingOcr}
                    onClick={() => {
                      setOcrImportTab('paste');
                      setBookImportError(null);
                    }}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                      ocrImportTab === 'paste'
                        ? 'bg-white text-[#146C43] border border-[#146C43]/25 shadow-xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    Paste Text / JSON
                  </button>
                </div>
              )}

              {ocrImportTab === 'paste' && jsonQueue.length === 0 ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-[#646E68]">
                    Paste recipe text from Google Lens, notes, or a website — or paste a{' '}
                    <span className="font-semibold text-[#1E2421]">.cinnanone.json</span> recipe
                    bundle — offline with zero AI credits.
                  </p>
                  <input
                    type="text"
                    value={pastedRecipeTitle}
                    onChange={(e) => setPastedRecipeTitle(e.target.value)}
                    placeholder="Optional recipe title (ignored for JSON)"
                    aria-label="Optional pasted recipe title"
                    className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 text-xs text-[#1E2421] outline-none"
                  />
                  <textarea
                    value={pastedRecipeText}
                    onChange={(e) => setPastedRecipeText(e.target.value)}
                    placeholder={'Title\nServes 4\n\nIngredients:\n- 200g plain flour\n- 2 eggs\n\nMethod:\n1. Mix together and bake at 180°C for 25 mins.'}
                    aria-label="Paste recipe text or JSON"
                    rows={9}
                    className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl p-3 text-xs text-[#1E2421] leading-relaxed outline-none resize-y"
                  />
                  <button
                    type="button"
                    disabled={pastedRecipeText.trim().length < 10}
                    onClick={() => void handleParsePastedRecipeText()}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <span>
                      {looksLikeJsonText(pastedRecipeText)
                        ? 'Preview JSON Recipes (No AI)'
                        : 'Parse & Save Recipe (No AI)'}
                    </span>
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-xs text-[#646E68]">
                    Select or drop up to {MAX_RECIPE_IMPORT_PAGES} photos, PDFs, text files, or
                    CinnaNone backup bundles (<span className="font-semibold text-[#1E2421]">.cinnanone.json</span> /{' '}
                    <span className="font-semibold text-[#1E2421]">.json</span>).
                  </p>

                  {isDragOverImport && (
                    <div className="rounded-xl border border-dashed border-[#146C43] bg-[#146C43]/8 px-3 py-2 text-center text-xs font-bold text-[#146C43]">
                      Drop files to import
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={
                    isImportingOcr ||
                    isStagingFiles ||
                    isParsingJsonFiles ||
                    stagedImportFiles.length >= MAX_RECIPE_IMPORT_PAGES
                  }
                  onClick={() => {
                    setBookImportError(null);
                    setBookNotice(null);
                    setCameraTarget('ocr');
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
                    {stagedImportFiles.length > 0 ? 'Take More Photos' : 'Take Photos'}
                  </span>
                </button>

                {/* Unrestricted file picker ensures Android/iOS never grey out .cinnanone.json / .json */}
                <label
                  className={`min-h-[44px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isImportingOcr ||
                    isStagingFiles ||
                    isParsingJsonFiles ||
                    stagedImportFiles.length >= MAX_RECIPE_IMPORT_PAGES
                      ? 'opacity-55 pointer-events-none'
                      : ''
                  }`}
                >
                  <input
                    type="file"
                    multiple
                    disabled={
                      isImportingOcr ||
                      isStagingFiles ||
                      isParsingJsonFiles ||
                      stagedImportFiles.length >= MAX_RECIPE_IMPORT_PAGES
                    }
                    onChange={handleStageOcrFiles}
                    className="sr-only"
                  />
                  {isStagingFiles || isParsingJsonFiles ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#146C43]" />
                  ) : (
                    <>
                      <ImagePlus className="w-4 h-4 text-[#146C43] shrink-0" />
                      <FileText className="w-4 h-4 text-[#C85A28] shrink-0" />
                    </>
                  )}
                  <span className="truncate">
                    {isParsingJsonFiles
                      ? 'Reading JSON...'
                      : stagedImportFiles.length > 0
                        ? 'Add Files'
                        : 'Choose Files'}
                  </span>
                </label>
              </div>

              {jsonQueue.length > 0 && (() => {
                const readyCount = jsonQueue.filter((item) => !item.isDuplicate).length;
                const duplicateCount = jsonQueue.length - readyCount;
                const photoCount = jsonQueue.filter(
                  (item) => !item.isDuplicate && item.hasPhoto
                ).length;

                return (
                  <div className="space-y-2.5 pt-2 border-t border-[#F1ECE3]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-extrabold text-[#1E2421] tabular-nums">
                          Ready to Import ({readyCount} new
                          {duplicateCount > 0 ? ` · ${duplicateCount} skipped` : ''})
                        </div>
                        {photoCount > 0 && (
                          <div className="text-[10px] font-semibold text-[#646E68] tabular-nums">
                            Includes {photoCount} dish {photoCount === 1 ? 'photo' : 'photos'}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setJsonQueue([]);
                          setJsonImportWarnings([]);
                        }}
                        className="text-[11px] font-bold text-[#9E3E14] hover:underline shrink-0"
                      >
                        Clear
                      </button>
                    </div>

                    {jsonImportWarnings.length > 0 && (
                      <div className="rounded-xl bg-[#FFF4EE] border border-[#C85A28]/25 px-2.5 py-1.5 text-[11px] font-semibold text-[#9E3E14] space-y-0.5">
                        {jsonImportWarnings.slice(0, 3).map((warn, idx) => (
                          <p key={idx}>{warn}</p>
                        ))}
                        {jsonImportWarnings.length > 3 && (
                          <p>+{jsonImportWarnings.length - 3} more skipped entries.</p>
                        )}
                      </div>
                    )}

                    <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
                      {jsonQueue.map((item) => (
                        <div
                          key={item.queueId}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                            item.isDuplicate
                              ? 'bg-[#FAF7F2]/60 border-[#EAE4D9] text-[#646E68]'
                              : 'bg-[#FAF7F2] border-[#EAE4D9] text-[#1E2421]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className={`font-bold truncate ${
                                item.isDuplicate ? 'line-through opacity-75' : ''
                              }`}
                            >
                              {item.recipe.title}
                            </div>
                            <div className="text-[10px] text-[#646E68] truncate tabular-nums">
                              {item.recipe.category || 'Other'} · {item.recipe.ingredients.length}{' '}
                              ingredients · {item.recipe.steps.length} steps
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1.5 shrink-0 text-[10px] font-bold">
                            {!item.isDuplicate &&
                              typeof item.recipe.rating === 'number' &&
                              item.recipe.rating >= 1 &&
                              item.recipe.rating <= 5 && (
                                <span
                                  aria-label={`Rated ${Math.round(item.recipe.rating)} of 5`}
                                  className="inline-flex items-center gap-0.5 text-[#B45309] tabular-nums"
                                >
                                  <Star className="w-2.5 h-2.5 fill-[#D97706] text-[#D97706]" />
                                  {Math.round(item.recipe.rating)}
                                </span>
                              )}
                            {item.hasPhoto && !item.isDuplicate && (
                              <Camera
                                className="w-3 h-3 text-[#146C43]"
                                aria-label="Includes photo"
                              />
                            )}
                            {item.isDuplicate ? (
                              <span className="text-[#9E3E14]">Duplicate · skip</span>
                            ) : (
                              <span className="text-[#146C43]">New</span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>

                    {readyCount > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#646E68]">Optional flag</span>
                        <div
                          role="group"
                          aria-label="Imported recipe default flag"
                          className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#FAF7F2] border border-[#EAE4D9]"
                        >
                          {(
                            [
                              { id: 'saved', label: 'Keep' },
                              { id: 'try_later', label: 'Try Later' },
                              { id: 'favourite', label: 'Favourite' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setJsonShelf(opt.id)}
                              className={`min-h-[30px] px-2 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                                jsonShelf === opt.id
                                  ? 'bg-white text-[#146C43] border border-[#146C43]/25'
                                  : 'text-[#646E68]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <p className="text-[11px] text-[#646E68] leading-snug">
                      Imported offline with fresh IDs and zero AI credits. Duplicates already in
                      your Recipe Book are skipped automatically.
                    </p>

                    <button
                      type="button"
                      disabled={isParsingJsonFiles}
                      onClick={handleImportJsonQueue}
                      className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      {readyCount === 0 ? (
                        <span>Done (Skip {duplicateCount} Duplicates)</span>
                      ) : (
                        <>
                          <FileText className="w-4 h-4 shrink-0" />
                          <span>
                            Save {readyCount} {readyCount === 1 ? 'Recipe' : 'Recipes'} (No AI)
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })()}

              {stagedImportFiles.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-[#F1ECE3]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-[#1E2421] tabular-nums">
                      Staged Pages ({stagedImportFiles.length}/{MAX_RECIPE_IMPORT_PAGES})
                      {stagedImportFiles.length > OCR_COMBINE_BATCH_SIZE &&
                        ocrBatchMode === 'combine' && (
                          <span className="ml-1.5 font-semibold text-[#146C43]">
                            · Auto-batched ({Math.ceil(stagedImportFiles.length / OCR_COMBINE_BATCH_SIZE)} batches)
                          </span>
                        )}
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

                  {stagedImportFiles.length > 1 && (
                    <div
                      role="group"
                      aria-label="Multiple files import mode"
                      className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9]"
                    >
                      <button
                        type="button"
                        disabled={isImportingOcr}
                        onClick={() => setOcrBatchMode('combine')}
                        className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                          ocrBatchMode === 'combine'
                            ? 'bg-white text-[#146C43] border border-[#146C43]/25 shadow-xs'
                            : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        Combine into 1
                      </button>
                      <button
                        type="button"
                        disabled={isImportingOcr}
                        onClick={() => setOcrBatchMode('separate')}
                        className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                          ocrBatchMode === 'separate'
                            ? 'bg-white text-[#146C43] border border-[#146C43]/25 shadow-xs'
                            : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        Separate recipes
                      </button>
                    </div>
                  )}

                  {!(stagedImportFiles.length > 1 && ocrBatchMode === 'separate') && (
                    <input
                      type="text"
                      value={stagedCustomTitle}
                      onChange={(e) => setStagedCustomTitle(e.target.value)}
                      disabled={isImportingOcr}
                      placeholder="Optional recipe title"
                      aria-label="Optional recipe title"
                      className="w-full min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 text-xs text-[#1E2421] outline-none"
                    />
                  )}

                  <div className="space-y-1.5">
                    <div
                      role="group"
                      aria-label="Recipe scan mode"
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9]"
                    >
                      {(
                        [
                          { id: 'local', label: 'No AI', icon: 'local' },
                          { id: 'auto', label: 'Standard AI', icon: 'ai' },
                          { id: 'deep', label: 'Deep AI', icon: 'ai' },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          disabled={isImportingOcr}
                          onClick={() => setOcrScanMode(mode.id)}
                          className={`min-h-[34px] px-2 rounded-lg text-[11px] font-bold transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                            ocrScanMode === mode.id
                              ? 'bg-white text-[#146C43] border border-[#146C43]/25 shadow-xs'
                              : 'text-[#646E68] hover:text-[#1E2421]'
                          }`}
                        >
                          {mode.icon === 'ai' && (
                            <Sparkles className="w-3 h-3 shrink-0" />
                          )}
                          <span>{mode.label}</span>
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-[#646E68] leading-snug px-0.5">
                      {ocrScanMode === 'local'
                        ? 'Runs free on-device OCR in your browser (no AI credits). Best for clear printed text; slower on pastel or handwritten cards.'
                        : ocrScanMode === 'deep'
                          ? 'Two-step AI reader for pastel cards, decorative fonts, handwriting, or 2-column screenshots.'
                          : 'Fast single-pass AI reader with UK unit conversion and dietary swap suggestions.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isImportingOcr || isStagingFiles}
                    onClick={() => handleExtractStagedFiles()}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    {isImportingOcr ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span className="truncate">
                          {ocrProgressText ||
                            (importingFileName
                              ? `Reading ${importingFileName}...`
                              : 'Extracting Recipe...')}
                        </span>
                      </>
                    ) : (
                      <span>
                        {stagedImportFiles.length > 1
                          ? ocrBatchMode === 'separate'
                            ? `Extract & Save ${stagedImportFiles.length} Separate Recipes`
                            : `Extract & Combine (${stagedImportFiles.length} Files)`
                          : ocrScanMode === 'local'
                            ? 'Scan On-Device & Save (No AI)'
                            : ocrScanMode === 'deep'
                              ? 'Deep Scan & Save Recipe'
                              : 'Extract & Save Recipe'}
                      </span>
                    )}
                  </button>

                  {isImportingOcr && (
                    <div className="space-y-1.5">
                      {ocrBatchProgress && ocrBatchProgress.total > 1 && (
                        <div className="h-1.5 w-full rounded-full bg-[#EFEAE1] overflow-hidden">
                          <div
                            className="h-full bg-[#146C43] transition-all duration-300"
                            style={{
                              width: `${Math.max(
                                10,
                                Math.round(
                                  ((ocrBatchProgress.current - 0.35) / ocrBatchProgress.total) * 100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="text-[11px] text-[#646E68] truncate tabular-nums">
                          {importingFileName ? importingFileName : 'Working...'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            importAbortRef.current?.abort();
                          }}
                          className="text-[11px] font-bold text-[#9E3E14] hover:underline shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
                </>
              )}

              {bookImportError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2.5 text-xs text-[#9E3E14] font-semibold space-y-2"
                >
                  <p>{bookImportError}</p>
                  {ocrImportTab === 'files' && stagedImportFiles.length > 0 && !isImportingOcr && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleExtractStagedFiles(ocrScanMode)}
                        className="min-h-[34px] px-3 rounded-lg bg-white border border-[#C85A28]/35 text-[#9E3E14] hover:bg-[#FFF8F4] text-[11px] font-extrabold inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Try Again</span>
                      </button>
                      {lastOcrAttemptMode !== 'local' && (
                        <button
                          type="button"
                          onClick={() => handleExtractStagedFiles('local')}
                          className="min-h-[34px] px-3 rounded-lg bg-[#146C43] hover:bg-[#198251] text-white text-[11px] font-extrabold inline-flex items-center gap-1"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Use On-Device (No AI)</span>
                        </button>
                      )}
                      {lastOcrAttemptMode !== 'deep' && !/credits are depleted|402/i.test(bookImportError) && (
                        <button
                          type="button"
                          onClick={() => handleExtractStagedFiles('deep')}
                          className="min-h-[34px] px-3 rounded-lg bg-[#146C43] hover:bg-[#198251] text-white text-[11px] font-extrabold inline-flex items-center gap-1"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Try AI Deep Scan</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PER-RECIPE SHOPPING LIST POPUP MODAL */}
      {recipeListModalTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recipe-shop-list-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setRecipeListModalTarget(null);
            }
          }}
        >
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2]">
              <div className="min-w-0">
                <h2
                  id="recipe-shop-list-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  {recipeListModalTarget.recipe.title}
                </h2>
                <p className="text-[11px] text-[#646E68] truncate tabular-nums">
                  {activeShopListLabel} · {recipeListPopupEntries.filter((e) => !e.checked).length} to buy
                  {recipeListPopupEntries.some((e) => e.checked)
                    ? ` · ${recipeListPopupEntries.filter((e) => e.checked).length} bought`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecipeListModalTarget(null)}
                aria-label="Close recipe shopping list"
                className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              {recipeListPopupEntries.length === 0 ? (
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-5 text-center space-y-2.5">
                  <ShoppingBasket className="w-7 h-7 text-[#8C948F] mx-auto" />
                  <p className="text-xs font-bold text-[#1E2421]">
                    No items from this recipe on {activeShopListLabel} yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      handleAddNeededForRecipe(
                        recipeListModalTarget.recipe,
                        recipeListModalTarget.coverBasket
                      );
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Needed Ingredients</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden">
                  {recipeListPopupEntries.map((entry) => (
                    <div
                      key={`${entry.kind}_${entry.id}`}
                      className={`px-3 py-2 flex items-center justify-between gap-2 ${
                        entry.checked ? 'bg-[#FAF7F2]/60 opacity-75' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleTogglePopupShopItem(entry)}
                        aria-pressed={entry.checked}
                        aria-label={
                          entry.checked
                            ? `Mark ${entry.name} as needed`
                            : `Mark ${entry.name} as bought`
                        }
                        className="flex items-center gap-2.5 min-w-0 flex-1 min-h-[44px] text-left"
                      >
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            entry.checked
                              ? 'bg-[#146C43] border-[#146C43] text-white'
                              : 'bg-white border-[#C8C0B2]'
                          }`}
                        >
                          {entry.checked && <Check className="w-3.5 h-3.5" />}
                        </span>
                        <span className="min-w-0">
                          <span
                            className={`text-xs font-bold block truncate ${
                              entry.checked
                                ? 'line-through text-[#646E68]'
                                : 'text-[#1E2421]'
                            }`}
                          >
                            {entry.name}
                          </span>
                          {(entry.amount || entry.quantityCount > 1 || entry.addedByName) && (
                            <span className="text-[11px] text-[#646E68] block truncate tabular-nums">
                              {[
                                entry.amount,
                                entry.quantityCount > 1 ? `Qty ${entry.quantityCount}` : '',
                                entry.addedByName ? `By ${entry.addedByName}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          )}
                        </span>
                      </button>

                      {entry.canDelete && (
                        <button
                          type="button"
                          onClick={() => handleRemovePopupShopItem(entry)}
                          aria-label={`Remove ${entry.name} from ${activeShopListLabel}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl text-[#8C948F] hover:text-[#9E3E14] hover:bg-[#FAF7F2] flex items-center justify-center shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-[#EAE4D9] bg-[#FAF7F2] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleAddNeededForRecipe(
                      recipeListModalTarget.recipe,
                      recipeListModalTarget.coverBasket
                    )
                  }
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Missing</span>
                </button>
                {recipeListPopupEntries.some((e) => e.checked && e.canDelete) && (
                  <button
                    type="button"
                    onClick={handleClearCheckedPopupItems}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#9E3E14]"
                  >
                    Clear Checked
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleOpenChecklistTab}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5 ml-auto"
              >
                <ShoppingBasket className="w-3.5 h-3.5" />
                <span>Open Full Shop</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD INGREDIENTS TO LIST PICKER MODAL (MEMBER + INGREDIENT CHECKLIST + OPTIONAL FOOD EVENT DATE) */}
      {ingredientPickerState && (() => {
        const tickedCount = ingredientPickerState.items.filter((i) => i.checked).length;
        const allTicked =
          ingredientPickerState.items.length > 0 &&
          tickedCount === ingredientPickerState.items.length;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-ingredients-picker-title"
            className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-[#1E2421]/60 backdrop-blur-xs p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !ingredientPickerState.isSubmitting) {
                setIngredientPickerState(null);
              }
            }}
          >
            <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-[#EAE4D9] flex items-center justify-between gap-2 bg-[#FAF7F2]">
                <div className="min-w-0">
                  <h2
                    id="add-ingredients-picker-title"
                    className="text-sm font-extrabold text-[#1E2421] truncate"
                  >
                    Add Ingredients to List
                  </h2>
                  <p className="text-[11px] text-[#646E68] truncate">
                    {ingredientPickerState.recipe.title} → {activeShopListLabel}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={ingredientPickerState.isSubmitting}
                  onClick={() => setIngredientPickerState(null)}
                  aria-label="Close ingredient picker"
                  className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-4">
                {ingredientPickerState.error && (
                  <div
                    role="alert"
                    className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/35 px-3 py-2 text-xs font-semibold text-[#9E3E14]"
                  >
                    {ingredientPickerState.error}
                  </div>
                )}

                {/* Household Member Selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#1E2421]">
                      Tag under person&apos;s name
                    </span>
                    {householdName && (
                      <span className="text-[10px] font-semibold text-[#646E68]">
                        {householdName}
                      </span>
                    )}
                  </div>
                  {householdMembers.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={ingredientPickerState.selectedMemberId === ''}
                        onClick={() =>
                          setIngredientPickerState((prev) =>
                            prev ? { ...prev, selectedMemberId: '' } : null
                          )
                        }
                        className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold border transition-colors ${
                          ingredientPickerState.selectedMemberId === ''
                            ? 'bg-[#E7F2EC] border-[#146C43] text-[#146C43]'
                            : 'bg-[#FAF7F2] border-[#E4DDD0] text-[#4B544F] hover:border-[#C8BFB0]'
                        }`}
                      >
                        Everyone / Shared
                      </button>
                      {householdMembers.map((member) => {
                        const isSelected =
                          ingredientPickerState.selectedMemberId === member.memberId;
                        const cStyle = getFamilyMemberColorStyle(
                          member.colour || member.colorKey
                        );
                        return (
                          <button
                            key={member.memberId}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() =>
                              setIngredientPickerState((prev) =>
                                prev ? { ...prev, selectedMemberId: member.memberId } : null
                              )
                            }
                            style={
                              isSelected
                                ? {
                                    backgroundColor: cStyle.softBadgeRgba,
                                    color: cStyle.textHex,
                                    borderColor: cStyle.swatchHex,
                                  }
                                : undefined
                            }
                            className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 transition-colors ${
                              isSelected
                                ? ''
                                : 'bg-white border-[#E4DDD0] text-[#1E2421] hover:border-[#C8BFB0]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                              style={{ backgroundColor: cStyle.swatchHex }}
                            />
                            {member.avatarEmoji && (
                              <span aria-hidden="true">{member.avatarEmoji}</span>
                            )}
                            <span>{member.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#646E68]">
                      No household members linked yet — items will be added to {activeShopListLabel}.
                    </p>
                  )}
                </div>

                {/* Ingredient Checklist (All Ticked by Default) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#1E2421] tabular-nums">
                      Ingredients ({tickedCount}/{ingredientPickerState.items.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setIngredientPickerState((prev) =>
                          prev
                            ? {
                                ...prev,
                                error: null,
                                items: prev.items.map((item) => ({
                                  ...item,
                                  checked: !allTicked,
                                })),
                              }
                            : null
                        )
                      }
                      className="text-[11px] font-bold text-[#146C43] hover:underline"
                    >
                      {allTicked ? 'Untick all' : 'Tick all'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#646E68]">
                    Untick anything you already have at home.
                  </p>

                  <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] max-h-60 overflow-y-auto">
                    {ingredientPickerState.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="checkbox"
                        aria-checked={item.checked}
                        onClick={() =>
                          setIngredientPickerState((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  error: null,
                                  items: prev.items.map((row) =>
                                    row.id === item.id
                                      ? { ...row, checked: !row.checked }
                                      : row
                                  ),
                                }
                              : null
                          )
                        }
                        className={`w-full min-h-[42px] px-3 py-2 flex items-center gap-2.5 text-left transition-colors ${
                          item.checked ? 'hover:bg-[#FAF7F2]' : 'bg-[#FAF7F2]/60 opacity-65'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            item.checked
                              ? 'bg-[#146C43] border-[#146C43] text-white'
                              : 'bg-white border-[#C8C0B2]'
                          }`}
                        >
                          {item.checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                        </span>
                        <span
                          className={`text-xs font-bold flex-1 min-w-0 break-words ${
                            item.checked ? 'text-[#1E2421]' : 'line-through text-[#646E68]'
                          }`}
                        >
                          {item.amount ? (
                            <span className="text-[#146C43] tabular-nums mr-1.5">
                              {item.amount}
                            </span>
                          ) : null}
                          <span>{item.name}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Optional Meal / Prep Food Event Date */}
                {householdId && signedInUid && onCreateHouseholdFoodEvent && (
                  <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="ingredient-picker-event-date"
                        className="text-xs font-extrabold text-[#1E2421] inline-flex items-center gap-1.5"
                      >
                        <Calendar className="w-3.5 h-3.5 text-[#146C43]" />
                        <span>Meal / prep date (optional)</span>
                      </label>
                      {ingredientPickerState.eventDate && (
                        <button
                          type="button"
                          onClick={() =>
                            setIngredientPickerState((prev) =>
                              prev ? { ...prev, eventDate: '' } : null
                            )
                          }
                          className="text-[11px] font-bold text-[#9E3E14] hover:underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <input
                      id="ingredient-picker-event-date"
                      type="date"
                      value={ingredientPickerState.eventDate}
                      onChange={(e) =>
                        setIngredientPickerState((prev) =>
                          prev ? { ...prev, eventDate: e.target.value } : null
                        )
                      }
                      className="w-full min-h-[38px] rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] px-3 py-1.5 text-xs font-semibold text-[#1E2421] outline-none"
                    />
                    <p className="text-[10.5px] text-[#646E68]">
                      If chosen, adds a food meal/prep event for that person to RememberThings.
                    </p>
                  </div>
                )}
              </div>

              <div className="px-4 py-3 border-t border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={ingredientPickerState.isSubmitting}
                  onClick={() => setIngredientPickerState(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={tickedCount === 0 || ingredientPickerState.isSubmitting}
                  onClick={() => void handleConfirmIngredientPicker()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  {ingredientPickerState.isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Adding…</span>
                    </>
                  ) : (
                    <>
                      <ListChecks className="w-3.5 h-3.5" />
                      <span>
                        Add {tickedCount} {tickedCount === 1 ? 'Ingredient' : 'Ingredients'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Always-mounted hidden file inputs so Append Page & Dish Photo work inside any modal */}
      <input
        ref={appendFileInputRef}
        type="file"
        multiple
        accept="image/*,.pdf,application/pdf,.txt,.md,.html,.htm,.rtf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={handleAppendFilesToRecipe}
        className="sr-only"
        aria-hidden="true"
      />
      <input
        ref={dishPhotoInputRef}
        type="file"
        accept="image/*"
        onChange={handleDishPhotoFileSelected}
        className="sr-only"
        aria-hidden="true"
      />

      <MassAddPhotosModal
        isOpen={isMassPhotoOpen}
        recipes={recipeBook}
        initialWebSearchRecipeId={massPhotoInitialRecipeId}
        onAssignPhoto={(recipe, photoUrl, meta) => {
          handleAssignReaderPhoto(recipe, photoUrl, meta);
          if (isRecipeEditorOpen && customDraft.id === recipe.id) {
            setCustomDraft((prev) => {
              const shouldLink =
                Boolean(photoUrl) &&
                !String(prev.sourceUrl || '').trim() &&
                Boolean(meta?.matchedSourceUrl) &&
                String(meta?.matchedSourceUrl || '').startsWith('https://') &&
                String(meta?.matchedSourceUrl || '').length <= 500;
              return {
                ...prev,
                photoUrl,
                ...(shouldLink ? { sourceUrl: meta!.matchedSourceUrl } : {}),
              };
            });
          }
        }}
        onClose={() => {
          setIsMassPhotoOpen(false);
          setMassPhotoInitialRecipeId(null);
        }}
      />

      <InAppCameraModal
        isOpen={recipeCameraOpen}
        title={
          cameraTarget === 'ocr'
            ? 'Take Recipe Photos'
            : cameraTarget === 'append_ocr'
              ? 'Append Recipe Pages'
              : 'Take Dish Photo'
        }
        subtitle={
          cameraTarget === 'ocr' || cameraTarget === 'append_ocr'
            ? 'Full frame shown · Snap each page, then tap Done.'
            : 'Frame the finished food clearly, then tap shutter.'
        }
        maxEdge={cameraTarget === 'ocr' || cameraTarget === 'append_ocr' ? 1280 : 960}
        quality={cameraTarget === 'ocr' || cameraTarget === 'append_ocr' ? 0.8 : 0.78}
        multiCapture={cameraTarget === 'ocr' || cameraTarget === 'append_ocr'}
        maxCaptures={MAX_RECIPE_IMPORT_PAGES}
        existingCount={cameraTarget === 'ocr' ? stagedImportFiles.length : 0}
        onBatchCapture={(items) => {
          if (cameraTarget === 'ocr') {
            setStagedImportFiles((prev) => {
              const remaining = Math.max(0, MAX_RECIPE_IMPORT_PAGES - prev.length);
              const toAdd = items.slice(0, remaining).map((prepared, idx) => ({
                id: `stg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
                fileName: `Recipe Photo ${prev.length + idx + 1}.jpg`,
                mimeType: prepared.mimeType,
                imageBase64: prepared.imageBase64,
              }));
              return [...prev, ...toAdd];
            });
            return;
          }
          if (cameraTarget === 'append_ocr') {
            const targetId = appendTargetIdRef.current;
            appendTargetIdRef.current = null;
            if (!targetId || items.length === 0) return;
            void appendPreparedPagesToRecipe(
              targetId,
              items.map((prepared, idx) => ({
                fileName: `Appended Page ${idx + 1}.jpg`,
                mimeType: prepared.mimeType,
                imageBase64: prepared.imageBase64,
              }))
            );
          }
        }}
        onCapture={async (prepared) => {
          if (cameraTarget === 'ocr') {
            setStagedImportFiles((prev) => {
              if (prev.length >= MAX_RECIPE_IMPORT_PAGES) return prev;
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
            return;
          }
          if (cameraTarget === 'append_ocr') {
            const targetId = appendTargetIdRef.current;
            appendTargetIdRef.current = null;
            if (!targetId) return;
            void appendPreparedPagesToRecipe(targetId, [
              {
                fileName: 'Appended Page 1.jpg',
                mimeType: prepared.mimeType,
                imageBase64: prepared.imageBase64,
              },
            ]);
            return;
          }

          setIsSavingDishPhoto(true);
          try {
            const compressed = await compressBase64DishPhoto(
              prepared.imageBase64,
              prepared.mimeType || 'image/jpeg'
            );
            if (!isMountedRef.current || !compressed) {
              throw new Error('Could not compress captured dish photo.');
            }
            if (cameraTarget === 'editor_photo') {
              setCustomDraft((prev) => ({ ...prev, photoUrl: compressed }));
              showActionToast({ message: 'Dish photo attached', tone: 'success' });
            } else if (focusedRecipeTarget?.source === 'book') {
              const saved = savedRecipeById.get(focusedRecipeTarget.id);
              if (saved) {
                handleAssignReaderPhoto(saved, compressed);
              }
            }
          } catch (err) {
            if (isMountedRef.current) {
              showActionToast({
                message:
                  err instanceof Error ? err.message : 'Could not save captured dish photo.',
                tone: 'error',
              });
            }
          } finally {
            if (isMountedRef.current) {
              setIsSavingDishPhoto(false);
            }
          }
        }}
        onClose={() => setRecipeCameraOpen(false)}
      />
    </div>
  );
};
