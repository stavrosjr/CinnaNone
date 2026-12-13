import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildBarcodeReader } from '../lib/barcodeUtils';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  BookmarkX,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Database,
  Edit3,
  ExternalLink,
  Globe,
  Heart,
  HelpCircle,
  History,
  Info,
  Loader2,
  Package,
  RefreshCw,
  ScanLine,
  ShoppingBag,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  analyzeIngredientText,
  analyzeProduct,
  classifyProductType,
  FOOD_PRODUCT_TYPES,
  getOpenFactsDatabaseInfo,
  isNonFoodProduct,
  NON_FOOD_PRODUCT_TYPES,
  PRODUCT_TYPES,
  resolveOpenFactsDatabase,
} from '../lib/allergenEngine';
import { fetchApiJson } from '../lib/apiClient';
import {
  prepareImageForOcr,
  type PreparedOcrImage,
} from '../lib/imageUtils';
import { InAppCameraModal } from './InAppCameraModal';
import {
  loadOffCredentials,
  subscribeOffCredentials,
  type OffCredentials,
} from '../lib/offAuth';
import { formatCopycatTitle, isCopycatFeasible, isCopycatRecipe } from '../lib/recipeUtils';
import type {
  AnalysisResult,
  DietaryPreference,
  NutritionBasis,
  NutritionMetrics,
  OpenFactsDatabase,
  PantryMark,
  ProductData,
  ProductNutrition,
  ProductType,
  RecipeSuggestion,
  SavedRecipe,
  UserProfile,
} from '../types/allergen';
import { NutritionSection } from './NutritionSection';
import { DietaryTicks, ResultBanner } from './StatusBadge';
import {
  type PriceSnapshotSummary,
  SupermarketPriceComparator,
} from './SupermarketPriceComparator';

export interface AlreadyScannedInfo {
  previousScannedAt: string;
  markStatus: 'none' | 'safe' | 'avoid' | 'details';
  note: string;
}

interface ScanResultModalProps {
  isOpen: boolean;
  product: ProductData | null;
  analysis: AnalysisResult | null;
  activeProfile: UserProfile;
  isLoading: boolean;
  error: string | null;
  notFoundBarcode: string | null;
  lastAttemptedBarcode?: string;
  onRetryLookup?: (barcode: string) => void;
  onStartManualAdd?: (barcode: string) => void;
  alreadyScannedInfo?: AlreadyScannedInfo | null;
  pantryMark?: PantryMark;
  isLiked?: boolean;
  onToggleLike?: (product: ProductData, snapshot: PriceSnapshotSummary) => void;
  isInRestock?: boolean;
  onToggleRestock?: (product: ProductData, snapshot: PriceSnapshotSummary) => void;
  onPriceSnapshotLoaded?: (product: ProductData, snapshot: PriceSnapshotSummary) => void;
  onSavePantryMark: (
    product: ProductData,
    status: 'safe' | 'avoid' | 'details',
    note: string
  ) => void;
  onRemovePantryMark: (barcode: string) => void;
  onUpdateProduct: (updatedProduct: ProductData) => void;
  recipeBook?: SavedRecipe[];
  onCreateCopycatRecipe?: (recipe: SavedRecipe) => void;
  onOpenSavedCopycat?: (recipe: SavedRecipe) => void;
  recipeDietaryFlag?: DietaryPreference;
  onOpenProfile: () => void;
  onOpenTextChecker: () => void;
  onClose: () => void;
  onScanAnother: () => void;
}

interface NutritionDraftStrings {
  energyKcal: string;
  energyKj: string;
  fat: string;
  saturatedFat: string;
  carbohydrates: string;
  sugars: string;
  fibre: string;
  protein: string;
  salt: string;
}

const EMPTY_NUTRITION_DRAFT: NutritionDraftStrings = {
  energyKcal: '',
  energyKj: '',
  fat: '',
  saturatedFat: '',
  carbohydrates: '',
  sugars: '',
  fibre: '',
  protein: '',
  salt: '',
};

type PacketPhotoSlot = 'front' | 'ingredients' | 'nutrition';

function matchCategoryToProductType(rawCategory: string): ProductType | '' {
  const trimmed = rawCategory.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  const exact = PRODUCT_TYPES.find((t) => t.toLowerCase() === lower);
  if (exact) return exact;
  const guessed = classifyProductType({
    name: trimmed,
    categories: trimmed,
  });
  return guessed !== 'Other' ? guessed : '';
}

function formatNumInput(n: number | null | undefined): string {
  return typeof n === 'number' && Number.isFinite(n) ? String(n) : '';
}

function parseNumInput(val: string): number | null {
  const cleaned = val.trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 && num <= 10000 ? Math.round(num * 100) / 100 : null;
}

function buildProductNutritionFromDraft(
  basis: NutritionBasis,
  servingSize: string,
  draft: NutritionDraftStrings
): ProductNutrition | null {
  const per100: NutritionMetrics = {
    energyKcal: parseNumInput(draft.energyKcal),
    energyKj: parseNumInput(draft.energyKj),
    fat: parseNumInput(draft.fat),
    saturatedFat: parseNumInput(draft.saturatedFat),
    carbohydrates: parseNumInput(draft.carbohydrates),
    sugars: parseNumInput(draft.sugars),
    fibre: parseNumInput(draft.fibre),
    protein: parseNumInput(draft.protein),
    salt: parseNumInput(draft.salt),
  };
  const hasAny = Object.values(per100).some((v) => v !== null);
  if (!hasAny) return null;
  return {
    basis,
    servingSize: servingSize.trim(),
    per100,
    perServing: null,
  };
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function isOlderThanSixMonths(iso?: string): boolean {
  if (!iso) return false;
  const modifiedMs = new Date(iso).getTime();
  if (Number.isNaN(modifiedMs)) return false;
  const diffDays = (Date.now() - modifiedMs) / (1000 * 60 * 60 * 24);
  return diffDays > 182;
}

const MODAL_OCR_DRAFT_KEY = 'cinnanone_modal_ocr_draft_v1';

export const ScanResultModal: React.FC<ScanResultModalProps> = ({
  isOpen,
  product,
  analysis,
  activeProfile,
  isLoading,
  error,
  notFoundBarcode,
  lastAttemptedBarcode = '',
  onRetryLookup,
  onStartManualAdd,
  alreadyScannedInfo,
  pantryMark,
  isLiked = false,
  onToggleLike,
  isInRestock = false,
  onToggleRestock,
  onPriceSnapshotLoaded,
  onSavePantryMark,
  onRemovePantryMark,
  onUpdateProduct,
  recipeBook = [],
  onCreateCopycatRecipe,
  onOpenSavedCopycat,
  recipeDietaryFlag = 'none',
  onOpenProfile,
  onOpenTextChecker,
  onClose,
  onScanAnother,
}) => {
  const [noteInput, setNoteInput] = useState(pantryMark?.note || '');
  const [showNoteEditor, setShowNoteEditor] = useState(false);
  const latestPriceSnapshotRef = useRef<PriceSnapshotSummary | null>(null);

  // Product Details (Name / Brand / Category) Editor State
  const [showDetailsEditor, setShowDetailsEditor] = useState(false);
  const [editedName, setEditedName] = useState('');
  const [editedBrand, setEditedBrand] = useState('');
  const [editedCategory, setEditedCategory] = useState<ProductType | ''>('');
  const [detailsSavedMsg, setDetailsSavedMsg] = useState<string | null>(null);

  // Recipe Change / Ingredient Update State
  const [showIngredientEditor, setShowIngredientEditor] = useState(false);
  const [editedIngredients, setEditedIngredients] = useState('');
  const [editedTraces, setEditedTraces] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrSuccessMsg, setOcrSuccessMsg] = useState<string | null>(null);
  const [recipeSavedMsg, setRecipeSavedMsg] = useState<string | null>(null);
  const updateOcrUploadRef = useRef<HTMLInputElement | null>(null);
  const ingredientsCardRef = useRef<HTMLDivElement | null>(null);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);

  type ModalCameraTarget =
    | { kind: 'existing-ocr' }
    | { kind: 'missing-ocr' }
    | { kind: 'barcode-photo' }
    | { kind: 'packet-photo'; slot: PacketPhotoSlot };
  const [cameraTarget, setCameraTarget] = useState<ModalCameraTarget | null>(null);

  // 3-Step Add Missing Product Wizard State
  const [addStep, setAddStep] = useState<1 | 2 | 3>(1);
  const [newBarcode, setNewBarcode] = useState('');
  const [newName, setNewName] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newQuantity, setNewQuantity] = useState('');
  const [newCategory, setNewCategory] = useState<ProductType | ''>('');
  const [newIngredients, setNewIngredients] = useState('');
  const [newTraces, setNewTraces] = useState('');
  const [newNutrBasis, setNewNutrBasis] = useState<NutritionBasis>('100g');
  const [newServingSize, setNewServingSize] = useState('');
  const [newNutr, setNewNutr] = useState<NutritionDraftStrings>(EMPTY_NUTRITION_DRAFT);
  const [showNewNutrition, setShowNewNutrition] = useState(false);
  const [newPhotos, setNewPhotos] = useState<Partial<Record<PacketPhotoSlot, string>>>({});
  const [barcodePhotoBusy, setBarcodePhotoBusy] = useState(false);
  const [barcodePhotoMsg, setBarcodePhotoMsg] = useState<string | null>(null);
  const [addOcrBusy, setAddOcrBusy] = useState(false);
  const [addOcrError, setAddOcrError] = useState<string | null>(null);
  const [addOcrSuccessMsg, setAddOcrSuccessMsg] = useState<string | null>(null);
  const addOcrUploadRef = useRef<HTMLInputElement | null>(null);
  const packetPhotoUploadRefs = useRef<Record<PacketPhotoSlot, HTMLInputElement | null>>({
    front: null,
    ingredients: null,
    nutrition: null,
  });

  // Open Food Facts submission state (credentials managed in Profile)
  const [offCreds, setOffCreds] = useState<OffCredentials | null>(() =>
    loadOffCredentials()
  );
  const [offBusy, setOffBusy] = useState(false);
  const [offMessage, setOffMessage] = useState<{
    type: 'success' | 'error';
    text: string;
    url?: string;
    needsProfileLogin?: boolean;
  } | null>(null);

  // Copycat recipe generation state
  const [copycatBusy, setCopycatBusy] = useState(false);
  const [copycatError, setCopycatError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const offAbortRef = useRef<AbortController | null>(null);
  const copycatAbortRef = useRef<AbortController | null>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
      offAbortRef.current?.abort();
      offAbortRef.current = null;
      copycatAbortRef.current?.abort();
      copycatAbortRef.current = null;
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setCameraTarget(null);
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
      offAbortRef.current?.abort();
      offAbortRef.current = null;
      copycatAbortRef.current?.abort();
      copycatAbortRef.current = null;
      setCopycatBusy(false);
      setCopycatError(null);
    } else if (modalBodyRef.current) {
      modalBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, product?.barcode, notFoundBarcode, addStep]);

  useEffect(() => {
    return subscribeOffCredentials(setOffCreds);
  }, []);

  // Keep personal note synced without closing an active ingredient OCR edit session
  useEffect(() => {
    setNoteInput(pantryMark?.note || '');
  }, [pantryMark?.note, product?.barcode]);

  // Reset editor/wizard only when switching to a different product barcode (or restore active OCR draft)
  useEffect(() => {
    setShowNoteEditor(false);
    setOcrError(null);
    setOcrSuccessMsg(null);
    setRecipeSavedMsg(null);
    setOffMessage(null);
    setCopycatError(null);
    setCopycatBusy(false);
    copycatAbortRef.current?.abort();
    copycatAbortRef.current = null;
    latestPriceSnapshotRef.current = null;

    if (!product?.barcode) {
      setShowIngredientEditor(false);
      setEditedIngredients('');
      setEditedTraces('');
      return;
    }

    try {
      const rawDraft = sessionStorage.getItem(MODAL_OCR_DRAFT_KEY);
      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          type?: string;
          barcode?: string;
          editedIngredients?: string;
          editedTraces?: string;
          ocrSuccessMsg?: string | null;
        };
        if (draft.type === 'existing' && draft.barcode === product.barcode) {
          setShowIngredientEditor(true);
          setEditedIngredients(draft.editedIngredients || product.ingredientsText || '');
          setEditedTraces(draft.editedTraces || product.tracesText || '');
          setOcrSuccessMsg(draft.ocrSuccessMsg || null);
          return;
        }
      }
    } catch {
      // Ignore draft parse errors
    }

    setShowDetailsEditor(false);
    setEditedName(product.name || '');
    setEditedBrand(product.brand || '');
    setEditedCategory(product.customProductType || '');
    setDetailsSavedMsg(null);
    setShowIngredientEditor(false);
    setEditedIngredients(product.ingredientsText || '');
    setEditedTraces(product.tracesText || '');
  }, [product?.barcode]);

  // Sync underlying product ingredient & detail changes only when editors are closed
  useEffect(() => {
    if (!showIngredientEditor && product) {
      setEditedIngredients(product.ingredientsText || '');
      setEditedTraces(product.tracesText || '');
    }
    if (!showDetailsEditor && product) {
      setEditedName(product.name || '');
      setEditedBrand(product.brand || '');
      setEditedCategory(product.customProductType || '');
    }
  }, [product, showIngredientEditor, showDetailsEditor]);

  useEffect(() => {
    if (!notFoundBarcode) return;
    const defaultNumericBarcode = notFoundBarcode === 'manual' ? '' : notFoundBarcode;
    try {
      const rawDraft = sessionStorage.getItem(MODAL_OCR_DRAFT_KEY);
      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          type?: string;
          barcode?: string;
          addStep?: 1 | 2 | 3;
          newBarcode?: string;
          newName?: string;
          newBrand?: string;
          newQuantity?: string;
          newCategory?: ProductType | '';
          newIngredients?: string;
          newTraces?: string;
          newNutrBasis?: NutritionBasis;
          newServingSize?: string;
          newNutr?: NutritionDraftStrings;
          showNewNutrition?: boolean;
          addOcrSuccessMsg?: string | null;
        };
        if (draft.type === 'missing' && draft.barcode === notFoundBarcode) {
          setAddStep(draft.addStep || 1);
          setNewBarcode(
            typeof draft.newBarcode === 'string' ? draft.newBarcode : defaultNumericBarcode
          );
          setNewName(draft.newName || '');
          setNewBrand(draft.newBrand || '');
          setNewQuantity(draft.newQuantity || '');
          setNewCategory(draft.newCategory || '');
          setNewIngredients(draft.newIngredients || '');
          setNewTraces(draft.newTraces || '');
          setNewNutrBasis(draft.newNutrBasis === '100ml' ? '100ml' : '100g');
          setNewServingSize(draft.newServingSize || '');
          setNewNutr(draft.newNutr || EMPTY_NUTRITION_DRAFT);
          setShowNewNutrition(Boolean(draft.showNewNutrition));
          setNewPhotos({});
          setBarcodePhotoMsg(null);
          setAddOcrSuccessMsg(draft.addOcrSuccessMsg || null);
          setAddOcrError(null);
          setOffMessage(null);
          return;
        }
      }
    } catch {
      // Ignore draft parse errors
    }
    setAddStep(1);
    setNewBarcode(defaultNumericBarcode);
    setNewName('');
    setNewBrand('');
    setNewQuantity('');
    setNewCategory('');
    setNewIngredients('');
    setNewTraces('');
    setNewNutrBasis('100g');
    setNewServingSize('');
    setNewNutr(EMPTY_NUTRITION_DRAFT);
    setShowNewNutrition(false);
    setNewPhotos({});
    setBarcodePhotoMsg(null);
    setAddOcrError(null);
    setAddOcrSuccessMsg(null);
    setOffMessage(null);
  }, [notFoundBarcode]);

  // Persist active OCR edit / missing-product wizard draft across mobile camera tab reloads
  useEffect(() => {
    try {
      if (isOpen && product?.barcode && showIngredientEditor) {
        sessionStorage.setItem(
          MODAL_OCR_DRAFT_KEY,
          JSON.stringify({
            type: 'existing',
            barcode: product.barcode,
            editedIngredients,
            editedTraces,
            ocrSuccessMsg,
          })
        );
      } else if (isOpen && notFoundBarcode) {
        sessionStorage.setItem(
          MODAL_OCR_DRAFT_KEY,
          JSON.stringify({
            type: 'missing',
            barcode: notFoundBarcode,
            addStep,
            newBarcode,
            newName,
            newBrand,
            newQuantity,
            newCategory,
            newIngredients,
            newTraces,
            newNutrBasis,
            newServingSize,
            newNutr,
            showNewNutrition,
            addOcrSuccessMsg,
          })
        );
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [
    isOpen,
    product?.barcode,
    showIngredientEditor,
    editedIngredients,
    editedTraces,
    ocrSuccessMsg,
    notFoundBarcode,
    addStep,
    newBarcode,
    newName,
    newBrand,
    newQuantity,
    newCategory,
    newIngredients,
    newTraces,
    newNutrBasis,
    newServingSize,
    newNutr,
    showNewNutrition,
    addOcrSuccessMsg,
  ]);

  const editedPreviewAnalysis = useMemo(() => {
    if (!product || !showIngredientEditor) return null;
    const draftProduct: ProductData = {
      ...product,
      ingredientsText: editedIngredients,
      tracesText: editedTraces,
    };
    return analyzeProduct(draftProduct, activeProfile);
  }, [product, showIngredientEditor, editedIngredients, editedTraces, activeProfile]);

  const missingProductPreviewAnalysis = useMemo(() => {
    const combined = newTraces.trim()
      ? `${newIngredients.trim()}. May contain: ${newTraces.trim()}`
      : newIngredients.trim();
    if (!combined) return null;
    return analyzeIngredientText(combined, activeProfile);
  }, [newIngredients, newTraces, activeProfile]);

  const copycatFeasibility = useMemo(
    () => (product ? isCopycatFeasible(product) : { feasible: false }),
    [product]
  );

  const savedCopycat = useMemo(() => {
    if (!product || recipeBook.length === 0) return null;
    const expectedTitle = formatCopycatTitle(product.name).toLowerCase();
    const cleanTarget = expectedTitle.replace(/\s*\(copycat\)\s*$/i, '').trim();
    const legacyTitle = `copycat of ${cleanTarget}`;
    return (
      recipeBook.find((r) => {
        if (!isCopycatRecipe(r)) return false;
        const rTitle = r.title.trim().toLowerCase();
        return (
          rTitle === expectedTitle ||
          rTitle === legacyTitle ||
          (cleanTarget.length >= 3 && rTitle.includes(cleanTarget))
        );
      }) || null
    );
  }, [product, recipeBook]);

  const { isWizardNonFood, wizardDb, wizardDbName } = useMemo(() => {
    const nonFood = Boolean(
      (newCategory && NON_FOOD_PRODUCT_TYPES.includes(newCategory)) ||
        (!newCategory &&
          newName.trim() &&
          isNonFoodProduct({
            name: newName.trim(),
            categories: '',
          }))
    );
    const db = resolveOpenFactsDatabase({
      name: newName,
      customProductType: newCategory || undefined,
    });
    return {
      isWizardNonFood: nonFood,
      wizardDb: db,
      wizardDbName: getOpenFactsDatabaseInfo(db).label,
    };
  }, [newCategory, newName]);

  const { modalDb, modalDbName } = useMemo(() => {
    const db: OpenFactsDatabase =
      product?.openFactsDatabase ||
      (analysis?.isNonFood
        ? analysis.productType === 'Medicines & Supplements'
          ? 'openproductsfacts'
          : 'openbeautyfacts'
        : 'openfoodfacts');
    return {
      modalDb: db,
      modalDbName: getOpenFactsDatabaseInfo(db).label,
    };
  }, [product?.openFactsDatabase, analysis?.isNonFood, analysis?.productType]);

  const wizardStep3Nutrition = useMemo(
    () => buildProductNutritionFromDraft(newNutrBasis, newServingSize, newNutr),
    [newNutrBasis, newServingSize, newNutr]
  );

  const autoDetectedEditorType = useMemo(() => {
    if (!product) return 'Other';
    return classifyProductType({
      ...product,
      name: editedName.trim() || product.name,
      customProductType: undefined,
    });
  }, [product, editedName]);

  if (!isOpen) return null;

  const handleCreateCopycat = async (forceRefresh = false) => {
    if (!product || !onCreateCopycatRecipe || copycatBusy) return;
    if (analysis?.isNonFood || !copycatFeasibility.feasible) {
      setCopycatError('Copycat recipes are only available for food and drink products.');
      return;
    }
    copycatAbortRef.current?.abort();
    const controller = new AbortController();
    copycatAbortRef.current = controller;

    setCopycatBusy(true);
    setCopycatError(null);

    try {
      const enabledTriggers = activeProfile.triggers
        .filter((t) => t.enabled)
        .map((t) => ({
          name: t.name,
          kind: t.kind,
          keywords: [...t.directKeywords, ...(t.customAliases || [])].slice(0, 18),
        }));

      const per100 = product.nutrition?.per100;
      const nutritionSummary = per100
        ? [
            per100.energyKcal !== null && per100.energyKcal !== undefined
              ? `${per100.energyKcal} kcal/100g`
              : '',
            per100.sugars !== null && per100.sugars !== undefined
              ? `${per100.sugars}g sugars/100g`
              : '',
            per100.fat !== null && per100.fat !== undefined ? `${per100.fat}g fat/100g` : '',
          ]
            .filter(Boolean)
            .join(', ')
        : '';

      const { res, data } = await fetchApiJson<{
        feasible?: boolean;
        unfeasibleReason?: string;
        recipe?: RecipeSuggestion & { notes?: string };
        error?: string;
      }>('/api/recipes/copycat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product: {
            name: product.name,
            brand: product.brand,
            quantity: product.quantity,
            categories: product.categories,
            customProductType: product.customProductType,
            isNonFood: product.isNonFood,
            openFactsDatabase: product.openFactsDatabase,
            ingredientsText: product.ingredientsText,
            allergensText: product.allergensText,
            nutritionSummary,
          },
          triggers: enabledTriggers,
          dietaryFlag: recipeDietaryFlag,
          forceRefresh,
        }),
        signal: controller.signal,
        fallbackError: 'Could not create a copycat recipe right now.',
      });

      if (!isMountedRef.current || controller.signal.aborted) return;

      if (!res.ok) {
        throw new Error(data.error || 'Could not create a copycat recipe right now.');
      }

      if (data.feasible === false || !data.recipe) {
        setCopycatError(
          data.unfeasibleReason ||
            'A homemade copycat recipe is not practical for this product.'
        );
        return;
      }

      const now = new Date().toISOString();
      const savedRecipe: SavedRecipe = {
        ...data.recipe,
        id: data.recipe.id || `copycat_${Date.now()}`,
        title: formatCopycatTitle(data.recipe.title || product.name),
        category: 'Copycat Recipes',
        source: 'copycat',
        bookStatus: 'saved',
        matchedUserIngredients: [],
        notes: data.recipe.notes || '',
        savedAt: now,
        updatedAt: now,
      };

      onCreateCopycatRecipe(savedRecipe);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setCopycatError(
          err instanceof Error
            ? err.message
            : 'Could not create a copycat recipe right now.'
        );
      }
    } finally {
      if (copycatAbortRef.current === controller) {
        copycatAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setCopycatBusy(false);
      }
    }
  };

  const submitToOpenFoodFacts = async (payload: {
    barcode: string;
    productName: string;
    brand: string;
    quantity?: string;
    categories?: string;
    database?: OpenFactsDatabase;
    ingredientsText: string;
    tracesText: string;
    nutrition?: ProductNutrition | null;
    photos?: Partial<Record<PacketPhotoSlot, string>>;
  }) => {
    offAbortRef.current?.abort();
    const controller = new AbortController();
    offAbortRef.current = controller;

    const targetName = getOpenFactsDatabaseInfo(payload.database || 'openfoodfacts').label;

    setOffBusy(true);
    setOffMessage(null);
    const activeCreds = loadOffCredentials();
    try {
      const { res, data } = await fetchApiJson<{
        ok?: boolean;
        error?: string;
        message?: string;
        requiresAccount?: boolean;
        openFoodFactsUrl?: string;
      }>('/api/openfoodfacts/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          offUsername: activeCreds?.username || undefined,
          offPassword: activeCreds?.password || undefined,
        }),
        signal: controller.signal,
        fallbackError: `Could not submit to ${targetName}.`,
      });
      if (!isMountedRef.current || controller.signal.aborted) return false;
      if (!res.ok || !data.ok) {
        setOffMessage({
          type: 'error',
          text: data.requiresAccount
            ? `Sign in to your Open Facts account in Profile first to submit product updates to ${targetName}.`
            : data.error ||
              `Could not submit to ${targetName}. Saved to your database instead.`,
          url: data.openFoodFactsUrl,
          needsProfileLogin: Boolean(data.requiresAccount),
        });
        return false;
      }
      setOffMessage({
        type: 'success',
        text: data.message || `Submitted to ${targetName}!`,
        url: data.openFoodFactsUrl,
      });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false;
      if (isMountedRef.current) {
        setOffMessage({
          type: 'error',
          text: `Network error submitting to ${targetName}.`,
        });
      }
      return false;
    } finally {
      if (offAbortRef.current === controller) {
        offAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setOffBusy(false);
      }
    }
  };

  const runExistingOcrFromPrepared = async (prepared: PreparedOcrImage) => {
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setOcrError(null);
    setOcrSuccessMsg(null);
    setRecipeSavedMsg(null);
    setOcrBusy(true);
    setShowIngredientEditor(true);
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 28_000);
    try {
      const { res, data } = await fetchApiJson<{
        error?: string;
        ingredientsText?: string;
        tracesText?: string;
      }>('/api/ocr-ingredients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prepared),
        signal: controller.signal,
        fallbackError: 'Could not read label photo.',
      });
      if (!res.ok) throw new Error(data.error || 'Could not read label photo.');
      if (!isMountedRef.current || controller.signal.aborted) return;
      if (!data.ingredientsText) {
        setOcrError('No ingredients text was spotted. Try a closer shot of the label.');
        return;
      }
      setEditedIngredients(data.ingredientsText);
      if (data.tracesText) setEditedTraces(data.tracesText);
      setOcrSuccessMsg('Ingredients scanned from photo — review changes below and tap Save.');
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = null;
        ingredientsCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) return;
      if (isMountedRef.current) {
        setOcrError(
          timedOut
            ? 'Label reading timed out. Try a clearer, closer shot.'
            : err instanceof Error
              ? err.message
              : 'Label OCR failed.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (ocrAbortRef.current === controller) {
        ocrAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setOcrBusy(false);
      }
    }
  };

  const handleUploadOcrForExisting = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOcrError(null);
    setOcrSuccessMsg(null);
    setRecipeSavedMsg(null);
    setOcrBusy(true);
    setShowIngredientEditor(true);
    try {
      const prepared = await prepareImageForOcr(file, 960, 0.78);
      if (!isMountedRef.current) return;
      await runExistingOcrFromPrepared(prepared);
    } catch (err) {
      if (isMountedRef.current) {
        setOcrError(
          err instanceof Error ? err.message : 'Could not prepare that label image.'
        );
        setOcrBusy(false);
      }
    }
  };

  const handleSaveUpdatedIngredients = () => {
    if (!product) return;
    const updatedProduct: ProductData = {
      ...product,
      ingredientsText: editedIngredients.trim(),
      tracesText: editedTraces.trim(),
      lastModifiedAt: new Date().toISOString(),
      isUserUpdated: true,
    };
    onUpdateProduct(updatedProduct);
    setShowIngredientEditor(false);
    setOcrSuccessMsg(null);
    setRecipeSavedMsg('Updated ingredients saved & allergen check refreshed.');
    try {
      sessionStorage.removeItem(MODAL_OCR_DRAFT_KEY);
    } catch {
      // Ignore
    }
  };

  const handleSubmitExistingToOff = async () => {
    if (!product || !editedIngredients.trim()) return;
    const updatedProduct: ProductData = {
      ...product,
      ingredientsText: editedIngredients.trim(),
      tracesText: editedTraces.trim(),
      lastModifiedAt: new Date().toISOString(),
      isUserUpdated: true,
    };
    onUpdateProduct(updatedProduct);
    const ok = await submitToOpenFoodFacts({
      barcode: product.barcode,
      productName: product.name,
      brand: product.brand,
      categories: product.customProductType || product.categories,
      database: modalDb,
      ingredientsText: editedIngredients.trim(),
      tracesText: editedTraces.trim(),
    });
    if (ok) {
      setRecipeSavedMsg(`Submitted to ${modalDbName} & saved locally.`);
      try {
        sessionStorage.removeItem(MODAL_OCR_DRAFT_KEY);
      } catch {
        // Ignore
      }
    }
  };

  const decodeBarcodeFromImageUrl = async (url: string, cleanup?: () => void) => {
    setBarcodePhotoBusy(true);
    setBarcodePhotoMsg(null);
    try {
      const reader = buildBarcodeReader();
      const result = await reader.decodeFromImageUrl(url);
      const digits = result.getText().replace(/[^0-9]/g, '');
      if (digits.length >= 7 && digits.length <= 14) {
        setNewBarcode(digits);
        setBarcodePhotoMsg(`Barcode ${digits} captured.`);
      } else {
        setBarcodePhotoMsg('Could not spot a 7–14 digit food barcode. Type the numbers manually.');
      }
    } catch {
      setBarcodePhotoMsg('No barcode read from that photo. You can type the digits above.');
    } finally {
      cleanup?.();
      if (isMountedRef.current) setBarcodePhotoBusy(false);
    }
  };

  const handlePacketPhotoSelect = async (
    slot: PacketPhotoSlot,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const prepared = await prepareImageForOcr(file, 960, 0.75);
      if (!isMountedRef.current) return;
      setNewPhotos((prev) => ({ ...prev, [slot]: prepared.imageBase64 }));
    } catch {
      if (isMountedRef.current) {
        setOffMessage({
          type: 'error',
          text: 'Could not prepare that packet photo. Try taking a closer shot.',
        });
      }
    }
  };

  const runMissingOcrFromPrepared = async (prepared: PreparedOcrImage) => {
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setAddOcrError(null);
    setAddOcrSuccessMsg(null);
    setAddOcrBusy(true);
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 28_000);
    try {
      const { res, data } = await fetchApiJson<{
        error?: string;
        barcode?: string;
        productName?: string;
        brand?: string;
        quantity?: string;
        categories?: string;
        ingredientsText?: string;
        tracesText?: string;
        nutrition?: ProductNutrition | null;
      }>('/api/ocr-ingredients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prepared),
        signal: controller.signal,
        fallbackError: 'Could not read packaging photo.',
      });
      if (!res.ok) throw new Error(data.error || 'Could not read packaging photo.');
      if (!isMountedRef.current || controller.signal.aborted) return;

      const updatedFields: string[] = [];
      if (data.barcode && !newBarcode.replace(/[^0-9]/g, '')) {
        setNewBarcode(data.barcode);
        updatedFields.push('barcode');
      }
      if (data.productName && !newName.trim()) {
        setNewName(data.productName);
        updatedFields.push('name');
      }
      if (data.brand && !newBrand.trim()) {
        setNewBrand(data.brand);
        updatedFields.push('brand');
      }
      if (data.quantity && !newQuantity.trim()) {
        setNewQuantity(data.quantity);
        updatedFields.push('pack size');
      }
      if (data.categories && !newCategory) {
        const matched = matchCategoryToProductType(data.categories);
        if (matched) {
          setNewCategory(matched);
          updatedFields.push('category');
        }
      }
      if (data.ingredientsText) {
        setNewIngredients(data.ingredientsText);
        updatedFields.push('ingredients');
      }
      if (data.tracesText) {
        setNewTraces(data.tracesText);
        updatedFields.push('traces');
      }
      if (data.nutrition?.per100) {
        const p = data.nutrition.per100;
        setNewNutrBasis(data.nutrition.basis === '100ml' ? '100ml' : '100g');
        if (data.nutrition.servingSize && !newServingSize.trim()) {
          setNewServingSize(data.nutrition.servingSize);
        }
        setNewNutr({
          energyKcal: formatNumInput(p.energyKcal),
          energyKj: formatNumInput(p.energyKj),
          fat: formatNumInput(p.fat),
          saturatedFat: formatNumInput(p.saturatedFat),
          carbohydrates: formatNumInput(p.carbohydrates),
          sugars: formatNumInput(p.sugars),
          fibre: formatNumInput(p.fibre),
          protein: formatNumInput(p.protein),
          salt: formatNumInput(p.salt),
        });
        setShowNewNutrition(true);
        updatedFields.push('nutrition');
      }

      if (updatedFields.length > 0) {
        setAddOcrSuccessMsg(`Auto-filled ${updatedFields.join(', ')} from photo — review below.`);
      } else {
        setAddOcrError('No legible packaging details found. You can enter fields manually below.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut) return;
      if (isMountedRef.current) {
        setAddOcrError(
          timedOut
            ? 'Label reading timed out. Try a clearer, closer shot.'
            : err instanceof Error
              ? err.message
              : 'Label OCR failed.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (ocrAbortRef.current === controller) {
        ocrAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setAddOcrBusy(false);
      }
    }
  };

  const handleUploadOcrForMissing = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAddOcrError(null);
    setAddOcrSuccessMsg(null);
    setAddOcrBusy(true);
    try {
      const prepared = await prepareImageForOcr(file, 960, 0.75);
      if (!isMountedRef.current) return;
      await runMissingOcrFromPrepared(prepared);
    } catch (err) {
      if (isMountedRef.current) {
        setAddOcrError(
          err instanceof Error ? err.message : 'Could not prepare that packaging image.'
        );
        setAddOcrBusy(false);
      }
    }
  };

  const handleSaveMissingProduct = () => {
    if (!notFoundBarcode) return;
    const cleanBarcode = newBarcode.replace(/[^0-9]/g, '');
    const targetBarcode =
      cleanBarcode || (notFoundBarcode !== 'manual' ? notFoundBarcode : `manual_${Date.now()}`);
    const builtNutrition = isWizardNonFood
      ? null
      : wizardStep3Nutrition;
    const wizardHost = getOpenFactsDatabaseInfo(wizardDb).host;
    const created: ProductData = {
      barcode: targetBarcode,
      name: newName.trim() || `Product ${targetBarcode}`,
      brand: newBrand.trim(),
      quantity: newQuantity.trim(),
      imageUrl: null,
      thumbnailUrl: null,
      ingredientsText: newIngredients.trim(),
      allergensText: '',
      allergensTags: [],
      tracesText: newTraces.trim(),
      tracesTags: [],
      ingredientsAnalysisTags: [],
      labelsTags: [],
      categories: newCategory || '',
      categoriesTags: [],
      stores: '',
      isUkListed: true,
      openFoodFactsUrl:
        cleanBarcode.length >= 7
          ? `https://${wizardHost}/product/${encodeURIComponent(cleanBarcode)}`
          : '',
      lastModifiedAt: new Date().toISOString(),
      isUserUpdated: true,
      customProductType: newCategory || undefined,
      openFactsDatabase: wizardDb,
      isNonFood: isWizardNonFood,
      nutrition: builtNutrition,
    };
    try {
      sessionStorage.removeItem(MODAL_OCR_DRAFT_KEY);
    } catch {
      // Ignore
    }
    onUpdateProduct(created);
    setRecipeSavedMsg('Product saved with your details!');
  };

  const currentMarkStatus = pantryMark?.status || 'none';
  const effectiveMarkStatus =
    currentMarkStatus !== 'none'
      ? currentMarkStatus
      : alreadyScannedInfo?.markStatus || 'none';
  const effectiveNote = pantryMark?.note || alreadyScannedInfo?.note || '';
  const staleWarning = product ? isOlderThanSixMonths(product.lastModifiedAt) : false;

  return (
    <>
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan result"
      className="fixed inset-0 z-50 bg-[#1E2421]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl lg:max-w-3xl bg-[#FAF7F2] rounded-t-[32px] sm:rounded-[32px] max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-[#E4DFD5]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Top Bar */}
        <div className="px-5 pt-3.5 pb-2.5 flex items-center justify-between border-b border-[#EAE4D9] bg-white">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#646E68]">
            Scan Result{analysis ? ` · ${analysis.profileName}` : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProfile();
              }}
              className="text-[11px] font-semibold text-[#146C43] underline"
            >
              Profile
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close scan result"
              className="w-8 h-8 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] flex items-center justify-center text-[#1E2421]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div ref={modalBodyRef} className="p-4 sm:p-5 overflow-y-auto space-y-3.5 flex-1">
          {isLoading && (
            <div className="space-y-3 animate-pulse">
              <div className="h-20 rounded-2xl bg-[#EFEAE1]" />
              <div className="bg-white rounded-2xl p-4 border border-[#EAE4D9] flex gap-3">
                <div className="w-16 h-16 rounded-xl bg-[#EFEAE1] shrink-0" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="h-4 w-3/4 bg-[#EFEAE1] rounded" />
                  <div className="h-3 w-1/2 bg-[#EFEAE1] rounded" />
                </div>
              </div>
              <div className="h-28 rounded-2xl bg-[#EFEAE1]" />
            </div>
          )}

          {!isLoading && error && (
            <div className="bg-white rounded-2xl p-5 border border-[#C85A28]/30 space-y-3.5">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#C85A28]/15 text-[#C85A28] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#1E2421]">Lookup Error</h3>
                  <p className="text-xs text-[#646E68] mt-1 leading-relaxed">{error}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onRetryLookup && lastAttemptedBarcode && /^\d{7,14}$/.test(lastAttemptedBarcode) && (
                  <button
                    type="button"
                    onClick={() => onRetryLookup(lastAttemptedBarcode)}
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#EFEAE1] hover:bg-[#E4DDD0] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                )}
                {onStartManualAdd && (
                  <button
                    type="button"
                    onClick={() => onStartManualAdd(lastAttemptedBarcode)}
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Add Product Manually
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 3-Step Add Missing Product Wizard */}
          {!isLoading && !error && notFoundBarcode && (
            <div className="bg-white rounded-2xl p-4 border border-[#EAE4D9] space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#EFEAE1] text-[#646E68] flex items-center justify-center shrink-0">
                  <HelpCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-[#1E2421]">
                    {notFoundBarcode === 'manual' ? (
                      'Add New Product'
                    ) : (
                      <>
                        Barcode <span className="font-mono tabular-nums">{notFoundBarcode}</span> not found
                      </>
                    )}
                  </h3>
                  <p className="text-xs text-[#646E68] mt-0.5">
                    Auto-fill with your camera or enter details in 3 quick steps.
                  </p>
                </div>
              </div>

              {/* Hidden file upload fallback for Steps 1 & 2 */}
              <input
                ref={addOcrUploadRef}
                type="file"
                accept="image/*"
                onChange={handleUploadOcrForMissing}
                className="hidden"
                aria-label="Upload packaging photo to auto-fill product details"
              />

              {/* Step Progress Bar */}
              <div className="flex items-center gap-1.5 text-[10px] font-bold">
                {(
                  [
                    { num: 1, label: '1. Details' },
                    { num: 2, label: isWizardNonFood ? '2. Label & Info' : '2. Label & Nutr.' },
                    { num: 3, label: '3. Photos & Save' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.num}
                    type="button"
                    onClick={() => setAddStep(s.num)}
                    className={`flex-1 py-1.5 px-1.5 rounded-lg text-center transition-colors whitespace-nowrap ${
                      addStep === s.num
                        ? 'bg-[#146C43] text-white'
                        : addStep > s.num
                          ? 'bg-[#E7F2EC] text-[#146C43]'
                          : 'bg-[#FAF7F2] text-[#646E68]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {/* One-snap Packaging OCR Auto-Fill Strip (Steps 1 & 2) */}
              {addStep !== 3 && (
                <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-[#1E2421]">
                      Auto-fill from packaging photo
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={addOcrBusy}
                        onClick={() => setCameraTarget({ kind: 'missing-ocr' })}
                        className="px-2.5 py-1 rounded-lg bg-[#E7F2EC] hover:bg-[#D5E9DE] text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60"
                      >
                        {addOcrBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Camera className="w-3.5 h-3.5" />
                        )}
                        {addOcrBusy ? 'Reading...' : 'Camera'}
                      </button>
                      <button
                        type="button"
                        disabled={addOcrBusy}
                        onClick={() => addOcrUploadRef.current?.click()}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Upload
                      </button>
                    </div>
                  </div>
                  {addOcrError && (
                    <p role="alert" className="text-[11px] text-[#B04819]">
                      {addOcrError}
                    </p>
                  )}
                  {addOcrSuccessMsg && (
                    <div
                      role="status"
                      className="text-[11px] font-semibold text-[#146C43] flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{addOcrSuccessMsg}</span>
                    </div>
                  )}
                </div>
              )}

              {addStep === 1 && (
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="wizard-barcode-input"
                      className="block text-[11px] font-bold text-[#1E2421] mb-1"
                    >
                      Barcode Number
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="wizard-barcode-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={14}
                        value={newBarcode}
                        onChange={(e) => setNewBarcode(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="e.g. 5000123456789"
                        className="flex-1 bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-[#1E2421] outline-none"
                      />
                      <button
                        type="button"
                        disabled={barcodePhotoBusy}
                        onClick={() => setCameraTarget({ kind: 'barcode-photo' })}
                        aria-label="Scan barcode from camera"
                        title="Scan barcode from camera"
                        className="px-2.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                      >
                        {barcodePhotoBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ScanLine className="w-3.5 h-3.5" />
                        )}
                        Scan
                      </button>
                    </div>
                    {barcodePhotoMsg && (
                      <p className="text-[10px] text-[#646E68] mt-1">{barcodePhotoMsg}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="wizard-name-input"
                      className="block text-[11px] font-bold text-[#1E2421] mb-1"
                    >
                      Product Name
                    </label>
                    <input
                      id="wizard-name-input"
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="e.g. Ginger Oat Biscuits"
                      className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor="wizard-brand-input"
                        className="block text-[11px] font-bold text-[#1E2421] mb-1"
                      >
                        Brand
                      </label>
                      <input
                        id="wizard-brand-input"
                        type="text"
                        value={newBrand}
                        onChange={(e) => setNewBrand(e.target.value)}
                        placeholder="e.g. Nairn's"
                        className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wizard-quantity-input"
                        className="block text-[11px] font-bold text-[#1E2421] mb-1"
                      >
                        Pack Size
                      </label>
                      <input
                        id="wizard-quantity-input"
                        type="text"
                        value={newQuantity}
                        onChange={(e) => setNewQuantity(e.target.value)}
                        placeholder="e.g. 200g / 500ml"
                        className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="wizard-category-select"
                      className="block text-[11px] font-bold text-[#1E2421] mb-1"
                    >
                      Category (Optional)
                    </label>
                    <select
                      id="wizard-category-select"
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as ProductType | '')}
                      className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    >
                      <option value="">Auto-detect category</option>
                      <optgroup label="Food &amp; Drink">
                        {FOOD_PRODUCT_TYPES.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Personal Care &amp; Health (Non-Food)">
                        {NON_FOOD_PRODUCT_TYPES.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenTextChecker();
                      }}
                      className="text-xs font-semibold text-[#646E68] underline"
                    >
                      Open Paste Text
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddStep(2)}
                      className="px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      Next: Ingredients
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {addStep === 2 && (
                <div className="space-y-2.5">
                  <textarea
                    rows={4}
                    value={newIngredients}
                    onChange={(e) => setNewIngredients(e.target.value)}
                    placeholder="Type or paste ingredients list from the packet..."
                    aria-label="Product ingredients"
                    className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl p-2.5 text-xs text-[#1E2421] outline-none"
                  />

                  <input
                    type="text"
                    value={newTraces}
                    onChange={(e) => setNewTraces(e.target.value)}
                    placeholder="May contain traces (optional, e.g. Nuts, Milk)"
                    aria-label="May contain traces"
                    className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                  />

                  {missingProductPreviewAnalysis && (
                    <ResultBanner analysis={missingProductPreviewAnalysis} />
                  )}

                  {/* Collapsible Nutrition per 100g / 100ml (Food & Drink only) */}
                  {!isWizardNonFood && (
                    <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setShowNewNutrition((prev) => !prev)}
                        className="w-full px-3 py-2 flex items-center justify-between text-left text-[11px] font-bold text-[#1E2421]"
                      >
                        <span>Nutrition per {newNutrBasis} (Optional)</span>
                        {showNewNutrition ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[#646E68]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#646E68]" />
                        )}
                      </button>

                      {showNewNutrition && (
                        <div className="px-3 pb-3 pt-1 border-t border-[#EAE4D9] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex rounded-lg bg-[#EFEAE1] p-0.5 text-[10px] font-bold">
                              {(['100g', '100ml'] as const).map((b) => (
                                <button
                                  key={b}
                                  type="button"
                                  onClick={() => setNewNutrBasis(b)}
                                  className={`px-2 py-1 rounded-md transition-colors ${
                                    newNutrBasis === b
                                      ? 'bg-white text-[#146C43] shadow-2xs'
                                      : 'text-[#646E68]'
                                  }`}
                                >
                                  per {b}
                                </button>
                              ))}
                            </div>
                            <input
                              type="text"
                              value={newServingSize}
                              onChange={(e) => setNewServingSize(e.target.value)}
                              placeholder="Serving (e.g. 30g)"
                              aria-label="Serving size"
                              className="w-32 bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-lg px-2 py-1 text-[11px] text-[#1E2421] outline-none"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                ['energyKcal', 'Energy (kcal)'],
                                ['energyKj', 'Energy (kJ)'],
                                ['fat', 'Fat (g)'],
                                ['saturatedFat', 'Saturates (g)'],
                                ['carbohydrates', 'Carbs (g)'],
                                ['sugars', 'Sugars (g)'],
                                ['fibre', 'Fibre (g)'],
                                ['protein', 'Protein (g)'],
                                ['salt', 'Salt (g)'],
                              ] as Array<[keyof NutritionDraftStrings, string]>
                            ).map(([key, label]) => (
                              <label key={key} className="block">
                                <span className="block text-[10px] font-semibold text-[#646E68] mb-0.5">
                                  {label}
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  inputMode="decimal"
                                  value={newNutr[key]}
                                  onChange={(e) =>
                                    setNewNutr((prev) => ({ ...prev, [key]: e.target.value }))
                                  }
                                  placeholder="—"
                                  className="w-full bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-lg px-2 py-1 text-[11px] tabular-nums text-[#1E2421] outline-none"
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setAddStep(1)}
                      className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddStep(3)}
                      className="px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      Photos &amp; Upload
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {addStep === 3 && (
                <div className="space-y-3">
                  {(() => {
                    const cleanCode = newBarcode.replace(/[^0-9]/g, '');
                    const builtNutr = wizardStep3Nutrition;
                    const hasValidOffBarcode = cleanCode.length >= 7 && cleanCode.length <= 14;
                    return (
                      <>
                        <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-extrabold text-[#1E2421] truncate">
                              {newName.trim() || `Product ${cleanCode || notFoundBarcode}`}
                            </span>
                            {cleanCode && (
                              <span className="font-mono text-[10px] text-[#646E68] shrink-0">
                                {cleanCode}
                              </span>
                            )}
                          </div>
                          {(newBrand.trim() || newQuantity.trim() || newCategory) && (
                            <div className="text-[11px] text-[#646E68]">
                              {[newBrand.trim(), newQuantity.trim(), newCategory]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                          <div className="text-[11px] text-[#646E68] line-clamp-2">
                            {newIngredients.trim() || 'No ingredients entered yet'}
                          </div>
                          {!isWizardNonFood && builtNutr && (
                            <div className="text-[10px] font-bold text-[#146C43]">
                              Nutrition per {builtNutr.basis} included
                            </div>
                          )}
                        </div>

                        {missingProductPreviewAnalysis && (
                          <ResultBanner analysis={missingProductPreviewAnalysis} />
                        )}

                        {/* Compact Packet Photo Slots for Open Facts */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold text-[#1E2421]">
                            Packet Photos for {wizardDbName} (Optional)
                          </div>
                          <div className={`grid gap-1.5 ${isWizardNonFood ? 'grid-cols-2' : 'grid-cols-3'}`}>
                            {(
                              (isWizardNonFood
                                ? [
                                    { slot: 'front', label: 'Front' },
                                    { slot: 'ingredients', label: 'Ingredients' },
                                  ]
                                : [
                                    { slot: 'front', label: 'Front' },
                                    { slot: 'ingredients', label: 'Ingredients' },
                                    { slot: 'nutrition', label: 'Nutrition' },
                                  ]) as Array<{ slot: PacketPhotoSlot; label: string }>
                            ).map(({ slot, label }) => {
                              const photoData = newPhotos[slot];
                              return (
                                <div
                                  key={slot}
                                  className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-2 flex flex-col items-center gap-1.5 text-center"
                                >
                                  <span className="text-[10px] font-bold text-[#1E2421]">
                                    {label}
                                  </span>
                                  {photoData ? (
                                    <div className="relative w-full h-14 rounded-lg overflow-hidden bg-white border border-[#DDD6C9]">
                                      <img
                                        src={photoData}
                                        alt={`${label} packet preview`}
                                        className="w-full h-full object-cover"
                                      />
                                      <button
                                        type="button"
                                        aria-label={`Remove ${label} photo`}
                                        onClick={() =>
                                          setNewPhotos((prev) => {
                                            const copy = { ...prev };
                                            delete copy[slot];
                                            return copy;
                                          })
                                        }
                                        className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-[#1E2421]/80 text-white flex items-center justify-center"
                                      >
                                        <Trash2 className="w-2.5 h-2.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1 w-full">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCameraTarget({ kind: 'packet-photo', slot })
                                        }
                                        aria-label={`Take ${label} photo`}
                                        className="flex-1 py-1.5 rounded-lg bg-[#E7F2EC] hover:bg-[#D5E9DE] text-[#146C43] inline-flex items-center justify-center"
                                      >
                                        <Camera className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          packetPhotoUploadRefs.current[slot]?.click()
                                        }
                                        aria-label={`Upload ${label} photo`}
                                        className="flex-1 py-1.5 rounded-lg bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] inline-flex items-center justify-center"
                                      >
                                        <Upload className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                  <input
                                    ref={(el) => {
                                      packetPhotoUploadRefs.current[slot] = el;
                                    }}
                                    type="file"
                                    accept="image/*"
                                    onChange={(e) => void handlePacketPhotoSelect(slot, e)}
                                    className="hidden"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68]">
                          {offCreds ? (
                            <span className="inline-flex items-center gap-1 text-[#146C43] font-semibold">
                              <UserCheck className="w-3.5 h-3.5" />
                              {wizardDbName}: {offCreds.username}
                            </span>
                          ) : (
                            <span>{wizardDbName}: Not signed in</span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenProfile();
                            }}
                            className="font-bold text-[#146C43] hover:underline"
                          >
                            {offCreds ? 'Manage in Profile' : 'Sign in via Profile'}
                          </button>
                        </div>

                        {offMessage && (
                          <div
                            role={offMessage.type === 'error' ? 'alert' : 'status'}
                            className={`rounded-xl border px-3 py-2 text-[11px] space-y-1.5 ${
                              offMessage.type === 'success'
                                ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                                : 'bg-[#C85A28]/12 border-[#C85A28]/30 text-[#8A320C]'
                            }`}
                          >
                            <div>{offMessage.text}</div>
                            <div className="flex flex-wrap items-center gap-3">
                              {offMessage.needsProfileLogin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenProfile();
                                  }}
                                  className="font-extrabold underline text-[#146C43]"
                                >
                                  Open Profile to Sign In
                                </button>
                              )}
                              {offMessage.url && (
                                <a
                                  href={offMessage.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-bold underline"
                                >
                                  Open on {wizardDbName}
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setAddStep(2)}
                              className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                              Back
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveMissingProduct}
                              className="flex-1 py-2.5 px-3 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                            >
                              <Database className="w-3.5 h-3.5" />
                              Save to Database
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={offBusy || (!newName.trim() && !newIngredients.trim())}
                            onClick={async () => {
                              if (!hasValidOffBarcode) {
                                setOffMessage({
                                  type: 'error',
                                  text: `Enter a valid 7–14 digit barcode on Step 1 before uploading to ${wizardDbName}.`,
                                });
                                return;
                              }
                              const ok = await submitToOpenFoodFacts({
                                barcode: cleanCode,
                                productName: newName.trim() || `Product ${cleanCode}`,
                                brand: newBrand.trim(),
                                quantity: newQuantity.trim(),
                                categories: newCategory || '',
                                database: wizardDb,
                                ingredientsText: newIngredients.trim(),
                                tracesText: newTraces.trim(),
                                nutrition: isWizardNonFood ? null : builtNutr,
                                photos: newPhotos,
                              });
                              if (ok) {
                                handleSaveMissingProduct();
                              }
                            }}
                            className="w-full py-2.5 px-4 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                          >
                            {offBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Globe className="w-3.5 h-3.5" />
                            )}
                            {offBusy ? 'Uploading...' : `Upload to ${wizardDbName}`}
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {!isLoading && !error && !notFoundBarcode && product && analysis && (
            <>
              {/* Already Scanned & Personal Mark Callout */}
              {(alreadyScannedInfo || effectiveMarkStatus !== 'none') && (
                <div
                  className={`rounded-2xl p-3 border flex items-start gap-2.5 ${
                    effectiveMarkStatus === 'safe'
                      ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                      : effectiveMarkStatus === 'avoid'
                        ? 'bg-[#C85A28]/12 border-[#C85A28]/30 text-[#8A320C]'
                        : effectiveMarkStatus === 'details'
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-900'
                          : 'bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                  }`}
                >
                  {effectiveMarkStatus === 'safe' ? (
                    <BookmarkCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : effectiveMarkStatus === 'avoid' ? (
                    <BookmarkX className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : effectiveMarkStatus === 'details' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <History className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 text-xs">
                    <div className="font-extrabold leading-snug">
                      {alreadyScannedInfo
                        ? effectiveMarkStatus === 'safe'
                          ? 'Already Scanned · You marked this Safe'
                          : effectiveMarkStatus === 'avoid'
                            ? 'Already Scanned · You marked this Avoid'
                            : effectiveMarkStatus === 'details'
                              ? 'Already Scanned · Needs Further Details'
                              : 'Already Scanned Before'
                        : effectiveMarkStatus === 'safe'
                          ? 'Your Mark · Marked Safe'
                          : effectiveMarkStatus === 'avoid'
                            ? 'Your Mark · Marked Avoid'
                            : 'Your Mark · Needs Further Details'}
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      {alreadyScannedInfo?.previousScannedAt
                        ? `Last scanned ${formatShortDate(alreadyScannedInfo.previousScannedAt)}`
                        : null}
                      {alreadyScannedInfo?.previousScannedAt &&
                      effectiveMarkStatus === 'none'
                        ? ' · Not marked yet'
                        : null}
                      {effectiveNote ? ` · Note: "${effectiveNote}"` : null}
                    </div>
                  </div>
                </div>
              )}

              {/* > 6 Months Recipe Freshness Warning */}
              {staleWarning && (
                <div className="rounded-2xl p-3 bg-amber-500/15 border border-amber-500/40 text-amber-950 flex items-start gap-2.5">
                  <CalendarClock className="w-4 h-4 shrink-0 mt-0.5 text-amber-800" />
                  <div className="min-w-0 text-xs">
                    <div className="font-extrabold leading-snug">
                      Older record ({formatShortDate(product.lastModifiedAt!)})
                    </div>
                    <p className="text-[11px] opacity-90 mt-0.5 leading-snug">
                      Ingredients haven&apos;t been updated in over 6 months — check the physical box for recipe changes.
                    </p>
                  </div>
                </div>
              )}

              <ResultBanner analysis={analysis} />

              <div className="sm:grid sm:grid-cols-12 sm:gap-3 sm:items-start space-y-3 sm:space-y-0">
                <div className="sm:col-span-6 space-y-3">
                  {/* Product Details Card */}
                  <div className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] space-y-2.5">
                <div className="flex items-start gap-3">
                  <div className="w-14 h-14 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                    {product.imageUrl ? (
                      <img
                        src={product.imageUrl}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <Package className="w-6 h-6 text-[#8C948F]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68]">
                      <span className="font-bold text-[#146C43] truncate">
                        {product.brand || analysis.productType}
                      </span>
                      <span className="font-mono tabular-nums bg-[#FAF7F2] px-2 py-0.5 rounded-md border border-[#EAE4D9] shrink-0">
                        {product.barcode}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-2 mt-0.5">
                      <h2 className="text-base font-extrabold text-[#1E2421] leading-snug">
                        {product.name}
                      </h2>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setDetailsSavedMsg(null);
                            setEditedName(product.name || '');
                            setEditedBrand(product.brand || '');
                            setEditedCategory(product.customProductType || '');
                            setShowDetailsEditor((prev) => !prev);
                          }}
                          aria-expanded={showDetailsEditor}
                          aria-label="Edit product name and category"
                          title="Edit product name or category"
                          className={`min-h-[40px] min-w-[40px] px-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                            showDetailsEditor
                              ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                              : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#4B544F] hover:text-[#1E2421] hover:bg-[#EFEAE1]'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>

                        {onToggleRestock && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleRestock(
                                product,
                                latestPriceSnapshotRef.current || {
                                  bestStoreName: product.stores?.split(',')[0]?.trim() || '',
                                  bestPrice: null,
                                  hasSpecialOffer: false,
                                  exactCount: 0,
                                  checkedAt: '',
                                }
                              )
                            }
                            aria-pressed={isInRestock}
                            aria-label={
                              isInRestock
                                ? 'Remove from Shopping List'
                                : 'Add to Shopping List'
                            }
                            title={
                              isInRestock
                                ? 'On Shopping List'
                                : 'Add to Shopping List'
                            }
                            className={`min-h-[40px] min-w-[40px] rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                              isInRestock
                                ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                                : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#646E68] hover:text-[#146C43] hover:bg-[#EFEAE1]'
                            }`}
                          >
                            <ShoppingBag className="w-4 h-4" />
                          </button>
                        )}

                        {onToggleLike && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleLike(
                                product,
                                latestPriceSnapshotRef.current || {
                                  bestStoreName: product.stores?.split(',')[0]?.trim() || '',
                                  bestPrice: null,
                                  hasSpecialOffer: false,
                                  exactCount: 0,
                                  checkedAt: '',
                                }
                              )
                            }
                            aria-pressed={isLiked}
                            aria-label={
                              isLiked
                                ? 'Remove from Price Watch'
                                : 'Add to Price Watch'
                            }
                            title={
                              isLiked
                                ? 'Saved in Price Watch'
                                : 'Heart to track price in Price Watch'
                            }
                            className={`min-h-[40px] min-w-[40px] rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                              isLiked
                                ? 'bg-[#C85A28]/12 border-[#C85A28]/35 text-[#C85A28]'
                                : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1]'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#C85A28]' : ''}`} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-[#646E68] mt-1 flex flex-wrap items-center gap-x-1 gap-y-1">
                      <span className="font-semibold text-[#4B544F]">
                        {analysis.productType}
                      </span>
                      {analysis.isNonFood && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                          Non-Food
                        </span>
                      )}
                      {product.customProductType ? ' (Edited)' : ''}
                      {product.quantity ? ` · ${product.quantity}` : ''}
                      {product.stores ? ` · Sold at ${product.stores}` : ''}
                      {product.lastModifiedAt
                        ? ` · Updated ${formatShortDate(product.lastModifiedAt)}`
                        : ''}
                    </div>
                  </div>
                </div>

                {detailsSavedMsg && !showDetailsEditor && (
                  <div className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/25 px-3 py-2 text-[11px] font-semibold text-[#146C43]">
                    {detailsSavedMsg}
                  </div>
                )}

                {showDetailsEditor && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const nextName = editedName.trim() || product.name;
                      const nextBrand = editedBrand.trim();
                      const nextCustomType = editedCategory || undefined;
                      const nextProductDraft: ProductData = {
                        ...product,
                        name: nextName,
                        brand: nextBrand,
                        customProductType: nextCustomType,
                      };
                      const nextIsNonFood = isNonFoodProduct(nextProductDraft);
                      const nextDb = resolveOpenFactsDatabase({
                        ...nextProductDraft,
                        openFactsDatabase: undefined,
                      });
                      onUpdateProduct({
                        ...nextProductDraft,
                        isNonFood: nextIsNonFood,
                        openFactsDatabase: nextDb,
                        lastModifiedAt: new Date().toISOString(),
                        isUserUpdated: true,
                      });
                      setShowDetailsEditor(false);
                      setDetailsSavedMsg('Saved updated name and category.');
                    }}
                    className="rounded-2xl bg-[#FAF7F2] border border-[#E4DDD0] p-3 space-y-2.5"
                  >
                    <div className="text-[11px] font-extrabold text-[#1E2421]">
                      Edit Product Name &amp; Category
                    </div>
                    <div className="space-y-2">
                      <div>
                        <label
                          htmlFor="modal-edit-product-name"
                          className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                        >
                          Product Name
                        </label>
                        <input
                          id="modal-edit-product-name"
                          type="text"
                          required
                          maxLength={200}
                          value={editedName}
                          onChange={(e) => setEditedName(e.target.value)}
                          placeholder="Enter correct product name"
                          className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs font-semibold text-[#1E2421] outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label
                            htmlFor="modal-edit-product-brand"
                            className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                          >
                            Brand
                          </label>
                          <input
                            id="modal-edit-product-brand"
                            type="text"
                            maxLength={150}
                            value={editedBrand}
                            onChange={(e) => setEditedBrand(e.target.value)}
                            placeholder="Optional brand"
                            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs font-semibold text-[#1E2421] outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="modal-edit-product-category"
                            className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                          >
                            Category
                          </label>
                          <select
                            id="modal-edit-product-category"
                            value={editedCategory}
                            onChange={(e) =>
                              setEditedCategory((e.target.value as ProductType) || '')
                            }
                            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs font-semibold text-[#1E2421] outline-none"
                          >
                            <option value="">
                              Auto-detect ({autoDetectedEditorType})
                            </option>
                            <optgroup label="Food &amp; Drink">
                              {FOOD_PRODUCT_TYPES.map((type) => (
                                <option key={type} value={type}>
                                  {type}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Personal Care &amp; Health (Non-Food)">
                              {NON_FOOD_PRODUCT_TYPES.map((type) => (
                                <option key={type} value={type}>
                                  {type}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowDetailsEditor(false)}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#DDD6C9] text-xs font-semibold text-[#1E2421] hover:bg-[#EFEAE1] whitespace-nowrap"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold whitespace-nowrap"
                      >
                        Save Details
                      </button>
                    </div>
                  </form>
                )}

                {/* Always-visible Vegetarian / Vegan Ticks */}
                <div className="pt-2 border-t border-[#F1ECE3] space-y-1">
                  <DietaryTicks suitability={analysis.dietarySuitability} />
                  <p className="text-[11px] text-[#646E68]">
                    {analysis.dietarySuitability.summary}
                  </p>
                </div>
              </div>

              {/* Matched Trigger Notes */}
              {analysis.matches.length > 0 && (
                <div className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                    Matches ({analysis.matches.length})
                  </h3>
                  <div className="space-y-1.5">
                    {analysis.matches.map((match, idx) => (
                      <div
                        key={`${match.triggerId}-${match.severity}-${idx}`}
                        className={`rounded-xl px-3 py-2 text-xs ${
                          match.severity === 'direct'
                            ? 'bg-[#C85A28]/12 text-[#8A320C]'
                            : 'bg-amber-500/15 text-amber-900'
                        }`}
                      >
                        <div className="font-bold">
                          {match.severity === 'direct' || match.triggerKind === 'dietary'
                            ? match.triggerName
                            : `Possible ${match.triggerName}`}{' '}
                          · {match.matchedTerms.join(', ')}
                        </div>
                        {match.note && <div className="opacity-90 mt-0.5">{match.note}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Personal Marks & Note */}
              <div className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      pantryMark?.status === 'safe'
                        ? onRemovePantryMark(product.barcode)
                        : onSavePantryMark(product, 'safe', noteInput)
                    }
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                      pantryMark?.status === 'safe'
                        ? 'bg-[#146C43] text-white'
                        : 'bg-[#FAF7F2] border border-[#DDD6C9] text-[#1E2421] hover:bg-[#E7F2EC]'
                    }`}
                  >
                    <BookmarkCheck className="w-3.5 h-3.5" />
                    {pantryMark?.status === 'safe' ? 'Marked Safe' : 'Mark Safe'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      pantryMark?.status === 'avoid'
                        ? onRemovePantryMark(product.barcode)
                        : onSavePantryMark(product, 'avoid', noteInput)
                    }
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                      pantryMark?.status === 'avoid'
                        ? 'bg-[#C85A28] text-white'
                        : 'bg-[#FAF7F2] border border-[#DDD6C9] text-[#1E2421] hover:bg-[#C85A28]/15'
                    }`}
                  >
                    <BookmarkX className="w-3.5 h-3.5" />
                    {pantryMark?.status === 'avoid' ? 'Marked Avoid' : 'Mark Avoid'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      pantryMark?.status === 'details'
                        ? onRemovePantryMark(product.barcode)
                        : onSavePantryMark(product, 'details', noteInput)
                    }
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                      pantryMark?.status === 'details'
                        ? 'bg-amber-500 text-[#1E2421]'
                        : 'bg-[#FAF7F2] border border-[#DDD6C9] text-[#1E2421] hover:bg-amber-500/15'
                    }`}
                  >
                    <AlertCircle className="w-3.5 h-3.5" />
                    Needs Details
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowNoteEditor((prev) => !prev)}
                    className="px-2.5 py-2 rounded-xl text-xs font-semibold text-[#646E68] hover:bg-[#FAF7F2]"
                  >
                    {showNoteEditor ? 'Hide Note' : pantryMark?.note ? 'Edit Note' : 'Add Note'}
                  </button>
                </div>

                {showNoteEditor && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Add a personal note..."
                      className="flex-1 bg-[#FAF7F2] border border-[#DDD6C9] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none focus:border-[#146C43]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onSavePantryMark(product, pantryMark?.status || 'details', noteInput);
                        setShowNoteEditor(false);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#1E2421] text-white text-xs font-bold"
                    >
                      Save
                    </button>
                  </div>
                )}

                <p className="text-[11px] text-[#646E68]">
                  {analysis.isNonFood
                    ? 'Logged automatically in History. Always check the physical packaging before use.'
                    : 'Logged automatically in History. Always check the physical label before eating.'}
                </p>
              </div>
                </div>

                <div className="sm:col-span-6 space-y-3">
              {/* Highlighted Ingredients + Recipe Update Drawer */}
              <div
                ref={ingredientsCardRef}
                className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                    Ingredients List
                  </h3>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setRecipeSavedMsg(null);
                        setShowIngredientEditor((prev) => !prev);
                      }}
                      className="text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 hover:underline"
                    >
                      <Edit3 className="w-3 h-3" />
                      {showIngredientEditor
                        ? 'Cancel Edit'
                        : analysis.isNonFood
                          ? 'Update Ingredients'
                          : 'Update Recipe'}
                    </button>
                    <a
                      href={product.openFoodFactsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold text-[#646E68] inline-flex items-center gap-1 hover:underline"
                    >
                      Source
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {recipeSavedMsg && !showIngredientEditor && (
                  <div
                    role="status"
                    className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/30 px-3 py-2 text-[11px] font-semibold text-[#146C43] flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{recipeSavedMsg}</span>
                  </div>
                )}

                {showIngredientEditor ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#646E68]">
                        Update ingredients from label
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={ocrBusy}
                          onClick={() => setCameraTarget({ kind: 'existing-ocr' })}
                          className="px-2.5 py-1 rounded-lg bg-[#E7F2EC] text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          {ocrBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Camera className="w-3 h-3" />
                          )}
                          Camera
                        </button>
                        <button
                          type="button"
                          disabled={ocrBusy}
                          onClick={() => updateOcrUploadRef.current?.click()}
                          className="px-2.5 py-1 rounded-lg bg-white border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Upload className="w-3 h-3" />
                          Upload Image
                        </button>
                      </div>
                      <input
                        ref={updateOcrUploadRef}
                        type="file"
                        accept="image/*"
                        onChange={handleUploadOcrForExisting}
                        className="hidden"
                        aria-label="Upload image of updated ingredients label"
                      />
                    </div>

                    {ocrError && (
                      <p role="alert" className="text-[11px] text-[#B04819]">
                        {ocrError}
                      </p>
                    )}

                    {ocrSuccessMsg && (
                      <div
                        role="status"
                        className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/30 px-3 py-2 text-[11px] font-semibold text-[#146C43] flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{ocrSuccessMsg}</span>
                      </div>
                    )}

                    <textarea
                      rows={4}
                      value={editedIngredients}
                      onChange={(e) => setEditedIngredients(e.target.value)}
                      placeholder="Enter updated ingredients..."
                      className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl p-2.5 text-xs text-[#1E2421] outline-none"
                    />
                    <input
                      type="text"
                      value={editedTraces}
                      onChange={(e) => setEditedTraces(e.target.value)}
                      placeholder="May contain warnings (optional)"
                      className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    />

                    {editedPreviewAnalysis && (
                      <ResultBanner analysis={editedPreviewAnalysis} />
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68]">
                      {offCreds ? (
                        <span className="inline-flex items-center gap-1 text-[#146C43] font-semibold">
                          <UserCheck className="w-3.5 h-3.5" />
                          {modalDbName}: {offCreds.username}
                        </span>
                      ) : (
                        <span>{modalDbName}: Not signed in</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProfile();
                        }}
                        className="font-bold text-[#146C43] hover:underline"
                      >
                        {offCreds ? 'Manage in Profile' : 'Sign in via Profile'}
                      </button>
                    </div>

                    {offMessage && (
                      <div
                        role={offMessage.type === 'error' ? 'alert' : 'status'}
                        className={`rounded-xl border px-3 py-2 text-[11px] space-y-1.5 ${
                          offMessage.type === 'success'
                            ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                            : 'bg-[#C85A28]/12 border-[#C85A28]/30 text-[#8A320C]'
                        }`}
                      >
                        <div>{offMessage.text}</div>
                        <div className="flex flex-wrap items-center gap-3">
                          {offMessage.needsProfileLogin && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenProfile();
                              }}
                              className="font-extrabold underline text-[#146C43]"
                            >
                              Open Profile to Sign In
                            </button>
                          )}
                          {offMessage.url && (
                            <a
                              href={offMessage.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-bold underline"
                            >
                              Edit on {modalDbName}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row justify-end gap-2">
                      <button
                        type="button"
                        onClick={handleSaveUpdatedIngredients}
                        className="px-3.5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        <Database className="w-3.5 h-3.5" />
                        Save to Database
                      </button>
                      {/^\d{7,14}$/.test(product.barcode) && (
                        <button
                          type="button"
                          disabled={offBusy || !editedIngredients.trim()}
                          onClick={handleSubmitExistingToOff}
                          className="px-3.5 py-2 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          {offBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Globe className="w-3.5 h-3.5" />
                          )}
                          {offBusy ? 'Submitting...' : `Submit to ${modalDbName}`}
                        </button>
                      )}
                    </div>
                  </div>
                ) : analysis.hasIngredients ? (
                  <p className="text-xs leading-relaxed text-[#2F3733]">
                    {analysis.segments.map((seg, i) => {
                      if (!seg.severity) {
                        return <React.Fragment key={i}>{seg.text}</React.Fragment>;
                      }
                      const cls =
                        seg.severity === 'direct'
                          ? 'bg-[#C85A28]/15 text-[#9E3E14] font-bold px-1 py-0.5 rounded-md border border-[#C85A28]/30'
                          : 'bg-amber-500/20 text-amber-900 font-bold px-1 py-0.5 rounded-md border border-amber-500/40';
                      return (
                        <mark key={i} title={seg.triggerNames.join(', ')} className={cls}>
                          {seg.text}
                        </mark>
                      );
                    })}
                  </p>
                ) : (
                  <p className="text-xs text-[#646E68]">
                    No ingredient list found for this item yet. Please check the physical packaging or tap{' '}
                    {analysis.isNonFood ? 'Update Ingredients' : 'Update Recipe'}.
                  </p>
                )}

                {(product.tracesText || product.allergensText) && !showIngredientEditor && (
                  <div className="mt-2 pt-2 border-t border-[#F1ECE3] space-y-1 text-[11px] text-[#646E68]">
                    {product.allergensText && (
                      <div>
                        <strong className="text-[#1E2421]">Allergens:</strong>{' '}
                        {product.allergensText.replace(/en:/g, '')}
                      </div>
                    )}
                    {product.tracesText && (
                      <div className="flex items-start gap-1.5 text-amber-800">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                        <span>
                          <strong>May contain:</strong> {product.tracesText.replace(/en:/g, '')}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {!analysis.isNonFood && (
                <NutritionSection
                  product={product}
                  onUpdateProduct={onUpdateProduct}
                />
              )}

              <SupermarketPriceComparator
                barcode={product.barcode}
                productName={product.name}
                brand={product.brand}
                quantity={product.quantity}
                stores={product.stores}
                categories={product.categories}
                isLiked={isLiked}
                onSnapshotLoaded={(snapshot) => {
                  latestPriceSnapshotRef.current = snapshot;
                  onPriceSnapshotLoaded?.(product, snapshot);
                }}
                onToggleLike={
                  onToggleLike
                    ? (snapshot) => onToggleLike(product, snapshot)
                    : undefined
                }
              />

              {/* Create Homemade Copycat Recipe Card */}
              {copycatFeasibility.feasible && onCreateCopycatRecipe && (
                <div className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
                      <ChefHat className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-xs font-extrabold text-[#1E2421]">
                        {savedCopycat ? 'Copycat Recipe Ready' : 'Create a Copycat Recipe?'}
                      </h3>
                      <p className="text-[11px] text-[#646E68] mt-0.5 leading-snug">
                        {savedCopycat
                          ? 'Saved in your Recipe Book under Copycats with allergy & dietary safe swaps.'
                          : 'Generate a homemade version matching this product with safe swaps listed separately, saved in Copycats.'}
                      </p>
                    </div>
                  </div>

                  {copycatError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-[11px] text-[#8A320C] flex items-center justify-between gap-2"
                    >
                      <span>{copycatError}</span>
                      <button
                        type="button"
                        onClick={() => void handleCreateCopycat(Boolean(savedCopycat))}
                        className="font-extrabold underline shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {savedCopycat && onOpenSavedCopycat ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenSavedCopycat(savedCopycat)}
                        className="flex-1 min-h-[42px] py-2 px-3 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <ChefHat className="w-4 h-4 shrink-0" />
                        <span>Open Saved Copycat</span>
                      </button>
                      <button
                        type="button"
                        disabled={copycatBusy}
                        onClick={() => void handleCreateCopycat(true)}
                        className="min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                      >
                        {copycatBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{copycatBusy ? 'Updating...' : 'Regenerate'}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={copycatBusy}
                      onClick={() => void handleCreateCopycat(false)}
                      className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#E7F2EC] hover:bg-[#D5E9DE] border border-[#146C43]/30 text-[#146C43] text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {copycatBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>Creating Copycat Recipe...</span>
                        </>
                      ) : (
                        <>
                          <ChefHat className="w-4 h-4 shrink-0" />
                          <span>Create Copycat Recipe</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}

              </div>
              </div>
            </>
          )}
        </div>

        {/* Sticky Modal Footer */}
        <div className="p-3 sm:p-3.5 bg-white border-t border-[#EAE4D9] flex items-center gap-2">
          <button
            type="button"
            onClick={onScanAnother}
            className="flex-1 py-2.5 px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white font-bold text-xs inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Scan Another
          </button>
        </div>
      </div>
    </div>

    <InAppCameraModal
      isOpen={Boolean(cameraTarget)}
      title={
        cameraTarget?.kind === 'barcode-photo'
          ? 'Scan Barcode Photo'
          : cameraTarget?.kind === 'packet-photo'
            ? `Take ${cameraTarget.slot} Photo`
            : 'Take Label Photo'
      }
      subtitle={
        cameraTarget?.kind === 'barcode-photo'
          ? 'Hold the barcode clearly in frame, then tap Capture.'
          : 'Hold the ingredients list steady in frame, then tap Capture.'
      }
      maxEdge={cameraTarget?.kind === 'barcode-photo' ? 1280 : 960}
      quality={cameraTarget?.kind === 'barcode-photo' ? 0.85 : 0.78}
      onCapture={(prepared) => {
        if (!cameraTarget) return;
        if (cameraTarget.kind === 'existing-ocr') {
          void runExistingOcrFromPrepared(prepared);
        } else if (cameraTarget.kind === 'missing-ocr') {
          void runMissingOcrFromPrepared(prepared);
        } else if (cameraTarget.kind === 'barcode-photo') {
          void decodeBarcodeFromImageUrl(prepared.imageBase64);
        } else if (cameraTarget.kind === 'packet-photo') {
          setNewPhotos((prev) => ({
            ...prev,
            [cameraTarget.slot]: prepared.imageBase64,
          }));
        }
      }}
      onClose={() => setCameraTarget(null)}
    />
    </>
  );
};
