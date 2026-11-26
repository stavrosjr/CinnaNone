import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ChefHat,
  History,
  LogIn,
  LogOut,
  ScanLine,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  User as UserIcon,
} from 'lucide-react';
import { BarcodeScanner } from './components/BarcodeScanner';
import { NearbyShopsCache } from './components/NearbyShopsCache';
import { PriceCheckView } from './components/PriceCheckView';
import { ProductSearch } from './components/ProductSearch';
import { ProfileManager } from './components/ProfileManager';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { RecipesView } from './components/RecipesView';
import { SavedScansLibrary } from './components/SavedScansLibrary';
import { type AlreadyScannedInfo, ScanResultModal } from './components/ScanResultModal';
import {
  extractBestPriceSnapshot,
  type PriceSnapshotSummary,
} from './components/SupermarketPriceComparator';
import { analyzeProduct, formatTriggerDisplayNames } from './lib/allergenEngine';
import {
  cacheSingleProductOffline,
  getOfflineProduct,
} from './lib/offlineProductCache';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  clearAllScansFromCloud,
  deleteCustomTriggerFromCloud,
  deleteProfileFromCloud,
  deleteRecipeFromCloud,
  deleteScanFromCloud,
  deleteShoppingListItemFromCloud,
  fetchSharedRecipeFromCloud,
  loadCloudProfiles,
  saveUserActiveProfileId,
  saveUserDefaultMeasurementUnit,
  subscribeToCloudScans,
  subscribeToRecipeBook,
  subscribeToShoppingList,
  syncMissingRecipesToCloud,
  upsertProfileToCloud,
  upsertRecipeToCloud,
  upsertScanToCloud,
  upsertShoppingListItemToCloud,
  updateScanPantryMarkInCloud,
} from './lib/firestoreStore';
import { classifyRecipeCategory, decodeSharedRecipeUrlParam } from './lib/recipeUtils';
import {
  buildInitialShoppingListItem,
  buildShoppingListItemId,
  loadActiveProfileId,
  loadDefaultMeasurementUnit,
  loadHistory,
  loadPantryMarks,
  loadProfiles,
  loadRecipeBook,
  loadRecipeChecklist,
  loadRecipeDietaryFlag,
  loadShoppingList,
  mergePriceSnapshotIntoItem,
  saveActiveProfileId,
  saveDefaultMeasurementUnit,
  saveHistory,
  savePantryMarks,
  saveProfiles,
  saveRecipeBook,
  saveRecipeChecklist,
  saveRecipeDietaryFlag,
  saveShoppingList,
} from './lib/storage';
import { SharedRecipeModal } from './components/SharedRecipeModal';
import type {
  DietaryPreference,
  MeasurementUnitDefault,
  PantryMark,
  ProductData,
  RecipeBookStatus,
  RecipeCategory,
  RecipeChecklistItem,
  SavedRecipe,
  ScanHistoryItem,
  ShoppingListItem,
  SupermarketComparisonResponse,
  UserProfile,
} from './types/allergen';

type AppTab = 'scan' | 'history' | 'allergy' | 'prices' | 'recipes' | 'profile';

const ACTIVE_TAB_SESSION_KEY = 'cinnanone_active_tab_v1';
const OPEN_MODAL_SESSION_KEY = 'cinnanone_open_modal_v1';
const MODAL_OCR_DRAFT_KEY = 'cinnanone_modal_ocr_draft_v1';

interface PersistedModalSession {
  isResultOpen: boolean;
  currentProduct: ProductData | null;
  notFoundBarcode: string | null;
  alreadyScannedInfo: AlreadyScannedInfo | null;
}

function loadPersistedTab(): AppTab {
  try {
    const raw = sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY);
    if (raw === 'text') return 'allergy';
    if (
      raw === 'scan' ||
      raw === 'history' ||
      raw === 'allergy' ||
      raw === 'prices' ||
      raw === 'recipes' ||
      raw === 'profile'
    ) {
      return raw;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return 'scan';
}

function loadPersistedModal(): PersistedModalSession | null {
  try {
    const raw = sessionStorage.getItem(OPEN_MODAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedModalSession;
    if (parsed && parsed.isResultOpen && (parsed.currentProduct || parsed.notFoundBarcode)) {
      return parsed;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return null;
}

export default function App() {
  const initialModal = useMemo(() => loadPersistedModal(), []);
  const [activeTab, setActiveTab] = useState<AppTab>(() => loadPersistedTab());
  const [allergyMode, setAllergyMode] = useState<'search' | 'paste'>(() => {
    try {
      return sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY) === 'text' ? 'paste' : 'search';
    } catch {
      return 'search';
    }
  });

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [profiles, setProfiles] = useState<UserProfile[]>(() => loadProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    loadActiveProfileId(loadProfiles())
  );
  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadHistory());
  const [pantryMarks, setPantryMarks] = useState<Record<string, PantryMark>>(() =>
    loadPantryMarks()
  );
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>(() =>
    loadShoppingList()
  );
  const [recipeChecklist, setRecipeChecklist] = useState<RecipeChecklistItem[]>(() =>
    loadRecipeChecklist()
  );
  const [recipeBook, setRecipeBook] = useState<SavedRecipe[]>(() => loadRecipeBook());
  const [recipeDietaryFlag, setRecipeDietaryFlag] = useState<DietaryPreference>(() =>
    loadRecipeDietaryFlag()
  );
  const [pendingBookOpen, setPendingBookOpen] = useState<{
    recipeId: string;
    category?: RecipeCategory;
    nonce: number;
  } | null>(null);
  const [defaultMeasurementUnit, setDefaultMeasurementUnit] = useState<MeasurementUnitDefault>(() =>
    loadDefaultMeasurementUnit()
  );
  const [sharedModalOpen, setSharedModalOpen] = useState(false);
  const [sharedModalRecipe, setSharedModalRecipe] = useState<SavedRecipe | null>(null);
  const [sharedModalLoading, setSharedModalLoading] = useState(false);
  const [sharedModalError, setSharedModalError] = useState<string | null>(null);
  const [syncRetrySeq, setSyncRetrySeq] = useState(0);
  const [externalPriceSearch, setExternalPriceSearch] = useState<{
    term: string;
    nonce: number;
  } | null>(null);

  const [currentProduct, setCurrentProduct] = useState<ProductData | null>(
    () => initialModal?.currentProduct ?? null
  );
  const [isResultOpen, setIsResultOpen] = useState(
    () => Boolean(initialModal?.isResultOpen)
  );
  const [alreadyScannedInfo, setAlreadyScannedInfo] =
    useState<AlreadyScannedInfo | null>(() => initialModal?.alreadyScannedInfo ?? null);
  const [isLoadingProduct, setIsLoadingProduct] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [notFoundBarcode, setNotFoundBarcode] = useState<string | null>(
    () => initialModal?.notFoundBarcode ?? null
  );
  const [lastAttemptedBarcode, setLastAttemptedBarcode] = useState<string>(
    () => initialModal?.notFoundBarcode ?? ''
  );

  const localHistoryRef = useRef(history);
  localHistoryRef.current = history;

  const pantryMarksRef = useRef(pantryMarks);
  pantryMarksRef.current = pantryMarks;

  const localProfilesRef = useRef(profiles);
  localProfilesRef.current = profiles;

  const localShoppingListRef = useRef(shoppingList);
  localShoppingListRef.current = shoppingList;

  const localRecipeBookRef = useRef(recipeBook);
  localRecipeBookRef.current = recipeBook;

  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const isAppMountedRef = useRef(true);
  const bgPriceControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    isAppMountedRef.current = true;
    return () => {
      isAppMountedRef.current = false;
      for (const controller of bgPriceControllersRef.current) {
        controller.abort();
      }
      bgPriceControllersRef.current.clear();
    };
  }, []);

  const activeProfile = useMemo(() => {
    return profiles.find((p) => p.id === activeProfileId) || profiles[0];
  }, [profiles, activeProfileId]);

  useEffect(() => {
    saveProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    saveActiveProfileId(activeProfile.id);
  }, [activeProfile.id]);

  useEffect(() => {
    saveHistory(history);
  }, [history]);

  useEffect(() => {
    savePantryMarks(pantryMarks);
  }, [pantryMarks]);

  useEffect(() => {
    saveShoppingList(shoppingList);
  }, [shoppingList]);

  useEffect(() => {
    saveRecipeChecklist(recipeChecklist);
  }, [recipeChecklist]);

  useEffect(() => {
    saveRecipeBook(recipeBook);
  }, [recipeBook]);

  useEffect(() => {
    saveRecipeDietaryFlag(recipeDietaryFlag);
  }, [recipeDietaryFlag]);

  useEffect(() => {
    saveDefaultMeasurementUnit(defaultMeasurementUnit);
  }, [defaultMeasurementUnit]);

  // Detect incoming ?share=<shareId> or ?recipe=<encoded> recipe links on load
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share')?.trim();
    const encodedRecipe = params.get('recipe')?.trim();

    if (!shareId && !encodedRecipe) return;

    const cleanUrl = () => {
      try {
        window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
      } catch {
        // Ignore history errors
      }
    };

    if (shareId) {
      let cancelled = false;
      setSharedModalOpen(true);
      setSharedModalLoading(true);
      setSharedModalError(null);
      setSharedModalRecipe(null);

      fetchSharedRecipeFromCloud(shareId)
        .then((fetched) => {
          if (cancelled) return;
          if (!fetched) {
            setSharedModalError('This shared recipe link has expired or was removed.');
          } else {
            setSharedModalRecipe(fetched);
          }
          cleanUrl();
        })
        .catch(() => {
          if (cancelled) return;
          setSharedModalError('Could not load this shared recipe right now.');
        })
        .finally(() => {
          if (!cancelled) setSharedModalLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }

    if (encodedRecipe) {
      const decoded = decodeSharedRecipeUrlParam(encodedRecipe);
      cleanUrl();
      setSharedModalOpen(true);
      setSharedModalLoading(false);
      if (!decoded) {
        setSharedModalRecipe(null);
        setSharedModalError('That shared recipe link appears incomplete or damaged.');
      } else {
        const now = new Date().toISOString();
        setSharedModalError(null);
        setSharedModalRecipe({
          ...decoded,
          bookStatus: 'try_later',
          source: 'url',
          savedAt: now,
          updatedAt: now,
        });
      }
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_TAB_SESSION_KEY, activeTab);
    } catch {
      // Ignore sessionStorage errors
    }
  }, [activeTab]);

  useEffect(() => {
    try {
      if (isResultOpen && (currentProduct || notFoundBarcode)) {
        sessionStorage.setItem(
          OPEN_MODAL_SESSION_KEY,
          JSON.stringify({
            isResultOpen: true,
            currentProduct,
            notFoundBarcode,
            alreadyScannedInfo,
          } satisfies PersistedModalSession)
        );
      } else if (!isResultOpen) {
        sessionStorage.removeItem(OPEN_MODAL_SESSION_KEY);
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }, [isResultOpen, currentProduct, notFoundBarcode, alreadyScannedInfo]);

  // Close top-right profile menu on outside click or Escape
  useEffect(() => {
    if (!profileMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen]);

  // Firebase Auth & Real-Time Firestore Sync
  useEffect(() => {
    let disposed = false;
    let authSessionSeq = 0;
    let unsubscribeScans: (() => void) | undefined;
    let unsubscribeShoppingList: (() => void) | undefined;
    let unsubscribeRecipeBook: (() => void) | undefined;

    const clearCloudListeners = () => {
      if (unsubscribeScans) {
        unsubscribeScans();
        unsubscribeScans = undefined;
      }
      if (unsubscribeShoppingList) {
        unsubscribeShoppingList();
        unsubscribeShoppingList = undefined;
      }
      if (unsubscribeRecipeBook) {
        unsubscribeRecipeBook();
        unsubscribeRecipeBook = undefined;
      }
    };

    const runSyncForUser = async (user: User, currentSeq: number) => {
      const isStaleSession = () => disposed || currentSeq !== authSessionSeq;
      let coreFailure = false;

      // 1. Sync profiles & preferences cleanly
      try {
        const cloud = await loadCloudProfiles(user.uid);
        if (isStaleSession()) return;

        if (cloud.defaultMeasurementUnit) {
          setDefaultMeasurementUnit(cloud.defaultMeasurementUnit);
        }

        if (cloud.profiles.length > 0) {
          setProfiles(cloud.profiles);
          if (
            cloud.activeProfileId &&
            cloud.profiles.some((p) => p.id === cloud.activeProfileId)
          ) {
            setActiveProfileId(cloud.activeProfileId);
          } else {
            setActiveProfileId(cloud.profiles[0].id);
          }
        } else {
          for (const prof of localProfilesRef.current) {
            if (isStaleSession()) return;
            try {
              await upsertProfileToCloud(user.uid, prof);
            } catch (err) {
              console.warn('Skipped syncing profile:', err);
            }
          }
          if (isStaleSession()) return;
          try {
            await saveUserActiveProfileId(
              user.uid,
              localProfilesRef.current[0]?.id || 'default-profile'
            );
          } catch (err) {
            console.warn('Could not save active profile preference:', err);
          }
        }
      } catch (err) {
        console.error('Profile cloud sync error:', err);
        coreFailure = true;
      }

      if (isStaleSession()) return;

      // 2. Upload local scans/shopping/recipes with per-item isolation so one record never blocks sync
      for (const item of localHistoryRef.current) {
        if (isStaleSession()) return;
        try {
          await upsertScanToCloud(user.uid, item);
        } catch (err) {
          console.warn('Skipped syncing scan record:', item.barcode, err);
        }
      }

      for (const listItem of localShoppingListRef.current) {
        if (isStaleSession()) return;
        try {
          await upsertShoppingListItemToCloud(user.uid, listItem);
        } catch (err) {
          console.warn('Skipped syncing shopping list item:', listItem.id, err);
        }
      }

      if (localRecipeBookRef.current.length > 0) {
        if (isStaleSession()) return;
        try {
          await syncMissingRecipesToCloud(user.uid, localRecipeBookRef.current);
        } catch (err) {
          console.warn('Recipe book cloud sync warning:', err);
        }
      }

      if (isStaleSession()) return;

      // 3. Always attach real-time listeners independently
      const handleListenerError = (label: string) => (err: unknown) => {
        if (isStaleSession()) return;
        console.error(`${label} listener error:`, err);
        setAuthNotice('Signed in, but could not sync some cloud records right now.');
      };

      const nextUnsubScans = subscribeToCloudScans(
        user.uid,
        (cloudScans) => {
          if (isStaleSession()) return;
          setHistory(cloudScans);
          setPantryMarks((prev) => {
            const next = { ...prev };
            for (const scan of cloudScans) {
              if (
                scan.pantryMark === 'safe' ||
                scan.pantryMark === 'avoid' ||
                scan.pantryMark === 'details'
              ) {
                next[scan.barcode] = {
                  barcode: scan.barcode,
                  productName: scan.productName,
                  brand: scan.brand,
                  status: scan.pantryMark,
                  note: scan.note || '',
                  updatedAt: scan.scannedAt,
                };
              }
            }
            return next;
          });
        },
        handleListenerError('Scans')
      );

      const nextUnsubShopping = subscribeToShoppingList(
        user.uid,
        (cloudList) => {
          if (isStaleSession()) return;
          setShoppingList(cloudList);
        },
        handleListenerError('ShoppingList')
      );

      const nextUnsubRecipes = subscribeToRecipeBook(
        user.uid,
        (cloudRecipes) => {
          if (isStaleSession()) return;
          setRecipeBook(cloudRecipes);
        },
        handleListenerError('RecipeBook')
      );

      if (isStaleSession()) {
        nextUnsubScans();
        nextUnsubShopping();
        nextUnsubRecipes();
        return;
      }

      unsubscribeScans = nextUnsubScans;
      unsubscribeShoppingList = nextUnsubShopping;
      unsubscribeRecipeBook = nextUnsubRecipes;

      if (coreFailure) {
        setAuthNotice('Signed in, but could not sync cloud records right now.');
      } else {
        setAuthNotice((prev) =>
          prev && prev.includes('sync cloud records') ? null : prev
        );
      }
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      const currentSeq = ++authSessionSeq;
      if (disposed) return;

      setAuthUser(user);
      clearCloudListeners();

      if (!user) {
        return;
      }

      await runSyncForUser(user, currentSeq);
    });

    return () => {
      disposed = true;
      authSessionSeq += 1;
      unsubscribeAuth();
      clearCloudListeners();
    };
  }, [syncRetrySeq]);

  const handleSignIn = async () => {
    setProfileMenuOpen(false);
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled';
      if (!msg.toLowerCase().includes('popup-closed')) {
        setAuthNotice('Could not complete Google sign-in. Please allow popups and try again.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setProfileMenuOpen(false);
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await signOutUser();
    } finally {
      setAuthBusy(false);
    }
  };

  const currentAnalysis = useMemo(() => {
    if (!currentProduct) return null;
    return analyzeProduct(currentProduct, activeProfile);
  }, [currentProduct, activeProfile]);

  const captureAlreadyScannedInfo = useCallback((barcode: string): AlreadyScannedInfo | null => {
    const existing = localHistoryRef.current.find((item) => item.barcode === barcode);
    const existingMark = pantryMarksRef.current[barcode];
    if (!existing && !existingMark) return null;
    return {
      previousScannedAt: existing?.scannedAt || existingMark?.updatedAt || '',
      markStatus: existingMark?.status || existing?.pantryMark || 'none',
      note: existingMark?.note || existing?.note || '',
    };
  }, []);

  const recordScanToHistory = useCallback(
    (product: ProductData) => {
      const analysis = analyzeProduct(product, activeProfile);
      const matchedNames = formatTriggerDisplayNames(analysis.matches);
      const existingMark = pantryMarksRef.current[product.barcode];

      const entry: ScanHistoryItem = {
        id: `${product.barcode}-${Date.now()}`,
        barcode: product.barcode,
        productName: product.name,
        brand: product.brand,
        thumbnailUrl: product.thumbnailUrl,
        productType: analysis.productType,
        isNonFood: analysis.isNonFood,
        verdict: analysis.verdict,
        veganStatus: analysis.dietarySuitability.veganStatus,
        vegetarianStatus: analysis.dietarySuitability.vegetarianStatus,
        matchedTriggerNames: matchedNames,
        pantryMark: existingMark?.status || 'none',
        note: existingMark?.note || '',
        scannedAt: new Date().toISOString(),
        product,
      };

      setHistory((prev) => {
        const deduped = prev.filter((item) => item.barcode !== product.barcode);
        return [entry, ...deduped];
      });

      if (authUser) {
        upsertScanToCloud(authUser.uid, entry).catch((err) =>
          console.error('Failed to save scan to cloud:', err)
        );
      }
    },
    [activeProfile, authUser]
  );

  const handleBarcodeSubmit = useCallback(
    async (barcode: string) => {
      setActiveTab('scan');
      setLastAttemptedBarcode(barcode);
      setIsResultOpen(true);
      setIsLoadingProduct(true);
      setLookupError(null);
      setNotFoundBarcode(null);
      setAlreadyScannedInfo(captureAlreadyScannedInfo(barcode));

      const findLocally = async (): Promise<ProductData | null> => {
        const offlineCached = await getOfflineProduct(barcode);
        const fromHistory = localHistoryRef.current.find((h) => h.barcode === barcode)?.product || null;
        if (fromHistory?.isUserUpdated && !offlineCached?.isUserUpdated) {
          return fromHistory;
        }
        return offlineCached || fromHistory;
      };

      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const localProduct = await findLocally();
          if (localProduct) {
            setAlreadyScannedInfo(captureAlreadyScannedInfo(localProduct.barcode));
            setCurrentProduct(localProduct);
            recordScanToHistory(localProduct);
            return;
          }
          throw new Error(
            'You are offline and this barcode is not in your cached shop products yet.'
          );
        }

        const res = await fetch(`/api/product/${encodeURIComponent(barcode)}`);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not look up this barcode.');
        }

        if (!data.found || !data.product) {
          const localSaved = await findLocally();
          if (localSaved && localSaved.isUserUpdated) {
            setAlreadyScannedInfo(captureAlreadyScannedInfo(localSaved.barcode));
            setCurrentProduct(localSaved);
            recordScanToHistory(localSaved);
            return;
          }
          setCurrentProduct(null);
          setNotFoundBarcode(barcode);
          return;
        }

        const product: ProductData = data.product;
        const localSaved = await findLocally();
        const useLocalUpdated = Boolean(
          localSaved?.isUserUpdated &&
            (!product.lastModifiedAt ||
              !localSaved.lastModifiedAt ||
              localSaved.lastModifiedAt >= product.lastModifiedAt)
        );
        const resolvedProduct = useLocalUpdated && localSaved
          ? {
              ...localSaved,
              quantity: localSaved.quantity || product.quantity,
              nutrition: localSaved.nutrition ?? product.nutrition,
            }
          : product;

        void cacheSingleProductOffline(resolvedProduct);
        setAlreadyScannedInfo(captureAlreadyScannedInfo(resolvedProduct.barcode));
        setCurrentProduct(resolvedProduct);
        recordScanToHistory(resolvedProduct);
      } catch (err) {
        const localFallback = await findLocally();
        if (localFallback) {
          setAlreadyScannedInfo(captureAlreadyScannedInfo(localFallback.barcode));
          setCurrentProduct(localFallback);
          recordScanToHistory(localFallback);
          return;
        }
        setCurrentProduct(null);
        setLookupError(
          err instanceof Error
            ? err.message
            : 'Could not reach the product database right now.'
        );
      } finally {
        setIsLoadingProduct(false);
      }
    },
    [captureAlreadyScannedInfo, recordScanToHistory]
  );

  const handleUpdateProduct = useCallback(
    (updatedProduct: ProductData) => {
      setNotFoundBarcode(null);
      setLookupError(null);
      setCurrentProduct((prev) =>
        prev?.barcode === updatedProduct.barcode || !prev ? updatedProduct : prev
      );
      void cacheSingleProductOffline(updatedProduct);
      recordScanToHistory(updatedProduct);
    },
    [recordScanToHistory]
  );

  const handleOpenSavedProductModal = useCallback((saved: ProductData) => {
    setLookupError(null);
    setNotFoundBarcode(null);
    setAlreadyScannedInfo(captureAlreadyScannedInfo(saved.barcode));
    setCurrentProduct(saved);
    setIsResultOpen(true);
  }, [captureAlreadyScannedInfo]);

  const handleSelectProductFromSearch = (product: ProductData) => {
    if (product.barcode && /^\d{7,14}$/.test(product.barcode)) {
      handleBarcodeSubmit(product.barcode);
      return;
    }
    handleOpenSavedProductModal(product);
    recordScanToHistory(product);
  };

  const handleSelectHistoryItem = (item: ScanHistoryItem) => {
    setLookupError(null);
    setNotFoundBarcode(null);
    setAlreadyScannedInfo(null);
    setCurrentProduct(item.product);
    setIsResultOpen(true);
  };

  const handleDeleteScan = (barcode: string) => {
    setHistory((prev) => prev.filter((item) => item.barcode !== barcode));
    if (authUser) {
      deleteScanFromCloud(authUser.uid, barcode).catch((err) =>
        console.error('Failed to delete cloud scan:', err)
      );
    }
  };

  const handleClearAllScans = () => {
    setHistory([]);
    setPantryMarks({});
    setCurrentProduct(null);
    setAlreadyScannedInfo(null);
    setIsResultOpen(false);
    if (authUser) {
      clearAllScansFromCloud(authUser.uid).catch((err) =>
        console.error('Failed to clear cloud scans:', err)
      );
    }
  };

  const handleSelectProfile = (id: string) => {
    setActiveProfileId(id);
    if (authUser) {
      saveUserActiveProfileId(authUser.uid, id).catch((err) =>
        console.error('Failed to save active profile ID:', err)
      );
    }
  };

  const handleUpdateProfile = (updated: UserProfile) => {
    const previous = profiles.find((p) => p.id === updated.id);
    setProfiles((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p))
    );

    if (authUser) {
      if (previous) {
        const updatedCustomIds = new Set(
          updated.triggers.filter((t) => t.isCustom).map((t) => t.id)
        );
        for (const oldCustom of previous.triggers.filter((t) => t.isCustom)) {
          if (!updatedCustomIds.has(oldCustom.id)) {
            deleteCustomTriggerFromCloud(authUser.uid, oldCustom.id).catch((err) =>
              console.error('Failed to delete custom trigger:', err)
            );
          }
        }
      }
      upsertProfileToCloud(authUser.uid, updated).catch((err) =>
        console.error('Failed to sync profile:', err)
      );
    }
  };

  const handleCreateProfile = (newProfile: UserProfile) => {
    setProfiles((prev) => [...prev, newProfile]);
    setActiveProfileId(newProfile.id);
    if (authUser) {
      upsertProfileToCloud(authUser.uid, newProfile)
        .then(() => saveUserActiveProfileId(authUser.uid, newProfile.id))
        .catch((err) => console.error('Failed to create cloud profile:', err));
    }
  };

  const handleDeleteProfile = (profileId: string) => {
    setProfiles((prev) => {
      if (prev.length <= 1) return prev;
      const remaining = prev.filter((p) => p.id !== profileId);
      if (activeProfileId === profileId && remaining[0]) {
        setActiveProfileId(remaining[0].id);
        if (authUser) {
          saveUserActiveProfileId(authUser.uid, remaining[0].id).catch(() => {});
        }
      }
      return remaining;
    });
    if (authUser) {
      deleteProfileFromCloud(authUser.uid, profileId).catch((err) =>
        console.error('Failed to delete cloud profile:', err)
      );
    }
  };

  const handleSavePantryMark = (
    product: ProductData,
    status: 'safe' | 'avoid' | 'details',
    note: string
  ) => {
    const cleanNote = note.trim();
    setPantryMarks((prev) => ({
      ...prev,
      [product.barcode]: {
        barcode: product.barcode,
        productName: product.name,
        brand: product.brand,
        status,
        note: cleanNote,
        updatedAt: new Date().toISOString(),
      },
    }));

    setHistory((prev) =>
      prev.map((item) =>
        item.barcode === product.barcode
          ? { ...item, pantryMark: status, note: cleanNote }
          : item
      )
    );

    if (authUser) {
      const existingHistoryItem = history.find((h) => h.barcode === product.barcode);
      updateScanPantryMarkInCloud(
        authUser.uid,
        product.barcode,
        status,
        cleanNote,
        existingHistoryItem
      ).catch((err) => console.error('Failed to update pantry mark in cloud:', err));
    }
  };

  const handleRemovePantryMark = (barcode: string) => {
    setPantryMarks((prev) => {
      const next = { ...prev };
      delete next[barcode];
      return next;
    });

    setHistory((prev) =>
      prev.map((item) =>
        item.barcode === barcode ? { ...item, pantryMark: 'none' } : item
      )
    );

    if (authUser) {
      updateScanPantryMarkInCloud(authUser.uid, barcode, 'none', '').catch((err) =>
        console.error('Failed to clear pantry mark in cloud:', err)
      );
    }
  };

  const handleToggleShoppingListItem = useCallback(
    (draft: Omit<ShoppingListItem, 'createdAt'>) => {
      const fullItem = buildInitialShoppingListItem(draft);

      setShoppingList((prev) => {
        const filtered = prev.filter((item) => item.id !== fullItem.id);
        return [fullItem, ...filtered];
      });

      if (authUser) {
        upsertShoppingListItemToCloud(authUser.uid, fullItem).catch((err) =>
          console.error('Failed to save shopping list item to cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleRemoveShoppingListItem = useCallback(
    (itemId: string) => {
      setShoppingList((prev) => prev.filter((item) => item.id !== itemId));
      if (authUser) {
        deleteShoppingListItemFromCloud(authUser.uid, itemId).catch((err) =>
          console.error('Failed to remove shopping list item from cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleChangeDefaultMeasurementUnit = useCallback(
    (unit: MeasurementUnitDefault) => {
      setDefaultMeasurementUnit(unit);
      if (authUser) {
        saveUserDefaultMeasurementUnit(authUser.uid, unit, activeProfile.id).catch((err) =>
          console.error('Failed to save measurement unit default:', err)
        );
      }
    },
    [authUser, activeProfile.id]
  );

  const handleSaveRecipeToBook = useCallback(
    (recipe: SavedRecipe) => {
      const normalized: SavedRecipe = {
        ...recipe,
        category: recipe.category || classifyRecipeCategory(recipe),
      };
      setRecipeBook((prev) => {
        const filtered = prev.filter((r) => r.id !== normalized.id);
        return [normalized, ...filtered];
      });
      if (authUser) {
        upsertRecipeToCloud(authUser.uid, normalized).catch((err) =>
          console.error('Failed to save recipe to cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleSaveSharedRecipe = useCallback(
    (recipe: SavedRecipe, status: RecipeBookStatus) => {
      const now = new Date().toISOString();
      handleSaveRecipeToBook({
        ...recipe,
        id: `book_shared_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        bookStatus: status,
        source: 'url',
        savedAt: now,
        updatedAt: now,
      });
      setSharedModalOpen(false);
      setSharedModalRecipe(null);
      setActiveTab('recipes');
    },
    [handleSaveRecipeToBook]
  );

  const handleConsumePendingBookOpen = useCallback(() => {
    setPendingBookOpen(null);
  }, []);

  const handleDeleteRecipeFromBook = useCallback(
    (recipeId: string) => {
      setRecipeBook((prev) => prev.filter((r) => r.id !== recipeId));
      if (authUser) {
        deleteRecipeFromCloud(authUser.uid, recipeId).catch((err) =>
          console.error('Failed to delete recipe from cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleUpdateShoppingListSnapshot = useCallback(
    (itemId: string, snapshot: PriceSnapshotSummary) => {
      let updatedItem: ShoppingListItem | null = null;
      setShoppingList((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          updatedItem = mergePriceSnapshotIntoItem(item, snapshot);
          return updatedItem;
        })
      );

      if (authUser && updatedItem) {
        upsertShoppingListItemToCloud(authUser.uid, updatedItem).catch((err) =>
          console.error('Failed to update shopping list snapshot in cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleToggleProductLike = useCallback(
    (product: ProductData, snapshot: PriceSnapshotSummary) => {
      const candidateId = buildShoppingListItemId({
        barcode: product.barcode,
        brand: product.brand,
        title: product.name,
      });

      const existing = localShoppingListRef.current.find(
        (item) =>
          item.id === candidateId ||
          (product.barcode && item.barcode === product.barcode)
      );

      if (existing) {
        handleRemoveShoppingListItem(existing.id);
        return;
      }

      handleToggleShoppingListItem({
        id: candidateId,
        title: product.name,
        brand: product.brand || '',
        packSize: product.quantity || '',
        barcode: product.barcode || '',
        stores: product.stores || '',
        imageUrl: product.thumbnailUrl || product.imageUrl || null,
        source: 'Barcode Scan',
        bestStoreName: snapshot.bestStoreName,
        bestPrice: snapshot.bestPrice,
        bestUnitPriceLabel: snapshot.bestUnitPriceLabel,
        bestLoyaltyScheme: snapshot.bestLoyaltyScheme,
        hasSpecialOffer: snapshot.hasSpecialOffer,
        offerSummary: snapshot.offerSummary,
        offerStoreName: snapshot.offerStoreName,
        offerPrice: snapshot.offerPrice,
        exactCount: snapshot.exactCount,
        lastCheckedAt: snapshot.checkedAt,
      });
    },
    [handleRemoveShoppingListItem, handleToggleShoppingListItem]
  );

  const handlePriceSnapshotLoaded = useCallback(
    (product: ProductData, snapshot: PriceSnapshotSummary) => {
      const candidateId = buildShoppingListItemId({
        barcode: product.barcode,
        brand: product.brand,
        title: product.name,
      });

      const existing = localShoppingListRef.current.find(
        (item) =>
          item.id === candidateId ||
          (product.barcode && item.barcode === product.barcode)
      );

      if (existing) {
        handleUpdateShoppingListSnapshot(existing.id, snapshot);
      }
    },
    [handleUpdateShoppingListSnapshot]
  );

  const handleToggleHistoryLikeProduct = useCallback(
    (product: ProductData) => {
      const candidateId = buildShoppingListItemId({
        barcode: product.barcode,
        brand: product.brand,
        title: product.name,
      });

      const existing = localShoppingListRef.current.find(
        (item) =>
          item.id === candidateId ||
          (product.barcode && item.barcode === product.barcode)
      );

      if (existing) {
        handleRemoveShoppingListItem(existing.id);
        return;
      }

      handleToggleShoppingListItem({
        id: candidateId,
        title: product.name,
        brand: product.brand || '',
        packSize: product.quantity || '',
        barcode: product.barcode || '',
        stores: product.stores || '',
        imageUrl: product.thumbnailUrl || product.imageUrl || null,
        source: 'Scan History',
        bestStoreName: product.stores?.split(',')[0]?.trim() || '',
        bestPrice: null,
        hasSpecialOffer: false,
        exactCount: 0,
        lastCheckedAt: '',
      });

      // Immediately fetch live prices & offers in the background so Shopping List stays fresh
      const params = new URLSearchParams();
      if (product.barcode) params.set('barcode', product.barcode);
      if (product.name) params.set('q', product.name);
      if (product.brand) params.set('brand', product.brand);
      if (product.quantity) params.set('quantity', product.quantity);
      if (product.stores) params.set('stores', product.stores);
      if (product.categories) params.set('categories', product.categories);

      const controller = new AbortController();
      bgPriceControllersRef.current.add(controller);

      fetch(`/api/supermarket-prices?${params.toString()}`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: Partial<SupermarketComparisonResponse> | null) => {
          if (!isAppMountedRef.current || controller.signal.aborted) return;
          if (!data || !Array.isArray(data.offers)) return;
          const snapshot = extractBestPriceSnapshot(
            data.offers,
            data.checkedAt || new Date().toISOString(),
            true
          );
          handleUpdateShoppingListSnapshot(candidateId, snapshot);
        })
        .catch(() => {
          // Will refresh automatically on opening Price Watch
        })
        .finally(() => {
          bgPriceControllersRef.current.delete(controller);
        });
    },
    [
      handleRemoveShoppingListItem,
      handleToggleShoppingListItem,
      handleUpdateShoppingListSnapshot,
    ]
  );

  const likedBarcodes = useMemo(() => {
    const set = new Set<string>();
    for (const item of shoppingList) {
      if (item.barcode) set.add(item.barcode);
    }
    return set;
  }, [shoppingList]);

  const isCurrentProductLiked = useMemo(() => {
    if (!currentProduct) return false;
    const candidateId = buildShoppingListItemId({
      barcode: currentProduct.barcode,
      brand: currentProduct.brand,
      title: currentProduct.name,
    });
    return shoppingList.some(
      (item) =>
        item.id === candidateId ||
        (currentProduct.barcode && item.barcode === currentProduct.barcode)
    );
  }, [currentProduct, shoppingList]);

  const clearModalSession = useCallback(() => {
    try {
      sessionStorage.removeItem(OPEN_MODAL_SESSION_KEY);
      sessionStorage.removeItem(MODAL_OCR_DRAFT_KEY);
    } catch {
      // Ignore sessionStorage errors
    }
  }, []);

  const handleCreateCopycatRecipe = useCallback(
    (recipe: SavedRecipe) => {
      handleSaveRecipeToBook(recipe);
      clearModalSession();
      setIsResultOpen(false);
      setPendingBookOpen({
        recipeId: recipe.id,
        category: 'Copycat Recipes',
        nonce: Date.now(),
      });
      setActiveTab('recipes');
    },
    [handleSaveRecipeToBook, clearModalSession]
  );

  const activeTriggers = activeProfile.triggers.filter((t) => t.enabled);

  const needsDetailsCount = useMemo(() => {
    return history.filter(
      (item) => (pantryMarks[item.barcode]?.status || item.pantryMark) === 'details'
    ).length;
  }, [history, pantryMarks]);

  const uncheckedChecklistCount = useMemo(
    () => recipeChecklist.filter((item) => !item.checked).length,
    [recipeChecklist]
  );

  const navItems: Array<{
    id: AppTab;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'scan', label: 'Scan', Icon: ScanLine },
    {
      id: 'history',
      label: 'History',
      Icon: History,
      badge: needsDetailsCount > 0 ? needsDetailsCount : undefined,
    },
    { id: 'allergy', label: 'Allergy', Icon: Search },
    { id: 'prices', label: 'Prices', Icon: ShoppingCart },
    {
      id: 'recipes',
      label: 'Recipes',
      Icon: ChefHat,
      badge: uncheckedChecklistCount > 0 ? uncheckedChecklistCount : undefined,
    },
  ];

  return (
    <div className="min-h-screen bg-[#EFECE6] text-[#1E2421] flex justify-center items-start sm:py-6">
      <div className="w-full max-w-md min-h-screen sm:min-h-[820px] bg-[#FAF7F2] sm:rounded-[36px] sm:shadow-[0_12px_40px_rgba(30,36,33,0.08)] sm:border sm:border-[#E4DFD5] flex flex-col overflow-x-clip relative">
        {/* Sticky Top App Header */}
        <header className="sticky top-0 z-30 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#EAE4D9] px-4 py-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('scan')}
            className="flex items-center gap-2.5 text-left min-w-0"
          >
            <img
              src="/logo-mark.png"
              alt=""
              width={34}
              height={34}
              className="w-8 h-8 object-contain shrink-0"
            />
            <div className="leading-none">
              <div className="text-lg font-extrabold tracking-tight font-display">
                <span className="text-[#C85A28]">Cinna</span>
                <span className="text-[#1E2421]">None</span>
              </div>
              <div className="text-[10px] font-medium text-[#646E68]">
                Allergy &amp; Food Companion
              </div>
            </div>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            {/* Top-Right Profile Silhouette Menu */}
            <div ref={profileMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                aria-label="Account and profile menu"
                className={`w-9 h-9 rounded-full flex items-center justify-center border transition-colors ${
                  authUser
                    ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                    : 'bg-white border-[#E4DDD0] text-[#1E2421] hover:bg-[#EFEAE1]'
                }`}
              >
                <UserIcon className="w-4 h-4 fill-current" />
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  aria-label="Profile menu"
                  className="absolute right-0 mt-2 w-60 rounded-2xl bg-white border border-[#E4DFD5] shadow-xl py-2 z-50"
                >
                  <div className="px-3.5 py-2 border-b border-[#F1ECE3]">
                    <div className="text-xs font-extrabold text-[#1E2421] truncate">
                      {activeProfile.name}
                    </div>
                    <div className="text-[11px] text-[#646E68] truncate mt-0.5">
                      {authUser ? authUser.email || 'Signed in' : 'Not signed in'}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setActiveTab('profile');
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-[#1E2421] hover:bg-[#FAF7F2] flex items-center gap-2.5 transition-colors"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#146C43]" />
                    Dietary Profile &amp; Triggers
                  </button>

                  <div className="my-1 border-t border-[#F1ECE3]" />

                  {authUser ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSignOut}
                      disabled={authBusy}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-bold text-[#B04819] hover:bg-[#C85A28]/10 flex items-center gap-2.5 transition-colors disabled:opacity-50"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {authBusy ? 'Signing out...' : 'Sign Out'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSignIn}
                      disabled={authBusy}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-bold text-[#146C43] hover:bg-[#E7F2EC]/60 flex items-center gap-2.5 transition-colors disabled:opacity-50"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      {authBusy ? 'Signing in...' : 'Sign In with Google'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Scrollable Content */}
        <main className="flex-1 px-4 pt-3.5 pb-24 space-y-3.5">
          {authNotice && (
            <div
              role="status"
              className="rounded-2xl bg-amber-500/15 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-2"
            >
              <span>{authNotice}</span>
              <div className="flex items-center gap-2.5 shrink-0">
                {authUser && authNotice.toLowerCase().includes('sync') && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthNotice(null);
                      setSyncRetrySeq((n) => n + 1);
                    }}
                    className="font-extrabold text-[#146C43] underline"
                  >
                    Retry Sync
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAuthNotice(null)}
                  className="font-bold underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Scan Tab */}
          {activeTab === 'scan' && (
            <div className="space-y-3.5">
              <BarcodeScanner
                onBarcodeSubmit={handleBarcodeSubmit}
                isLoading={isLoadingProduct}
                lastScannedBarcode={currentProduct?.barcode}
                activeProfile={activeProfile}
                onSaveProductToDatabase={handleUpdateProduct}
                onOpenSavedProduct={handleOpenSavedProductModal}
                onOpenProfile={() => setActiveTab('profile')}
                onStartManualAdd={(barcode) => {
                  clearModalSession();
                  setLookupError(null);
                  setCurrentProduct(null);
                  setNotFoundBarcode(barcode || 'manual');
                  setIsResultOpen(true);
                }}
              />

              {/* Compact Active Profile Card */}
              <div className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] shadow-2xs space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                      <span>Active Profile</span>
                      {profiles.length > 1 && (
                        <select
                          aria-label="Switch active dietary profile"
                          value={activeProfile.id}
                          onChange={(e) => handleSelectProfile(e.target.value)}
                          className="font-extrabold text-[#146C43] bg-transparent underline cursor-pointer outline-none normal-case text-xs"
                        >
                          {profiles.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="text-sm font-extrabold text-[#1E2421] truncate">
                      {activeProfile.name}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className="px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-bold text-[#146C43] inline-flex items-center gap-1 shrink-0"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    Edit
                  </button>
                </div>

                {/* Active Trigger Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeTriggers.length > 0 ? (
                    activeTriggers.map((trigger) => (
                      <span
                        key={trigger.id}
                        className="px-2 py-0.5 rounded-md bg-[#E7F2EC] text-[#146C43] text-[11px] font-bold"
                      >
                        {trigger.name}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-[#646E68]">
                      No triggers active — tap Edit to choose what to flag
                    </span>
                  )}
                </div>
              </div>

              {/* Nearby Shops Offline Cache */}
              <NearbyShopsCache />
            </div>
          )}

          {activeTab === 'history' && (
            <SavedScansLibrary
              history={history}
              profile={activeProfile}
              pantryMarks={pantryMarks}
              isSignedIn={Boolean(authUser)}
              userEmail={authUser?.email}
              onSignIn={handleSignIn}
              onSelectScan={handleSelectHistoryItem}
              onSavePantryMark={handleSavePantryMark}
              onRemovePantryMark={handleRemovePantryMark}
              onDeleteScan={handleDeleteScan}
              onClearAllScans={handleClearAllScans}
              onGoToScanner={() => setActiveTab('scan')}
              onUpdateProduct={handleUpdateProduct}
              likedBarcodes={likedBarcodes}
              onToggleLikeProduct={handleToggleHistoryLikeProduct}
            />
          )}

          {activeTab === 'allergy' && (
            <ProductSearch
              profile={activeProfile}
              history={history}
              pantryMarks={pantryMarks}
              onSelectProduct={handleSelectProductFromSearch}
              onOpenProfile={() => setActiveTab('profile')}
              mode={allergyMode}
              onModeChange={setAllergyMode}
            />
          )}

          {activeTab === 'prices' && (
            <PriceCheckView
              shoppingList={shoppingList}
              isSignedIn={Boolean(authUser)}
              onSignIn={handleSignIn}
              onToggleShoppingListItem={handleToggleShoppingListItem}
              onRemoveShoppingListItem={handleRemoveShoppingListItem}
              onUpdateShoppingListSnapshot={handleUpdateShoppingListSnapshot}
              externalSearchRequest={externalPriceSearch}
            />
          )}

          {activeTab === 'recipes' && (
            <RecipesView
              activeProfile={activeProfile}
              history={history}
              pantryMarks={pantryMarks}
              shoppingList={shoppingList}
              checklist={recipeChecklist}
              onChangeChecklist={setRecipeChecklist}
              recipeBook={recipeBook}
              defaultMeasurementUnit={defaultMeasurementUnit}
              onChangeDefaultMeasurementUnit={handleChangeDefaultMeasurementUnit}
              recipeDietaryFlag={recipeDietaryFlag}
              onChangeRecipeDietaryFlag={setRecipeDietaryFlag}
              pendingBookOpen={pendingBookOpen}
              onConsumePendingBookOpen={handleConsumePendingBookOpen}
              signedInUid={authUser?.uid || null}
              onSaveRecipeToBook={handleSaveRecipeToBook}
              onDeleteRecipeFromBook={handleDeleteRecipeFromBook}
              onOpenProfile={() => setActiveTab('profile')}
              onCheckItemPrice={(itemName) => {
                setExternalPriceSearch({ term: itemName, nonce: Date.now() });
                setActiveTab('prices');
              }}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileManager
              profiles={profiles}
              activeProfile={activeProfile}
              pantryMarks={pantryMarks}
              defaultMeasurementUnit={defaultMeasurementUnit}
              onChangeDefaultMeasurementUnit={handleChangeDefaultMeasurementUnit}
              onSelectProfile={handleSelectProfile}
              onUpdateProfile={handleUpdateProfile}
              onCreateProfile={handleCreateProfile}
              onDeleteProfile={handleDeleteProfile}
              onRemovePantryMark={handleRemovePantryMark}
              onSelectBarcode={handleBarcodeSubmit}
            />
          )}
        </main>

        {/* Bottom Navigation Bar */}
        <nav
          aria-label="Primary navigation"
          className="sticky bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#EAE4D9] px-1 py-1.5 flex items-center justify-around sm:rounded-b-[36px]"
        >
          {navItems.map(({ id, label, Icon, badge }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex-1 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  isActive
                    ? 'text-[#146C43]'
                    : 'text-[#8C948F] hover:text-[#1E2421]'
                }`}
              >
                <div className="relative">
                  <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.5]' : 'stroke-2'}`} />
                  {badge !== undefined && (
                    <span className="absolute -top-1 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#C85A28] text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                      {badge}
                    </span>
                  )}
                </div>
                <span className={`text-[10px] whitespace-nowrap ${isActive ? 'font-extrabold' : 'font-semibold'}`}>
                  {label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Scan Result Modal Drawer */}
        <ScanResultModal
          isOpen={isResultOpen}
          product={currentProduct}
          analysis={currentAnalysis}
          activeProfile={activeProfile}
          isLoading={isLoadingProduct}
          error={lookupError}
          notFoundBarcode={notFoundBarcode}
          lastAttemptedBarcode={lastAttemptedBarcode || notFoundBarcode || ''}
          onRetryLookup={(b) => {
            if (b && /^\d{7,14}$/.test(b)) {
              void handleBarcodeSubmit(b);
            }
          }}
          onStartManualAdd={(b) => {
            clearModalSession();
            setLookupError(null);
            setCurrentProduct(null);
            setNotFoundBarcode(b || 'manual');
            setIsResultOpen(true);
          }}
          alreadyScannedInfo={alreadyScannedInfo}
          pantryMark={
            currentProduct ? pantryMarks[currentProduct.barcode] : undefined
          }
          isLiked={isCurrentProductLiked}
          onToggleLike={handleToggleProductLike}
          onPriceSnapshotLoaded={handlePriceSnapshotLoaded}
          onSavePantryMark={handleSavePantryMark}
          onRemovePantryMark={handleRemovePantryMark}
          onUpdateProduct={handleUpdateProduct}
          recipeBook={recipeBook}
          onCreateCopycatRecipe={handleCreateCopycatRecipe}
          onOpenSavedCopycat={(recipe) => {
            clearModalSession();
            setIsResultOpen(false);
            setPendingBookOpen({
              recipeId: recipe.id,
              category: 'Copycat Recipes',
              nonce: Date.now(),
            });
            setActiveTab('recipes');
          }}
          recipeDietaryFlag={recipeDietaryFlag}
          onOpenProfile={() => setActiveTab('profile')}
          onOpenTextChecker={() => {
            setAllergyMode('paste');
            setActiveTab('allergy');
          }}
          onClose={() => {
            clearModalSession();
            setIsResultOpen(false);
          }}
          onScanAnother={() => {
            clearModalSession();
            setIsResultOpen(false);
            setActiveTab('scan');
          }}
        />
        <SharedRecipeModal
          isOpen={sharedModalOpen}
          recipe={sharedModalRecipe}
          isLoading={sharedModalLoading}
          error={sharedModalError}
          activeProfile={activeProfile}
          defaultMeasurementUnit={defaultMeasurementUnit}
          recipeDietaryFlag={recipeDietaryFlag}
          onSaveToBook={handleSaveSharedRecipe}
          onClose={() => {
            setSharedModalOpen(false);
            setSharedModalRecipe(null);
            setSharedModalError(null);
          }}
        />
      </div>
      <OfflineIndicator />
    </div>
  );
}
