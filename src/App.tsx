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
import { ActionToastHost } from './components/ActionToastHost';
import { APP_TOUR_STEPS, AppTourModal, type TourTab } from './components/AppTourModal';
import { BarcodeScanner, type ScannerInputMode } from './components/BarcodeScanner';
import { ChangelogModal } from './components/ChangelogModal';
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
import { APP_VERSION } from './lib/appVersion';
import { fetchSupermarketPricesCached } from './lib/clientPriceCache';
import { cacheSingleProductOffline } from './lib/offlineProductCache';
import { resolveProductByBarcode } from './lib/productLookup';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  createFamilyInviteInCloud,
  createFamilyListInCloud,
  createRememberThingsFoodEventInCloud,
  createRememberThingsHousehold,
  deleteFamilyInviteFromCloud,
  deleteFamilyListFromCloud,
  deleteFamilyListItemFromCloud,
  deleteRememberThingsFamilyListItemFromCloud,
  fetchFamilyInviteFromCloud,
  fetchFamilyListItemsFromCloud,
  fetchSharedRecipeFromCloud,
  findRememberThingsHouseholdForUser,
  importRecipeChecklistToFamilyList,
  joinFamilyListWithInviteInCloud,
  joinRememberThingsHouseholdByCode,
  leaveFamilyListInCloud,
  leaveRememberThingsHousehold,
  removeFamilyMemberFromCloud,
  subscribeToFamilyInvites,
  subscribeToFamilyListItems,
  subscribeToFamilyMembers,
  subscribeToJoinedFamilyLists,
  subscribeToRememberThingsFamilyListItems,
  subscribeToRememberThingsHousehold,
  updateFamilyListTitleInCloud,
  updateFamilyMemberProfileInCloud,
  updateRememberThingsMemberColorInCloud,
  upsertFamilyListItemToCloud,
  upsertRememberThingsFamilyListItemInCloud,
} from './lib/firestoreStore';
import {
  encodePantryPayload,
  encodePrefsPayload,
  encodeProfilePayload,
  encodeRecipePayload,
  encodeRestockPayload,
  encodeScanPayload,
  encodeShoppingPayload,
  fetchLegacyCloudSnapshot,
  flushCloudSyncEnvelopes,
  mergeCloudAndLocalState,
  pantryRecordId,
  parseIsoMs,
  PREFS_RECORD_ID,
  profileRecordId,
  recipeRecordId,
  restockRecordId,
  scanRecordId,
  shoppingRecordId,
  subscribeToCloudSyncRecords,
  upsertCloudSyncRecord,
  type CloudSyncWriteEnvelope,
  type ParsedCloudSyncRecord,
} from './lib/unifiedSync';
import {
  classifyRecipeCategory,
  decodeSharedRecipeUrlParam,
  formatCopycatTitle,
} from './lib/recipeUtils';
import { fetchRestockItemPrices } from './lib/restockPrices';
import { scrollPageToTop } from './lib/scrollUtils';
import { useBackHandler, useTabBackNavigation } from './lib/useBackNavigation';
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
  loadSyncStateMeta,
  loadUnsyncedScanBarcodes,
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
  saveSyncStateMeta,
  saveUnsyncedScanBarcodes,
  sortHistoryNewestFirst,
  type CloudSyncKind,
  type SyncStateMeta,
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
  RememberThingsHousehold,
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
  const [tabHistory, setTabHistory] = useState<AppTab[]>(() => [
    loadPersistedTab(initialFirstRunSetup),
  ]);
  const tabHistoryRef = useRef<AppTab[]>(tabHistory);
  tabHistoryRef.current = tabHistory;
  const prevTrackedTabRef = useRef<AppTab>(activeTab);
  const isSteppingBackTabRef = useRef(false);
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
  const [changelogOpen, setChangelogOpen] = useState(false);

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
  const [pendingSharedShopText, setPendingSharedShopText] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  const handleConsumePendingSharedShopText = useCallback(() => {
    setPendingSharedShopText(null);
  }, []);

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

  // RememberThings Household state (shared Firestore `families/{familyId}`)
  const [household, setHousehold] = useState<RememberThingsHousehold | null>(null);
  const [householdLoading, setHouseholdLoading] = useState(false);
  const [householdError, setHouseholdError] = useState<string | null>(null);
  const [householdFamilyItems, setHouseholdFamilyItems] = useState<FamilyListItem[]>([]);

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

  const householdFamilyItemsRef = useRef(householdFamilyItems);
  householdFamilyItemsRef.current = householdFamilyItems;

  const localActiveProfileIdRef = useRef(activeProfileId);
  localActiveProfileIdRef.current = activeProfileId;

  const localMeasurementUnitRef = useRef(defaultMeasurementUnit);
  localMeasurementUnitRef.current = defaultMeasurementUnit;

  const syncMetaRef = useRef<SyncStateMeta>(loadSyncStateMeta());
  const inFlightPushTokensRef = useRef<Map<string, string>>(new Map());
  const latestCloudRecordsRef = useRef<Map<string, ParsedCloudSyncRecord>>(new Map());

  // One-time migration of any leftover v1.0.6 unsynced scan queue entries
  useEffect(() => {
    const legacyUnsynced = loadUnsyncedScanBarcodes();
    if (legacyUnsynced.length === 0) return;
    const dirtySet = new Set(syncMetaRef.current.dirtyIds);
    for (const code of legacyUnsynced) {
      dirtySet.add(scanRecordId(code));
      dirtySet.add(pantryRecordId(code));
    }
    syncMetaRef.current = {
      ...syncMetaRef.current,
      dirtyIds: Array.from(dirtySet),
    };
    saveSyncStateMeta(syncMetaRef.current);
    saveUnsyncedScanBarcodes([]);
  }, []);

  const persistSyncMeta = useCallback((updater: (prev: SyncStateMeta) => SyncStateMeta) => {
    const next = updater(syncMetaRef.current);
    syncMetaRef.current = next;
    saveSyncStateMeta(next);
    return next;
  }, []);

  const recordSyncMutation = useCallback(
    (params: {
      recordId: string;
      kind: CloudSyncKind;
      timestampMs: number;
      deleted: boolean;
      profileIdForTs?: string;
      isPrefs?: boolean;
    }) => {
      persistSyncMeta((prev) => {
        const dirtySet = new Set(prev.dirtyIds);
        dirtySet.add(params.recordId);
        const tombstones = { ...prev.tombstones };
        if (params.deleted) {
          tombstones[params.recordId] = {
            kind: params.kind,
            deletedAtMs: Math.max(1, Math.round(params.timestampMs)),
          };
        } else {
          delete tombstones[params.recordId];
        }
        const profileUpdatedAt = { ...prev.profileUpdatedAt };
        if (params.profileIdForTs) {
          profileUpdatedAt[params.profileIdForTs] = Math.max(1, Math.round(params.timestampMs));
        }
        const prefsUpdatedAt = params.isPrefs
          ? Math.max(prev.prefsUpdatedAt || 0, Math.round(params.timestampMs))
          : prev.prefsUpdatedAt;

        return {
          ...prev,
          dirtyIds: Array.from(dirtySet),
          tombstones,
          profileUpdatedAt,
          prefsUpdatedAt,
        };
      });
    },
    [persistSyncMeta]
  );

  const clearDirtySyncIds = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const toRemove = new Set(ids);
      const next = persistSyncMeta((prev) => ({
        ...prev,
        dirtyIds: prev.dirtyIds.filter((id) => !toRemove.has(id)),
      }));
      if (next.dirtyIds.length === 0) {
        setAuthNotice((prev) =>
          prev && prev.toLowerCase().includes('could not sync') ? null : prev
        );
      }
    },
    [persistSyncMeta]
  );

  const pushEnvelopesForUser = useCallback(
    (uid: string | undefined, envelopes: CloudSyncWriteEnvelope[]) => {
      if (!uid || envelopes.length === 0) return;
      if (envelopes.length === 1) {
        const env = envelopes[0];
        upsertCloudSyncRecord(uid, env)
          .then(() => {
            clearDirtySyncIds([env.recordId]);
          })
          .catch((err) => {
            console.error(`Failed to sync cloud record ${env.recordId}:`, err);
            setAuthNotice(
              'Signed in, but could not sync recent changes yet — kept safely on this device.'
            );
          });
        return;
      }

      flushCloudSyncEnvelopes(uid, envelopes)
        .then(({ succeededIds, failed }) => {
          clearDirtySyncIds(succeededIds);
          if (failed.length > 0) {
            console.error('Batch cloud sync partial failure:', failed[0]?.error);
            setAuthNotice(
              'Signed in, but could not sync recent changes yet — kept safely on this device.'
            );
          }
        })
        .catch((err) => {
          console.error('Batch cloud sync failure:', err);
          setAuthNotice(
            'Signed in, but could not sync recent changes yet — kept safely on this device.'
          );
        });
    },
    [clearDirtySyncIds]
  );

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
          bookStatus: 'saved',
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

  // Detect incoming PWA Web Share Target params (?share_text=...&share_title=...&share_url=...) from WhatsApp/SMS/Notes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sharedTitle = params.get('share_title')?.trim() || '';
    const sharedText = params.get('share_text')?.trim() || '';
    const sharedUrl = params.get('share_url')?.trim() || '';
    if (!sharedTitle && !sharedText && !sharedUrl) return;

    const combined = [sharedTitle, sharedText, sharedUrl]
      .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
      .join('\n')
      .slice(0, 4000);

    try {
      params.delete('share_title');
      params.delete('share_text');
      params.delete('share_url');
      const qs = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
      );
    } catch {
      // Ignore history errors
    }

    if (combined) {
      const nonce = Date.now();
      setPendingSharedShopText({ text: combined, nonce });
      setPendingShopSection({ section: 'shopping_list', nonce });
      setActiveTab('shop');
    }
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

  // Firebase Auth & Unified Real-Time Firestore Cloud Sync
  useEffect(() => {
    let disposed = false;
    let authSessionSeq = 0;
    let unsubscribeCloudRecords: (() => void) | undefined;
    let unsubscribeJoinedFamilyLists: (() => void) | undefined;

    const clearCloudListeners = () => {
      if (unsubscribeCloudRecords) {
        unsubscribeCloudRecords();
        unsubscribeCloudRecords = undefined;
      }
      if (unsubscribeJoinedFamilyLists) {
        unsubscribeJoinedFamilyLists();
        unsubscribeJoinedFamilyLists = undefined;
      }
    };

    const runSyncForUser = async (user: User, currentSeq: number) => {
      const isStaleSession = () => disposed || currentSeq !== authSessionSeq;
      let legacyOverlay: Map<string, ParsedCloudSyncRecord> | null = null;

      const applyMergedAndFlush = async (cloudMap: Map<string, ParsedCloudSyncRecord>) => {
        if (isStaleSession()) return;
        latestCloudRecordsRef.current = cloudMap;

        // One-time legacy collection import if this device has not imported yet or unified store is empty
        if (
          legacyOverlay === null &&
          (!syncMetaRef.current.legacyImportedByUid[user.uid] || cloudMap.size === 0)
        ) {
          try {
            legacyOverlay = await fetchLegacyCloudSnapshot(user.uid);
          } catch (err) {
            console.warn('Legacy cloud snapshot check skipped:', err);
            legacyOverlay = new Map();
          }
          if (isStaleSession()) return;
        }

        const effectiveCloud = new Map<string, ParsedCloudSyncRecord>(cloudMap);
        const legacyBackfillCandidates: CloudSyncWriteEnvelope[] = [];
        if (legacyOverlay && legacyOverlay.size > 0) {
          for (const [recId, legRec] of legacyOverlay.entries()) {
            if (!cloudMap.has(recId)) {
              effectiveCloud.set(recId, legRec);
            }
          }
        }

        const { merged, recordsToPush } = mergeCloudAndLocalState(
          {
            profiles: localProfilesRef.current,
            activeProfileId: localActiveProfileIdRef.current,
            defaultMeasurementUnit: localMeasurementUnitRef.current,
            history: localHistoryRef.current,
            pantryMarks: pantryMarksRef.current,
            shoppingList: localShoppingListRef.current,
            restockList: localRestockListRef.current,
            recipeBook: localRecipeBookRef.current,
            meta: syncMetaRef.current,
          },
          effectiveCloud
        );

        // Apply merged state to local React state & syncMeta
        syncMetaRef.current = {
          ...merged.meta,
          legacyImportedByUid: {
            ...merged.meta.legacyImportedByUid,
            [user.uid]: true,
          },
        };
        saveSyncStateMeta(syncMetaRef.current);

        setProfiles(merged.profiles);
        setActiveProfileId(merged.activeProfileId);
        setDefaultMeasurementUnit(merged.defaultMeasurementUnit);
        setHistory(merged.history);
        setPantryMarks(merged.pantryMarks);
        setShoppingList(merged.shoppingList);
        setRestockList(merged.restockList);
        setRecipeBook(merged.recipeBook);

        // Include any surviving legacy records not yet saved in cloudRecords
        const pushIds = new Set(recordsToPush.map((r) => r.recordId));
        if (legacyOverlay && legacyOverlay.size > 0) {
          for (const [recId, legRec] of legacyOverlay.entries()) {
            if (!cloudMap.has(recId) && !pushIds.has(recId) && !merged.meta.tombstones[recId]) {
              legacyBackfillCandidates.push({
                recordId: legRec.recordId,
                kind: legRec.kind,
                clientUpdatedAt: legRec.clientUpdatedAt,
                deleted: legRec.deleted,
                payload: legRec.payloadJson,
              });
            }
          }
        }

        const allPendingPushes = [...recordsToPush, ...legacyBackfillCandidates];
        const filteredPushes: CloudSyncWriteEnvelope[] = [];
        for (const env of allPendingPushes) {
          const token = `${env.clientUpdatedAt}:${env.deleted ? 1 : 0}`;
          if (inFlightPushTokensRef.current.get(env.recordId) === token) {
            continue;
          }
          inFlightPushTokensRef.current.set(env.recordId, token);
          filteredPushes.push(env);
        }

        if (filteredPushes.length > 0) {
          const { succeededIds, failed } = await flushCloudSyncEnvelopes(
            user.uid,
            filteredPushes
          );
          for (const env of filteredPushes) {
            const token = `${env.clientUpdatedAt}:${env.deleted ? 1 : 0}`;
            if (inFlightPushTokensRef.current.get(env.recordId) === token) {
              inFlightPushTokensRef.current.delete(env.recordId);
            }
          }
          if (isStaleSession()) return;
          clearDirtySyncIds(succeededIds);
          if (failed.length > 0) {
            console.error('Failed pushing unified cloud records:', failed[0]?.error);
            setAuthNotice(
              'Signed in, but could not sync recent changes yet — kept safely on this device.'
            );
          } else {
            setAuthNotice((prev) =>
              prev && prev.toLowerCase().includes('could not sync') ? null : prev
            );
          }
        } else if (syncMetaRef.current.dirtyIds.length === 0) {
          setAuthNotice((prev) =>
            prev && prev.toLowerCase().includes('could not sync') ? null : prev
          );
        }
      };

      const nextUnsubCloud = subscribeToCloudSyncRecords(
        user.uid,
        (cloudRecords) => {
          void applyMergedAndFlush(cloudRecords);
        },
        (err) => {
          if (isStaleSession()) return;
          console.error('Unified cloud sync listener error:', err);
          setAuthNotice('Signed in, but could not sync cloud records right now.');
        }
      );

      const nextUnsubFamilyLists = subscribeToJoinedFamilyLists(
        user.uid,
        (cloudFamilyLists) => {
          if (isStaleSession()) return;
          setJoinedFamilyLists(cloudFamilyLists);
        },
        (err) => {
          if (isStaleSession()) return;
          console.error('FamilyLists listener error:', err);
        }
      );

      if (isStaleSession()) {
        nextUnsubCloud();
        nextUnsubFamilyLists();
        return;
      }

      unsubscribeCloudRecords = nextUnsubCloud;
      unsubscribeJoinedFamilyLists = nextUnsubFamilyLists;

      // Auto-detect existing RememberThings household (`families`) for signed-in user
      setHouseholdLoading(true);
      setHouseholdError(null);
      try {
        const detected = await findRememberThingsHouseholdForUser(user.uid);
        if (!isStaleSession()) {
          setHousehold(detected);
        }
      } catch (err) {
        if (!isStaleSession()) {
          console.error('RememberThings household lookup failed:', err);
          setHouseholdError('Could not check your RememberThings household right now.');
        }
      } finally {
        if (!isStaleSession()) {
          setHouseholdLoading(false);
        }
      }
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      const currentSeq = ++authSessionSeq;
      if (disposed) return;

      setAuthUser(user);
      inFlightPushTokensRef.current.clear();
      latestCloudRecordsRef.current = new Map();
      clearCloudListeners();

      if (!user) {
        setJoinedFamilyLists([]);
        setFamilyItems([]);
        setFamilyMembers([]);
        setFamilyInvites([]);
        setHousehold(null);
        setHouseholdLoading(false);
        setHouseholdError(null);
        return;
      }

      await runSyncForUser(user, currentSeq);
    });

    const handleOnlineRetry = () => {
      if (disposed) return;
      if (auth.currentUser && syncMetaRef.current.dirtyIds.length > 0) {
        setSyncRetrySeq((n) => n + 1);
      }
    };
    window.addEventListener('online', handleOnlineRetry);

    return () => {
      disposed = true;
      authSessionSeq += 1;
      window.removeEventListener('online', handleOnlineRetry);
      unsubscribeAuth();
      clearCloudListeners();
    };
  }, [syncRetrySeq, clearDirtySyncIds]);

  const effectiveJoinedFamilyLists = useMemo<JoinedFamilyListRef[]>(() => {
    if (joinedFamilyLists.length > 0) return joinedFamilyLists;
    if (!authUser || !household) return [];
    const myMember = household.members.find((m) => m.uid === authUser.uid || m.memberId === authUser.uid);
    return [
      {
        userId: authUser.uid,
        listId: '__household__',
        ownerUid: household.ownerUid || authUser.uid,
        title: household.name || 'Family Shopping List',
        inviteCode: household.inviteCode || '',
        displayName:
          myMember?.name ||
          authUser.displayName?.split(' ')[0] ||
          activeProfile.name ||
          'Me',
        colorKey: myMember?.colour || myMember?.colorKey || 'forest',
        role: 'owner',
        joinedAt: '',
        updatedAt: household.updatedAt || '',
      },
    ];
  }, [joinedFamilyLists, authUser, household, activeProfile.name]);

  const resolvedActiveFamilyListId = useMemo(() => {
    if (!authUser || effectiveJoinedFamilyLists.length === 0) return null;
    if (activeFamilyListSelection === '__personal__') return null;
    if (
      activeFamilyListSelection &&
      effectiveJoinedFamilyLists.some((l) => l.listId === activeFamilyListSelection)
    ) {
      return activeFamilyListSelection;
    }
    return effectiveJoinedFamilyLists[0].listId;
  }, [authUser, effectiveJoinedFamilyLists, activeFamilyListSelection]);

  const activeFamilyListRef = useMemo(
    () =>
      resolvedActiveFamilyListId
        ? effectiveJoinedFamilyLists.find((l) => l.listId === resolvedActiveFamilyListId) || null
        : null,
    [effectiveJoinedFamilyLists, resolvedActiveFamilyListId]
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
    if (!authUser || !activeFamilyListRef || activeFamilyListRef.listId === '__household__') {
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

  // Subscribe to live RememberThings household document, member profiles & shared familyLists when linked
  const linkedHouseholdId = household?.familyId || null;
  useEffect(() => {
    if (!authUser || !linkedHouseholdId) {
      setHouseholdFamilyItems([]);
      return;
    }

    const unsubscribeHousehold = subscribeToRememberThingsHousehold(
      linkedHouseholdId,
      (updated) => {
        setHousehold(updated);
        setHouseholdError(null);
      },
      (err) => {
        console.error('RememberThings household listener error:', err);
      }
    );

    const unsubscribeHouseholdLists = subscribeToRememberThingsFamilyListItems(
      linkedHouseholdId,
      (items) => {
        setHouseholdFamilyItems(items);
      },
      (err) => {
        console.error('RememberThings familyLists listener error:', err);
      }
    );

    return () => {
      unsubscribeHousehold();
      unsubscribeHouseholdLists();
    };
  }, [authUser, linkedHouseholdId]);

  const effectiveFamilyItems = useMemo(() => {
    if (!activeFamilyListRef) return [];
    if (activeFamilyListRef.listId === '__household__') {
      return householdFamilyItems;
    }
    if (householdFamilyItems.length === 0) return familyItems;
    const seen = new Set(familyItems.map((i) => i.itemId));
    return [
      ...familyItems,
      ...householdFamilyItems.filter((i) => !seen.has(i.itemId)),
    ].sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? 1 : -1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [activeFamilyListRef, familyItems, householdFamilyItems]);

  const handleSignIn = async () => {
    setProfileMenuOpen(false);
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.toLowerCase().includes('popup-closed')
      ) {
        return;
      }
      console.error('Google sign-in error:', err);
      if (code === 'auth/popup-blocked') {
        setAuthNotice('Google sign-in popup was blocked. Please allow popups in your browser and try again.');
      } else if (code === 'auth/network-request-failed') {
        setAuthNotice('Could not reach Google sign-in. Check your internet connection and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthNotice('Google sign-in is not yet authorised for this domain. Try opening the app from its main URL.');
      } else {
        setAuthNotice('Could not complete Google sign-in right now. Please allow popups and try again.');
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

      const nowMs = Date.now();
      const recId = scanRecordId(product.barcode);
      const clientTs = shouldPreserveTimestamp
        ? Math.max(nowMs, parseIsoMs(entry.scannedAt))
        : Math.max(parseIsoMs(entry.scannedAt), nowMs);

      recordSyncMutation({
        recordId: recId,
        kind: 'scan',
        timestampMs: clientTs,
        deleted: false,
      });

      setHistory((prev) => {
        const deduped = prev.filter((item) => item.barcode !== product.barcode);
        return sortHistoryNewestFirst([entry, ...deduped]);
      });

      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'scan',
          clientUpdatedAt: clientTs,
          deleted: false,
          payload: encodeScanPayload(entry),
        },
      ]);
    },
    [authUser, buildHistoryEntry, recordSyncMutation, pushEnvelopesForUser]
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
      const normalizedProduct: ProductData = {
        ...updatedProduct,
        lastModifiedAt: updatedProduct.lastModifiedAt || new Date().toISOString(),
      };
      setNotFoundBarcode(null);
      setLookupError(null);
      setCurrentProduct((prev) =>
        prev?.barcode === normalizedProduct.barcode || !prev ? normalizedProduct : prev
      );
      void cacheSingleProductOffline(normalizedProduct);
      recordScanToHistory(normalizedProduct, { preserveTimestamp: true });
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
    const nowMs = Date.now();
    const sRecId = scanRecordId(barcode);
    const pRecId = pantryRecordId(barcode);
    const hadPantry = Boolean(pantryMarksRef.current[barcode]);

    recordSyncMutation({
      recordId: sRecId,
      kind: 'scan',
      timestampMs: nowMs,
      deleted: true,
    });
    recordSyncMutation({
      recordId: pRecId,
      kind: 'pantry',
      timestampMs: nowMs,
      deleted: true,
    });

    setHistory((prev) => prev.filter((item) => item.barcode !== barcode));
    setPantryMarks((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, barcode)) return prev;
      const next = { ...prev };
      delete next[barcode];
      return next;
    });

    const envelopes: CloudSyncWriteEnvelope[] = [
      {
        recordId: sRecId,
        kind: 'scan',
        clientUpdatedAt: nowMs,
        deleted: true,
        payload: '{}',
      },
    ];
    if (hadPantry || latestCloudRecordsRef.current.has(pRecId)) {
      envelopes.push({
        recordId: pRecId,
        kind: 'pantry',
        clientUpdatedAt: nowMs,
        deleted: true,
        payload: '{}',
      });
    }
    pushEnvelopesForUser(authUser?.uid, envelopes);
  };

  const handleClearAllScans = () => {
    const nowMs = Date.now();
    const envelopes: CloudSyncWriteEnvelope[] = [];
    const seenIds = new Set<string>();

    for (const item of localHistoryRef.current) {
      const sRecId = scanRecordId(item.barcode);
      if (!seenIds.has(sRecId)) {
        seenIds.add(sRecId);
        recordSyncMutation({
          recordId: sRecId,
          kind: 'scan',
          timestampMs: nowMs,
          deleted: true,
        });
        envelopes.push({
          recordId: sRecId,
          kind: 'scan',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        });
      }
      const pRecId = pantryRecordId(item.barcode);
      if (!seenIds.has(pRecId)) {
        seenIds.add(pRecId);
        recordSyncMutation({
          recordId: pRecId,
          kind: 'pantry',
          timestampMs: nowMs,
          deleted: true,
        });
        envelopes.push({
          recordId: pRecId,
          kind: 'pantry',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        });
      }
    }

    for (const barcode of Object.keys(pantryMarksRef.current)) {
      const pRecId = pantryRecordId(barcode);
      if (!seenIds.has(pRecId)) {
        seenIds.add(pRecId);
        recordSyncMutation({
          recordId: pRecId,
          kind: 'pantry',
          timestampMs: nowMs,
          deleted: true,
        });
        envelopes.push({
          recordId: pRecId,
          kind: 'pantry',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        });
      }
    }

    setHistory([]);
    setPantryMarks({});
    setCurrentProduct(null);
    setAlreadyScannedInfo(null);
    setIsResultOpen(false);
    pushEnvelopesForUser(authUser?.uid, envelopes);
  };

  const handleSelectProfile = (id: string) => {
    const nowMs = Date.now();
    setActiveProfileId(id);
    recordSyncMutation({
      recordId: PREFS_RECORD_ID,
      kind: 'prefs',
      timestampMs: nowMs,
      deleted: false,
      isPrefs: true,
    });
    pushEnvelopesForUser(authUser?.uid, [
      {
        recordId: PREFS_RECORD_ID,
        kind: 'prefs',
        clientUpdatedAt: nowMs,
        deleted: false,
        payload: encodePrefsPayload({
          activeProfileId: id,
          defaultMeasurementUnit: localMeasurementUnitRef.current,
        }),
      },
    ]);
  };

  const handleUpdateProfile = (updated: UserProfile) => {
    const nowMs = Date.now();
    const recId = profileRecordId(updated.id);
    setProfiles((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p))
    );
    recordSyncMutation({
      recordId: recId,
      kind: 'profile',
      timestampMs: nowMs,
      deleted: false,
      profileIdForTs: updated.id,
    });
    pushEnvelopesForUser(authUser?.uid, [
      {
        recordId: recId,
        kind: 'profile',
        clientUpdatedAt: nowMs,
        deleted: false,
        payload: encodeProfilePayload(updated),
      },
    ]);
  };

  const handleCreateProfile = (newProfile: UserProfile) => {
    const nowMs = Date.now();
    const pRecId = profileRecordId(newProfile.id);
    setProfiles((prev) => [...prev, newProfile]);
    setActiveProfileId(newProfile.id);
    recordSyncMutation({
      recordId: pRecId,
      kind: 'profile',
      timestampMs: nowMs,
      deleted: false,
      profileIdForTs: newProfile.id,
    });
    recordSyncMutation({
      recordId: PREFS_RECORD_ID,
      kind: 'prefs',
      timestampMs: nowMs,
      deleted: false,
      isPrefs: true,
    });
    pushEnvelopesForUser(authUser?.uid, [
      {
        recordId: pRecId,
        kind: 'profile',
        clientUpdatedAt: nowMs,
        deleted: false,
        payload: encodeProfilePayload(newProfile),
      },
      {
        recordId: PREFS_RECORD_ID,
        kind: 'prefs',
        clientUpdatedAt: nowMs,
        deleted: false,
        payload: encodePrefsPayload({
          activeProfileId: newProfile.id,
          defaultMeasurementUnit: localMeasurementUnitRef.current,
        }),
      },
    ]);
  };

  const handleDeleteProfile = (profileId: string) => {
    const currentProfiles = localProfilesRef.current;
    if (currentProfiles.length <= 1) return;
    const remaining = currentProfiles.filter((p) => p.id !== profileId);
    const nextActiveId =
      localActiveProfileIdRef.current === profileId && remaining[0]
        ? remaining[0].id
        : localActiveProfileIdRef.current;

    const nowMs = Date.now();
    const pRecId = profileRecordId(profileId);

    setProfiles(remaining);
    if (nextActiveId !== localActiveProfileIdRef.current) {
      setActiveProfileId(nextActiveId);
      recordSyncMutation({
        recordId: PREFS_RECORD_ID,
        kind: 'prefs',
        timestampMs: nowMs,
        deleted: false,
        isPrefs: true,
      });
    }
    recordSyncMutation({
      recordId: pRecId,
      kind: 'profile',
      timestampMs: nowMs,
      deleted: true,
      profileIdForTs: profileId,
    });

    const envelopes: CloudSyncWriteEnvelope[] = [
      {
        recordId: pRecId,
        kind: 'profile',
        clientUpdatedAt: nowMs,
        deleted: true,
        payload: '{}',
      },
    ];
    if (nextActiveId !== localActiveProfileIdRef.current) {
      envelopes.push({
        recordId: PREFS_RECORD_ID,
        kind: 'prefs',
        clientUpdatedAt: nowMs,
        deleted: false,
        payload: encodePrefsPayload({
          activeProfileId: nextActiveId,
          defaultMeasurementUnit: localMeasurementUnitRef.current,
        }),
      });
    }
    pushEnvelopesForUser(authUser?.uid, envelopes);
  };

  const handleSavePantryMark = (
    product: ProductData,
    status: 'safe' | 'avoid' | 'details',
    note: string
  ) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanNote = note.trim();
    const newMark: PantryMark = {
      barcode: product.barcode,
      productName: product.name,
      brand: product.brand,
      status,
      note: cleanNote,
      updatedAt: nowIso,
    };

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

    const pRecId = pantryRecordId(product.barcode);
    recordSyncMutation({
      recordId: pRecId,
      kind: 'pantry',
      timestampMs: nowMs,
      deleted: false,
    });

    const envelopes: CloudSyncWriteEnvelope[] = [
      {
        recordId: pRecId,
        kind: 'pantry',
        clientUpdatedAt: nowMs,
        deleted: false,
        payload: encodePantryPayload(newMark),
      },
    ];

    if (!existingHistoryItem) {
      const sRecId = scanRecordId(product.barcode);
      const scanTs = Math.max(parseIsoMs(updatedHistoryEntry.scannedAt), nowMs);
      recordSyncMutation({
        recordId: sRecId,
        kind: 'scan',
        timestampMs: scanTs,
        deleted: false,
      });
      envelopes.push({
        recordId: sRecId,
        kind: 'scan',
        clientUpdatedAt: scanTs,
        deleted: false,
        payload: encodeScanPayload(updatedHistoryEntry),
      });
    }

    setPantryMarks((prev) => ({
      ...prev,
      [product.barcode]: newMark,
    }));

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

    pushEnvelopesForUser(authUser?.uid, envelopes);
  };

  const handleRemovePantryMark = (barcode: string) => {
    const nowMs = Date.now();
    const pRecId = pantryRecordId(barcode);

    recordSyncMutation({
      recordId: pRecId,
      kind: 'pantry',
      timestampMs: nowMs,
      deleted: true,
    });

    setPantryMarks((prev) => {
      const next = { ...prev };
      delete next[barcode];
      return next;
    });

    setHistory((prev) =>
      prev.map((item) =>
        item.barcode === barcode ? { ...item, pantryMark: 'none', note: '' } : item
      )
    );

    pushEnvelopesForUser(authUser?.uid, [
      {
        recordId: pRecId,
        kind: 'pantry',
        clientUpdatedAt: nowMs,
        deleted: true,
        payload: '{}',
      },
    ]);
  };

  const handleToggleShoppingListItem = useCallback(
    (draft: Omit<ShoppingListItem, 'createdAt'>) => {
      const nowMs = Date.now();
      const fullItem = buildInitialShoppingListItem(draft);
      const recId = shoppingRecordId(fullItem.id);
      const clientTs = Math.max(
        parseIsoMs(fullItem.lastCheckedAt),
        parseIsoMs(fullItem.createdAt),
        nowMs
      );

      recordSyncMutation({
        recordId: recId,
        kind: 'shopping',
        timestampMs: clientTs,
        deleted: false,
      });

      setShoppingList((prev) => {
        const filtered = prev.filter((item) => item.id !== fullItem.id);
        return [fullItem, ...filtered];
      });

      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'shopping',
          clientUpdatedAt: clientTs,
          deleted: false,
          payload: encodeShoppingPayload(fullItem),
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const handleRemoveShoppingListItem = useCallback(
    (itemId: string) => {
      const nowMs = Date.now();
      const recId = shoppingRecordId(itemId);
      recordSyncMutation({
        recordId: recId,
        kind: 'shopping',
        timestampMs: nowMs,
        deleted: true,
      });
      setShoppingList((prev) => prev.filter((item) => item.id !== itemId));
      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'shopping',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const handleChangeDefaultMeasurementUnit = useCallback(
    (unit: MeasurementUnitDefault) => {
      const nowMs = Date.now();
      setDefaultMeasurementUnit(unit);
      recordSyncMutation({
        recordId: PREFS_RECORD_ID,
        kind: 'prefs',
        timestampMs: nowMs,
        deleted: false,
        isPrefs: true,
      });
      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: PREFS_RECORD_ID,
          kind: 'prefs',
          clientUpdatedAt: nowMs,
          deleted: false,
          payload: encodePrefsPayload({
            activeProfileId: localActiveProfileIdRef.current,
            defaultMeasurementUnit: unit,
          }),
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const handleSaveRecipeToBook = useCallback(
    (recipe: SavedRecipe) => {
      const nowMs = Date.now();
      const normalized: SavedRecipe = {
        ...recipe,
        category: recipe.category || classifyRecipeCategory(recipe),
        updatedAt: recipe.updatedAt || new Date(nowMs).toISOString(),
      };
      const recId = recipeRecordId(normalized.id);
      const clientTs = Math.max(
        parseIsoMs(normalized.updatedAt),
        parseIsoMs(normalized.savedAt),
        nowMs
      );

      recordSyncMutation({
        recordId: recId,
        kind: 'recipe',
        timestampMs: clientTs,
        deleted: false,
      });

      setRecipeBook((prev) => {
        const filtered = prev.filter((r) => r.id !== normalized.id);
        return [normalized, ...filtered];
      });

      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'recipe',
          clientUpdatedAt: clientTs,
          deleted: false,
          payload: encodeRecipePayload(normalized),
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const migratedCopycatIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const toRename = recipeBook.filter((r) => {
      if (migratedCopycatIdsRef.current.has(r.id)) return false;
      const isCopycat = r.source === 'copycat' || r.category === 'Copycat Recipes';
      if (!isCopycat) return false;
      const nextTitle = formatCopycatTitle(r.title);
      return Boolean(nextTitle) && nextTitle !== r.title;
    });
    if (toRename.length === 0) return;

    const nowIso = new Date().toISOString();
    for (const r of toRename) {
      migratedCopycatIdsRef.current.add(r.id);
      handleSaveRecipeToBook({
        ...r,
        title: formatCopycatTitle(r.title),
        updatedAt: nowIso,
      });
    }
  }, [recipeBook, handleSaveRecipeToBook]);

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
      const nowMs = Date.now();
      const recId = recipeRecordId(recipeId);
      recordSyncMutation({
        recordId: recId,
        kind: 'recipe',
        timestampMs: nowMs,
        deleted: true,
      });
      setRecipeBook((prev) => prev.filter((r) => r.id !== recipeId));
      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'recipe',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const handleUpdateShoppingListSnapshot = useCallback(
    (itemId: string, snapshot: PriceSnapshotSummary) => {
      const target = localShoppingListRef.current.find((item) => item.id === itemId);
      if (!target) return;
      const updatedItem = mergePriceSnapshotIntoItem(target, snapshot);
      setShoppingList((prev) =>
        prev.map((item) => (item.id === itemId ? updatedItem : item))
      );

      const nowMs = Date.now();
      const recId = shoppingRecordId(itemId);
      const clientTs = Math.max(
        parseIsoMs(updatedItem.lastCheckedAt),
        parseIsoMs(updatedItem.createdAt),
        nowMs
      );
      recordSyncMutation({
        recordId: recId,
        kind: 'shopping',
        timestampMs: clientTs,
        deleted: false,
      });
      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'shopping',
          clientUpdatedAt: clientTs,
          deleted: false,
          payload: encodeShoppingPayload(updatedItem),
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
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
      const target = localRestockListRef.current.find((item) => item.id === itemId);
      if (!target) return;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const updatedItem: RestockItem = {
        ...target,
        ...patch,
        updatedAt: patch.priceStatus === 'loading' ? target.updatedAt : nowIso,
      };
      setRestockList((prev) =>
        prev.map((item) => (item.id === itemId ? updatedItem : item))
      );

      if (patch.priceStatus !== 'loading') {
        const recId = restockRecordId(itemId);
        recordSyncMutation({
          recordId: recId,
          kind: 'restock',
          timestampMs: nowMs,
          deleted: false,
        });
        pushEnvelopesForUser(authUser?.uid, [
          {
            recordId: recId,
            kind: 'restock',
            clientUpdatedAt: nowMs,
            deleted: false,
            payload: encodeRestockPayload(updatedItem),
          },
        ]);
      }
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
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

      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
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

      const recId = restockRecordId(targetItem.id);
      recordSyncMutation({
        recordId: recId,
        kind: 'restock',
        timestampMs: nowMs,
        deleted: false,
      });

      setRestockList((prev) => {
        const filtered = prev.filter((item) => item.id !== targetItem.id);
        return [targetItem, ...filtered];
      });

      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'restock',
          clientUpdatedAt: nowMs,
          deleted: false,
          payload: encodeRestockPayload(targetItem),
        },
      ]);

      return targetItem;
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const handleRemoveRestockItem = useCallback(
    (itemId: string) => {
      const nowMs = Date.now();
      const recId = restockRecordId(itemId);
      recordSyncMutation({
        recordId: recId,
        kind: 'restock',
        timestampMs: nowMs,
        deleted: true,
      });
      setRestockList((prev) => prev.filter((item) => item.id !== itemId));
      pushEnvelopesForUser(authUser?.uid, [
        {
          recordId: recId,
          kind: 'restock',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        },
      ]);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

  const handleClearBoughtRestock = useCallback(() => {
    const boughtIds = localRestockListRef.current
      .filter((item) => item.bought)
      .map((item) => item.id);
    if (boughtIds.length === 0) return;

    const nowMs = Date.now();
    const envelopes: CloudSyncWriteEnvelope[] = boughtIds.map((id) => {
      const recId = restockRecordId(id);
      recordSyncMutation({
        recordId: recId,
        kind: 'restock',
        timestampMs: nowMs,
        deleted: true,
      });
      return {
        recordId: recId,
        kind: 'restock',
        clientUpdatedAt: nowMs,
        deleted: true,
        payload: '{}',
      };
    });

    setRestockList((prev) => prev.filter((item) => !item.bought));
    pushEnvelopesForUser(authUser?.uid, envelopes);
  }, [authUser, recordSyncMutation, pushEnvelopesForUser]);

  const handleClearAllRestock = useCallback(() => {
    const allIds = localRestockListRef.current.map((item) => item.id);
    const nowMs = Date.now();
    const envelopes: CloudSyncWriteEnvelope[] = allIds.map((id) => {
      const recId = restockRecordId(id);
      recordSyncMutation({
        recordId: recId,
        kind: 'restock',
        timestampMs: nowMs,
        deleted: true,
      });
      return {
        recordId: recId,
        kind: 'restock',
        clientUpdatedAt: nowMs,
        deleted: true,
        payload: '{}',
      };
    });

    setRestockList([]);
    pushEnvelopesForUser(authUser?.uid, envelopes);
  }, [authUser, recordSyncMutation, pushEnvelopesForUser]);

  const handleRemoveRestockItems = useCallback(
    (itemIds: string[]) => {
      const idSet = new Set(itemIds);
      if (idSet.size === 0) return;

      const nowMs = Date.now();
      const envelopes: CloudSyncWriteEnvelope[] = Array.from(idSet).map((id) => {
        const recId = restockRecordId(id);
        recordSyncMutation({
          recordId: recId,
          kind: 'restock',
          timestampMs: nowMs,
          deleted: true,
        });
        return {
          recordId: recId,
          kind: 'restock',
          clientUpdatedAt: nowMs,
          deleted: true,
          payload: '{}',
        };
      });

      setRestockList((prev) => prev.filter((item) => !idSet.has(item.id)));
      pushEnvelopesForUser(authUser?.uid, envelopes);
    },
    [authUser, recordSyncMutation, pushEnvelopesForUser]
  );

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

  // Update Personal recipe checklist strictly on the local/personal list (never auto-mirror to Family List)
  const handleRecipeChecklistChange = useCallback(
    (updater: React.SetStateAction<RecipeChecklistItem[]>) => {
      const prev = localRecipeChecklistRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      setRecipeChecklist(next);
    },
    []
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
      const targetFamilyId = item.householdFamilyId || (listId === '__household__' ? household?.familyId : undefined);
      if (targetFamilyId && authUser) {
        await upsertRememberThingsFamilyListItemInCloud(targetFamilyId, authUser.uid, item);
        return;
      }
      await upsertFamilyListItemToCloud(listId, item);
    },
    [authUser, household?.familyId]
  );

  const handleDeleteFamilyItem = useCallback(
    async (listId: string, itemId: string) => {
      const matchingHouseholdItem = householdFamilyItemsRef.current.find(
        (item) => item.itemId === itemId
      );
      const targetFamilyId =
        matchingHouseholdItem?.householdFamilyId ||
        (listId === '__household__' ? household?.familyId : undefined);
      if (targetFamilyId) {
        await deleteRememberThingsFamilyListItemFromCloud(targetFamilyId, itemId);
        return;
      }
      await deleteFamilyListItemFromCloud(listId, itemId);
    },
    [household?.familyId]
  );

  const handleImportPersonalToFamily = useCallback(
    async (
      listRef: JoinedFamilyListRef,
      mode: 'copy' | 'move' = 'copy',
      selection?: {
        restockIds?: string[];
        checklistIds?: string[];
        existingItemsOverride?: FamilyListItem[];
      }
    ) => {
      if (!authUser) return 0;

      const restockIdSet = selection?.restockIds ? new Set(selection.restockIds) : null;
      const checklistIdSet = selection?.checklistIds ? new Set(selection.checklistIds) : null;

      const restockToImport = restockIdSet
        ? localRestockListRef.current.filter((r) => restockIdSet.has(r.id))
        : localRestockListRef.current;
      const checklistToImport = checklistIdSet
        ? localRecipeChecklistRef.current.filter((c) => checklistIdSet.has(c.id))
        : localRecipeChecklistRef.current;

      let count = 0;
      if (listRef.listId === '__household__' && household) {
        const existingKeys = new Set(
          (selection?.existingItemsOverride ?? householdFamilyItemsRef.current)
            .map((i) => i.name.trim().toLowerCase().replace(/\s+/g, ' '))
        );
        const uidPrefix = authUser.uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 8);
        const stamp = Date.now().toString(36);
        for (const r of restockToImport) {
          const norm = r.name.trim().toLowerCase().replace(/\s+/g, ' ');
          if (!norm || existingKeys.has(norm)) continue;
          existingKeys.add(norm);
          const itemId = `hh_rst_${uidPrefix}_${stamp}_${count}`;
          await upsertRememberThingsFamilyListItemInCloud(household.familyId, authUser.uid, {
            listId: '__household__',
            itemId,
            ownerUid: household.ownerUid || authUser.uid,
            addedByUid: authUser.uid,
            addedByName: listRef.displayName,
            addedByColor: listRef.colorKey,
            name: r.name,
            amount: r.packSize || '',
            quantityCount: Math.min(99, Math.max(1, Math.round(r.quantityCount || 1))),
            note: r.note || '',
            recipeTitle: r.brand ? `${r.brand} · Shopping List` : 'Shopping List',
            checked: Boolean(r.bought),
            checkedByName: r.bought ? listRef.displayName : '',
            priceQuotes: r.storeQuotes,
            priceCheckedAt: r.priceCheckedAt || '',
            matchedProductTitle: r.matchedProductTitle || '',
            matchedPackSize: r.packSize || '',
            forMemberId: r.forMemberId,
            forMemberName: r.forMemberName,
            assignedMemberId: r.forMemberId,
            assignedMemberName: r.forMemberName,
            memberColour: r.memberColour,
            householdFamilyId: household.familyId,
            createdAt: r.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          count += 1;
        }
        for (const c of checklistToImport) {
          const norm = c.name.trim().toLowerCase().replace(/\s+/g, ' ');
          if (!norm || existingKeys.has(norm)) continue;
          existingKeys.add(norm);
          const itemId = `hh_chk_${uidPrefix}_${stamp}_${count}`;
          await upsertRememberThingsFamilyListItemInCloud(household.familyId, authUser.uid, {
            listId: '__household__',
            itemId,
            ownerUid: household.ownerUid || authUser.uid,
            addedByUid: authUser.uid,
            addedByName: listRef.displayName,
            addedByColor: listRef.colorKey,
            name: c.name,
            amount: c.amount || '',
            quantityCount: Math.min(99, Math.max(1, Math.round(c.quantityCount || 1))),
            note: '',
            recipeTitle: c.recipeTitle || 'Shopping List',
            checked: Boolean(c.checked),
            checkedByName: c.checked ? listRef.displayName : '',
            priceQuotes: c.priceQuotes,
            priceCheckedAt: c.priceCheckedAt || '',
            matchedProductTitle: c.matchedProductTitle || '',
            matchedPackSize: c.matchedPackSize || '',
            forMemberId: c.forMemberId,
            forMemberName: c.forMemberName,
            assignedMemberId: c.forMemberId,
            assignedMemberName: c.forMemberName,
            memberColour: c.memberColour,
            householdFamilyId: household.familyId,
            createdAt: c.addedAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          count += 1;
        }
      } else {
        const existingItems =
          selection?.existingItemsOverride ??
          (activeFamilyListRef?.listId === listRef.listId
            ? familyItemsRef.current
            : await fetchFamilyListItemsFromCloud(
                listRef.listId,
                authUser.uid,
                listRef.role === 'owner'
              ));

        count = await importRecipeChecklistToFamilyList({
          uid: authUser.uid,
          listRef,
          checklist: checklistToImport,
          restockItems: restockToImport,
          existingItems,
        });
      }

      if (mode === 'move') {
        if (selection) {
          if (restockToImport.length > 0) {
            handleRemoveRestockItems(restockToImport.map((r) => r.id));
          }
          if (checklistToImport.length > 0) {
            const movedChecklistIds = new Set(checklistToImport.map((c) => c.id));
            setRecipeChecklist((prev) => prev.filter((c) => !movedChecklistIds.has(c.id)));
          }
        } else {
          handleClearAllRestock();
          setRecipeChecklist([]);
        }
      }
      return count;
    },
    [authUser, household, activeFamilyListRef, handleClearAllRestock, handleRemoveRestockItems]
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
          bought: Boolean(fi.checked),
          forMemberId: fi.assignedMemberId || fi.forMemberId,
          forMemberName: fi.assignedMemberName || fi.forMemberName,
          memberColour: fi.memberColour,
        });
        if (!fi.priceQuotes || fi.priceQuotes.length === 0) {
          fetchAndApplyRestockPriceInBackground(added);
        }
        if (mode === 'move') {
          await handleDeleteFamilyItem(fi.listId || listRef.listId, fi.itemId);
        }
      }
      return items.length;
    },
    [handleAddOrMergeRestockItem, fetchAndApplyRestockPriceInBackground, handleDeleteFamilyItem]
  );

  const handleJoinHouseholdByCode = useCallback(
    async (inviteCode: string, displayName?: string) => {
      if (!authUser) {
        throw new Error('Sign in with Google first to join a family.');
      }
      setHouseholdError(null);
      const fallbackName =
        displayName?.trim() ||
        authUser.displayName?.split(' ')[0] ||
        activeProfile.name ||
        'Family Member';
      const joined = await joinRememberThingsHouseholdByCode({
        uid: authUser.uid,
        displayName: fallbackName,
        inviteCode,
      });
      setHousehold(joined);
      return joined;
    },
    [authUser, activeProfile.name]
  );

  const handleCreateHousehold = useCallback(
    async (familyName: string, ownerName?: string) => {
      if (!authUser) {
        throw new Error('Sign in with Google first to create a family.');
      }
      setHouseholdError(null);
      const fallbackOwner =
        ownerName?.trim() ||
        authUser.displayName?.split(' ')[0] ||
        activeProfile.name ||
        'Parent';
      const created = await createRememberThingsHousehold({
        uid: authUser.uid,
        familyName,
        ownerName: fallbackOwner,
      });
      setHousehold(created);
      return created;
    },
    [authUser, activeProfile.name]
  );

  const handleLeaveHousehold = useCallback(async () => {
    if (!authUser || !household) return;
    await leaveRememberThingsHousehold(authUser.uid, household.familyId);
    setHousehold(null);
  }, [authUser, household]);

  const handleUpdateHouseholdMemberColor = useCallback(
    async (memberId: string, colour: FamilyMemberColorKey) => {
      if (!authUser || !household) return;
      const hex = await updateRememberThingsMemberColorInCloud({
        familyId: household.familyId,
        memberId,
        colour,
      });
      setHousehold((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.map((m) =>
                m.memberId === memberId ? { ...m, colorKey: hex, colour: hex } : m
              ),
            }
          : prev
      );
    },
    [authUser, household]
  );

  const handleCreateHouseholdFoodEvent = useCallback(
    async (params: {
      title: string;
      date: string;
      assignedMemberId?: string;
      assignedMemberName?: string;
      memberColour?: string;
      recipeId?: string;
      recipeTitle?: string;
      notes?: string;
    }) => {
      if (!authUser || !household) {
        throw new Error('Link a RememberThings household first.');
      }
      await createRememberThingsFoodEventInCloud({
        familyId: household.familyId,
        uid: authUser.uid,
        title: params.title,
        date: params.date,
        assignedMemberId: params.assignedMemberId,
        assignedMemberName: params.assignedMemberName,
        memberColour: params.memberColour,
        recipeId: params.recipeId,
        recipeTitle: params.recipeTitle,
        notes: params.notes,
      });
    },
    [authUser, household]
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

  useEffect(() => {
    if (prevTrackedTabRef.current === activeTab) {
      isSteppingBackTabRef.current = false;
      return;
    }
    prevTrackedTabRef.current = activeTab;
    if (isSteppingBackTabRef.current) {
      isSteppingBackTabRef.current = false;
      return;
    }
    setTabHistory((prev) => {
      if (prev[prev.length - 1] === activeTab) return prev;
      const next = [...prev, activeTab];
      const trimmed = next.length > 12 ? next.slice(next.length - 12) : next;
      tabHistoryRef.current = trimmed;
      return trimmed;
    });
  }, [activeTab]);

  const handleStepBackTab = useCallback(() => {
    if (isFirstRunSetup) return;
    const current = tabHistoryRef.current;
    if (current.length <= 1) return;
    const next = current.slice(0, -1);
    const targetTab = next[next.length - 1];
    tabHistoryRef.current = next;
    setTabHistory(next);
    if (targetTab && targetTab !== prevTrackedTabRef.current) {
      isSteppingBackTabRef.current = true;
      setActiveTab(targetTab);
    }
  }, [isFirstRunSetup]);

  useTabBackNavigation(isFirstRunSetup ? 0 : tabHistory.length - 1, handleStepBackTab);
  useBackHandler(profileMenuOpen, () => setProfileMenuOpen(false), 10);
  useBackHandler(
    isResultOpen,
    () => {
      clearModalSession();
      setIsResultOpen(false);
    },
    30
  );
  useBackHandler(
    sharedModalOpen,
    () => {
      setSharedModalOpen(false);
      setSharedModalRecipe(null);
      setSharedModalError(null);
    },
    30
  );
  useBackHandler(familyInviteModalOpen, handleCloseFamilyInviteModal, 30);
  useBackHandler(tourOpen, () => handleCloseTour(), 30);
  useBackHandler(changelogOpen, () => setChangelogOpen(false), 30);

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
      return effectiveFamilyItems.filter((item) => !item.checked).length;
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
  }, [activeFamilyListRef, effectiveFamilyItems, restockList, recipeChecklist, activeRestockCount]);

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
    <div className="min-h-dvh w-full max-w-full bg-[#EFECE6] text-[#1E2421] flex justify-center items-start sm:p-3 lg:p-6 overflow-x-clip">
      <div className="w-full max-w-none sm:max-w-6xl xl:max-w-7xl min-h-dvh sm:min-h-[calc(100dvh-1.5rem)] lg:min-h-[calc(100dvh-3rem)] bg-[#FAF7F2] sm:rounded-[28px] lg:rounded-[36px] sm:shadow-[0_12px_40px_rgba(30,36,33,0.08)] sm:border sm:border-[#E4DFD5] flex flex-col overflow-x-clip relative">
        {/* Sticky Top App Header + Active Cooking Timers Strip */}
        <div className="sticky top-0 z-30 sm:rounded-t-[28px] lg:rounded-t-[36px] overflow-x-clip">
          <header className="bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#EAE4D9] pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-4 sm:py-2 lg:px-6 lg:py-3 flex items-center justify-between gap-2">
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

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setChangelogOpen(true);
                      }}
                      className="mt-1 w-full py-2.5 px-3.5 border-t border-[#F1ECE3] flex items-center justify-between text-[11px] font-medium text-[#646E68] hover:bg-[#FAF7F2] focus-visible:outline-none focus-visible:bg-[#FAF7F2] transition-colors text-left"
                    >
                      <span>Version</span>
                      <span className="font-bold tabular-nums text-[#1E2421]">v{APP_VERSION}</span>
                    </button>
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
                ? 'sm:top-[92px] lg:top-[100px] sm:h-[calc(100dvh-116px)] lg:h-[calc(100dvh-148px)]'
                : 'sm:top-[51px] lg:top-[59px] sm:h-[calc(100dvh-75px)] lg:h-[calc(100dvh-107px)]'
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
          </aside>

          {/* Main Scrollable Content */}
          <main className="flex-1 min-w-0 px-3 sm:px-5 lg:px-6 pt-3 pb-24 sm:pb-6 space-y-3">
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
            <div className="space-y-3">
              <section
                ref={scanSectionRef}
                aria-label="Scan"
                className="bg-white rounded-3xl p-3 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-2.5"
              >
                {/* Unified Top Header: Title + Profile Switcher + Compact Edit */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h1 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display whitespace-nowrap">
                        Scan
                      </h1>
                      {profiles.length > 1 && (
                        <select
                          aria-label="Switch active dietary profile"
                          value={activeProfile.id}
                          onChange={(e) => handleSelectProfile(e.target.value)}
                          className="max-w-[180px] min-h-[32px] font-bold text-[#146C43] bg-[#FAF7F2] border border-[#DDD6C9] rounded-xl px-2 py-0.5 cursor-pointer outline-none text-xs truncate"
                        >
                          {profiles.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTab('profile')}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                      <span>Edit</span>
                    </button>
                  </div>
                  <p className="text-xs text-[#646E68] leading-snug truncate">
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

                {/* Single Unified Search & Barcode Bar */}
                <form onSubmit={handleUnifiedLookupSubmit} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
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
                  className={`pt-3 border-t border-[#F1ECE3] ${
                    isScanSearchActive
                      ? 'flex flex-col sm:grid sm:grid-cols-12 sm:gap-5 sm:items-start gap-3.5'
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
              joinedFamilyLists={effectiveJoinedFamilyLists}
              activeFamilyListId={resolvedActiveFamilyListId}
              onSelectFamilyListId={handleSelectFamilyListId}
              familyItems={effectiveFamilyItems}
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
              pendingSharedText={pendingSharedShopText}
              onConsumePendingSharedText={handleConsumePendingSharedShopText}
              household={household}
              householdMembers={household?.members || []}
              onJoinHousehold={handleJoinHouseholdByCode}
              onCreateHousehold={handleCreateHousehold}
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
              restockList={restockList}
              onUpdateRestockItem={handleUpdateRestockItem}
              onRemoveRestockItem={handleRemoveRestockItem}
              activeFamilyList={activeFamilyListRef}
              familyItems={effectiveFamilyItems}
              householdMembers={household?.members || []}
              householdName={household?.name || null}
              householdId={household?.familyId || null}
              onCreateHouseholdFoodEvent={
                household && authUser ? handleCreateHouseholdFoodEvent : undefined
              }
              onUpsertFamilyItem={handleUpsertFamilyItem}
              onDeleteFamilyItem={handleDeleteFamilyItem}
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
              isSignedIn={Boolean(authUser)}
              authEmail={authUser?.email || null}
              authDisplayName={authUser?.displayName || null}
              onSignIn={handleSignIn}
              household={household}
              householdLoading={householdLoading}
              householdError={householdError}
              onJoinHousehold={handleJoinHouseholdByCode}
              onCreateHousehold={handleCreateHousehold}
              onLeaveHousehold={handleLeaveHousehold}
              onUpdateHouseholdMemberColor={
                household && authUser ? handleUpdateHouseholdMemberColor : undefined
              }
            />
          )}
          </main>
        </div>

        {/* Bottom Navigation Bar (Portrait Mobile Only) */}
        <nav
          aria-label="Primary navigation"
          className="sm:hidden sticky bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#EAE4D9] pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] pl-[max(0.375rem,env(safe-area-inset-left))] pr-[max(0.375rem,env(safe-area-inset-right))] flex items-end justify-around gap-1"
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
        <ChangelogModal
          isOpen={changelogOpen}
          onClose={() => setChangelogOpen(false)}
        />
      </div>
      <ActionToastHost />
      <OfflineIndicator />
    </div>
  );
}
