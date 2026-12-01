import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bell,
  BellOff,
  ChefHat,
  Compass,
  History,
  LogIn,
  LogOut,
  Pause,
  Play,
  ScanLine,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Timer,
  User as UserIcon,
  X,
} from 'lucide-react';
import { APP_TOUR_STEPS, AppTourModal, type TourTab } from './components/AppTourModal';
import { BarcodeScanner, type ScannerInputMode } from './components/BarcodeScanner';
import { CookingTimersPanel } from './components/CookingTimersPanel';
import { IngredientTextChecker } from './components/IngredientTextChecker';
import { ProductSearch } from './components/ProductSearch';
import { ShopView } from './components/ShopView';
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
import { fetchSupermarketPricesCached } from './lib/clientPriceCache';
import { cacheSingleProductOffline } from './lib/offlineProductCache';
import { resolveProductByBarcode } from './lib/productLookup';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  clearAllScansFromCloud,
  createFamilyInviteInCloud,
  createFamilyListInCloud,
  deleteCustomTriggerFromCloud,
  deleteFamilyInviteFromCloud,
  deleteFamilyListFromCloud,
  deleteFamilyListItemFromCloud,
  deleteProfileFromCloud,
  deleteRecipeFromCloud,
  deleteRestockItemFromCloud,
  deleteScanFromCloud,
  deleteShoppingListItemFromCloud,
  fetchFamilyInviteFromCloud,
  fetchSharedRecipeFromCloud,
  importRecipeChecklistToFamilyList,
  joinFamilyListWithInviteInCloud,
  leaveFamilyListInCloud,
  loadCloudProfiles,
  removeFamilyMemberFromCloud,
  saveUserActiveProfileId,
  saveUserDefaultMeasurementUnit,
  subscribeToCloudScans,
  subscribeToFamilyInvites,
  subscribeToFamilyListItems,
  subscribeToFamilyMembers,
  subscribeToJoinedFamilyLists,
  subscribeToRecipeBook,
  subscribeToRestockList,
  subscribeToShoppingList,
  syncMissingRecipesToCloud,
  updateFamilyListTitleInCloud,
  updateFamilyMemberProfileInCloud,
  upsertFamilyListItemToCloud,
  upsertProfileToCloud,
  upsertRecipeToCloud,
  upsertRestockItemToCloud,
  upsertScanToCloud,
  upsertShoppingListItemToCloud,
  updateScanPantryMarkInCloud,
} from './lib/firestoreStore';
import { classifyRecipeCategory, decodeSharedRecipeUrlParam } from './lib/recipeUtils';
import { fetchRestockItemPrices } from './lib/restockPrices';
import { scrollPageToTop } from './lib/scrollUtils';
import {
  buildInitialRestockItem,
  buildInitialShoppingListItem,
  buildRestockItemId,
  buildShoppingListItemId,
  loadActiveProfileId,
  loadDefaultMeasurementUnit,
  loadHistory,
  loadPantryMarks,
  loadProfiles,
  loadRecipeBook,
  loadRecipeChecklist,
  loadRecipeDietaryFlag,
  loadRestockList,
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
  saveRestockList,
  saveShoppingList,
  sortHistoryNewestFirst,
} from './lib/storage';
import {
  computeEffectiveRemaining,
  formatTimerClock,
  loadCookingTimers,
  saveCookingTimers,
  startTimerAlarmLoop,
  stopTimerAlarmLoop,
  unlockTimerAudio,
} from './lib/cookingTimers';
import { FamilyInviteModal } from './components/FamilyInviteModal';
import { SharedRecipeModal } from './components/SharedRecipeModal';
import type {
  CookingTimer,
  DietaryPreference,
  FamilyInvite,
  FamilyListItem,
  FamilyMember,
  FamilyMemberColorKey,
  JoinedFamilyListRef,
  MeasurementUnitDefault,
  PantryMark,
  ProductData,
  RecipeBookStatus,
  RecipeCategory,
  RecipeChecklistItem,
  RestockItem,
  SavedRecipe,
  ScanHistoryItem,
  ShoppingListItem,
  UserProfile,
} from './types/allergen';

type AppTab = 'scan' | 'history' | 'shop' | 'recipes' | 'timers' | 'profile';

const ACTIVE_TAB_SESSION_KEY = 'cinnanone_active_tab_v1';
const OPEN_MODAL_SESSION_KEY = 'cinnanone_open_modal_v1';
const MODAL_OCR_DRAFT_KEY = 'cinnanone_modal_ocr_draft_v1';
const TOUR_SEEN_STORAGE_KEY = 'cinnanone_tour_seen_v1';
const PROFILE_SETUP_DONE_KEY = 'cinnanone_profile_setup_done_v1';
const PENDING_FAMILY_INVITE_KEY = 'cinnanone_pending_family_invite_v1';
const ACTIVE_FAMILY_LIST_KEY = 'cinnanone_active_family_list_v1';

function hasCompletedProfileSetup(): boolean {
  try {
    return localStorage.getItem(PROFILE_SETUP_DONE_KEY) === '1';
  } catch {
    return true;
  }
}

function markProfileSetupDone(): void {
  try {
    localStorage.setItem(PROFILE_SETUP_DONE_KEY, '1');
  } catch {
    // Ignore localStorage errors
  }
}

function hasSeenAppTour(): boolean {
  try {
    return localStorage.getItem(TOUR_SEEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markAppTourSeen(): void {
  try {
    localStorage.setItem(TOUR_SEEN_STORAGE_KEY, '1');
  } catch {
    // Ignore localStorage errors
  }
}

function hasIncomingSharedRecipeParam(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return Boolean(
      params.get('share')?.trim() ||
        params.get('recipe')?.trim() ||
        (params.get('familyList')?.trim() && params.get('invite')?.trim())
    );
  } catch {
    return false;
  }
}

interface PendingFamilyInvite {
  listId: string;
  inviteCode: string;
}

function loadPendingFamilyInvite(): PendingFamilyInvite | null {
  try {
    const raw = sessionStorage.getItem(PENDING_FAMILY_INVITE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingFamilyInvite;
    if (parsed && typeof parsed.listId === 'string' && typeof parsed.inviteCode === 'string') {
      return parsed;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return null;
}

interface PersistedModalSession {
  isResultOpen: boolean;
  currentProduct: ProductData | null;
  notFoundBarcode: string | null;
  alreadyScannedInfo: AlreadyScannedInfo | null;
}

function shouldStartFirstRunProfileSetup(
  initialModal: PersistedModalSession | null
): boolean {
  if (hasCompletedProfileSetup()) return false;
  if (initialModal?.isResultOpen || hasIncomingSharedRecipeParam()) return false;
  if (loadHistory().length > 0) {
    markProfileSetupDone();
    return false;
  }
  return true;
}

function loadPersistedTab(startInProfileSetup: boolean): AppTab {
  try {
    const raw = sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY);
    if (raw === 'inventory' || raw === 'history') return 'history';
    if (raw === 'scan' || raw === 'text' || raw === 'allergy') return 'scan';
    if (raw === 'buy_again' || raw === 'prices' || raw === 'shop') return 'shop';
    if (raw === 'recipes' || raw === 'timers' || raw === 'profile') {
      return raw;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return startInProfileSetup ? 'profile' : 'scan';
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
  const initialFirstRunSetup = useMemo(
    () => shouldStartFirstRunProfileSetup(initialModal),
    [initialModal]
  );
  const [isFirstRunSetup, setIsFirstRunSetup] = useState<boolean>(initialFirstRunSetup);
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    loadPersistedTab(initialFirstRunSetup)
  );
  const [scanInputMode, setScanInputMode] = useState<ScannerInputMode>(() => {
    try {
      return sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY) === 'text' ? 'paste' : 'barcode';
    } catch {
      return 'barcode';
    }
  });
  const [unifiedLookupQuery, setUnifiedLookupQuery] = useState('');
  const [unifiedLookupNotice, setUnifiedLookupNotice] = useState<string | null>(null);
  const [scanSearchRequest, setScanSearchRequest] = useState<{
    term: string;
    nonce: number;
  } | null>(null);
  const [isScanSearchActive, setIsScanSearchActive] = useState(false);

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
  const [restockList, setRestockList] = useState<RestockItem[]>(() =>
    loadRestockList()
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
  const [pendingShopSection, setPendingShopSection] = useState<{
    section: 'buy_again' | 'shopping_list' | 'watch';
    nonce: number;
  } | null>(null);

  // Persistent Cooking Timers state
  const [cookingTimers, setCookingTimers] = useState<CookingTimer[]>(() => loadCookingTimers());
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());
  useEffect(() => {
    saveCookingTimers(cookingTimers);
  }, [cookingTimers]);

  const hasFinishedTimers = useMemo(
    () => cookingTimers.some((t) => t.status === 'finished'),
    [cookingTimers]
  );

  const finishedTimerCount = useMemo(
    () => cookingTimers.filter((t) => t.status === 'finished').length,
    [cookingTimers]
  );

  useEffect(() => {
    if (hasFinishedTimers) {
      startTimerAlarmLoop();
    } else {
      stopTimerAlarmLoop();
    }
    return () => {
      stopTimerAlarmLoop();
    };
  }, [hasFinishedTimers]);

  const hasRunningTimers = useMemo(
    () => cookingTimers.some((t) => t.status === 'running'),
    [cookingTimers]
  );

  useEffect(() => {
    if (!hasRunningTimers) return;
    const tick = () => {
      const now = Date.now();
      setTimerNowMs(now);
      setCookingTimers((prev) => {
        let changed = false;
        const next = prev.map((t) => {
          if (t.status !== 'running' || t.endAtMs === null) return t;
          const rem = Math.max(0, Math.ceil((t.endAtMs - now) / 1000));
          if (rem <= 0) {
            changed = true;
            return {
              ...t,
              remainingSeconds: 0,
              status: 'finished' as const,
              endAtMs: null,
            };
          }
          return t;
        });
        return changed ? next : prev;
      });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [hasRunningTimers]);

  const handleCreateTimer = useCallback(
    (params: {
      name: string;
      totalSeconds: number;
      recipeTitle?: string;
      stepKey?: string;
    }) => {
      unlockTimerAudio();
      const safeTotal = Math.max(5, Math.min(8 * 3600, Math.round(params.totalSeconds)));
      const now = Date.now();
      setTimerNowMs(now);
      setCookingTimers((prev) => {
        if (params.stepKey) {
          const existingIdx = prev.findIndex((t) => t.stepKey === params.stepKey);
          if (existingIdx !== -1) {
            return prev.map((t, idx) =>
              idx === existingIdx
                ? {
                    ...t,
                    totalSeconds: safeTotal,
                    remainingSeconds: safeTotal,
                    status: 'running' as const,
                    endAtMs: now + safeTotal * 1000,
                  }
                : t
            );
          }
        }
        const newTimer: CookingTimer = {
          id: `timer_${now}_${Math.random().toString(36).slice(2, 6)}`,
          name: params.name.trim() || 'Cooking timer',
          recipeTitle: params.recipeTitle,
          stepKey: params.stepKey,
          totalSeconds: safeTotal,
          remainingSeconds: safeTotal,
          status: 'running',
          endAtMs: now + safeTotal * 1000,
          createdAtMs: now,
        };
        return [newTimer, ...prev].slice(0, 12);
      });
    },
    []
  );

  const handleTogglePauseTimer = useCallback((timerId: string) => {
    unlockTimerAudio();
    const now = Date.now();
    setTimerNowMs(now);
    setCookingTimers((prev) =>
      prev.map((t) => {
        if (t.id !== timerId) return t;
        if (t.status === 'running') {
          const rem = computeEffectiveRemaining(t, now);
          return {
            ...t,
            remainingSeconds: rem,
            status: rem <= 0 ? 'finished' : 'paused',
            endAtMs: null,
          };
        }
        if (t.status === 'paused' && t.remainingSeconds > 0) {
          return {
            ...t,
            status: 'running',
            endAtMs: now + t.remainingSeconds * 1000,
          };
        }
        return t;
      })
    );
  }, []);

  const handleAddMinuteToTimer = useCallback((timerId: string) => {
    unlockTimerAudio();
    const now = Date.now();
    setTimerNowMs(now);
    setCookingTimers((prev) =>
      prev.map((t) => {
        if (t.id !== timerId) return t;
        if (t.status === 'running') {
          const currentRem = computeEffectiveRemaining(t, now);
          const nextRem = currentRem + 60;
          return {
            ...t,
            totalSeconds: Math.max(t.totalSeconds, nextRem),
            remainingSeconds: nextRem,
            endAtMs: now + nextRem * 1000,
          };
        }
        if (t.status === 'finished') {
          return {
            ...t,
            totalSeconds: Math.max(t.totalSeconds, 60),
            remainingSeconds: 60,
            status: 'running',
            endAtMs: now + 60 * 1000,
          };
        }
        const nextRem = t.remainingSeconds + 60;
        return {
          ...t,
          totalSeconds: Math.max(t.totalSeconds, nextRem),
          remainingSeconds: nextRem,
        };
      })
    );
  }, []);

  const handleResetTimer = useCallback((timerId: string) => {
    unlockTimerAudio();
    setCookingTimers((prev) =>
      prev.map((t) =>
        t.id === timerId
          ? { ...t, remainingSeconds: t.totalSeconds, status: 'paused', endAtMs: null }
          : t
      )
    );
  }, []);

  const handleRenameTimer = useCallback((timerId: string, nextName: string) => {
    const clean = nextName.trim();
    if (!clean) return;
    setCookingTimers((prev) =>
      prev.map((t) => (t.id === timerId ? { ...t, name: clean.slice(0, 60) } : t))
    );
  }, []);

  const handleDeleteTimer = useCallback((timerId: string) => {
    setCookingTimers((prev) => prev.filter((t) => t.id !== timerId));
  }, []);

  const handleClearFinishedTimers = useCallback(() => {
    setCookingTimers((prev) => prev.filter((t) => t.status !== 'finished'));
  }, []);

  // Family Shared Shopping Lists state
  const [joinedFamilyLists, setJoinedFamilyLists] = useState<JoinedFamilyListRef[]>([]);
  const [activeFamilyListSelection, setActiveFamilyListSelection] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_FAMILY_LIST_KEY);
    } catch {
      return null;
    }
  });
  const [familyItems, setFamilyItems] = useState<FamilyListItem[]>([]);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [familyInvites, setFamilyInvites] = useState<FamilyInvite[]>([]);

  const [pendingFamilyInvite, setPendingFamilyInvite] = useState<PendingFamilyInvite | null>(() =>
    loadPendingFamilyInvite()
  );
  const [familyInviteModalOpen, setFamilyInviteModalOpen] = useState<boolean>(() =>
    Boolean(loadPendingFamilyInvite())
  );
  const [familyInviteDoc, setFamilyInviteDoc] = useState<FamilyInvite | null>(null);
  const [familyInviteLoading, setFamilyInviteLoading] = useState(false);
  const [familyInviteJoining, setFamilyInviteJoining] = useState(false);
  const [familyInviteError, setFamilyInviteError] = useState<string | null>(null);

  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    if (initialFirstRunSetup) return false;
    if (initialModal?.isResultOpen) return false;
    if (hasIncomingSharedRecipeParam()) return false;
    return loadHistory().length === 0 && !hasSeenAppTour();
  });
  const [tourSource, setTourSource] = useState<'auto' | 'manual'>('auto');
  const [tourStep, setTourStep] = useState(0);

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

  const localRestockListRef = useRef(restockList);
  localRestockListRef.current = restockList;

  const localRecipeBookRef = useRef(recipeBook);
  localRecipeBookRef.current = recipeBook;

  const localRecipeChecklistRef = useRef(recipeChecklist);
  localRecipeChecklistRef.current = recipeChecklist;

  const joinedFamilyListsRef = useRef(joinedFamilyLists);
  joinedFamilyListsRef.current = joinedFamilyLists;

  const familyItemsRef = useRef(familyItems);
  familyItemsRef.current = familyItems;

  const pendingCloudScansRef = useRef<Map<string, ScanHistoryItem>>(new Map());
  const deletedScanBarcodesRef = useRef<Set<string>>(new Set());

  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const scanSectionRef = useRef<HTMLElement | null>(null);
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
    saveRestockList(restockList);
  }, [restockList]);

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

  // Detect incoming ?familyList=<listId>&invite=<inviteCode> family shopping list links
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const listId = params.get('familyList')?.trim();
    const inviteCode = params.get('invite')?.trim();
    if (!listId || !inviteCode) return;

    const pending: PendingFamilyInvite = { listId, inviteCode };
    try {
      sessionStorage.setItem(PENDING_FAMILY_INVITE_KEY, JSON.stringify(pending));
    } catch {
      // Ignore sessionStorage errors
    }
    try {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
    } catch {
      // Ignore history errors
    }
    setPendingFamilyInvite(pending);
    setFamilyInviteModalOpen(true);
    setPendingShopSection({ section: 'shopping_list', nonce: Date.now() });
    setActiveTab('shop');
  }, []);

  // Load family invite details once signed in
  useEffect(() => {
    if (!familyInviteModalOpen || !pendingFamilyInvite || !authUser) return;
    let cancelled = false;
    setFamilyInviteLoading(true);
    setFamilyInviteError(null);
    setFamilyInviteDoc(null);

    fetchFamilyInviteFromCloud(pendingFamilyInvite.listId, pendingFamilyInvite.inviteCode)
      .then((inv) => {
        if (cancelled) return;
        if (!inv) {
          setFamilyInviteError('This invite link is no longer active or was revoked by the organiser.');
        } else {
          setFamilyInviteDoc(inv);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setFamilyInviteError('Could not load this family shopping list invite right now.');
      })
      .finally(() => {
        if (!cancelled) setFamilyInviteLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [familyInviteModalOpen, pendingFamilyInvite, authUser]);

  const isInitialTabMountRef = useRef(true);
  useLayoutEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_TAB_SESSION_KEY, activeTab);
    } catch {
      // Ignore sessionStorage errors
    }
    if (isInitialTabMountRef.current) {
      isInitialTabMountRef.current = false;
      return;
    }
    scrollPageToTop();
  }, [activeTab]);

  const handleSelectTab = useCallback(
    (tab: AppTab) => {
      if (tab === activeTab) {
        scrollPageToTop();
        return;
      }
      setActiveTab(tab);
    },
    [activeTab]
  );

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
    let unsubscribeRestockList: (() => void) | undefined;
    let unsubscribeJoinedFamilyLists: (() => void) | undefined;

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
      if (unsubscribeRestockList) {
        unsubscribeRestockList();
        unsubscribeRestockList = undefined;
      }
      if (unsubscribeJoinedFamilyLists) {
        unsubscribeJoinedFamilyLists();
        unsubscribeJoinedFamilyLists = undefined;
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

      // 2. Upload local scans oldest-to-newest without overwriting existing cloud timestamps
      for (const item of [...localHistoryRef.current].reverse()) {
        if (isStaleSession()) return;
        try {
          await upsertScanToCloud(user.uid, item, { skipIfExists: true });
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

      for (const restockItem of localRestockListRef.current) {
        if (isStaleSession()) return;
        try {
          await upsertRestockItemToCloud(user.uid, restockItem);
        } catch (err) {
          console.warn('Skipped syncing restock item:', restockItem.id, err);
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
          const cloudMap = new Map<string, ScanHistoryItem>();
          for (const scan of cloudScans) {
            if (deletedScanBarcodesRef.current.has(scan.barcode)) continue;
            cloudMap.set(scan.barcode, scan);
          }

          // Clear pending entries once cloud confirms matching record & pantryMark
          for (const [barcode, pending] of pendingCloudScansRef.current.entries()) {
            const cloudItem = cloudMap.get(barcode);
            if (cloudItem && cloudItem.pantryMark === pending.pantryMark && cloudItem.note === pending.note) {
              pendingCloudScansRef.current.delete(barcode);
            } else {
              cloudMap.set(barcode, pending);
            }
          }

          // Remove barcodes that cloud confirmed deleted
          const rawCloudBarcodes = new Set(cloudScans.map((s) => s.barcode));
          for (const deletedCode of Array.from(deletedScanBarcodesRef.current)) {
            if (!rawCloudBarcodes.has(deletedCode)) {
              deletedScanBarcodesRef.current.delete(deletedCode);
            }
          }

          const mergedScans = sortHistoryNewestFirst(Array.from(cloudMap.values()));
          setHistory(mergedScans);
          setPantryMarks((prev) => {
            const next = { ...prev };
            for (const scan of mergedScans) {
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

      const nextUnsubRestock = subscribeToRestockList(
        user.uid,
        (cloudRestock) => {
          if (isStaleSession()) return;
          setRestockList(cloudRestock);
        },
        handleListenerError('RestockList')
      );

      const nextUnsubFamilyLists = subscribeToJoinedFamilyLists(
        user.uid,
        (cloudFamilyLists) => {
          if (isStaleSession()) return;
          setJoinedFamilyLists(cloudFamilyLists);
        },
        handleListenerError('FamilyLists')
      );

      if (isStaleSession()) {
        nextUnsubScans();
        nextUnsubShopping();
        nextUnsubRecipes();
        nextUnsubRestock();
        nextUnsubFamilyLists();
        return;
      }

      unsubscribeScans = nextUnsubScans;
      unsubscribeShoppingList = nextUnsubShopping;
      unsubscribeRecipeBook = nextUnsubRecipes;
      unsubscribeRestockList = nextUnsubRestock;
      unsubscribeJoinedFamilyLists = nextUnsubFamilyLists;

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
        setJoinedFamilyLists([]);
        setFamilyItems([]);
        setFamilyMembers([]);
        setFamilyInvites([]);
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

  const resolvedActiveFamilyListId = useMemo(() => {
    if (!authUser || joinedFamilyLists.length === 0) return null;
    if (activeFamilyListSelection === '__personal__') return null;
    if (
      activeFamilyListSelection &&
      joinedFamilyLists.some((l) => l.listId === activeFamilyListSelection)
    ) {
      return activeFamilyListSelection;
    }
    return joinedFamilyLists[0].listId;
  }, [authUser, joinedFamilyLists, activeFamilyListSelection]);

  const activeFamilyListRef = useMemo(
    () =>
      resolvedActiveFamilyListId
        ? joinedFamilyLists.find((l) => l.listId === resolvedActiveFamilyListId) || null
        : null,
    [joinedFamilyLists, resolvedActiveFamilyListId]
  );

  const handleSelectFamilyListId = useCallback((listId: string | null) => {
    const stored = listId === null ? '__personal__' : listId;
    setActiveFamilyListSelection(stored);
    try {
      localStorage.setItem(ACTIVE_FAMILY_LIST_KEY, stored);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Subscribe to active Family List's items (and members/invites if central list owner)
  useEffect(() => {
    if (!authUser || !activeFamilyListRef) {
      setFamilyItems([]);
      setFamilyMembers([]);
      setFamilyInvites([]);
      return;
    }

    const isOwner = activeFamilyListRef.role === 'owner';
    const unsubItems = subscribeToFamilyListItems(
      activeFamilyListRef.listId,
      authUser.uid,
      isOwner,
      (items) => setFamilyItems(items),
      (err) => console.error('Family list items listener error:', err)
    );

    let unsubMembers: (() => void) | undefined;
    let unsubInvites: (() => void) | undefined;

    if (isOwner) {
      unsubMembers = subscribeToFamilyMembers(
        activeFamilyListRef.listId,
        activeFamilyListRef.ownerUid,
        (members) => setFamilyMembers(members),
        (err) => console.error('Family members listener error:', err)
      );
      unsubInvites = subscribeToFamilyInvites(
        activeFamilyListRef.listId,
        activeFamilyListRef.ownerUid,
        (invites) => setFamilyInvites(invites),
        (err) => console.error('Family invites listener error:', err)
      );
    } else {
      setFamilyMembers([]);
      setFamilyInvites([]);
    }

    return () => {
      unsubItems();
      if (unsubMembers) unsubMembers();
      if (unsubInvites) unsubInvites();
    };
  }, [authUser, activeFamilyListRef]);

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

  const buildHistoryEntry = useCallback(
    (
      product: ProductData,
      options?: {
        preserveTimestamp?: boolean;
        markStatus?: 'none' | 'safe' | 'avoid' | 'details';
        note?: string;
      }
    ): ScanHistoryItem => {
      const analysis = analyzeProduct(product, activeProfile);
      const matchedNames = formatTriggerDisplayNames(analysis.matches);
      const existingMark = pantryMarksRef.current[product.barcode];
      const existingEntry = localHistoryRef.current.find(
        (item) => item.barcode === product.barcode
      );
      const shouldPreserveTimestamp = Boolean(
        options?.preserveTimestamp && existingEntry?.scannedAt
      );

      return {
        id:
          shouldPreserveTimestamp && existingEntry
            ? existingEntry.id
            : `${product.barcode}-${Date.now()}`,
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
        pantryMark: options?.markStatus ?? existingMark?.status ?? existingEntry?.pantryMark ?? 'none',
        note: options?.note ?? existingMark?.note ?? existingEntry?.note ?? '',
        scannedAt:
          shouldPreserveTimestamp && existingEntry
            ? existingEntry.scannedAt
            : new Date().toISOString(),
        product,
      };
    },
    [activeProfile]
  );

  const recordScanToHistory = useCallback(
    (product: ProductData, options?: { preserveTimestamp?: boolean }) => {
      const existingEntry = localHistoryRef.current.find(
        (item) => item.barcode === product.barcode
      );
      const shouldPreserveTimestamp = Boolean(
        options?.preserveTimestamp && existingEntry?.scannedAt
      );
      const entry = buildHistoryEntry(product, {
        preserveTimestamp: shouldPreserveTimestamp,
      });

      deletedScanBarcodesRef.current.delete(product.barcode);
      if (authUser) {
        pendingCloudScansRef.current.set(product.barcode, entry);
      }

      setHistory((prev) => {
        const deduped = prev.filter((item) => item.barcode !== product.barcode);
        return sortHistoryNewestFirst([entry, ...deduped]);
      });

      if (authUser) {
        upsertScanToCloud(authUser.uid, entry, {
          preserveScannedAt: shouldPreserveTimestamp,
        })
          .then(() => {
            const currentPending = pendingCloudScansRef.current.get(product.barcode);
            if (currentPending === entry) {
              pendingCloudScansRef.current.delete(product.barcode);
            }
          })
          .catch((err) => console.error('Failed to save scan to cloud:', err));
      }
    },
    [authUser, buildHistoryEntry]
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

      try {
        const result = await resolveProductByBarcode(barcode, {
          history: localHistoryRef.current,
        });

        if (!result.found || !result.product) {
          setCurrentProduct(null);
          setNotFoundBarcode(barcode);
          return;
        }

        setAlreadyScannedInfo(captureAlreadyScannedInfo(result.product.barcode));
        setCurrentProduct(result.product);
        recordScanToHistory(result.product);
      } catch (err) {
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
      recordScanToHistory(updatedProduct, { preserveTimestamp: true });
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
    const hasFullDetails =
      Boolean(product.ingredientsText && product.ingredientsText.trim().length > 0) ||
      Boolean(product.isUserUpdated);
    if (!hasFullDetails && product.barcode && /^\d{7,14}$/.test(product.barcode)) {
      handleBarcodeSubmit(product.barcode);
      return;
    }
    void cacheSingleProductOffline(product);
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
    deletedScanBarcodesRef.current.add(barcode);
    pendingCloudScansRef.current.delete(barcode);
    setHistory((prev) => prev.filter((item) => item.barcode !== barcode));
    setPantryMarks((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, barcode)) return prev;
      const next = { ...prev };
      delete next[barcode];
      return next;
    });
    if (authUser) {
      deleteScanFromCloud(authUser.uid, barcode).catch((err) =>
        console.error('Failed to delete cloud scan:', err)
      );
    }
  };

  const handleClearAllScans = () => {
    pendingCloudScansRef.current.clear();
    deletedScanBarcodesRef.current.clear();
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

    const existingHistoryItem = localHistoryRef.current.find(
      (h) => h.barcode === product.barcode
    );
    const updatedHistoryEntry: ScanHistoryItem = existingHistoryItem
      ? {
          ...existingHistoryItem,
          pantryMark: status,
          note: cleanNote,
        }
      : buildHistoryEntry(product, {
          markStatus: status,
          note: cleanNote,
        });

    deletedScanBarcodesRef.current.delete(product.barcode);
    if (authUser) {
      pendingCloudScansRef.current.set(product.barcode, updatedHistoryEntry);
    }

    setHistory((prev) => {
      const exists = prev.some((item) => item.barcode === product.barcode);
      if (exists) {
        return prev.map((item) =>
          item.barcode === product.barcode
            ? { ...item, pantryMark: status, note: cleanNote }
            : item
        );
      }
      return sortHistoryNewestFirst([updatedHistoryEntry, ...prev]);
    });

    if (authUser) {
      updateScanPantryMarkInCloud(
        authUser.uid,
        product.barcode,
        status,
        cleanNote,
        updatedHistoryEntry
      )
        .then(() => {
          const currentPending = pendingCloudScansRef.current.get(product.barcode);
          if (currentPending === updatedHistoryEntry) {
            pendingCloudScansRef.current.delete(product.barcode);
          }
        })
        .catch((err) => console.error('Failed to update pantry mark in cloud:', err));
    }
  };

  const handleRemovePantryMark = (barcode: string) => {
    setPantryMarks((prev) => {
      const next = { ...prev };
      delete next[barcode];
      return next;
    });

    const existingHistoryItem = localHistoryRef.current.find((h) => h.barcode === barcode);
    if (authUser && existingHistoryItem) {
      pendingCloudScansRef.current.set(barcode, {
        ...existingHistoryItem,
        pantryMark: 'none',
        note: '',
      });
    }

    setHistory((prev) =>
      prev.map((item) =>
        item.barcode === barcode ? { ...item, pantryMark: 'none', note: '' } : item
      )
    );

    if (authUser) {
      updateScanPantryMarkInCloud(authUser.uid, barcode, 'none', '')
        .then(() => {
          pendingCloudScansRef.current.delete(barcode);
        })
        .catch((err) => console.error('Failed to clear pantry mark in cloud:', err));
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

      const controller = new AbortController();
      bgPriceControllersRef.current.add(controller);

      fetchSupermarketPricesCached(
        {
          barcode: product.barcode,
          productName: product.name,
          brand: product.brand,
          quantity: product.quantity,
          stores: product.stores,
          categories: product.categories,
        },
        { signal: controller.signal }
      )
        .then((data) => {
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

  const handleUpdateRestockItem = useCallback(
    (itemId: string, patch: Partial<RestockItem>) => {
      let updatedItem: RestockItem | null = null;
      const now = new Date().toISOString();
      setRestockList((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          updatedItem = {
            ...item,
            ...patch,
            updatedAt: patch.priceStatus === 'loading' ? item.updatedAt : now,
          };
          return updatedItem;
        })
      );

      if (authUser && updatedItem && patch.priceStatus !== 'loading') {
        upsertRestockItemToCloud(authUser.uid, updatedItem).catch((err) =>
          console.error('Failed to update Buy Again item in cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleAddOrMergeRestockItem = useCallback(
    (draft: Partial<RestockItem> & { name: string }): RestockItem => {
      const candidateId =
        draft.id ||
        buildRestockItemId({
          barcode: draft.barcode,
          directProductUrl: draft.directProductUrl,
          brand: draft.brand,
          name: draft.name,
        });
      const existing = localRestockListRef.current.find(
        (item) =>
          item.id === candidateId ||
          (draft.barcode && item.barcode === draft.barcode)
      );

      const now = new Date().toISOString();
      const targetItem: RestockItem = existing
        ? buildInitialRestockItem({
            ...existing,
            ...draft,
            id: existing.id,
            bought: false,
            quantityCount: existing.bought
              ? draft.quantityCount || 1
              : Math.min(99, existing.quantityCount + (draft.quantityCount ?? 1)),
            note: draft.note !== undefined ? draft.note : existing.note,
            storeQuotes:
              Array.isArray(draft.storeQuotes) && draft.storeQuotes.length > 0
                ? draft.storeQuotes
                : existing.storeQuotes,
            bestPrice:
              typeof draft.bestPrice === 'number' && draft.bestPrice > 0
                ? draft.bestPrice
                : existing.bestPrice,
            bestStoreName: draft.bestStoreName || existing.bestStoreName,
            createdAt: existing.createdAt,
            updatedAt: now,
          })
        : buildInitialRestockItem({
            ...draft,
            id: candidateId,
            bought: false,
            createdAt: now,
            updatedAt: now,
          });

      setRestockList((prev) => {
        const filtered = prev.filter((item) => item.id !== targetItem.id);
        return [targetItem, ...filtered];
      });

      if (authUser) {
        upsertRestockItemToCloud(authUser.uid, targetItem).catch((err) =>
          console.error('Failed to save Buy Again item to cloud:', err)
        );
      }

      return targetItem;
    },
    [authUser]
  );

  const handleRemoveRestockItem = useCallback(
    (itemId: string) => {
      setRestockList((prev) => prev.filter((item) => item.id !== itemId));
      if (authUser) {
        deleteRestockItemFromCloud(authUser.uid, itemId).catch((err) =>
          console.error('Failed to remove Buy Again item from cloud:', err)
        );
      }
    },
    [authUser]
  );

  const handleClearBoughtRestock = useCallback(() => {
    const boughtIds = localRestockListRef.current
      .filter((item) => item.bought)
      .map((item) => item.id);
    if (boughtIds.length === 0) return;

    setRestockList((prev) => prev.filter((item) => !item.bought));
    if (authUser) {
      for (const id of boughtIds) {
        deleteRestockItemFromCloud(authUser.uid, id).catch((err) =>
          console.error('Failed to clear bought Buy Again item:', err)
        );
      }
    }
  }, [authUser]);

  const handleClearAllRestock = useCallback(() => {
    const allIds = localRestockListRef.current.map((item) => item.id);
    setRestockList([]);
    if (authUser) {
      for (const id of allIds) {
        deleteRestockItemFromCloud(authUser.uid, id).catch((err) =>
          console.error('Failed to clear Buy Again item:', err)
        );
      }
    }
  }, [authUser]);

  const fetchAndApplyRestockPriceInBackground = useCallback(
    (target: RestockItem) => {
      const controller = new AbortController();
      bgPriceControllersRef.current.add(controller);

      fetchRestockItemPrices(target, controller.signal)
        .then((result) => {
          if (!isAppMountedRef.current || controller.signal.aborted) return;
          if (!result) return;
          handleUpdateRestockItem(target.id, {
            storeQuotes: result.storeQuotes,
            bestStoreName: result.bestStoreName,
            bestPrice: result.bestPrice,
            bestUnitPriceLabel: result.bestUnitPriceLabel,
            loyaltyScheme: result.loyaltyScheme,
            loyaltyPrice: result.loyaltyPrice,
            matchedProductTitle: result.matchedProductTitle || target.matchedProductTitle,
            packSize: target.packSize || result.packSize || '',
            priceCheckedAt: result.priceCheckedAt,
            priceStatus:
              result.storeQuotes.length > 0 || (result.bestPrice !== null && result.bestPrice > 0)
                ? 'loaded'
                : 'unavailable',
          });
        })
        .catch(() => {
          // Will refresh automatically on opening Buy Again
        })
        .finally(() => {
          bgPriceControllersRef.current.delete(controller);
        });
    },
    [handleUpdateRestockItem]
  );

  const handleToggleRestockProduct = useCallback(
    (product: ProductData, snapshot?: PriceSnapshotSummary) => {
      const candidateId = buildRestockItemId({
        barcode: product.barcode,
        brand: product.brand,
        name: product.name,
      });

      const existingActive = localRestockListRef.current.find(
        (item) =>
          !item.bought &&
          (item.id === candidateId ||
            (product.barcode && item.barcode === product.barcode))
      );

      if (existingActive) {
        handleRemoveRestockItem(existingActive.id);
        return;
      }

      const added = handleAddOrMergeRestockItem({
        id: candidateId,
        name: product.name,
        brand: product.brand || '',
        packSize: product.quantity || '',
        barcode: product.barcode || '',
        imageUrl: product.thumbnailUrl || product.imageUrl || null,
        bestStoreName:
          snapshot?.bestStoreName || product.stores?.split(',')[0]?.trim() || '',
        bestPrice: snapshot?.bestPrice ?? null,
        bestUnitPriceLabel: snapshot?.bestUnitPriceLabel,
        loyaltyScheme: snapshot?.bestLoyaltyScheme,
        loyaltyPrice: snapshot?.offerPrice ?? null,
        priceCheckedAt: snapshot?.checkedAt || '',
      });

      fetchAndApplyRestockPriceInBackground(added);
    },
    [
      fetchAndApplyRestockPriceInBackground,
      handleAddOrMergeRestockItem,
      handleRemoveRestockItem,
    ]
  );

  const restockBarcodes = useMemo(() => {
    const set = new Set<string>();
    for (const item of restockList) {
      if (!item.bought && item.barcode) {
        set.add(item.barcode);
      }
    }
    return set;
  }, [restockList]);

  const isCurrentProductInRestock = useMemo(() => {
    if (!currentProduct) return false;
    const candidateId = buildRestockItemId({
      barcode: currentProduct.barcode,
      brand: currentProduct.brand,
      name: currentProduct.name,
    });
    return restockList.some(
      (item) =>
        !item.bought &&
        (item.id === candidateId ||
          (currentProduct.barcode && item.barcode === currentProduct.barcode))
    );
  }, [currentProduct, restockList]);

  // Wrap Recipe Checklist additions so newly added recipe ingredients also mirror into the owner's Central Family List
  const handleRecipeChecklistChange = useCallback(
    (updater: React.SetStateAction<RecipeChecklistItem[]>) => {
      const prev = localRecipeChecklistRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      setRecipeChecklist(next);

      if (!authUser) return;
      const ownerCentralList =
        activeFamilyListRef?.role === 'owner'
          ? activeFamilyListRef
          : joinedFamilyListsRef.current.find((l) => l.role === 'owner') || null;
      if (!ownerCentralList) return;

      const prevIds = new Set(prev.map((c) => c.id));
      const additions = next.filter((c) => !prevIds.has(c.id));
      if (additions.length === 0) return;

      const existingKeys = new Set(
        familyItemsRef.current
          .filter((i) => i.addedByUid === authUser.uid)
          .map((i) => i.name.trim().toLowerCase().replace(/\s+/g, ' '))
      );

      for (const added of additions) {
        const key = added.name.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!key || existingKeys.has(key)) continue;
        existingKeys.add(key);
        const nowIso = new Date().toISOString();
        void upsertFamilyListItemToCloud(ownerCentralList.listId, {
          listId: ownerCentralList.listId,
          itemId: `fam_${authUser.uid.slice(0, 8)}_${added.id}`,
          ownerUid: ownerCentralList.ownerUid,
          addedByUid: authUser.uid,
          addedByName: ownerCentralList.displayName,
          addedByColor: ownerCentralList.colorKey,
          name: added.name,
          amount: added.amount || '',
          note: '',
          recipeTitle: added.recipeTitle || 'Recipe',
          checked: Boolean(added.checked),
          checkedByName: '',
          priceQuotes: added.priceQuotes,
          priceCheckedAt: added.priceCheckedAt || '',
          matchedProductTitle: added.matchedProductTitle || '',
          matchedPackSize: added.matchedPackSize || '',
          createdAt: added.addedAt || nowIso,
          updatedAt: nowIso,
        });
      }
    },
    [authUser, activeFamilyListRef]
  );

  const handleCreateFamilyList = useCallback(
    async (params: {
      title: string;
      displayName: string;
      colorKey: FamilyMemberColorKey;
      importPersonal: boolean;
    }) => {
      if (!authUser) return;
      const created = await createFamilyListInCloud({
        uid: authUser.uid,
        title: params.title,
        ownerDisplayName: params.displayName,
        ownerColor: params.colorKey,
      });
      handleSelectFamilyListId(created.listId);
      if (
        params.importPersonal &&
        (localRecipeChecklistRef.current.length > 0 || localRestockListRef.current.length > 0)
      ) {
        await importRecipeChecklistToFamilyList({
          uid: authUser.uid,
          listRef: created,
          checklist: localRecipeChecklistRef.current,
          restockItems: localRestockListRef.current,
          existingItems: [],
        });
      }
    },
    [authUser, handleSelectFamilyListId]
  );

  const handleUpdateFamilyListTitle = useCallback(
    async (listId: string, title: string) => {
      if (!authUser) return;
      await updateFamilyListTitleInCloud(authUser.uid, listId, title);
    },
    [authUser]
  );

  const handleCreateFamilyInvite = useCallback(
    async (params: {
      listId: string;
      listTitle: string;
      suggestedName?: string;
      suggestedColor?: FamilyMemberColorKey;
    }) => {
      if (!authUser) return null;
      return createFamilyInviteInCloud({
        uid: authUser.uid,
        listId: params.listId,
        listTitle: params.listTitle,
        suggestedName: params.suggestedName,
        suggestedColor: params.suggestedColor,
      });
    },
    [authUser]
  );

  const handleDeleteFamilyInvite = useCallback(
    async (listId: string, inviteCode: string) => {
      await deleteFamilyInviteFromCloud(listId, inviteCode);
    },
    []
  );

  const handleUpdateMyFamilyProfile = useCallback(
    async (params: {
      listId: string;
      displayName: string;
      colorKey: FamilyMemberColorKey;
    }) => {
      if (!authUser) return;
      await updateFamilyMemberProfileInCloud({
        uid: authUser.uid,
        listId: params.listId,
        memberUid: authUser.uid,
        displayName: params.displayName,
        colorKey: params.colorKey,
      });
    },
    [authUser]
  );

  const handleRemoveFamilyMember = useCallback(
    async (listId: string, memberUid: string) => {
      await removeFamilyMemberFromCloud(listId, memberUid);
    },
    []
  );

  const handleLeaveFamilyList = useCallback(
    async (listId: string) => {
      if (!authUser) return;
      await leaveFamilyListInCloud(authUser.uid, listId);
      const remaining = joinedFamilyListsRef.current.filter((l) => l.listId !== listId);
      handleSelectFamilyListId(remaining[0]?.listId ?? null);
    },
    [authUser, handleSelectFamilyListId]
  );

  const handleDeleteFamilyList = useCallback(
    async (listId: string) => {
      if (!authUser) return;
      await deleteFamilyListFromCloud(authUser.uid, listId);
      const remaining = joinedFamilyListsRef.current.filter((l) => l.listId !== listId);
      handleSelectFamilyListId(remaining[0]?.listId ?? null);
    },
    [authUser, handleSelectFamilyListId]
  );

  const handleUpsertFamilyItem = useCallback(
    async (listId: string, item: FamilyListItem) => {
      await upsertFamilyListItemToCloud(listId, item);
    },
    []
  );

  const handleDeleteFamilyItem = useCallback(
    async (listId: string, itemId: string) => {
      await deleteFamilyListItemFromCloud(listId, itemId);
    },
    []
  );

  const handleImportPersonalToFamily = useCallback(
    async (listRef: JoinedFamilyListRef, mode: 'copy' | 'move' = 'copy') => {
      if (!authUser) return 0;
      const count = await importRecipeChecklistToFamilyList({
        uid: authUser.uid,
        listRef,
        checklist: localRecipeChecklistRef.current,
        restockItems: localRestockListRef.current,
        existingItems: familyItemsRef.current,
      });
      if (mode === 'move') {
        handleClearAllRestock();
        setRecipeChecklist([]);
      }
      return count;
    },
    [authUser, handleClearAllRestock]
  );

  const handleExportFamilyToPersonal = useCallback(
    async (
      listRef: JoinedFamilyListRef,
      items: FamilyListItem[],
      mode: 'copy' | 'move'
    ) => {
      if (items.length === 0) return 0;
      for (const fi of items) {
        const added = handleAddOrMergeRestockItem({
          name: fi.name,
          packSize: fi.amount || fi.matchedPackSize || '',
          note: fi.note || '',
          quantityCount: fi.quantityCount || 1,
          storeQuotes: fi.priceQuotes,
          priceCheckedAt: fi.priceCheckedAt || '',
          priceStatus: fi.priceStatus,
          matchedProductTitle: fi.matchedProductTitle,
          bought: false,
        });
        if (!fi.priceQuotes || fi.priceQuotes.length === 0) {
          fetchAndApplyRestockPriceInBackground(added);
        }
        if (mode === 'move') {
          await deleteFamilyListItemFromCloud(listRef.listId, fi.itemId);
        }
      }
      return items.length;
    },
    [handleAddOrMergeRestockItem, fetchAndApplyRestockPriceInBackground]
  );

  const handleCloseFamilyInviteModal = useCallback(() => {
    setFamilyInviteModalOpen(false);
    setPendingFamilyInvite(null);
    setFamilyInviteDoc(null);
    setFamilyInviteError(null);
    try {
      sessionStorage.removeItem(PENDING_FAMILY_INVITE_KEY);
    } catch {
      // Ignore sessionStorage errors
    }
  }, []);

  const handleConfirmJoinFamilyInvite = useCallback(
    async (displayName: string, colorKey: FamilyMemberColorKey) => {
      if (!authUser || !familyInviteDoc) return;
      setFamilyInviteJoining(true);
      setFamilyInviteError(null);
      try {
        const joined = await joinFamilyListWithInviteInCloud({
          uid: authUser.uid,
          invite: familyInviteDoc,
          displayName,
          colorKey,
        });
        handleSelectFamilyListId(joined.listId);
        setPendingShopSection({ section: 'shopping_list', nonce: Date.now() });
        setActiveTab('shop');
        handleCloseFamilyInviteModal();
      } catch {
        setFamilyInviteError('Could not join this family shopping list. The invite may have been revoked.');
      } finally {
        setFamilyInviteJoining(false);
      }
    },
    [authUser, familyInviteDoc, handleSelectFamilyListId, handleCloseFamilyInviteModal]
  );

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

  const handleOpenTour = useCallback(() => {
    setProfileMenuOpen(false);
    setTourSource('manual');
    setTourStep(0);
    setActiveTab(APP_TOUR_STEPS[0].tab);
    setTourOpen(true);
  }, []);

  const handleTourStepChange = useCallback((nextStep: number, tab: TourTab) => {
    setTourStep(nextStep);
    setActiveTab(tab);
  }, []);

  const handleCloseTour = useCallback(
    (targetTab?: TourTab) => {
      markAppTourSeen();
      setTourOpen(false);
      if (targetTab) {
        setActiveTab(targetTab);
      } else if (tourSource === 'auto' && tourStep === 0) {
        setActiveTab('scan');
      }
    },
    [tourSource, tourStep]
  );

  // If a returning user's cloud scans finish hydrating while the auto-tour or first-run setup is active, dismiss silently
  useEffect(() => {
    if (history.length > 0 && isFirstRunSetup) {
      markProfileSetupDone();
      setIsFirstRunSetup(false);
    }
    if (tourOpen && tourSource === 'auto' && history.length > 0) {
      markAppTourSeen();
      setTourOpen(false);
    }
  }, [tourOpen, tourSource, history.length, isFirstRunSetup]);

  const handleCompleteFirstRunSetup = useCallback(() => {
    markProfileSetupDone();
    setIsFirstRunSetup(false);
    setActiveTab('scan');
  }, []);

  useEffect(() => {
    if (isFirstRunSetup && activeTab !== 'profile') {
      markProfileSetupDone();
      setIsFirstRunSetup(false);
    }
  }, [isFirstRunSetup, activeTab]);

  const activeTriggers = activeProfile.triggers.filter((t) => t.enabled);

  const needsDetailsCount = useMemo(() => {
    return history.filter(
      (item) => (pantryMarks[item.barcode]?.status || item.pantryMark) === 'details'
    ).length;
  }, [history, pantryMarks]);

  const activeRestockCount = useMemo(
    () => restockList.filter((item) => !item.bought).length,
    [restockList]
  );

  const shopNavBadgeCount = useMemo(() => {
    if (activeFamilyListRef) {
      return familyItems.filter((item) => !item.checked).length;
    }
    const activeRestockKeys = new Set(
      restockList
        .filter((item) => !item.bought)
        .map((item) => item.name.trim().toLowerCase().replace(/\s+/g, ' '))
    );
    const uniqueChecklistUnchecked = recipeChecklist.filter(
      (item) =>
        !item.checked &&
        !activeRestockKeys.has(item.name.trim().toLowerCase().replace(/\s+/g, ' '))
    ).length;
    return activeRestockCount + uniqueChecklistUnchecked;
  }, [activeFamilyListRef, familyItems, restockList, recipeChecklist, activeRestockCount]);

  const navItems: Array<{
    id: AppTab;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    {
      id: 'history',
      label: 'History',
      Icon: History,
      badge: needsDetailsCount > 0 ? needsDetailsCount : undefined,
    },
    {
      id: 'shop',
      label: 'Shop',
      Icon: ShoppingBag,
      badge: shopNavBadgeCount > 0 ? shopNavBadgeCount : undefined,
    },
    { id: 'scan', label: 'Scan', Icon: ScanLine },
    {
      id: 'recipes',
      label: 'Recipes',
      Icon: ChefHat,
    },
    {
      id: 'timers',
      label: 'Timers',
      Icon: Timer,
      badge: cookingTimers.length > 0 ? cookingTimers.length : undefined,
    },
  ];

  const handleUnifiedLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = unifiedLookupQuery.trim();
    const digitsOnly = trimmed.replace(/\s+/g, '');
    if (/^\d{7,14}$/.test(digitsOnly)) {
      setUnifiedLookupNotice(null);
      void handleBarcodeSubmit(digitsOnly);
      return;
    }
    if (trimmed.length < 2) {
      setUnifiedLookupNotice('Enter a barcode number or at least 2 letters to search.');
      return;
    }
    setUnifiedLookupNotice(null);
    setScanSearchRequest({ term: trimmed, nonce: Date.now() });
  };

  const handleClearUnifiedLookup = () => {
    setUnifiedLookupQuery('');
    setUnifiedLookupNotice(null);
    setScanSearchRequest(null);
  };

  return (
    <div className="min-h-screen bg-[#EFECE6] text-[#1E2421] flex justify-center items-start sm:p-3 lg:p-6">
      <div className="w-full max-w-md sm:max-w-6xl min-h-screen sm:min-h-[calc(100vh-1.5rem)] lg:min-h-[calc(100vh-3rem)] bg-[#FAF7F2] sm:rounded-[28px] lg:rounded-[36px] sm:shadow-[0_12px_40px_rgba(30,36,33,0.08)] sm:border sm:border-[#E4DFD5] flex flex-col overflow-x-clip relative">
        {/* Sticky Top App Header + Active Cooking Timers Strip */}
        <div className="sticky top-0 z-30 sm:rounded-t-[28px] lg:rounded-t-[36px] overflow-x-clip">
          <header className="bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#EAE4D9] px-4 py-3 sm:py-2 lg:px-6 lg:py-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleSelectTab('scan')}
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
                    activeTab === 'profile'
                      ? 'bg-[#146C43] border-[#146C43] text-white'
                      : authUser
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
                      {profiles.length > 1 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {profiles.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                handleSelectProfile(p.id);
                                setProfileMenuOpen(false);
                              }}
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors ${
                                p.id === activeProfile.id
                                  ? 'bg-[#146C43] text-white'
                                  : 'bg-[#FAF7F2] text-[#646E68] hover:text-[#1E2421] border border-[#E4DDD0]'
                              }`}
                            >
                              {p.name}
                            </button>
                          ))}
                        </div>
                      )}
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
                      Edit Allergens &amp; Profile
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleOpenTour}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-[#1E2421] hover:bg-[#FAF7F2] flex items-center gap-2.5 transition-colors"
                    >
                      <Compass className="w-3.5 h-3.5 text-[#C85A28]" />
                      Take App Tour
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

          {cookingTimers.length > 0 && (
            <div
              role="region"
              aria-label="Active cooking timers"
              className="bg-white/95 backdrop-blur-md border-b border-[#EAE4D9] px-3 sm:px-4 lg:px-6 min-h-[38px] max-h-[42px] flex items-center gap-1.5 overflow-x-auto no-scrollbar"
            >
              <button
                type="button"
                onClick={() => setActiveTab('timers')}
                className="shrink-0 px-2 py-1 rounded-lg bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[10px] font-extrabold text-[#1E2421] inline-flex items-center gap-1"
              >
                <Timer className="w-3 h-3 text-[#146C43]" />
                <span>Timers</span>
              </button>

              {finishedTimerCount > 1 && (
                <button
                  type="button"
                  onClick={handleClearFinishedTimers}
                  className="shrink-0 px-2 py-1 rounded-lg bg-[#C85A28] hover:brightness-110 text-white text-[10px] font-extrabold inline-flex items-center gap-1"
                >
                  <BellOff className="w-3 h-3" />
                  <span>Stop All</span>
                </button>
              )}

              {cookingTimers.map((timer) => {
                const rem = computeEffectiveRemaining(timer, timerNowMs);
                const isFinished = timer.status === 'finished';
                const isRunning = timer.status === 'running';
                return (
                  <div
                    key={timer.id}
                    className={`shrink-0 px-2 py-0.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 tabular-nums ${
                      isFinished
                        ? 'bg-[#FFF1EB] border-[#C85A28]/55 text-[#9E3E14]'
                        : isRunning
                          ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#146C43]'
                          : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#646E68]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveTab('timers')}
                      className="inline-flex items-center gap-1 max-w-[130px] truncate"
                    >
                      {isFinished && <Bell className="w-3 h-3 text-[#C85A28] shrink-0" />}
                      <span className="truncate">{timer.name}</span>
                      <span className="font-extrabold">
                        {isFinished ? 'Time up' : formatTimerClock(rem)}
                      </span>
                    </button>

                    {!isFinished && (
                      <button
                        type="button"
                        onClick={() => handleTogglePauseTimer(timer.id)}
                        aria-label={isRunning ? `Pause ${timer.name}` : `Resume ${timer.name}`}
                        className="w-5 h-5 rounded hover:bg-black/5 flex items-center justify-center shrink-0"
                      >
                        {isRunning ? (
                          <Pause className="w-2.5 h-2.5" />
                        ) : (
                          <Play className="w-2.5 h-2.5" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleAddMinuteToTimer(timer.id)}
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
                        onClick={() => handleDeleteTimer(timer.id)}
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

        {/* Responsive Workspace: Left Side Rail (sm:+) + Main Scrollable Content */}
        <div className="flex-1 flex flex-col sm:flex-row min-w-0">
          {/* Left Navigation Rail for Landscape Phones & Tablets */}
          <aside
            aria-label="Primary side navigation"
            className={`hidden sm:flex sm:flex-col sm:justify-between sm:w-20 lg:w-52 shrink-0 border-r border-[#EAE4D9] bg-white/85 backdrop-blur-md px-2 lg:px-3 py-3 gap-3 sm:sticky overflow-y-auto sm:rounded-bl-[28px] lg:rounded-bl-[36px] ${
              cookingTimers.length > 0
                ? 'sm:top-[92px] lg:top-[100px] sm:h-[calc(100vh-116px)] lg:h-[calc(100vh-148px)]'
                : 'sm:top-[51px] lg:top-[59px] sm:h-[calc(100vh-75px)] lg:h-[calc(100vh-107px)]'
            }`}
          >
            <div className="flex flex-col gap-1.5">
              {navItems.map(({ id, label, Icon, badge }) => {
                const isActive = activeTab === id;
                const isPrimaryScan = id === 'scan';
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectTab(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative px-1.5 lg:px-3 rounded-2xl flex flex-col lg:flex-row items-center justify-center lg:justify-between gap-1 lg:gap-2.5 transition-all ${
                      isPrimaryScan
                        ? isActive
                          ? 'min-h-[56px] py-2.5 bg-[#146C43] text-white border border-[#146C43] ring-2 ring-[#146C43]/25 shadow-md'
                          : 'min-h-[54px] py-2 bg-[#E7F2EC]/85 text-[#146C43] border border-[#146C43]/35 hover:bg-[#E7F2EC]'
                        : isActive
                          ? 'min-h-[48px] py-2 bg-[#146C43] text-white border border-[#146C43] shadow-sm'
                          : 'min-h-[48px] py-2 text-[#646E68] hover:text-[#1E2421] hover:bg-[#FAF7F2] border border-transparent'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row items-center gap-1 lg:gap-2.5 min-w-0">
                      <div className="relative shrink-0">
                        <Icon
                          className={`${
                            isPrimaryScan ? 'w-6 h-6' : 'w-5 h-5'
                          } ${isActive || isPrimaryScan ? 'stroke-[2.5]' : 'stroke-2'}`}
                        />
                        {badge !== undefined && (
                          <span
                            className={`lg:hidden absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-extrabold flex items-center justify-center tabular-nums ${
                              isActive
                                ? 'bg-white text-[#146C43]'
                                : id === 'timers' && finishedTimerCount === 0
                                  ? 'bg-[#146C43] text-white'
                                  : 'bg-[#C85A28] text-white'
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </div>
                      <span
                        className={`whitespace-nowrap truncate ${
                          isPrimaryScan
                            ? 'text-[11px] lg:text-[13px] font-extrabold'
                            : `text-[10px] lg:text-xs ${isActive ? 'font-extrabold' : 'font-semibold'}`
                        }`}
                      >
                        {label}
                      </span>
                    </div>

                    {badge !== undefined && (
                      <span
                        className={`hidden lg:inline-flex min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold items-center justify-center tabular-nums shrink-0 ${
                          isActive
                            ? 'bg-white text-[#146C43]'
                            : id === 'timers' && finishedTimerCount === 0
                              ? 'bg-[#146C43] text-white'
                              : 'bg-[#C85A28] text-white'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="pt-2.5 border-t border-[#EAE4D9] flex flex-col gap-1.5">
              <button
                type="button"
                onClick={handleOpenTour}
                className="min-h-[44px] px-1.5 lg:px-3 py-2 rounded-2xl flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-2.5 text-[#646E68] hover:text-[#1E2421] hover:bg-[#FAF7F2] transition-colors"
              >
                <Compass className="w-4 h-4 text-[#C85A28] shrink-0" />
                <span className="text-[10px] lg:text-xs font-semibold whitespace-nowrap truncate">
                  Tour
                </span>
              </button>
            </div>
          </aside>

          {/* Main Scrollable Content */}
          <main className="flex-1 min-w-0 px-4 pt-3.5 pb-24 sm:px-5 sm:pt-4 sm:pb-6 lg:px-6 space-y-3.5">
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

          {/* Streamlined Scan Front Page */}
          {activeTab === 'scan' && (
            <div className="space-y-3.5">
              <section
                ref={scanSectionRef}
                aria-label="Scan"
                className="bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3.5"
              >
                {/* Merged Top Header: Title + Active Profile Switcher & Triggers */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h1 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display">
                        Scan
                      </h1>
                      {profiles.length > 1 && (
                        <select
                          aria-label="Switch active dietary profile"
                          value={activeProfile.id}
                          onChange={(e) => handleSelectProfile(e.target.value)}
                          className="font-extrabold text-[#146C43] bg-[#FAF7F2] border border-[#E4DDD0] rounded-lg px-2 py-0.5 cursor-pointer outline-none text-xs"
                        >
                          {profiles.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <p className="text-xs text-[#646E68] leading-snug">
                      <span className="font-semibold text-[#1E2421]">{activeProfile.name}</span>
                      {activeProfile.dietaryPreference &&
                        activeProfile.dietaryPreference !== 'none' && (
                          <>
                            {' · '}
                            <span className="font-semibold text-[#146C43]">
                              {activeProfile.dietaryPreference === 'vegan'
                                ? 'Vegan'
                                : 'Vegetarian'}
                            </span>
                          </>
                        )}
                      {' · '}
                      {activeTriggers.length > 0
                        ? activeTriggers.map((t) => t.name).join(' · ')
                        : 'No triggers active'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Edit
                  </button>
                </div>

                {/* Single Unified Search & Barcode Bar */}
                <form onSubmit={handleUnifiedLookupSubmit} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-[#8C948F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={unifiedLookupQuery}
                        onChange={(e) => {
                          setUnifiedLookupQuery(e.target.value);
                          if (unifiedLookupNotice) setUnifiedLookupNotice(null);
                        }}
                        placeholder="Search product name or enter barcode..."
                        aria-label="Search product name or enter barcode"
                        className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl pl-9 pr-9 py-2.5 text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all"
                      />
                      {unifiedLookupQuery && (
                        <button
                          type="button"
                          onClick={handleClearUnifiedLookup}
                          aria-label="Clear search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-[#EAE4D9] flex items-center justify-center text-[#646E68]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={isLoadingProduct}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
                    >
                      {isLoadingProduct ? 'Checking...' : 'Check'}
                    </button>
                  </div>
                  {unifiedLookupNotice && (
                    <p role="alert" className="text-[11px] font-medium text-[#B04819] px-1">
                      {unifiedLookupNotice}
                    </p>
                  )}
                </form>

                {/* Streamlined Scan Inputs: Camera/Label/Paste (with Search Results when active) */}
                <div
                  className={`pt-3.5 border-t border-[#F1ECE3] ${
                    isScanSearchActive
                      ? 'flex flex-col sm:grid sm:grid-cols-12 sm:gap-5 sm:items-start gap-4'
                      : ''
                  }`}
                >
                  <div className={isScanSearchActive ? 'sm:col-span-6' : ''}>
                    <BarcodeScanner
                      embedded
                      hideManualInput
                      mode={scanInputMode}
                      onModeChange={setScanInputMode}
                      pasteContent={
                        <IngredientTextChecker
                          profile={activeProfile}
                          onOpenProfile={() => setActiveTab('profile')}
                          embedded
                        />
                      }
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
                  </div>

                  <div
                    className={
                      isScanSearchActive
                        ? 'order-first sm:order-none pt-0 pb-3.5 border-b border-[#F1ECE3] sm:pb-0 sm:border-b-0 sm:border-l sm:border-[#F1ECE3] sm:pl-5 sm:col-span-6'
                        : 'hidden'
                    }
                  >
                    <ProductSearch
                      embedded
                      unifiedMode
                      externalSearchRequest={scanSearchRequest}
                      onClearSearch={handleClearUnifiedLookup}
                      onSearchActiveChange={setIsScanSearchActive}
                      profile={activeProfile}
                      history={history}
                      pantryMarks={pantryMarks}
                      onSelectProduct={handleSelectProductFromSearch}
                      onOpenProfile={() => setActiveTab('profile')}
                    />
                  </div>
                </div>
              </section>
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
              onStartTour={handleOpenTour}
              onUpdateProduct={handleUpdateProduct}
              likedBarcodes={likedBarcodes}
              onToggleLikeProduct={handleToggleHistoryLikeProduct}
              restockBarcodes={restockBarcodes}
              onToggleRestockProduct={(product) => handleToggleRestockProduct(product)}
            />
          )}

          {activeTab === 'shop' && (
            <ShopView
              restockList={restockList}
              history={history}
              pantryMarks={pantryMarks}
              shoppingList={shoppingList}
              checklist={recipeChecklist}
              onChangeChecklist={handleRecipeChecklistChange}
              activeProfile={activeProfile}
              isSignedIn={Boolean(authUser)}
              currentUid={authUser?.uid || null}
              defaultDisplayName={authUser?.displayName?.split(' ')[0] || activeProfile.name || 'Me'}
              onSignIn={handleSignIn}
              joinedFamilyLists={joinedFamilyLists}
              activeFamilyListId={resolvedActiveFamilyListId}
              onSelectFamilyListId={handleSelectFamilyListId}
              familyItems={familyItems}
              familyMembers={familyMembers}
              familyInvites={familyInvites}
              onCreateFamilyList={handleCreateFamilyList}
              onUpdateFamilyListTitle={handleUpdateFamilyListTitle}
              onCreateFamilyInvite={handleCreateFamilyInvite}
              onDeleteFamilyInvite={handleDeleteFamilyInvite}
              onUpdateMyFamilyProfile={handleUpdateMyFamilyProfile}
              onRemoveFamilyMember={handleRemoveFamilyMember}
              onLeaveFamilyList={handleLeaveFamilyList}
              onDeleteFamilyList={handleDeleteFamilyList}
              onUpsertFamilyItem={handleUpsertFamilyItem}
              onDeleteFamilyItem={handleDeleteFamilyItem}
              onImportPersonalToFamily={handleImportPersonalToFamily}
              onExportFamilyToPersonal={handleExportFamilyToPersonal}
              onAddOrMergeRestockItem={handleAddOrMergeRestockItem}
              onUpdateRestockItem={handleUpdateRestockItem}
              onRemoveRestockItem={handleRemoveRestockItem}
              onClearBoughtRestock={handleClearBoughtRestock}
              onClearAllRestock={handleClearAllRestock}
              onToggleShoppingListItem={handleToggleShoppingListItem}
              onRemoveShoppingListItem={handleRemoveShoppingListItem}
              onUpdateShoppingListSnapshot={handleUpdateShoppingListSnapshot}
              requestedSection={pendingShopSection}
              onGoToHistory={() => setActiveTab('history')}
            />
          )}

          {activeTab === 'recipes' && (
            <RecipesView
              activeProfile={activeProfile}
              history={history}
              pantryMarks={pantryMarks}
              shoppingList={shoppingList}
              checklist={recipeChecklist}
              onChangeChecklist={handleRecipeChecklistChange}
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
              onOpenShoppingList={() => {
                setPendingShopSection({ section: 'shopping_list', nonce: Date.now() });
                setActiveTab('shop');
              }}
              cookingTimers={cookingTimers}
              timerNowMs={timerNowMs}
              onCreateTimer={handleCreateTimer}
              onTogglePauseTimer={handleTogglePauseTimer}
              onAddMinuteToTimer={handleAddMinuteToTimer}
              onResetTimer={handleResetTimer}
              onRenameTimer={handleRenameTimer}
              onDeleteTimer={handleDeleteTimer}
              onClearFinishedTimers={handleClearFinishedTimers}
            />
          )}

          {activeTab === 'timers' && (
            <div className="max-w-3xl mx-auto">
              <CookingTimersPanel
                variant="page"
                timers={cookingTimers}
                nowMs={timerNowMs}
                onCreateTimer={handleCreateTimer}
                onTogglePauseTimer={handleTogglePauseTimer}
                onAddMinuteToTimer={handleAddMinuteToTimer}
                onResetTimer={handleResetTimer}
                onRenameTimer={handleRenameTimer}
                onDeleteTimer={handleDeleteTimer}
                onClearFinishedTimers={handleClearFinishedTimers}
              />
            </div>
          )}

          {activeTab === 'profile' && (
            <ProfileManager
              profiles={profiles}
              activeProfile={activeProfile}
              isFirstRunSetup={isFirstRunSetup}
              onCompleteFirstRunSetup={handleCompleteFirstRunSetup}
              onDone={() => setActiveTab('scan')}
              defaultMeasurementUnit={defaultMeasurementUnit}
              onChangeDefaultMeasurementUnit={handleChangeDefaultMeasurementUnit}
              onSelectProfile={handleSelectProfile}
              onUpdateProfile={handleUpdateProfile}
              onCreateProfile={handleCreateProfile}
              onDeleteProfile={handleDeleteProfile}
            />
          )}
          </main>
        </div>

        {/* Bottom Navigation Bar (Portrait Mobile Only) */}
        <nav
          aria-label="Primary navigation"
          className="sm:hidden sticky bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#EAE4D9] px-1.5 py-1.5 flex items-end justify-around gap-1"
        >
          {navItems.map(({ id, label, Icon, badge }) => {
            const isActive = activeTab === id;
            const isPrimaryScan = id === 'scan';
            if (isPrimaryScan) {
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectTab(id)}
                  aria-current={isActive ? 'page' : undefined}
                  className="relative flex-[1.2] pb-1 flex flex-col items-center justify-end gap-1 transition-all"
                >
                  <div
                    className={`-mt-4 w-12 h-12 rounded-2xl flex items-center justify-center border-2 transition-all ${
                      isActive
                        ? 'bg-[#146C43] border-[#FAF7F2] ring-2 ring-[#146C43] text-white scale-105 shadow-lg'
                        : 'bg-white border-[#146C43]/40 text-[#146C43] hover:bg-[#E7F2EC] shadow-sm'
                    }`}
                  >
                    <Icon className="w-6 h-6 stroke-[2.4]" />
                  </div>
                  <span
                    className={`text-[11px] leading-none whitespace-nowrap transition-colors ${
                      isActive
                        ? 'font-extrabold text-[#146C43] underline decoration-2 underline-offset-4'
                        : 'font-bold text-[#4B544F]'
                    }`}
                  >
                    {label}
                  </span>
                </button>
              );
            }
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex-1 pt-2 pb-1.5 px-1 rounded-2xl border flex flex-col items-center justify-center gap-0.5 transition-all ${
                  isActive
                    ? 'bg-[#E7F2EC] border-[#146C43]/45 text-[#146C43] shadow-xs'
                    : 'bg-transparent border-transparent text-[#757E79] hover:text-[#1E2421]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 left-1/2 -translate-x-1/2 w-6 h-[3px] rounded-full bg-[#146C43]"
                  />
                )}
                <div className="relative">
                  <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.5]' : 'stroke-2'}`} />
                  {badge !== undefined && (
                    <span
                      className={`absolute -top-1 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums ${
                        id === 'timers' && finishedTimerCount === 0
                          ? 'bg-[#146C43]'
                          : 'bg-[#C85A28]'
                      }`}
                    >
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
          isInRestock={isCurrentProductInRestock}
          onToggleRestock={handleToggleRestockProduct}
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
            setScanInputMode('paste');
            setActiveTab('scan');
            scrollPageToTop();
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
        <FamilyInviteModal
          isOpen={familyInviteModalOpen}
          isSignedIn={Boolean(authUser)}
          defaultDisplayName={authUser?.displayName?.split(' ')[0] || activeProfile.name || 'Me'}
          invite={familyInviteDoc}
          isLoading={familyInviteLoading}
          isJoining={familyInviteJoining}
          error={familyInviteError}
          onSignIn={handleSignIn}
          onConfirmJoin={(name, color) => void handleConfirmJoinFamilyInvite(name, color)}
          onClose={handleCloseFamilyInviteModal}
        />
        <AppTourModal
          isOpen={tourOpen}
          currentStep={tourStep}
          activeProfileName={activeProfile.name}
          activeTriggerCount={activeTriggers.length}
          hasZeroScans={history.length === 0}
          onStepChange={handleTourStepChange}
          onClose={handleCloseTour}
        />
      </div>
      <OfflineIndicator />
    </div>
  );
}
