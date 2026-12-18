import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChefHat,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Cloud,
  Copy,
  Edit3,
  ExternalLink,
  GraduationCap,
  Heart,
  History,
  Image,
  KeyRound,
  Link2,
  ListChecks,
  Loader2,
  LogOut,
  MessageSquarePlus,
  MessageSquareText,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  ScanLine,
  Search,
  Share2,
  ShoppingBasket,
  Store,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { showActionToast } from '../lib/actionToast';
import { fetchIngredientPricesCached } from '../lib/clientPriceCache';
import {
  filterQuotesBySupermarkets,
  formatPriceGBP,
  getCheapestFallbackQuote,
  getEffectiveQuotePrice,
  sortRestockQuotes,
} from '../lib/restockPrices';
import {
  buildShoppingListItemId,
  getFamilyMemberColorStyle,
  MAIN_UK_SUPERMARKETS,
} from '../lib/storage';
import { useBackHandler } from '../lib/useBackNavigation';
import { FamilyColorPicker } from './FamilyColorPicker';
import {
  FamilyListTransferModal,
  type PersonalTransferSelection,
  type TransferDirection,
} from './FamilyListTransferModal';
import { InShopScreen, type InShopItemEntry } from './InShopScreen';
import type {
  FamilyInvite,
  FamilyListItem,
  FamilyMember,
  FamilyMemberColorKey,
  HouseholdMemberProfile,
  JoinedFamilyListRef,
  RecipeChecklistItem,
  RecipeItemStorePrice,
  RememberThingsHousehold,
  RestockItem,
  ScanVerdict,
} from '../types/allergen';
import { getSafetyBadgeMeta } from './BuyAgainScannerModal';

export interface ShoppingListPanelProps {
  checklist: RecipeChecklistItem[];
  onChangeChecklist: React.Dispatch<React.SetStateAction<RecipeChecklistItem[]>>;
  restockList: RestockItem[];
  onUpdateRestockItem: (itemId: string, patch: Partial<RestockItem>) => void;
  onRestoreRestockItem?: (draft: Partial<RestockItem> & { name: string }) => RestockItem;
  onRemoveRestockItem: (itemId: string) => void;
  onClearBoughtRestock: () => void;
  onClearAllRestock: () => void;
  onFetchRestockItemPrices: (item: RestockItem) => Promise<void>;
  onRefreshRestockBatch: (items: RestockItem[]) => Promise<void>;
  isRefreshingRestock: boolean;
  safetyByBarcode: Map<string, { verdict: ScanVerdict; triggerNames: string[] }>;
  onOpenComparisonDetail: (detail: {
    itemId: string;
    title: string;
    brand: string;
    packSize: string;
    barcode: string;
    stores: string;
    imageUrl: string | null;
    source: string;
    directProductUrl?: string;
    fromTab: 'shopping_list' | 'watch' | 'search';
  }) => void;
  selectedSupermarkets: string[];
  onSearchItemPrice?: (itemName: string) => void;
  // Family Shared Shopping Lists props
  isSignedIn: boolean;
  currentUid: string | null;
  defaultDisplayName: string;
  onSignIn: () => void;
  joinedFamilyLists: JoinedFamilyListRef[];
  activeFamilyListId: string | null;
  onSelectFamilyListId: (listId: string | null) => void;
  familyItems: FamilyListItem[];
  familyMembers: FamilyMember[];
  familyInvites: FamilyInvite[];
  onCreateFamilyList: (params: {
    title: string;
    displayName: string;
    colorKey: FamilyMemberColorKey;
    importPersonal: boolean;
  }) => Promise<void>;
  onUpdateFamilyListTitle: (listId: string, title: string) => Promise<void>;
  onCreateFamilyInvite: (params: {
    listId: string;
    listTitle: string;
    suggestedName?: string;
    suggestedColor?: FamilyMemberColorKey;
  }) => Promise<FamilyInvite | null>;
  onDeleteFamilyInvite: (listId: string, inviteCode: string) => Promise<void>;
  onUpdateMyFamilyProfile: (params: {
    listId: string;
    displayName: string;
    colorKey: FamilyMemberColorKey;
  }) => Promise<void>;
  onRemoveFamilyMember: (listId: string, memberUid: string) => Promise<void>;
  onLeaveFamilyList: (listId: string) => Promise<void>;
  onDeleteFamilyList: (listId: string) => Promise<void>;
  onUpsertFamilyItem: (listId: string, item: FamilyListItem) => Promise<void>;
  onDeleteFamilyItem: (listId: string, itemId: string) => Promise<void>;
  onImportPersonalToFamily: (
    listRef: JoinedFamilyListRef,
    mode?: 'copy' | 'move',
    selection?: PersonalTransferSelection
  ) => Promise<number>;
  onExportFamilyToPersonal: (
    listRef: JoinedFamilyListRef,
    items: FamilyListItem[],
    mode: 'copy' | 'move'
  ) => Promise<number>;
  onOpenQuickList?: () => void;
  onOpenMessageImport?: (mode?: 'text' | 'screenshot') => void;
  recentlyAddedIds?: Set<string>;
  household?: RememberThingsHousehold | null;
  householdMembers?: HouseholdMemberProfile[];
  onJoinHousehold?: (inviteCode: string, displayName?: string) => Promise<RememberThingsHousehold>;
  onCreateHousehold?: (familyName: string, ownerName?: string) => Promise<RememberThingsHousehold>;
}

interface ShoppingSourceMeta {
  isRecipe: boolean;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  toneClass: string;
}

function classifyShoppingSource(
  rawSource: string | undefined,
  entryKind?: 'family' | 'restock' | 'checklist'
): ShoppingSourceMeta | null {
  const label = (rawSource || '').trim();
  if (!label) return null;

  if (entryKind === 'checklist') {
    return {
      isRecipe: true,
      label,
      Icon: ChefHat,
      toneClass: 'text-[#146C43]',
    };
  }

  const lower = label.toLowerCase();

  if (lower === 'quick list') {
    return {
      isRecipe: false,
      label,
      Icon: ListChecks,
      toneClass: 'text-[#55605A]',
    };
  }
  if (lower === 'shared message' || lower === 'whatsapp message' || lower === 'pasted list') {
    return {
      isRecipe: false,
      label,
      Icon: MessageSquareText,
      toneClass: 'text-[#55605A]',
    };
  }
  if (
    lower === 'chat screenshot' ||
    lower === 'whatsapp screenshot' ||
    lower === 'screenshot'
  ) {
    return {
      isRecipe: false,
      label,
      Icon: Image,
      toneClass: 'text-[#55605A]',
    };
  }
  if (lower === 'barcode scan' || /·\s*barcode scan$/i.test(lower)) {
    return {
      isRecipe: false,
      label,
      Icon: ScanLine,
      toneClass: 'text-[#55605A]',
    };
  }
  if (
    lower === 'frequently bought' ||
    lower === 'quick pick' ||
    /·\s*quick pick$/i.test(lower)
  ) {
    return {
      isRecipe: false,
      label,
      Icon: Repeat,
      toneClass: 'text-[#55605A]',
    };
  }
  if (
    lower === 'price watch' ||
    lower === 'custom price watch' ||
    /·\s*price watch$/i.test(lower)
  ) {
    return {
      isRecipe: false,
      label,
      Icon: Heart,
      toneClass: 'text-[#9E3E14]',
    };
  }
  if (lower === 'history' || lower === 'scan history' || /·\s*history$/i.test(lower)) {
    return {
      isRecipe: false,
      label,
      Icon: History,
      toneClass: 'text-[#55605A]',
    };
  }
  if (
    lower === 'shopping list' ||
    lower === 'shop' ||
    lower === 'open food facts' ||
    lower === 'supermarket search' ||
    lower === 'product search' ||
    lower === 'uk supermarket' ||
    lower === 'uk supermarkets' ||
    lower === 'saved offline' ||
    lower === 'offline cache' ||
    lower === 'local cache' ||
    /·\s*(shop|open food facts|supermarkets?|supermarket search|product search|search|saved offline|offline cache|local cache|tesco|sainsbury'?s?|asda|morrisons|aldi|lidl|waitrose|ocado|co-?op|iceland|m&s)$/i.test(
      lower
    )
  ) {
    return {
      isRecipe: false,
      label,
      Icon: ShoppingBasket,
      toneClass: 'text-[#55605A]',
    };
  }

  return {
    isRecipe: true,
    label,
    Icon: ChefHat,
    toneClass: 'text-[#146C43]',
  };
}

interface UnifiedShoppingEntry {
  kind: 'family' | 'restock' | 'checklist';
  id: string;
  name: string;
  brand?: string;
  packSize?: string;
  barcode?: string;
  imageUrl?: string | null;
  directProductUrl?: string;
  quantityCount: number;
  amount: string;
  note: string;
  recipeTitle: string;
  dietaryMode?: 'standard' | 'vegetarian' | 'vegan';
  checked: boolean;
  checkedByName: string;
  addedByUid?: string;
  addedByName?: string;
  addedByColor?: FamilyMemberColorKey;
  forMemberId?: string;
  forMemberName?: string;
  assignedMemberId?: string;
  assignedMemberName?: string;
  memberColour?: FamilyMemberColorKey;
  sourceApp?: string;
  lessonTitle?: string;
  householdFamilyId?: string;
  priceQuotes?: RecipeItemStorePrice[];
  bestStoreName?: string;
  bestPrice?: number | null;
  loyaltyScheme?: string;
  loyaltyPrice?: number | null;
  priceCheckedAt?: string;
  priceStatus?: 'idle' | 'loading' | 'loaded' | 'unavailable';
  matchedProductTitle?: string;
  matchedPackSize?: string;
  sortTimestamp: string;
  rawPersonal?: RecipeChecklistItem;
  rawRestock?: RestockItem;
  rawFamily?: FamilyListItem;
}

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildInviteUrl(listId: string, inviteCode: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('familyList', listId);
  url.searchParams.set('invite', inviteCode);
  return url.toString();
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '';
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return 'Just checked';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

export const ShoppingListPanel: React.FC<ShoppingListPanelProps> = ({
  checklist,
  onChangeChecklist,
  restockList,
  onUpdateRestockItem,
  onRestoreRestockItem,
  onRemoveRestockItem,
  onClearBoughtRestock,
  onClearAllRestock,
  onFetchRestockItemPrices,
  onRefreshRestockBatch,
  isRefreshingRestock,
  safetyByBarcode,
  onOpenComparisonDetail,
  selectedSupermarkets,
  onSearchItemPrice,
  isSignedIn,
  currentUid,
  defaultDisplayName,
  onSignIn,
  joinedFamilyLists,
  activeFamilyListId,
  onSelectFamilyListId,
  familyItems,
  familyMembers,
  familyInvites,
  onCreateFamilyList,
  onUpdateFamilyListTitle,
  onCreateFamilyInvite,
  onDeleteFamilyInvite,
  onUpdateMyFamilyProfile,
  onRemoveFamilyMember,
  onLeaveFamilyList,
  onDeleteFamilyList,
  onUpsertFamilyItem,
  onDeleteFamilyItem,
  onImportPersonalToFamily,
  onExportFamilyToPersonal,
  onOpenQuickList,
  onOpenMessageImport,
  recentlyAddedIds,
  household = null,
  householdMembers = [],
  onJoinHousehold,
  onCreateHousehold,
}) => {
  const [expandedPriceItemIds, setExpandedPriceItemIds] = useState<Set<string>>(new Set());
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [loadingPriceIds, setLoadingPriceIds] = useState<Set<string>>(new Set());
  const [contributorFilter, setContributorFilter] = useState<string>('all');
  const [memberTagFilter, setMemberTagFilter] = useState<string>('all');
  const [groupByMember, setGroupByMember] = useState(false);
  const [recipeFilter, setRecipeFilter] = useState<'all' | 'recipes' | string>('all');

  // Family setup & management UI state
  const [showFamilySetup, setShowFamilySetup] = useState(false);
  const [showJoinHouseholdModal, setShowJoinHouseholdModal] = useState(false);
  const [joinHouseholdMode, setJoinHouseholdMode] = useState<'join' | 'create'>('join');
  const [joinHouseholdCode, setJoinHouseholdCode] = useState('');
  const [joinHouseholdName, setJoinHouseholdName] = useState(defaultDisplayName || '');
  const [createHouseholdFamilyName, setCreateHouseholdFamilyName] = useState('');
  const [householdModalBusy, setHouseholdModalBusy] = useState(false);
  const [householdModalError, setHouseholdModalError] = useState<string | null>(null);
  const [setupListTitle, setSetupListTitle] = useState('Family Shopping List');
  const [setupDisplayName, setSetupDisplayName] = useState(defaultDisplayName || 'Me');
  const [setupColor, setSetupColor] = useState<FamilyMemberColorKey>('forest');
  const [setupImportPersonal, setSetupImportPersonal] = useState(true);
  const [isCreatingFamilyList, setIsCreatingFamilyList] = useState(false);

  const [showManageFamily, setShowManageFamily] = useState(false);
  const [inviteSuggestedName, setInviteSuggestedName] = useState('');
  const [inviteSuggestedColor, setInviteSuggestedColor] =
    useState<FamilyMemberColorKey>('terracotta');
  const [isCreatingInvite, setIsCreatingInvite] = useState(false);
  const [copiedInviteCode, setCopiedInviteCode] = useState<string | null>(null);

  const [editingTitleDraft, setEditingTitleDraft] = useState('');
  const [editingMyNameDraft, setEditingMyNameDraft] = useState('');
  const [editingMyColorDraft, setEditingMyColorDraft] = useState<FamilyMemberColorKey>('forest');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [familyActionMessage, setFamilyActionMessage] = useState<string | null>(null);
  const [confirmLeaveList, setConfirmLeaveList] = useState(false);
  const [confirmDeleteList, setConfirmDeleteList] = useState(false);
  const [isDeletingList, setIsDeletingList] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);

  const [isInShopOpen, setIsInShopOpen] = useState(false);
  const [transferModal, setTransferModal] = useState<{
    isOpen: boolean;
    direction: TransferDirection;
    targetFamilyListId: string | null;
  }>({
    isOpen: false,
    direction: 'personal_to_family',
    targetFamilyListId: null,
  });
  const [quickTransferEntryId, setQuickTransferEntryId] = useState<string | null>(null);
  const [quickTransferTargetId, setQuickTransferTargetId] = useState<string>('');
  const [isQuickTransferring, setIsQuickTransferring] = useState(false);

  const isMountedRef = useRef(true);
  const fetchingPriceIdsRef = useRef<Set<string>>(new Set());
  const priceFetchControllersRef = useRef<Set<AbortController>>(new Set());

  const activeFamilyList = useMemo(
    () =>
      activeFamilyListId
        ? joinedFamilyLists.find((l) => l.listId === activeFamilyListId) || null
        : null,
    [joinedFamilyLists, activeFamilyListId]
  );

  const isFamilyMode = Boolean(activeFamilyList && isSignedIn && currentUid);
  const isVirtualHouseholdList = Boolean(
    isFamilyMode && activeFamilyList?.listId === '__household__'
  );
  const isCentralOwner = Boolean(
    activeFamilyList && !isVirtualHouseholdList && activeFamilyList.role === 'owner'
  );

  useBackHandler(showFamilySetup && isSignedIn, () => setShowFamilySetup(false), 30);
  useBackHandler(showJoinHouseholdModal && isSignedIn, () => setShowJoinHouseholdModal(false), 30);
  useBackHandler(
    showManageFamily && isFamilyMode && Boolean(activeFamilyList) && !isVirtualHouseholdList,
    () => setShowManageFamily(false),
    30
  );

  useEffect(() => {
    setContributorFilter('all');
    setMemberTagFilter('all');
    setRecipeFilter('all');
    setConfirmLeaveList(false);
    setConfirmDeleteList(false);
    setConfirmClearAll(false);
    setQuickTransferEntryId(null);
    setFamilyActionMessage(null);
    if (activeFamilyList) {
      setEditingTitleDraft(activeFamilyList.title);
      setEditingMyNameDraft(activeFamilyList.displayName);
      setEditingMyColorDraft(activeFamilyList.colorKey);
    }
  }, [activeFamilyList]);

  useEffect(() => {
    if (!setupDisplayName && defaultDisplayName) {
      setSetupDisplayName(defaultDisplayName);
    }
    if (!joinHouseholdName && defaultDisplayName) {
      setJoinHouseholdName(defaultDisplayName);
    }
  }, [defaultDisplayName, setupDisplayName, joinHouseholdName]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      for (const controller of priceFetchControllersRef.current) {
        controller.abort();
      }
      priceFetchControllersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!showFamilySetup && !showManageFamily && !showJoinHouseholdModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowFamilySetup(false);
        setShowManageFamily(false);
        setShowJoinHouseholdModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showFamilySetup, showManageFamily, showJoinHouseholdModal]);

  // Combined personal count (deduplicating active restock items vs checklist items)
  const personalTotalCount = useMemo(() => {
    const restockKeys = new Set(restockList.map((r) => normalizeKey(r.name)));
    const uniqueChecklist = checklist.filter((c) => !restockKeys.has(normalizeKey(c.name)));
    return restockList.length + uniqueChecklist.length;
  }, [restockList, checklist]);

  const familyMembersByUid = useMemo(() => {
    const map = new Map<string, FamilyMember>();
    for (const member of familyMembers) {
      map.set(member.userId, member);
    }
    return map;
  }, [familyMembers]);

  const householdMembersById = useMemo(() => {
    const map = new Map<string, HouseholdMemberProfile>();
    for (const member of householdMembers) {
      map.set(member.memberId, member);
    }
    return map;
  }, [householdMembers]);

  const householdMembersByName = useMemo(() => {
    const map = new Map<string, HouseholdMemberProfile>();
    for (const member of householdMembers) {
      const clean = member.name.trim().toLowerCase();
      if (clean && !map.has(clean)) {
        map.set(clean, member);
      }
    }
    return map;
  }, [householdMembers]);

  const resolveAssignedHouseholdMember = useMemo(
    () => (assignedId?: string, assignedName?: string): HouseholdMemberProfile | undefined => {
      if (assignedId) {
        const byId = householdMembersById.get(assignedId);
        if (byId) return byId;
      }
      if (assignedName) {
        const byName = householdMembersByName.get(assignedName.trim().toLowerCase());
        if (byName) return byName;
      }
      return undefined;
    },
    [householdMembersById, householdMembersByName]
  );

  const unifiedItems: UnifiedShoppingEntry[] = useMemo(() => {
    if (isFamilyMode) {
      return familyItems.map((fi) => {
        const liveMember = fi.addedByUid ? familyMembersByUid.get(fi.addedByUid) : undefined;
        const rawAssignedId = fi.assignedMemberId || fi.forMemberId;
        const rawAssignedName = fi.assignedMemberName || fi.forMemberName;
        const assignedProfile = resolveAssignedHouseholdMember(rawAssignedId, rawAssignedName);
        const resolvedAssignedId = assignedProfile?.memberId || rawAssignedId;
        const resolvedAssignedName = assignedProfile?.name || rawAssignedName;
        const resolvedMemberColour =
          assignedProfile?.colour || assignedProfile?.colorKey || fi.memberColour;
        const resolvedLessonTitle = fi.lessonTitle?.trim() || undefined;
        const resolvedRecipeTitle = fi.recipeTitle || resolvedLessonTitle || '';
        return {
          kind: 'family',
          id: fi.itemId,
          name: fi.name,
          quantityCount: Math.min(99, Math.max(1, fi.quantityCount || 1)),
          amount: fi.amount,
          note: fi.note,
          recipeTitle: resolvedRecipeTitle,
          checked: fi.checked,
          checkedByName: fi.checkedByName,
          addedByUid: fi.addedByUid,
          addedByName: liveMember?.displayName || fi.addedByName,
          addedByColor: liveMember?.colorKey || fi.addedByColor,
          forMemberId: resolvedAssignedId,
          forMemberName: resolvedAssignedName,
          assignedMemberId: resolvedAssignedId,
          assignedMemberName: resolvedAssignedName,
          memberColour: resolvedMemberColour,
          sourceApp: fi.sourceApp,
          lessonTitle: resolvedLessonTitle,
          householdFamilyId: fi.householdFamilyId,
          priceQuotes: fi.priceQuotes,
          priceCheckedAt: fi.priceCheckedAt,
          priceStatus: loadingPriceIds.has(fi.itemId) ? 'loading' : fi.priceStatus,
          matchedProductTitle: fi.matchedProductTitle,
          matchedPackSize: fi.matchedPackSize,
          sortTimestamp: fi.updatedAt || fi.createdAt || '',
          rawFamily: fi,
        };
      });
    }

    const restockEntries: UnifiedShoppingEntry[] = restockList.map((r) => {
      const resolvedAssignedId = r.forMemberId;
      const assignedProfile = resolvedAssignedId
        ? householdMembersById.get(resolvedAssignedId)
        : undefined;
      const resolvedAssignedName = assignedProfile?.name || r.forMemberName;
      const resolvedMemberColour =
        assignedProfile?.colour || assignedProfile?.colorKey || r.memberColour;
      return {
        kind: 'restock',
        id: r.id,
        name: r.name,
        brand: r.brand,
        packSize: r.packSize,
        barcode: r.barcode,
        imageUrl: r.imageUrl,
        directProductUrl: r.directProductUrl,
        quantityCount: Math.max(1, r.quantityCount || 1),
        amount: '',
        note: r.note || '',
        recipeTitle: '',
        checked: Boolean(r.bought),
        checkedByName: '',
        forMemberId: resolvedAssignedId,
        forMemberName: resolvedAssignedName,
        assignedMemberId: resolvedAssignedId,
        assignedMemberName: resolvedAssignedName,
        memberColour: resolvedMemberColour,
        priceQuotes: Array.isArray(r.storeQuotes) ? sortRestockQuotes(r.storeQuotes) : undefined,
        bestStoreName: r.bestStoreName,
        bestPrice: r.bestPrice,
        loyaltyScheme: r.loyaltyScheme,
        loyaltyPrice: r.loyaltyPrice,
        priceCheckedAt: r.priceCheckedAt,
        priceStatus: r.priceStatus,
        matchedProductTitle: r.matchedProductTitle,
        matchedPackSize: r.packSize,
        sortTimestamp: r.bought ? r.updatedAt || r.createdAt : r.createdAt || r.updatedAt,
        rawRestock: r,
      };
    });

    const restockActiveKeys = new Set(
      restockList.filter((r) => !r.bought).map((r) => normalizeKey(r.name))
    );
    const restockBoughtKeys = new Set(
      restockList.filter((r) => r.bought).map((r) => normalizeKey(r.name))
    );

    const checklistEntries: UnifiedShoppingEntry[] = checklist
      .filter((ci) => {
        const key = normalizeKey(ci.name);
        if (!ci.checked && restockActiveKeys.has(key)) return false;
        if (ci.checked && restockBoughtKeys.has(key)) return false;
        return true;
      })
      .map((ci) => {
        const resolvedAssignedId = ci.forMemberId;
        const assignedProfile = resolvedAssignedId
          ? householdMembersById.get(resolvedAssignedId)
          : undefined;
        const resolvedAssignedName = assignedProfile?.name || ci.forMemberName;
        const resolvedMemberColour =
          assignedProfile?.colour || assignedProfile?.colorKey || ci.memberColour;
        return {
          kind: 'checklist',
          id: ci.id,
          name: ci.name,
          quantityCount: Math.min(99, Math.max(1, ci.quantityCount || 1)),
          amount: ci.amount,
          note: '',
          recipeTitle: ci.recipeTitle,
          dietaryMode: ci.dietaryMode,
          checked: ci.checked,
          checkedByName: '',
          forMemberId: resolvedAssignedId,
          forMemberName: resolvedAssignedName,
          assignedMemberId: resolvedAssignedId,
          assignedMemberName: resolvedAssignedName,
          memberColour: resolvedMemberColour,
          priceQuotes: ci.priceQuotes,
          priceCheckedAt: ci.priceCheckedAt,
          priceStatus: loadingPriceIds.has(ci.id) ? 'loading' : ci.priceStatus,
          matchedProductTitle: ci.matchedProductTitle,
          matchedPackSize: ci.matchedPackSize,
          sortTimestamp: ci.addedAt || '',
          rawPersonal: ci,
        };
      });

    return [...restockEntries, ...checklistEntries].sort((a, b) =>
      b.sortTimestamp.localeCompare(a.sortTimestamp)
    );
  }, [
    isFamilyMode,
    familyItems,
    familyMembersByUid,
    resolveAssignedHouseholdMember,
    householdMembersById,
    restockList,
    checklist,
    loadingPriceIds,
  ]);

  const unifiedItemsRef = useRef(unifiedItems);
  unifiedItemsRef.current = unifiedItems;

  const activeFamilyListRef = useRef(activeFamilyList);
  activeFamilyListRef.current = activeFamilyList;

  // Contributor breakdown for owner's Central Family List
  const contributorTabs = useMemo(() => {
    if (!isFamilyMode || !isCentralOwner) return [];
    const counts = new Map<
      string,
      { uid: string; name: string; colorKey: FamilyMemberColorKey; count: number }
    >();
    for (const member of familyMembers) {
      counts.set(member.userId, {
        uid: member.userId,
        name: member.userId === currentUid ? 'Me' : member.displayName,
        colorKey: member.colorKey,
        count: 0,
      });
    }
    for (const item of unifiedItems) {
      if (!item.addedByUid) continue;
      const existing = counts.get(item.addedByUid);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(item.addedByUid, {
          uid: item.addedByUid,
          name: item.addedByUid === currentUid ? 'Me' : item.addedByName || 'Family',
          colorKey: item.addedByColor || 'terracotta',
          count: 1,
        });
      }
    }
    return Array.from(counts.values());
  }, [isFamilyMode, isCentralOwner, familyMembers, unifiedItems, currentUid]);

  const sourceFilterOptions = useMemo(() => {
    const map = new Map<string, { title: string; count: number; isRecipe: boolean }>();
    for (const item of unifiedItems) {
      const meta = classifyShoppingSource(item.recipeTitle, item.kind);
      if (!meta) continue;
      const existing = map.get(meta.label);
      if (existing) {
        existing.count += 1;
        if (meta.isRecipe) existing.isRecipe = true;
      } else {
        map.set(meta.label, { title: meta.label, count: 1, isRecipe: meta.isRecipe });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.title.localeCompare(b.title)
    );
  }, [unifiedItems]);

  const recipeSourceOptions = useMemo(
    () => sourceFilterOptions.filter((o) => o.isRecipe),
    [sourceFilterOptions]
  );

  const listSourceOptions = useMemo(
    () => sourceFilterOptions.filter((o) => !o.isRecipe),
    [sourceFilterOptions]
  );

  const totalRecipeItemCount = useMemo(
    () =>
      unifiedItems.filter((item) => Boolean(classifyShoppingSource(item.recipeTitle, item.kind)?.isRecipe))
        .length,
    [unifiedItems]
  );

  useEffect(() => {
    if (recipeFilter === 'recipes' && totalRecipeItemCount === 0) {
      setRecipeFilter('all');
      return;
    }
    if (
      recipeFilter !== 'all' &&
      recipeFilter !== 'recipes' &&
      !sourceFilterOptions.some((o) => o.title === recipeFilter)
    ) {
      setRecipeFilter('all');
    }
  }, [recipeFilter, sourceFilterOptions, totalRecipeItemCount]);

  const taggedMemberTabs = useMemo(() => {
    const counts = new Map<
      string,
      { memberId: string; name: string; colorKey?: FamilyMemberColorKey; count: number }
    >();
    for (const item of unifiedItems) {
      const assignedId = item.assignedMemberId || item.forMemberId;
      const assignedName = item.assignedMemberName || item.forMemberName;
      if (!assignedId && !assignedName) continue;
      const profile = resolveAssignedHouseholdMember(assignedId, assignedName);
      const tabKey = profile?.memberId || assignedId || `name:${assignedName!.toLowerCase()}`;
      const existing = counts.get(tabKey);
      if (existing) {
        existing.count += 1;
        if (!existing.colorKey && (profile?.colour || profile?.colorKey || item.memberColour)) {
          existing.colorKey = profile?.colour || profile?.colorKey || item.memberColour;
        }
      } else {
        counts.set(tabKey, {
          memberId: tabKey,
          name: profile?.name || assignedName || 'Member',
          colorKey: profile?.colour || profile?.colorKey || item.memberColour,
          count: 1,
        });
      }
    }
    return Array.from(counts.values());
  }, [unifiedItems, resolveAssignedHouseholdMember]);

  useEffect(() => {
    if (
      memberTagFilter !== 'all' &&
      !taggedMemberTabs.some((t) => t.memberId === memberTagFilter)
    ) {
      setMemberTagFilter('all');
    }
  }, [memberTagFilter, taggedMemberTabs]);

  const filteredItems = useMemo(() => {
    let list = unifiedItems;
    if (isFamilyMode && isCentralOwner && contributorFilter !== 'all') {
      list = list.filter((item) => item.addedByUid === contributorFilter);
    }
    if (memberTagFilter !== 'all') {
      list = list.filter((item) => {
        const assignedId = item.assignedMemberId || item.forMemberId;
        const assignedName = item.assignedMemberName || item.forMemberName;
        const profile = resolveAssignedHouseholdMember(assignedId, assignedName);
        const itemKey =
          profile?.memberId || assignedId || (assignedName ? `name:${assignedName.toLowerCase()}` : '');
        return itemKey === memberTagFilter;
      });
    }
    if (recipeFilter === 'recipes') {
      list = list.filter((item) =>
        Boolean(classifyShoppingSource(item.recipeTitle, item.kind)?.isRecipe)
      );
    } else if (recipeFilter !== 'all') {
      list = list.filter((item) => (item.recipeTitle?.trim() || '') === recipeFilter);
    }
    return list;
  }, [
    unifiedItems,
    isFamilyMode,
    isCentralOwner,
    contributorFilter,
    memberTagFilter,
    recipeFilter,
    resolveAssignedHouseholdMember,
  ]);

  const uncheckedItems = useMemo(
    () => filteredItems.filter((item) => !item.checked),
    [filteredItems]
  );
  const checkedItems = useMemo(
    () => filteredItems.filter((item) => item.checked),
    [filteredItems]
  );

  const groupedUncheckedSections = useMemo(() => {
    if (!groupByMember) return [];
    const profileOrder = new Map(householdMembers.map((m, idx) => [m.memberId, idx]));
    const buckets = new Map<
      string,
      {
        key: string;
        name: string;
        colorKey?: FamilyMemberColorKey;
        order: number;
        items: UnifiedShoppingEntry[];
      }
    >();
    const untagged: UnifiedShoppingEntry[] = [];

    for (const item of uncheckedItems) {
      const assignedId = item.assignedMemberId || item.forMemberId;
      const assignedName = item.assignedMemberName || item.forMemberName;
      if (!assignedId && !assignedName) {
        untagged.push(item);
        continue;
      }
      const profile = resolveAssignedHouseholdMember(assignedId, assignedName);
      const key = profile?.memberId || assignedId || `name:${assignedName!.toLowerCase()}`;
      const existing = buckets.get(key);
      const resolvedColour = profile?.colour || profile?.colorKey || item.memberColour;
      if (existing) {
        existing.items.push(item);
        if (!existing.colorKey && resolvedColour) {
          existing.colorKey = resolvedColour;
        }
      } else {
        buckets.set(key, {
          key,
          name: profile?.name || assignedName || 'Member',
          colorKey: resolvedColour,
          order:
            profile && profileOrder.has(profile.memberId)
              ? profileOrder.get(profile.memberId)!
              : assignedId && profileOrder.has(assignedId)
                ? profileOrder.get(assignedId)!
                : 999,
          items: [item],
        });
      }
    }

    const sections = Array.from(buckets.values()).sort(
      (a, b) => a.order - b.order || a.name.localeCompare(b.name)
    );
    if (untagged.length > 0) {
      sections.push({
        key: '__everyone__',
        name: 'Everyone / Shared',
        colorKey: undefined,
        order: 10000,
        items: untagged,
      });
    }
    return sections;
  }, [groupByMember, uncheckedItems, householdMembers, resolveAssignedHouseholdMember]);

  const selectedSupermarketSet = useMemo(
    () => new Set(selectedSupermarkets),
    [selectedSupermarkets]
  );

  const quotesById = useMemo(() => {
    const map = new Map<
      string,
      {
        filteredQuotes: RecipeItemStorePrice[];
        bestQuote: RecipeItemStorePrice | null;
        anyStoreBest: RecipeItemStorePrice | null;
        fallbackUnitPrice: number | null;
        fallbackStoreName: string;
        fallbackLoyaltyScheme?: string;
      }
    >();
    for (const item of unifiedItems) {
      const sortedQuotes = Array.isArray(item.priceQuotes)
        ? sortRestockQuotes(item.priceQuotes)
        : [];
      const filteredQuotes = filterQuotesBySupermarkets(sortedQuotes, selectedSupermarketSet);
      const bestQuote = filteredQuotes[0] || null;
      const anyStoreBest = getCheapestFallbackQuote(sortedQuotes);

      let fallbackUnitPrice: number | null = null;
      let fallbackStoreName = '';
      let fallbackLoyaltyScheme: string | undefined;

      if (bestQuote) {
        fallbackUnitPrice = getEffectiveQuotePrice(bestQuote);
        fallbackStoreName = bestQuote.storeName;
        fallbackLoyaltyScheme =
          bestQuote.loyaltyPrice && bestQuote.loyaltyScheme ? bestQuote.loyaltyScheme : undefined;
      } else if (
        selectedSupermarketSet.size === 0 &&
        typeof item.bestPrice === 'number' &&
        item.bestPrice > 0
      ) {
        fallbackUnitPrice =
          typeof item.loyaltyPrice === 'number' && item.loyaltyPrice > 0
            ? item.loyaltyPrice
            : item.bestPrice;
        fallbackStoreName = item.bestStoreName || 'Best price';
        fallbackLoyaltyScheme =
          item.loyaltyPrice && item.loyaltyScheme ? item.loyaltyScheme : undefined;
      }

      map.set(item.id, {
        filteredQuotes,
        bestQuote,
        anyStoreBest,
        fallbackUnitPrice,
        fallbackStoreName,
        fallbackLoyaltyScheme,
      });
    }
    return map;
  }, [unifiedItems, selectedSupermarketSet]);

  const basketCostSummary = useMemo(() => {
    let neededTotal = 0;
    let neededPricedCount = 0;
    for (const item of uncheckedItems) {
      const info = quotesById.get(item.id);
      if (info && info.fallbackUnitPrice !== null && info.fallbackUnitPrice > 0) {
        neededTotal += info.fallbackUnitPrice * item.quantityCount;
        neededPricedCount += 1;
      }
    }
    return {
      neededTotal: Number(neededTotal.toFixed(2)),
      neededPricedCount,
      neededCount: uncheckedItems.length,
    };
  }, [uncheckedItems, quotesById]);

  const toggleItemChecked = (entry: UnifiedShoppingEntry) => {
    const nextChecked = !entry.checked;
    if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
      const prevFamily = entry.rawFamily;
      const targetListId = prevFamily.listId || activeFamilyList.listId;
      void onUpsertFamilyItem(targetListId, {
        ...prevFamily,
        checked: nextChecked,
        checkedByName: nextChecked ? activeFamilyList.displayName : '',
        updatedAt: new Date().toISOString(),
      });
      if (nextChecked) {
        showActionToast({
          message: `Crossed off "${entry.name}"`,
          tone: 'neutral',
          durationMs: 3200,
          undoLabel: 'Undo',
          onUndo: () => {
            void onUpsertFamilyItem(targetListId, {
              ...prevFamily,
              checked: false,
              checkedByName: '',
              updatedAt: new Date().toISOString(),
            });
          },
        });
      }
      return;
    }

    if (entry.kind === 'restock' && entry.rawRestock) {
      const itemId = entry.rawRestock.id;
      onUpdateRestockItem(itemId, { bought: nextChecked });
      if (nextChecked) {
        showActionToast({
          message: `Crossed off "${entry.name}"`,
          tone: 'neutral',
          durationMs: 3200,
          undoLabel: 'Undo',
          onUndo: () => {
            onUpdateRestockItem(itemId, { bought: false });
          },
        });
      }
      return;
    }

    onChangeChecklist((prev) =>
      prev.map((item) => (item.id === entry.id ? { ...item, checked: nextChecked } : item))
    );
    if (nextChecked) {
      showActionToast({
        message: `Crossed off "${entry.name}"`,
        tone: 'neutral',
        durationMs: 3200,
        undoLabel: 'Undo',
        onUndo: () => {
          onChangeChecklist((prev) =>
            prev.map((item) => (item.id === entry.id ? { ...item, checked: false } : item))
          );
        },
      });
    }
  };

  const removeItem = (entry: UnifiedShoppingEntry) => {
    if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
      const removedFamily = entry.rawFamily;
      const targetListId = removedFamily.listId || activeFamilyList.listId;
      void onDeleteFamilyItem(targetListId, removedFamily.itemId);
      showActionToast({
        message: `Removed "${entry.name}"`,
        tone: 'neutral',
        undoLabel: 'Undo',
        onUndo: () => {
          void onUpsertFamilyItem(targetListId, {
            ...removedFamily,
            updatedAt: new Date().toISOString(),
          });
        },
      });
      return;
    }
    if (entry.kind === 'restock' && entry.rawRestock) {
      const removedRestock = entry.rawRestock;
      onRemoveRestockItem(removedRestock.id);
      if (onRestoreRestockItem) {
        showActionToast({
          message: `Removed "${entry.name}"`,
          tone: 'neutral',
          undoLabel: 'Undo',
          onUndo: () => {
            onRestoreRestockItem(removedRestock);
          },
        });
      }
      return;
    }
    const removedChecklist = entry.rawPersonal;
    onChangeChecklist((prev) => prev.filter((item) => item.id !== entry.id));
    if (removedChecklist) {
      showActionToast({
        message: `Removed "${entry.name}"`,
        tone: 'neutral',
        undoLabel: 'Undo',
        onUndo: () => {
          onChangeChecklist((prev) =>
            prev.some((item) => item.id === removedChecklist.id)
              ? prev
              : [removedChecklist, ...prev]
          );
        },
      });
    }
  };

  const updateEntryQuantity = (entry: UnifiedShoppingEntry, nextQty: number) => {
    const clamped = Math.min(99, Math.max(1, nextQty));
    if (entry.kind === 'restock' && entry.rawRestock) {
      onUpdateRestockItem(entry.id, { quantityCount: clamped });
      return;
    }
    if (entry.kind === 'checklist') {
      onChangeChecklist((prev) =>
        prev.map((item) => (item.id === entry.id ? { ...item, quantityCount: clamped } : item))
      );
      return;
    }
    if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
      const targetListId = entry.rawFamily.listId || activeFamilyList.listId;
      void onUpsertFamilyItem(targetListId, {
        ...entry.rawFamily,
        quantityCount: clamped,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const updateEntryForMember = (
    entry: UnifiedShoppingEntry,
    member: HouseholdMemberProfile | null
  ) => {
    const nextId = member?.memberId || undefined;
    const nextName = member?.name || undefined;
    const nextColour = member
      ? getFamilyMemberColorStyle(member.colour || member.colorKey).swatchHex
      : undefined;
    if (entry.kind === 'restock' && entry.rawRestock) {
      onUpdateRestockItem(entry.id, {
        forMemberId: nextId,
        forMemberName: nextName,
        memberColour: nextColour,
      });
      return;
    }
    if (entry.kind === 'checklist') {
      onChangeChecklist((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                forMemberId: nextId,
                forMemberName: nextName,
                memberColour: nextColour,
              }
            : item
        )
      );
      return;
    }
    if (entry.kind === 'family' && activeFamilyList && entry.rawFamily) {
      const targetListId = entry.rawFamily.listId || activeFamilyList.listId;
      void onUpsertFamilyItem(targetListId, {
        ...entry.rawFamily,
        forMemberId: nextId,
        forMemberName: nextName,
        assignedMemberId: nextId,
        assignedMemberName: nextName,
        memberColour: nextColour,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const clearCheckedItems = () => {
    if (isFamilyMode && activeFamilyList) {
      for (const entry of checkedItems) {
        if (entry.rawFamily) {
          void onDeleteFamilyItem(
            entry.rawFamily.listId || activeFamilyList.listId,
            entry.rawFamily.itemId
          );
        }
      }
      return;
    }
    onClearBoughtRestock();
    onChangeChecklist((prev) => prev.filter((item) => !item.checked));
  };

  const clearAllItems = () => {
    if (isFamilyMode && activeFamilyList) {
      for (const entry of filteredItems) {
        if (entry.rawFamily) {
          void onDeleteFamilyItem(
            entry.rawFamily.listId || activeFamilyList.listId,
            entry.rawFamily.itemId
          );
        }
      }
      setConfirmClearAll(false);
      return;
    }
    onClearAllRestock();
    onChangeChecklist([]);
    setConfirmClearAll(false);
  };

  const toggleExpandedPriceItem = (id: string) => {
    setExpandedPriceItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const fetchPriceForEntry = async (target: UnifiedShoppingEntry) => {
    if (target.kind === 'restock' && target.rawRestock) {
      await onFetchRestockItemPrices(target.rawRestock);
      return;
    }

    if (fetchingPriceIdsRef.current.has(target.id) || !isMountedRef.current) return;
    fetchingPriceIdsRef.current.add(target.id);
    setLoadingPriceIds((prev) => {
      const next = new Set(prev);
      next.add(target.id);
      return next;
    });

    const controller = new AbortController();
    priceFetchControllersRef.current.add(controller);

    if (target.kind === 'checklist') {
      onChangeChecklist((prev) =>
        prev.map((c) => (c.id === target.id ? { ...c, priceStatus: 'loading' } : c))
      );
    }

    try {
      const data = await fetchIngredientPricesCached(target.name, {
        signal: controller.signal,
      });
      if (!isMountedRef.current || controller.signal.aborted) return;

      const quotes = Array.isArray(data.storePrices) ? data.storePrices : [];
      const checkedAt = data.checkedAt || new Date().toISOString();
      const currentActiveFamily = activeFamilyListRef.current;

      if (target.kind === 'family' && currentActiveFamily && target.rawFamily) {
        await onUpsertFamilyItem(target.rawFamily.listId || currentActiveFamily.listId, {
          ...target.rawFamily,
          priceQuotes: quotes,
          priceCheckedAt: checkedAt,
          priceStatus: quotes.length > 0 ? 'loaded' : 'unavailable',
          matchedProductTitle: data.matchedTitle || target.rawFamily.matchedProductTitle,
          matchedPackSize: data.packSize || target.rawFamily.matchedPackSize,
          updatedAt: new Date().toISOString(),
        });
      } else {
        onChangeChecklist((prev) =>
          prev.map((c) =>
            c.id === target.id
              ? {
                  ...c,
                  priceQuotes: quotes,
                  priceCheckedAt: checkedAt,
                  priceStatus: quotes.length > 0 ? 'loaded' : 'unavailable',
                  matchedProductTitle: data.matchedTitle || c.matchedProductTitle,
                  matchedPackSize: data.packSize || c.matchedPackSize,
                }
              : c
          )
        );
      }
    } catch {
      if (!isMountedRef.current) return;
      if (target.kind === 'checklist') {
        onChangeChecklist((prev) =>
          prev.map((c) =>
            c.id === target.id
              ? {
                  ...c,
                  priceStatus:
                    Array.isArray(c.priceQuotes) && c.priceQuotes.length > 0
                      ? 'loaded'
                      : 'unavailable',
                }
              : c
          )
        );
      }
    } finally {
      priceFetchControllersRef.current.delete(controller);
      fetchingPriceIdsRef.current.delete(target.id);
      if (isMountedRef.current) {
        setLoadingPriceIds((prev) => {
          if (!prev.has(target.id)) return prev;
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
      }
    }
  };

  const runPriceBatch = async (targets: UnifiedShoppingEntry[]) => {
    if (targets.length === 0) return;
    setIsRefreshingPrices(true);
    try {
      const restockTargets = targets
        .filter((t) => t.kind === 'restock' && t.rawRestock)
        .map((t) => t.rawRestock!);
      const ingredientTargets = targets.filter((t) => t.kind !== 'restock');

      const tasks: Promise<void>[] = [];
      if (restockTargets.length > 0) {
        tasks.push(onRefreshRestockBatch(restockTargets));
      }
      if (ingredientTargets.length > 0) {
        const queue = [...ingredientTargets];
        const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
          while (queue.length > 0 && isMountedRef.current) {
            const next = queue.shift();
            if (next) {
              await fetchPriceForEntry(next);
            }
          }
        });
        tasks.push(Promise.all(workers).then(() => undefined));
      }
      await Promise.all(tasks);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshingPrices(false);
      }
    }
  };

  const handleRefreshAllPrices = () => {
    const targets = unifiedItemsRef.current.filter(
      (c) => !c.checked && !fetchingPriceIdsRef.current.has(c.id)
    );
    void runPriceBatch(targets);
  };

  // Auto-check checklist/family items with idle priceStatus
  const pendingIngredientLookupIdsKey = useMemo(
    () =>
      unifiedItems
        .filter((c) => c.kind !== 'restock' && (!c.priceStatus || c.priceStatus === 'idle'))
        .map((c) => c.id)
        .join(','),
    [unifiedItems]
  );

  useEffect(() => {
    if (!pendingIngredientLookupIdsKey) return;
    const pendingTargets = unifiedItemsRef.current
      .filter(
        (c) =>
          c.kind !== 'restock' &&
          (!c.priceStatus || c.priceStatus === 'idle') &&
          !fetchingPriceIdsRef.current.has(c.id)
      )
      .sort((a, b) => Number(a.checked) - Number(b.checked));

    if (pendingTargets.length > 0) {
      void runPriceBatch(pendingTargets);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingIngredientLookupIdsKey]);

  const handleCreateFamilyListSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupListTitle.trim() || !setupDisplayName.trim() || isCreatingFamilyList) return;
    setIsCreatingFamilyList(true);
    setFamilyActionMessage(null);
    try {
      await onCreateFamilyList({
        title: setupListTitle.trim(),
        displayName: setupDisplayName.trim(),
        colorKey: setupColor,
        importPersonal: setupImportPersonal,
      });
      setShowFamilySetup(false);
      setShowManageFamily(true);
    } catch {
      setFamilyActionMessage('Could not create family list right now.');
    } finally {
      setIsCreatingFamilyList(false);
    }
  };

  const handleCreateInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFamilyList || isCreatingInvite) return;
    setIsCreatingInvite(true);
    setFamilyActionMessage(null);
    try {
      const created = await onCreateFamilyInvite({
        listId: activeFamilyList.listId,
        listTitle: activeFamilyList.title,
        suggestedName: inviteSuggestedName.trim(),
        suggestedColor: inviteSuggestedColor,
      });
      if (created) {
        setInviteSuggestedName('');
        const url = buildInviteUrl(created.listId, created.inviteCode);
        try {
          await navigator.clipboard.writeText(url);
          setCopiedInviteCode(created.inviteCode);
          showActionToast({
            message: 'Invite link created and copied',
            tone: 'success',
          });
          window.setTimeout(() => setCopiedInviteCode(null), 2500);
        } catch {
          // Clipboard may require explicit click below
        }
      }
    } finally {
      setIsCreatingInvite(false);
    }
  };

  const handleCopyInviteLink = async (invite: FamilyInvite) => {
    const url = buildInviteUrl(invite.listId, invite.inviteCode);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteCode(invite.inviteCode);
      showActionToast({
        message: 'Invite link copied to clipboard',
        tone: 'success',
      });
      window.setTimeout(() => setCopiedInviteCode(null), 2500);
    } catch {
      setFamilyActionMessage(url);
    }
  };

  const handleShareInviteLink = async (invite: FamilyInvite) => {
    const url = buildInviteUrl(invite.listId, invite.inviteCode);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${invite.listTitle} — Family Shopping List`,
          text: invite.suggestedName
            ? `Add items to ${invite.suggestedName}'s list for ${invite.listTitle}`
            : `Join ${invite.listTitle} to add items from your own shopping list`,
          url,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to copy
      }
    }
    await handleCopyInviteLink(invite);
  };

  const handleSaveMemberProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFamilyList || !editingMyNameDraft.trim() || isSavingProfile) return;
    setIsSavingProfile(true);
    setFamilyActionMessage(null);
    try {
      if (
        isCentralOwner &&
        editingTitleDraft.trim() &&
        editingTitleDraft.trim() !== activeFamilyList.title
      ) {
        await onUpdateFamilyListTitle(activeFamilyList.listId, editingTitleDraft.trim());
      }
      await onUpdateMyFamilyProfile({
        listId: activeFamilyList.listId,
        displayName: editingMyNameDraft.trim(),
        colorKey: editingMyColorDraft,
      });
      setFamilyActionMessage('Saved family list settings.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const unimportedPersonalCount = useMemo(() => {
    if (!isFamilyMode || !currentUid) return 0;
    const existingKeys = new Set(
      familyItems.filter((i) => i.addedByUid === currentUid).map((i) => normalizeKey(i.name))
    );
    const seenPersonal = new Set<string>();
    let count = 0;
    for (const r of restockList) {
      const k = normalizeKey(r.name);
      if (k && !existingKeys.has(k) && !seenPersonal.has(k)) {
        seenPersonal.add(k);
        count += 1;
      }
    }
    for (const c of checklist) {
      const k = normalizeKey(c.name);
      if (k && !existingKeys.has(k) && !seenPersonal.has(k)) {
        seenPersonal.add(k);
        count += 1;
      }
    }
    return count;
  }, [isFamilyMode, currentUid, familyItems, restockList, checklist]);

  const exportableFamilyItems = useMemo(() => {
    if (!isFamilyMode || !currentUid) return [];
    if (isCentralOwner || isVirtualHouseholdList) return familyItems;
    return familyItems.filter((i) => i.addedByUid === currentUid);
  }, [isFamilyMode, isCentralOwner, isVirtualHouseholdList, currentUid, familyItems]);

  const anyRefreshingPrices = isRefreshingPrices || isRefreshingRestock;

  const renderUncheckedItemRow = (item: UnifiedShoppingEntry) => {
    const quoteEntry = quotesById.get(item.id);
    const filteredQuotes = quoteEntry?.filteredQuotes || [];
    const bestQuote = quoteEntry?.bestQuote || null;
    const anyStoreBest = quoteEntry?.anyStoreBest || null;
    const effectiveUnitPrice = quoteEntry?.fallbackUnitPrice ?? null;
    const effectiveStoreName = quoteEntry?.fallbackStoreName || '';
    const effectiveLoyaltyScheme = quoteEntry?.fallbackLoyaltyScheme;
    const isPriceExpanded = expandedPriceItemIds.has(item.id);
    const isLoadingPrice = item.priceStatus === 'loading';
    const isEditingNote =
      (item.kind === 'restock' || item.kind === 'family') && editingNoteId === item.id;

    const showContributorHighlight = Boolean(isFamilyMode && isCentralOwner && item.addedByName);
    const isFromOtherMember = Boolean(
      showContributorHighlight && item.addedByUid && item.addedByUid !== currentUid
    );
    const contributorStyle = getFamilyMemberColorStyle(item.addedByColor);
    const contributorInitial =
      (item.addedByName || 'F').trim().slice(0, 1).toUpperCase() || 'F';

    const assignedName = item.assignedMemberName || item.forMemberName;
    const assignedStyle =
      assignedName || item.memberColour
        ? getFamilyMemberColorStyle(item.memberColour)
        : null;
    const isSchoolItem = item.sourceApp === 'rememberthings' || Boolean(item.lessonTitle);

    const safety =
      item.kind === 'restock' && item.barcode ? safetyByBarcode.get(item.barcode) : null;

    const isRecentlyAdded = Boolean(recentlyAddedIds?.has(item.id));
    const sourceMeta = classifyShoppingSource(item.recipeTitle, item.kind);
    const schoolLessonLabel = isSchoolItem
      ? item.lessonTitle || (sourceMeta && sourceMeta.label !== 'Shopping List' ? sourceMeta.label : '')
      : '';

    return (
      <div
        key={item.id}
        style={
          isFromOtherMember && !isRecentlyAdded
            ? { backgroundColor: contributorStyle.tintRgba }
            : undefined
        }
        className={`transition-colors duration-700 ${
          isRecentlyAdded ? 'bg-[#E7F2EC]/65' : isFromOtherMember ? '' : 'bg-white'
        }`}
      >
        <div className="flex items-start gap-1.5 pl-1.5 pr-1.5 py-2 hover:bg-[#FAF7F2]/60 transition-colors">
          <button
            type="button"
            role="checkbox"
            aria-checked={false}
            aria-label={`Mark ${item.name} as bought`}
            onClick={() => toggleItemChecked(item)}
            className="w-9 h-9 mt-0.5 flex items-center justify-center shrink-0 group rounded-lg"
          >
            <span className="w-5 h-5 rounded-md border-2 border-[#C7BEB0] group-hover:border-[#146C43] bg-white flex items-center justify-center transition-colors" />
          </button>

          <div className="min-w-0 flex-1 space-y-1">
            <div
              onClick={() => {
                if (filteredQuotes.length > 0 || item.kind === 'restock') {
                  toggleExpandedPriceItem(item.id);
                }
              }}
              className={`flex items-start gap-2 ${
                filteredQuotes.length > 0 || item.kind === 'restock' ? 'cursor-pointer' : ''
              }`}
            >
              {item.imageUrl && (
                <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0 mt-0.5">
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain p-0.5"
                  />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-xs font-extrabold text-[#1E2421] leading-snug line-clamp-2">
                  {item.amount ? (
                    <span className="tabular-nums text-[#146C43] mr-1.5">{item.amount}</span>
                  ) : null}
                  <span>{item.name}</span>
                  {isRecentlyAdded && (
                    <span className="ml-1.5 text-[10px] font-bold text-[#146C43]">
                      · Just added
                    </span>
                  )}
                </div>

                {(item.brand ||
                  item.packSize ||
                  item.note ||
                  isLoadingPrice ||
                  bestQuote ||
                  anyStoreBest ||
                  (item.priceStatus === 'unavailable' && effectiveUnitPrice === null)) && (
                  <div className="text-[11px] text-[#646E68] truncate">
                    {[item.brand, item.packSize, item.note].filter(Boolean).join(' · ')}
                    {(item.brand || item.packSize || item.note) &&
                    (isLoadingPrice ||
                      bestQuote ||
                      anyStoreBest ||
                      (item.priceStatus === 'unavailable' && effectiveUnitPrice === null))
                      ? ' · '
                      : ''}
                    {isLoadingPrice ? (
                      <span className="text-[#646E68] font-medium">Checking prices...</span>
                    ) : bestQuote ? (
                      <span className="text-[#146C43] font-semibold">
                        {bestQuote.packSize && !item.packSize ? `${bestQuote.packSize} · ` : ''}
                        {bestQuote.loyaltyScheme && bestQuote.loyaltyPrice
                          ? `${bestQuote.loyaltyScheme} price`
                          : `${filteredQuotes.length} ${
                              filteredQuotes.length === 1 ? 'store' : 'stores'
                            }`}
                      </span>
                    ) : anyStoreBest ? (
                      <span className="text-[#9E3E14] font-medium">
                        Not at selected stores ({anyStoreBest.storeName}{' '}
                        {formatPriceGBP(getEffectiveQuotePrice(anyStoreBest))})
                      </span>
                    ) : item.priceStatus === 'unavailable' && effectiveUnitPrice === null ? (
                      <span className="text-[#8C948F]">No price quote found</span>
                    ) : null}
                  </div>
                )}

                {(showContributorHighlight ||
                  assignedName ||
                  isSchoolItem ||
                  sourceMeta ||
                  (item.dietaryMode && item.dietaryMode !== 'standard')) && (
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-snug">
                    {assignedName && assignedStyle && (
                      <span
                        style={{
                          backgroundColor: assignedStyle.softBadgeRgba,
                          color: assignedStyle.textHex,
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold shrink-0"
                      >
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: assignedStyle.swatchHex }}
                        />
                        <span>For {assignedName}</span>
                      </span>
                    )}
                    {isSchoolItem && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#FFF3E0] border border-[#C85A28]/25 text-[10px] font-extrabold text-[#9E3E14] shrink-0">
                        <GraduationCap className="w-2.5 h-2.5 shrink-0" />
                        <span>School</span>
                      </span>
                    )}
                    {showContributorHighlight && item.addedByName && (
                      <span
                        style={{ color: contributorStyle.textHex }}
                        className="inline-flex items-center gap-1 font-bold shrink-0"
                      >
                        <span
                          style={{
                            backgroundColor: contributorStyle.swatchHex,
                            color: contributorStyle.badgeTextHex,
                          }}
                          className="w-3.5 h-3.5 rounded-xs text-[9px] font-extrabold inline-flex items-center justify-center"
                        >
                          {contributorInitial}
                        </span>
                        <span>
                          {item.addedByUid === currentUid
                            ? `${item.addedByName} (Me)`
                            : item.addedByName}
                        </span>
                      </span>
                    )}
                    {showContributorHighlight &&
                      item.addedByName &&
                      (schoolLessonLabel || sourceMeta) && (
                        <span aria-hidden="true" className="text-[#B8B0A3]">
                          ·
                        </span>
                      )}
                    {isSchoolItem && schoolLessonLabel ? (
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold max-w-full min-w-0 text-[#9E3E14]">
                        <span className="truncate">{schoolLessonLabel}</span>
                      </span>
                    ) : (
                      sourceMeta &&
                      (() => {
                        const SourceIcon = sourceMeta.Icon;
                        return (
                          <span
                            className={`inline-flex items-center gap-1 text-[10.5px] font-semibold max-w-full min-w-0 ${sourceMeta.toneClass}`}
                          >
                            <SourceIcon className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {sourceMeta.label}
                              {item.dietaryMode && item.dietaryMode !== 'standard'
                                ? ' · Vegetarian'
                                : ''}
                            </span>
                          </span>
                        );
                      })()
                    )}
                  </div>
                )}

                {safety &&
                  (() => {
                    const badge = getSafetyBadgeMeta(safety.verdict, safety.triggerNames);
                    const BadgeIcon = badge.Icon;
                    return (
                      <div
                        className={`inline-flex items-center gap-1 text-[11px] font-bold ${badge.textClass}`}
                      >
                        <BadgeIcon className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {badge.detail && safety.verdict !== 'safe'
                            ? `${badge.label} · ${badge.detail}`
                            : badge.label}
                        </span>
                      </div>
                    );
                  })()}
              </div>
            </div>

            {/* Quantity Stepper + Member Tag & Note Editor */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <div className="inline-flex items-center rounded-xl bg-[#FAF7F2] border border-[#E4DDD0]">
                <button
                  type="button"
                  aria-label={`Decrease quantity for ${item.name}`}
                  disabled={item.quantityCount <= 1}
                  onClick={() => updateEntryQuantity(item, item.quantityCount - 1)}
                  className="w-7 h-7 flex items-center justify-center text-[#4B544F] hover:text-[#1E2421] disabled:opacity-35"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="min-w-[18px] px-1 text-center text-[11px] font-extrabold text-[#1E2421] tabular-nums">
                  {item.quantityCount}
                </span>
                <button
                  type="button"
                  aria-label={`Increase quantity for ${item.name}`}
                  disabled={item.quantityCount >= 99}
                  onClick={() => updateEntryQuantity(item, item.quantityCount + 1)}
                  className="w-7 h-7 flex items-center justify-center text-[#4B544F] hover:text-[#1E2421] disabled:opacity-35"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              {(item.kind === 'restock' || item.kind === 'family') && (
                <button
                  type="button"
                  onClick={() => {
                    if (isEditingNote) {
                      setEditingNoteId(null);
                    } else {
                      setEditingNoteId(item.id);
                      setEditingNoteDraft(item.note || '');
                    }
                  }}
                  className="text-[11px] font-semibold text-[#646E68] hover:text-[#1E2421] py-1 px-1"
                >
                  {item.note ? 'Edit note' : 'Add note'}
                </button>
              )}

              {householdMembers.length > 0 && (
                <select
                  aria-label={`Tag family member for ${item.name}`}
                  value={item.assignedMemberId || item.forMemberId || ''}
                  onChange={(e) => {
                    const nextMember =
                      householdMembers.find((m) => m.memberId === e.target.value) || null;
                    updateEntryForMember(item, nextMember);
                  }}
                  className="min-h-[28px] max-w-[140px] rounded-lg bg-[#FAF7F2] border border-[#E4DDD0] focus:border-[#146C43] px-2 py-0.5 text-[11px] font-bold text-[#4B544F] outline-none"
                >
                  <option value="">For: Everyone</option>
                  {householdMembers.map((m) => (
                    <option key={m.memberId} value={m.memberId}>
                      For: {m.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0 pt-0.5">
            {isLoadingPrice ? (
              <span
                aria-label="Loading price"
                className="min-h-[44px] px-2 flex items-center justify-center text-[#146C43]"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
              </span>
            ) : effectiveUnitPrice !== null && effectiveUnitPrice > 0 ? (
              <button
                type="button"
                onClick={() => toggleExpandedPriceItem(item.id)}
                aria-expanded={isPriceExpanded}
                aria-label={`Show store prices for ${item.name}`}
                className="min-h-[38px] px-1.5 py-1 rounded-xl hover:bg-[#FAF7F2] text-right transition-colors flex items-center gap-1"
              >
                <div>
                  <div className="text-sm font-extrabold text-[#1E2421] tabular-nums leading-tight">
                    {formatPriceGBP(effectiveUnitPrice * item.quantityCount)}
                  </div>
                  <div className="text-[11px] font-bold text-[#146C43] truncate max-w-[96px]">
                    {item.quantityCount > 1
                      ? `${formatPriceGBP(effectiveUnitPrice)} ea · ${effectiveStoreName}`
                      : effectiveStoreName}
                  </div>
                  {effectiveLoyaltyScheme && (
                    <div className="text-[10px] font-semibold text-[#C85A28] truncate max-w-[96px]">
                      {effectiveLoyaltyScheme}
                    </div>
                  )}
                </div>
                {(filteredQuotes.length > 0 || item.kind === 'restock') &&
                  (isPriceExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[#8C948F] shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[#8C948F] shrink-0" />
                  ))}
              </button>
            ) : item.kind === 'restock' ? (
              <button
                type="button"
                onClick={() => {
                  if (filteredQuotes.length > 0) {
                    toggleExpandedPriceItem(item.id);
                  } else {
                    void fetchPriceForEntry(item);
                  }
                }}
                className="min-h-[38px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap transition-colors shrink-0"
              >
                {item.priceStatus === 'unavailable' && filteredQuotes.length === 0 ? (
                  <>
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </>
                ) : filteredQuotes.length > 0 ? (
                  'Compare stores'
                ) : (
                  'Get price'
                )}
              </button>
            ) : (
              <div className="flex items-center gap-0.5 shrink-0">
                {item.priceStatus === 'unavailable' && (
                  <button
                    type="button"
                    onClick={() => void fetchPriceForEntry(item)}
                    className="min-h-[36px] px-2 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
                {onSearchItemPrice && (
                  <button
                    type="button"
                    onClick={() => onSearchItemPrice(item.name)}
                    title={`Search supermarket prices for ${item.name}`}
                    aria-label={`Search prices for ${item.name}`}
                    className="w-9 h-9 rounded-xl text-[#646E68] hover:text-[#146C43] hover:bg-[#E7F2EC]/60 flex items-center justify-center transition-colors"
                  >
                    <Search className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}

            {isSignedIn &&
              joinedFamilyLists.length > 0 &&
              (!isFamilyMode || isCentralOwner || item.addedByUid === currentUid) && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingNoteId(null);
                    setQuickTransferTargetId((prev) =>
                      prev && joinedFamilyLists.some((l) => l.listId === prev)
                        ? prev
                        : joinedFamilyLists[0]?.listId || ''
                    );
                    setQuickTransferEntryId((prev) => (prev === item.id ? null : item.id));
                  }}
                  aria-expanded={quickTransferEntryId === item.id}
                  aria-label={
                    isFamilyMode
                      ? `Copy or move ${item.name} to Personal list`
                      : `Copy or move ${item.name} to Family list`
                  }
                  title={
                    isFamilyMode
                      ? 'Copy or move to Personal list'
                      : 'Copy or move to Family list'
                  }
                  className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
                    quickTransferEntryId === item.id
                      ? 'bg-[#E7F2EC] text-[#146C43]'
                      : 'text-[#646E68] hover:text-[#146C43] hover:bg-[#E7F2EC]/60'
                  }`}
                >
                  <ArrowLeftRight className="w-4 h-4" />
                </button>
              )}

            <button
              type="button"
              onClick={() => removeItem(item)}
              aria-label={`Remove ${item.name}`}
              className="w-9 h-9 rounded-xl text-[#8C948F] hover:text-[#9E3E14] hover:bg-[#C85A28]/10 flex items-center justify-center transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Quick Transfer Action */}
        {quickTransferEntryId === item.id && isSignedIn && joinedFamilyLists.length > 0 && (
          <div className="px-3.5 pb-2.5 pt-2 bg-[#FAF7F2] border-t border-[#F1ECE3] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
              {isFamilyMode ? (
                <span className="text-[11px] font-semibold text-[#1E2421] truncate">
                  Send to <strong>Personal List</strong>
                </span>
              ) : joinedFamilyLists.length === 1 ? (
                <span className="text-[11px] font-semibold text-[#1E2421] truncate">
                  Send to <strong>{joinedFamilyLists[0].title}</strong>
                </span>
              ) : (
                <select
                  aria-label="Target family list"
                  value={quickTransferTargetId}
                  onChange={(e) => setQuickTransferTargetId(e.target.value)}
                  className="min-h-[34px] max-w-[190px] rounded-lg bg-white border border-[#DDD6C9] px-2 py-1 text-[11px] font-bold text-[#1E2421] outline-none"
                >
                  {joinedFamilyLists.map((l) => (
                    <option key={l.listId} value={l.listId}>
                      {l.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isQuickTransferring}
                onClick={async () => {
                  setIsQuickTransferring(true);
                  try {
                    if (isFamilyMode && activeFamilyList && item.rawFamily) {
                      await onExportFamilyToPersonal(activeFamilyList, [item.rawFamily], 'copy');
                      showActionToast({
                        message: `Copied "${item.name}" to Personal list`,
                        tone: 'success',
                      });
                    } else {
                      const target =
                        joinedFamilyLists.find((l) => l.listId === quickTransferTargetId) ||
                        joinedFamilyLists[0];
                      if (target) {
                        const count = await onImportPersonalToFamily(
                          target,
                          'copy',
                          item.kind === 'restock'
                            ? { restockIds: [item.id], checklistIds: [] }
                            : { restockIds: [], checklistIds: [item.id] }
                        );
                        showActionToast({
                          message:
                            count > 0
                              ? `Copied "${item.name}" to ${target.title}`
                              : `"${item.name}" is already in ${target.title}`,
                          tone: count > 0 ? 'success' : 'neutral',
                        });
                      }
                    }
                    setQuickTransferEntryId(null);
                  } finally {
                    if (isMountedRef.current) {
                      setIsQuickTransferring(false);
                    }
                  }
                }}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#E7F2EC] hover:bg-[#D5E9DE] disabled:opacity-50 text-[#146C43] text-[11px] font-bold whitespace-nowrap"
              >
                Copy
              </button>
              <button
                type="button"
                disabled={isQuickTransferring}
                onClick={async () => {
                  setIsQuickTransferring(true);
                  try {
                    if (isFamilyMode && activeFamilyList && item.rawFamily) {
                      await onExportFamilyToPersonal(activeFamilyList, [item.rawFamily], 'move');
                      showActionToast({
                        message: `Moved "${item.name}" to Personal list`,
                        tone: 'success',
                      });
                    } else {
                      const target =
                        joinedFamilyLists.find((l) => l.listId === quickTransferTargetId) ||
                        joinedFamilyLists[0];
                      if (target) {
                        await onImportPersonalToFamily(
                          target,
                          'move',
                          item.kind === 'restock'
                            ? { restockIds: [item.id], checklistIds: [] }
                            : { restockIds: [], checklistIds: [item.id] }
                        );
                        showActionToast({
                          message: `Moved "${item.name}" to ${target.title}`,
                          tone: 'success',
                        });
                      }
                    }
                    setQuickTransferEntryId(null);
                  } finally {
                    if (isMountedRef.current) {
                      setIsQuickTransferring(false);
                    }
                  }
                }}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-[11px] font-bold whitespace-nowrap"
              >
                Move
              </button>
              <button
                type="button"
                onClick={() => setQuickTransferEntryId(null)}
                aria-label="Cancel item transfer"
                className="w-8 h-8 rounded-lg text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Inline Note Editor */}
        {isEditingNote && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleanNote = editingNoteDraft.trim();
              if (item.kind === 'restock') {
                onUpdateRestockItem(item.id, { note: cleanNote });
              } else if (item.kind === 'family' && activeFamilyList && item.rawFamily) {
                void onUpsertFamilyItem(item.rawFamily.listId || activeFamilyList.listId, {
                  ...item.rawFamily,
                  note: cleanNote,
                  updatedAt: new Date().toISOString(),
                });
              }
              setEditingNoteId(null);
            }}
            className="px-3.5 pb-3 pt-1 flex items-center gap-2"
          >
            <input
              type="text"
              value={editingNoteDraft}
              onChange={(e) => setEditingNoteDraft(e.target.value)}
              maxLength={200}
              placeholder="Note (e.g. 2L carton, gluten-free version)"
              className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] text-xs text-[#1E2421] outline-none"
            />
            <button
              type="submit"
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#146C43] text-white text-xs font-bold whitespace-nowrap"
            >
              Save
            </button>
          </form>
        )}

        {/* Expanded Store-by-Store Price Comparison Drawer */}
        {isPriceExpanded && (filteredQuotes.length > 0 || item.kind === 'restock') && (
          <div className="px-3.5 pb-3 pt-1.5 bg-[#FAF7F2]/80 border-t border-[#F1ECE3] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#646E68]">
              <span className="truncate font-semibold">
                {bestQuote?.matchedTitle || item.matchedProductTitle || item.name}
                {item.priceCheckedAt ? ` · ${formatRelativeTime(item.priceCheckedAt)}` : ''}
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => void fetchPriceForEntry(item)}
                  className="font-bold text-[#146C43] hover:underline whitespace-nowrap"
                >
                  Refresh
                </button>
                {item.kind === 'restock' ? (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenComparisonDetail({
                        itemId: buildShoppingListItemId({
                          barcode: item.barcode,
                          directProductUrl: item.directProductUrl,
                          brand: item.brand,
                          title: item.name,
                        }),
                        title: item.name,
                        brand: item.brand || '',
                        packSize: item.packSize || '',
                        barcode: item.barcode || '',
                        stores: '',
                        imageUrl: item.imageUrl || null,
                        source: 'Shopping List',
                        directProductUrl: item.directProductUrl,
                        fromTab: 'shopping_list',
                      })
                    }
                    className="font-bold text-[#146C43] hover:underline whitespace-nowrap"
                  >
                    Compare All Stores
                  </button>
                ) : (
                  onSearchItemPrice && (
                    <button
                      type="button"
                      onClick={() => onSearchItemPrice(item.name)}
                      className="font-bold text-[#146C43] hover:underline whitespace-nowrap"
                    >
                      Compare all
                    </button>
                  )
                )}
              </div>
            </div>

            {filteredQuotes.length === 0 ? (
              <div className="text-xs text-[#646E68] py-1">
                No store quotes cached yet. Tap Refresh or Compare All Stores to search retailers.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredQuotes.map((quote) => {
                  const eff = getEffectiveQuotePrice(quote);
                  const isCheapest = bestQuote && quote.storeSlug === bestQuote.storeSlug;
                  const hasLoyalty =
                    typeof quote.loyaltyPrice === 'number' &&
                    quote.loyaltyPrice > 0 &&
                    quote.loyaltyPrice < quote.price;
                  return (
                    <div
                      key={`${item.id}-${quote.storeSlug}`}
                      className={`rounded-xl px-2.5 py-2 border text-[11px] flex items-center justify-between gap-2 ${
                        isCheapest
                          ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
                          : 'bg-white border-[#EAE4D9] text-[#1E2421]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {quote.storeName}
                          {quote.packSize ? (
                            <span className="font-medium opacity-75"> · {quote.packSize}</span>
                          ) : null}
                        </div>
                        {quote.loyaltyScheme && hasLoyalty && (
                          <div className="text-[10px] font-bold text-[#C85A28]">
                            {quote.loyaltyScheme} {formatPriceGBP(quote.loyaltyPrice!)}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-extrabold tabular-nums">
                          {formatPriceGBP(eff)}
                        </span>
                        {quote.storeUrl && (
                          <a
                            href={quote.storeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${quote.storeName} listing for ${item.name}`}
                            className="w-7 h-7 rounded-lg bg-[#FAF7F2] hover:bg-white border border-[#E4DDD0] text-[#146C43] flex items-center justify-center transition-colors"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="space-y-2">
      {/* Compact Family Sharing Header & Switcher */}
      <div className="rounded-2xl bg-white border border-[#EAE4D9] px-3 py-2 shadow-[0_2px_12px_rgba(30,36,33,0.03)]">
        {!isSignedIn || joinedFamilyLists.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#146C43] shrink-0" />
              <div className="min-w-0 leading-tight">
                <div className="text-xs font-bold text-[#1E2421] truncate">
                  {household ? household.name : 'Family Shared Lists'}
                </div>
                {isSignedIn && household && (
                  <div className="text-[10px] text-[#646E68] truncate">
                    RememberThings synced · {household.members.length}{' '}
                    {household.members.length === 1 ? 'member' : 'members'}
                  </div>
                )}
              </div>
            </div>

            {!isSignedIn ? (
              <button
                type="button"
                onClick={onSignIn}
                className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Sign In to Share</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                {!household && onJoinHousehold && (
                  <button
                    type="button"
                    onClick={() => {
                      setHouseholdModalError(null);
                      setJoinHouseholdMode('join');
                      setShowJoinHouseholdModal(true);
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Join Existing Family</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowFamilySetup(true)}
                  className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Family List</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="text-xs font-extrabold text-[#1E2421] truncate">
                    {activeFamilyList
                      ? isVirtualHouseholdList || activeFamilyList.role === 'owner'
                        ? activeFamilyList.title
                        : `${activeFamilyList.title} · My List`
                      : 'Personal Shopping List'}
                  </div>
                  <div className="text-[10px] text-[#646E68] truncate">
                    {activeFamilyList
                      ? isVirtualHouseholdList
                        ? `RememberThings synced · ${householdMembers.length} ${householdMembers.length === 1 ? 'member' : 'members'}`
                        : activeFamilyList.role === 'owner'
                          ? `Central · ${familyMembers.length} ${familyMembers.length === 1 ? 'member' : 'members'}`
                          : `As ${activeFamilyList.displayName} · ${familyMembers.length} ${familyMembers.length === 1 ? 'member' : 'members'}`
                      : 'Private & cloud-synced'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {joinedFamilyLists.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setTransferModal({
                        isOpen: true,
                        direction:
                          isFamilyMode && personalTotalCount === 0
                            ? 'family_to_personal'
                            : isFamilyMode && exportableFamilyItems.length > 0
                              ? 'family_to_personal'
                              : 'personal_to_family',
                        targetFamilyListId:
                          activeFamilyList?.listId || joinedFamilyLists[0]?.listId || null,
                      })
                    }
                    aria-label="Copy or move individual items between Personal and Family lists"
                    className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Transfer</span>
                  </button>
                )}
                {activeFamilyList && !isVirtualHouseholdList ? (
                  <button
                    type="button"
                    onClick={() => setShowManageFamily(true)}
                    aria-label={`Edit ${activeFamilyList.title}`}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowFamilySetup(true)}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>New Family List</span>
                  </button>
                )}
              </div>
            </div>

            {/* Compact List Switcher Tabs */}
            <div
              role="tablist"
              aria-label="Switch between shopping lists"
              className="flex items-center gap-1.5 overflow-x-auto pt-1.5 border-t border-[#F1ECE3] no-scrollbar"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeFamilyListId === null}
                onClick={() => onSelectFamilyListId(null)}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-extrabold transition-colors whitespace-nowrap shrink-0 tabular-nums inline-flex items-center gap-1 ${
                  activeFamilyListId === null
                    ? 'bg-[#1E2421] border-[#1E2421] text-white'
                    : 'bg-[#FAF7F2] border-[#E4DDD0] text-[#4B544F] hover:border-[#1E2421]/35 hover:text-[#1E2421]'
                }`}
              >
                <span>Personal ({personalTotalCount})</span>
              </button>
              {joinedFamilyLists.map((listRef) => {
                const isSelected = activeFamilyListId === listRef.listId;
                const listSwatch = getFamilyMemberColorStyle(listRef.colorKey);
                const isVirtualRef = listRef.listId === '__household__';
                return (
                  <button
                    key={listRef.listId}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => onSelectFamilyListId(listRef.listId)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-extrabold transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[#146C43] border-[#146C43] text-white'
                        : 'bg-[#FAF7F2] border-[#E4DDD0] text-[#4B544F] hover:border-[#146C43]/45 hover:text-[#1E2421]'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0 border border-white/60"
                      style={{ backgroundColor: listSwatch.swatchHex }}
                    />
                    <span className="truncate max-w-[140px]">{listRef.title}</span>
                    <span className="opacity-85 text-[10px] font-semibold">
                      · {isVirtualRef ? 'Household' : listRef.role === 'owner' ? 'Central' : 'Contributor'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Join or Create RememberThings Household Modal */}
      {showJoinHouseholdModal && isSignedIn && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="join-household-modal-title"
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowJoinHouseholdModal(false);
            }
          }}
        >
          <div className="w-full max-w-md bg-white rounded-[28px] border border-[#E4DFD5] shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]">
            <div className="px-4 py-3 border-b border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-[#146C43] shrink-0" />
                <h3
                  id="join-household-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  Link RememberThings Household
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowJoinHouseholdModal(false)}
                aria-label="Close household modal"
                className="w-8 h-8 rounded-full hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div
                role="tablist"
                aria-label="Join or create household"
                className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#EFEAE1] border border-[#E4DDD0]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={joinHouseholdMode === 'join'}
                  onClick={() => {
                    setJoinHouseholdMode('join');
                    setHouseholdModalError(null);
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors ${
                    joinHouseholdMode === 'join'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  Join Existing Family
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={joinHouseholdMode === 'create'}
                  onClick={() => {
                    setJoinHouseholdMode('create');
                    setHouseholdModalError(null);
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors ${
                    joinHouseholdMode === 'create'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  Create New Family
                </button>
              </div>

              {householdModalError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-3 py-2 text-xs font-semibold text-[#9E3E14]"
                >
                  {householdModalError}
                </div>
              )}

              {joinHouseholdMode === 'join' ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!onJoinHousehold || householdModalBusy) return;
                    const code = joinHouseholdCode.trim();
                    if (!code) {
                      setHouseholdModalError('Enter your RememberThings invite code.');
                      return;
                    }
                    setHouseholdModalBusy(true);
                    setHouseholdModalError(null);
                    try {
                      const joined = await onJoinHousehold(
                        code,
                        joinHouseholdName.trim() || undefined
                      );
                      setJoinHouseholdCode('');
                      setShowJoinHouseholdModal(false);
                      showActionToast({
                        message: `Joined "${joined.name}"`,
                        tone: 'success',
                      });
                    } catch (err) {
                      setHouseholdModalError(
                        err instanceof Error
                          ? err.message
                          : 'No household matched that invite code.'
                      );
                    } finally {
                      setHouseholdModalBusy(false);
                    }
                  }}
                  className="space-y-3"
                >
                  <div className="space-y-1">
                    <label
                      htmlFor="shop-join-household-code"
                      className="block text-[11px] font-bold text-[#1E2421]"
                    >
                      Household Invite Code
                    </label>
                    <input
                      id="shop-join-household-code"
                      type="text"
                      value={joinHouseholdCode}
                      onChange={(e) => setJoinHouseholdCode(e.target.value)}
                      maxLength={64}
                      required
                      placeholder="Paste code from RememberThings"
                      className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs font-semibold text-[#1E2421] outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="shop-join-household-name"
                      className="block text-[11px] font-bold text-[#1E2421]"
                    >
                      Your Display Name
                    </label>
                    <input
                      id="shop-join-household-name"
                      type="text"
                      value={joinHouseholdName}
                      onChange={(e) => setJoinHouseholdName(e.target.value)}
                      maxLength={40}
                      placeholder="e.g. Alex"
                      className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F1ECE3]">
                    <button
                      type="button"
                      onClick={() => setShowJoinHouseholdModal(false)}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={householdModalBusy || !joinHouseholdCode.trim()}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {householdModalBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Joining…</span>
                        </>
                      ) : (
                        <span>Join Family</span>
                      )}
                    </button>
                  </div>
                </form>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!onCreateHousehold || householdModalBusy) return;
                    setHouseholdModalBusy(true);
                    setHouseholdModalError(null);
                    try {
                      const created = await onCreateHousehold(
                        createHouseholdFamilyName.trim() || 'Our Family',
                        joinHouseholdName.trim() || undefined
                      );
                      setCreateHouseholdFamilyName('');
                      setShowJoinHouseholdModal(false);
                      showActionToast({
                        message: `Created "${created.name}" (${created.inviteCode})`,
                        tone: 'success',
                      });
                    } catch (err) {
                      setHouseholdModalError(
                        err instanceof Error ? err.message : 'Could not create family.'
                      );
                    } finally {
                      setHouseholdModalBusy(false);
                    }
                  }}
                  className="space-y-3"
                >
                  <div className="space-y-1">
                    <label
                      htmlFor="shop-create-household-name"
                      className="block text-[11px] font-bold text-[#1E2421]"
                    >
                      Family Name
                    </label>
                    <input
                      id="shop-create-household-name"
                      type="text"
                      value={createHouseholdFamilyName}
                      onChange={(e) => setCreateHouseholdFamilyName(e.target.value)}
                      maxLength={80}
                      placeholder="e.g. The Smiths"
                      className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="shop-create-owner-name"
                      className="block text-[11px] font-bold text-[#1E2421]"
                    >
                      Your Name
                    </label>
                    <input
                      id="shop-create-owner-name"
                      type="text"
                      value={joinHouseholdName}
                      onChange={(e) => setJoinHouseholdName(e.target.value)}
                      maxLength={40}
                      placeholder="e.g. Alex"
                      className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F1ECE3]">
                    <button
                      type="button"
                      onClick={() => setShowJoinHouseholdModal(false)}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={householdModalBusy}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {householdModalBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Creating…</span>
                        </>
                      ) : (
                        <span>Create Family</span>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create New Family List Modal */}
      {showFamilySetup && isSignedIn && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="family-setup-modal-title"
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowFamilySetup(false);
            }
          }}
        >
          <div className="w-full max-w-md bg-white rounded-[28px] border border-[#E4DFD5] shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]">
            <div className="px-4 py-3 border-b border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-[#146C43] shrink-0" />
                <h3
                  id="family-setup-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  New Family List
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFamilySetup(false)}
                aria-label="Close new family list modal"
                className="w-8 h-8 rounded-full hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateFamilyListSubmit}
              className="p-4 space-y-3.5 overflow-y-auto"
            >
              <div className="space-y-1">
                <label
                  htmlFor="setup-family-list-title"
                  className="block text-[11px] font-bold text-[#1E2421]"
                >
                  Central List Name
                </label>
                <input
                  id="setup-family-list-title"
                  type="text"
                  value={setupListTitle}
                  onChange={(e) => setSetupListTitle(e.target.value)}
                  maxLength={80}
                  required
                  placeholder="e.g. Weekly Groceries"
                  className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="setup-family-owner-name"
                  className="block text-[11px] font-bold text-[#1E2421]"
                >
                  Your Display Name
                </label>
                <input
                  id="setup-family-owner-name"
                  type="text"
                  value={setupDisplayName}
                  onChange={(e) => setSetupDisplayName(e.target.value)}
                  maxLength={40}
                  required
                  placeholder="e.g. Alex"
                  className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                />
              </div>

              <FamilyColorPicker
                value={setupColor}
                onChange={setSetupColor}
                label="Your colour:"
              />

              {personalTotalCount > 0 && (
                <label className="flex items-center gap-2 text-xs text-[#1E2421] font-medium cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={setupImportPersonal}
                    onChange={(e) => setSetupImportPersonal(e.target.checked)}
                    className="w-4 h-4 accent-[#146C43] rounded"
                  />
                  <span>Include my {personalTotalCount} current shopping list items</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F1ECE3]">
                <button
                  type="button"
                  onClick={() => setShowFamilySetup(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreatingFamilyList || !setupListTitle.trim()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {isCreatingFamilyList ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Creating...</span>
                    </>
                  ) : (
                    <span>Create List</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Family List Modal */}
      {showManageFamily && isFamilyMode && activeFamilyList && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="family-manage-modal-title"
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowManageFamily(false);
            }
          }}
        >
          <div className="w-full max-w-lg bg-white rounded-[28px] border border-[#E4DFD5] shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]">
            <div className="px-4 py-3 border-b border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Edit3 className="w-4 h-4 text-[#146C43] shrink-0" />
                <h3
                  id="family-manage-modal-title"
                  className="text-sm font-extrabold text-[#1E2421] truncate"
                >
                  Edit {activeFamilyList.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowManageFamily(false)}
                aria-label="Close edit family list modal"
                className="w-8 h-8 rounded-full hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              {familyActionMessage && (
                <div className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/25 px-3 py-2 text-xs font-semibold text-[#146C43] break-all">
                  {familyActionMessage}
                </div>
              )}

              {/* Edit Own Display Name / Colour / List Title */}
              <form onSubmit={handleSaveMemberProfile} className="space-y-2.5">
                <div className="text-xs font-extrabold text-[#1E2421]">
                  {isCentralOwner ? 'List & Profile Settings' : 'Your Contributor Details'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {isCentralOwner && (
                    <input
                      type="text"
                      value={editingTitleDraft}
                      onChange={(e) => setEditingTitleDraft(e.target.value)}
                      maxLength={80}
                      placeholder="Central list name"
                      aria-label="Central list name"
                      className="min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-1.5 text-xs text-[#1E2421] outline-none"
                    />
                  )}
                  <input
                    type="text"
                    value={editingMyNameDraft}
                    onChange={(e) => setEditingMyNameDraft(e.target.value)}
                    maxLength={40}
                    placeholder="Your display name"
                    aria-label="Your display name"
                    className="min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-1.5 text-xs text-[#1E2421] outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FamilyColorPicker
                    value={editingMyColorDraft}
                    onChange={setEditingMyColorDraft}
                    label="Your colour:"
                  />

                  <button
                    type="submit"
                    disabled={isSavingProfile || !editingMyNameDraft.trim()}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold whitespace-nowrap"
                  >
                    {isSavingProfile ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              </form>

              {isCentralOwner && (
                <div className="pt-3 border-t border-[#F1ECE3] space-y-3">
                  <div className="space-y-1.5">
                    <div className="text-xs font-extrabold text-[#1E2421]">
                      Invite Family Members
                    </div>
                    <form onSubmit={handleCreateInviteSubmit} className="space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={inviteSuggestedName}
                          onChange={(e) => setInviteSuggestedName(e.target.value)}
                          maxLength={40}
                          placeholder="Person's name (optional, e.g. Sarah)"
                          aria-label="Suggested family member name"
                          className="flex-1 min-w-[160px] min-h-[40px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-1.5 text-xs text-[#1E2421] outline-none"
                        />
                        <button
                          type="submit"
                          disabled={isCreatingInvite}
                          className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          {isCreatingInvite ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5" />
                          )}
                          <span>Create &amp; Copy Link</span>
                        </button>
                      </div>
                      <FamilyColorPicker
                        value={inviteSuggestedColor}
                        onChange={setInviteSuggestedColor}
                        label="Highlight colour:"
                        excludeKeys={['forest']}
                      />
                    </form>
                  </div>

                  {/* Active Invite Links */}
                  {familyInvites.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#646E68]">
                        Active Share Links ({familyInvites.length})
                      </div>
                      <div className="rounded-xl border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden bg-[#FAF7F2]/50">
                        {familyInvites.map((inv) => {
                          const invColor = getFamilyMemberColorStyle(inv.suggestedColor);
                          const isCopied = copiedInviteCode === inv.inviteCode;
                          return (
                            <div
                              key={inv.inviteCode}
                              className="flex items-center justify-between gap-2 px-3 py-2"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  className="w-3 h-3 rounded-xs shrink-0"
                                  style={{ backgroundColor: invColor.swatchHex }}
                                />
                                <span className="text-xs font-bold text-[#1E2421] truncate">
                                  {inv.suggestedName
                                    ? `Link for ${inv.suggestedName}`
                                    : 'General Family Invite'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void handleCopyInviteLink(inv)}
                                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  {isCopied ? (
                                    <Check className="w-3 h-3" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{isCopied ? 'Copied' : 'Copy'}</span>
                                </button>
                                {typeof navigator !== 'undefined' &&
                                  typeof navigator.share === 'function' && (
                                    <button
                                      type="button"
                                      onClick={() => void handleShareInviteLink(inv)}
                                      aria-label="Share invite link"
                                      className="min-h-[36px] min-w-[36px] rounded-lg bg-white hover:bg-[#E7F2EC] border border-[#DDD6C9] text-[#146C43] flex items-center justify-center"
                                    >
                                      <Share2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onDeleteFamilyInvite(
                                      activeFamilyList.listId,
                                      inv.inviteCode
                                    )
                                  }
                                  aria-label="Revoke invite link"
                                  className="min-h-[36px] min-w-[36px] rounded-lg text-[#8C948F] hover:text-[#9E3E14] hover:bg-[#C85A28]/10 flex items-center justify-center"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Joined Family Members */}
                  {familyMembers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#646E68]">
                        Family Members ({familyMembers.length})
                      </div>
                      <div className="rounded-xl border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden bg-white">
                        {familyMembers.map((member) => {
                          const cStyle = getFamilyMemberColorStyle(member.colorKey);
                          const initial = member.displayName.trim().slice(0, 1).toUpperCase() || 'F';
                          return (
                            <div
                              key={member.userId}
                              className="flex items-center justify-between gap-2 px-3 py-2"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  className="w-6 h-6 rounded-md text-[11px] font-extrabold flex items-center justify-center shrink-0"
                                  style={{
                                    backgroundColor: cStyle.swatchHex,
                                    color: cStyle.badgeTextHex,
                                  }}
                                >
                                  {initial}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-[#1E2421] truncate">
                                    {member.displayName}
                                    {member.userId === currentUid ? ' (You)' : ''}
                                  </div>
                                  <div className="text-[10px] text-[#646E68]">
                                    {member.role === 'owner'
                                      ? 'Central List Organiser'
                                      : 'Contributor'}
                                  </div>
                                </div>
                              </div>
                              {member.role !== 'owner' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onRemoveFamilyMember(
                                      activeFamilyList.listId,
                                      member.userId
                                    )
                                  }
                                  className="min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold text-[#9E3E14] hover:bg-[#C85A28]/10 inline-flex items-center gap-1"
                                >
                                  <UserMinus className="w-3.5 h-3.5" />
                                  <span>Remove</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Two-Way Copy & Move Between Personal List and Active Family List */}
              {(personalTotalCount > 0 || exportableFamilyItems.length > 0) && (
                <div className="pt-3 border-t border-[#F1ECE3] space-y-2">
                  <div className="text-xs font-extrabold text-[#1E2421]">
                    Copy or Move Between Personal &amp; Family
                  </div>

                  {personalTotalCount > 0 && (
                    <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#1E2421]">
                        Personal → {activeFamilyList.title} (
                        {unimportedPersonalCount > 0
                          ? `${unimportedPersonalCount} new`
                          : `${personalTotalCount} in Personal`}
                        )
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={() => {
                            setShowManageFamily(false);
                            setTransferModal({
                              isOpen: true,
                              direction: 'personal_to_family',
                              targetFamilyListId: activeFamilyList.listId,
                            });
                          }}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold whitespace-nowrap inline-flex items-center gap-1"
                        >
                          <ListChecks className="w-3.5 h-3.5" />
                          <span>Choose Items…</span>
                        </button>
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={async () => {
                            setIsTransferring(true);
                            try {
                              const count = await onImportPersonalToFamily(activeFamilyList, 'copy');
                              setFamilyActionMessage(
                                count > 0
                                  ? `Copied ${count} personal ${count === 1 ? 'item' : 'items'} to ${activeFamilyList.title}.`
                                  : 'All personal items are already in this family list.'
                              );
                            } finally {
                              setIsTransferring(false);
                            }
                          }}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#E7F2EC] hover:bg-[#D5E9DE] disabled:opacity-55 text-[#146C43] text-xs font-bold whitespace-nowrap"
                        >
                          Copy All
                        </button>
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={async () => {
                            setIsTransferring(true);
                            try {
                              const count = await onImportPersonalToFamily(activeFamilyList, 'move');
                              setFamilyActionMessage(
                                count > 0
                                  ? `Moved ${count} personal ${count === 1 ? 'item' : 'items'} to ${activeFamilyList.title}.`
                                  : `Personal list items cleared into ${activeFamilyList.title}.`
                              );
                            } finally {
                              setIsTransferring(false);
                            }
                          }}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFEAE1] disabled:opacity-55 border border-[#DDD6C9] text-[#1E2421] text-xs font-bold whitespace-nowrap"
                        >
                          Move All
                        </button>
                      </div>
                    </div>
                  )}

                  {exportableFamilyItems.length > 0 && (
                    <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#1E2421]">
                        {activeFamilyList.title} → Personal ({exportableFamilyItems.length}{' '}
                        {exportableFamilyItems.length === 1 ? 'item' : 'items'})
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={() => {
                            setShowManageFamily(false);
                            setTransferModal({
                              isOpen: true,
                              direction: 'family_to_personal',
                              targetFamilyListId: activeFamilyList.listId,
                            });
                          }}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-[#1E2421] hover:bg-[#2F3733] disabled:opacity-55 text-white text-xs font-bold whitespace-nowrap inline-flex items-center gap-1"
                        >
                          <ListChecks className="w-3.5 h-3.5" />
                          <span>Choose Items…</span>
                        </button>
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={async () => {
                            setIsTransferring(true);
                            try {
                              const count = await onExportFamilyToPersonal(
                                activeFamilyList,
                                exportableFamilyItems,
                                'copy'
                              );
                              setFamilyActionMessage(
                                `Copied ${count} ${count === 1 ? 'item' : 'items'} to your Personal shopping list.`
                              );
                            } finally {
                              setIsTransferring(false);
                            }
                          }}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFEAE1] disabled:opacity-55 border border-[#DDD6C9] text-[#1E2421] text-xs font-bold whitespace-nowrap"
                        >
                          Copy All
                        </button>
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={async () => {
                            setIsTransferring(true);
                            try {
                              const count = await onExportFamilyToPersonal(
                                activeFamilyList,
                                exportableFamilyItems,
                                'move'
                              );
                              setFamilyActionMessage(
                                `Moved ${count} ${count === 1 ? 'item' : 'items'} to your Personal shopping list.`
                              );
                            } finally {
                              setIsTransferring(false);
                            }
                          }}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFEAE1] disabled:opacity-55 border border-[#DDD6C9] text-[#1E2421] text-xs font-bold whitespace-nowrap"
                        >
                          Move All
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {isCentralOwner ? (
                <div className="pt-3 border-t border-[#F1ECE3] flex flex-wrap items-center justify-between gap-2">
                  {confirmDeleteList ? (
                    <>
                      <span className="text-xs font-semibold text-[#9E3E14]">
                        Delete &ldquo;{activeFamilyList.title}&rdquo; and all shared items for everyone?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isDeletingList}
                          onClick={async () => {
                            setIsDeletingList(true);
                            try {
                              await onDeleteFamilyList(activeFamilyList.listId);
                              setConfirmDeleteList(false);
                              setShowManageFamily(false);
                            } finally {
                              if (isMountedRef.current) {
                                setIsDeletingList(false);
                              }
                            }
                          }}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-[#C85A28] hover:brightness-110 disabled:opacity-55 text-white text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5"
                        >
                          {isDeletingList && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>{isDeletingList ? 'Deleting...' : 'Yes, Delete List'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeletingList}
                          onClick={() => setConfirmDeleteList(false)}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteList(true)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold text-[#9E3E14] hover:bg-[#C85A28]/10 inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Family List
                    </button>
                  )}
                </div>
              ) : (
                <div className="pt-3 border-t border-[#F1ECE3] flex items-center justify-between gap-2">
                  {confirmLeaveList ? (
                    <>
                      <span className="text-xs font-semibold text-[#9E3E14]">
                        Leave {activeFamilyList.title}?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void onLeaveFamilyList(activeFamilyList.listId)}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-[#C85A28] text-white text-xs font-bold whitespace-nowrap"
                        >
                          Yes, Leave
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmLeaveList(false)}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmLeaveList(true)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold text-[#9E3E14] hover:bg-[#C85A28]/10 inline-flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Leave This Family List
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {unifiedItems.length === 0 ? (
        <div className="rounded-3xl bg-white border border-[#EAE4D9] p-5 text-center space-y-2.5">
          <div className="w-11 h-11 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] text-[#146C43] flex items-center justify-center mx-auto">
            <ShoppingBasket className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-extrabold text-[#1E2421]">
            {isFamilyMode && activeFamilyList
              ? isCentralOwner
                ? `${activeFamilyList.title} has no items yet`
                : `Your list for ${activeFamilyList.title} is empty`
              : 'Your Shopping List is empty'}
          </h3>
          <p className="text-xs text-[#646E68] max-w-xs mx-auto leading-relaxed">
            {isFamilyMode && activeFamilyList
              ? isCentralOwner
                ? 'Type a quick list, paste from WhatsApp, scan barcodes, or share your family invite link.'
                : 'Type a quick list, paste a message, or search products above — items appear straight on the central list.'
              : 'Search supermarkets, type a quick list like WhatsApp, or paste a copied message or screenshot.'}
          </p>
          {(onOpenQuickList || onOpenMessageImport || isCentralOwner) && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onOpenQuickList && (
                <button
                  type="button"
                  onClick={onOpenQuickList}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <MessageSquarePlus className="w-4 h-4 shrink-0" />
                  <span>Type Quick List</span>
                </button>
              )}
              {onOpenMessageImport && (
                <button
                  type="button"
                  onClick={() => onOpenMessageImport('text')}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <ClipboardPaste className="w-4 h-4 shrink-0" />
                  <span>Paste from WhatsApp</span>
                </button>
              )}
              {isCentralOwner && (
                <button
                  type="button"
                  onClick={() => setShowManageFamily(true)}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Share2 className="w-4 h-4 shrink-0 text-[#146C43]" />
                  <span>Share Family Link</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {/* Compact Estimated Basket Summary Bar */}
          <div className="rounded-2xl bg-[#E7F2EC]/75 border border-[#146C43]/20 px-3 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-baseline gap-2 flex-wrap leading-tight">
              <span className="text-base sm:text-lg font-extrabold text-[#1E2421] tabular-nums">
                {formatPriceGBP(basketCostSummary.neededTotal)}
              </span>
              <span className="text-[11px] font-semibold text-[#4B544F] tabular-nums truncate">
                {isFamilyMode && activeFamilyList && !isCentralOwner ? 'My est.' : 'Est.'} ·{' '}
                {selectedSupermarkets.length === 0
                  ? `${basketCostSummary.neededPricedCount}/${basketCostSummary.neededCount} priced · All stores`
                  : `${basketCostSummary.neededPricedCount}/${basketCostSummary.neededCount} priced (${selectedSupermarkets.length}/${MAIN_UK_SUPERMARKETS.length})`}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsInShopOpen(true)}
                aria-label="Open distraction-free In Shop checklist"
                className="min-h-[34px] px-3 py-1 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-2xs transition-colors"
              >
                <Store className="w-3.5 h-3.5 shrink-0" />
                <span>In Shop</span>
              </button>

              <button
                type="button"
                onClick={handleRefreshAllPrices}
                disabled={anyRefreshingPrices}
                aria-label="Refresh supermarket prices"
                className="min-h-[34px] px-2.5 py-1 rounded-xl bg-white hover:bg-[#FAF7F2] disabled:opacity-60 border border-[#146C43]/25 text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${anyRefreshingPrices ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">
                  {anyRefreshingPrices ? 'Checking…' : 'Refresh'}
                </span>
              </button>
            </div>
          </div>

          {/* Contributor, Tagged Member & Source Filters */}
          {((isFamilyMode && isCentralOwner && contributorTabs.length > 1) ||
            taggedMemberTabs.length > 0 ||
            (isFamilyMode && householdMembers.length > 0) ||
            sourceFilterOptions.length > 1 ||
            totalRecipeItemCount > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {taggedMemberTabs.length > 0 && (
                <div
                  role="tablist"
                  aria-label="Filter items by tagged household member"
                  className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#EFEAE1]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={memberTagFilter === 'all'}
                    onClick={() => setMemberTagFilter('all')}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${
                      memberTagFilter === 'all'
                        ? 'bg-white text-[#1E2421] shadow-xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    Everyone
                  </button>
                  {taggedMemberTabs.map((tab) => {
                    const cStyle = getFamilyMemberColorStyle(tab.colorKey);
                    const isSelected = memberTagFilter === tab.memberId;
                    return (
                      <button
                        key={tab.memberId}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() =>
                          setMemberTagFilter((prev) =>
                            prev === tab.memberId ? 'all' : tab.memberId
                          )
                        }
                        style={isSelected ? { color: cStyle.textHex } : undefined}
                        className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 tabular-nums ${
                          isSelected
                            ? 'bg-white shadow-xs'
                            : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: cStyle.swatchHex }}
                        />
                        <span>
                          For {tab.name} ({tab.count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(taggedMemberTabs.length > 0 || (isFamilyMode && householdMembers.length > 0)) && (
                <button
                  type="button"
                  aria-pressed={groupByMember}
                  onClick={() => setGroupByMember((prev) => !prev)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                    groupByMember
                      ? 'bg-[#146C43] border-[#146C43] text-white shadow-2xs'
                      : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#4B544F] hover:text-[#1E2421] hover:border-[#146C43]/40'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>Group by person</span>
                </button>
              )}

              {isFamilyMode && isCentralOwner && contributorTabs.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Filter items by family member"
                  className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#EFEAE1]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={contributorFilter === 'all'}
                    onClick={() => setContributorFilter('all')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors tabular-nums ${
                      contributorFilter === 'all'
                        ? 'bg-white text-[#1E2421] shadow-xs'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    All ({unifiedItems.length})
                  </button>
                  {contributorTabs.map((tab) => {
                    const cStyle = getFamilyMemberColorStyle(tab.colorKey);
                    const isSelected = contributorFilter === tab.uid;
                    return (
                      <button
                        key={tab.uid}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setContributorFilter(tab.uid)}
                        style={isSelected ? { color: cStyle.textHex } : undefined}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 tabular-nums ${
                          isSelected ? 'bg-white shadow-xs' : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: cStyle.swatchHex }}
                        />
                        <span>
                          {tab.name} ({tab.count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(sourceFilterOptions.length > 1 || totalRecipeItemCount > 0) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {totalRecipeItemCount > 0 && (
                    <div
                      role="group"
                      aria-label="Quick filter by recipe items"
                      className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[#EFEAE1]"
                    >
                      <button
                        type="button"
                        aria-pressed={recipeFilter === 'all'}
                        onClick={() => setRecipeFilter('all')}
                        className={`min-h-[32px] px-2.5 py-1 rounded-[10px] text-[11px] font-bold whitespace-nowrap transition-colors tabular-nums ${
                          recipeFilter === 'all'
                            ? 'bg-white text-[#1E2421] shadow-2xs'
                            : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        All Items
                      </button>
                      <button
                        type="button"
                        aria-pressed={recipeFilter === 'recipes'}
                        onClick={() =>
                          setRecipeFilter((prev) => (prev === 'recipes' ? 'all' : 'recipes'))
                        }
                        className={`min-h-[32px] px-2.5 py-1 rounded-[10px] text-[11px] font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1 tabular-nums ${
                          recipeFilter === 'recipes'
                            ? 'bg-white text-[#146C43] shadow-2xs'
                            : 'text-[#646E68] hover:text-[#1E2421]'
                        }`}
                      >
                        <ChefHat className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                        <span>Recipes ({totalRecipeItemCount})</span>
                      </button>
                    </div>
                  )}

                  {sourceFilterOptions.length > 1 && (
                    <select
                      aria-label="Filter items by source"
                      value={
                        recipeFilter !== 'all' && recipeFilter !== 'recipes' ? recipeFilter : ''
                      }
                      onChange={(e) =>
                        setRecipeFilter(e.target.value ? e.target.value : 'all')
                      }
                      className="min-h-[34px] max-w-[195px] rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] px-2.5 py-1 text-[11px] font-bold text-[#1E2421] outline-none"
                    >
                      <option value="">Any source…</option>
                      {recipeSourceOptions.length > 0 && listSourceOptions.length > 0 ? (
                        <>
                          <optgroup label="Recipes">
                            {recipeSourceOptions.map((opt) => (
                              <option key={opt.title} value={opt.title}>
                                {opt.title} ({opt.count})
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Lists & Imports">
                            {listSourceOptions.map((opt) => (
                              <option key={opt.title} value={opt.title}>
                                {opt.title} ({opt.count})
                              </option>
                            ))}
                          </optgroup>
                        </>
                      ) : (
                        sourceFilterOptions.map((opt) => (
                          <option key={opt.title} value={opt.title}>
                            {opt.title} ({opt.count})
                          </option>
                        ))
                      )}
                    </select>
                  )}

                  {recipeFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setRecipeFilter('all')}
                      className="text-[11px] font-bold text-[#9E3E14] hover:underline px-1"
                    >
                      Show all
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Confirm Clear All Banner */}
          {confirmClearAll && (
            <div
              role="alert"
              className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5"
            >
              <span className="text-xs font-semibold text-[#8A320C]">
                Remove all {filteredItems.length} items from this Shopping List?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearAllItems}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#C85A28] text-white text-xs font-bold hover:brightness-110 whitespace-nowrap"
                >
                  Yes, Clear All
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-[#1E2421] text-xs font-semibold hover:bg-[#FAF7F2] whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Active To Buy List */}
          {uncheckedItems.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#646E68] tabular-nums">
                  To Buy ({uncheckedItems.length})
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll((prev) => !prev)}
                  className="text-xs font-bold text-[#9E3E14] hover:underline whitespace-nowrap"
                >
                  Clear All
                </button>
              </div>

              {groupByMember && groupedUncheckedSections.length > 0 ? (
                <div className="space-y-3">
                  {groupedUncheckedSections.map((section) => {
                    const isUntaggedGroup = section.key === '__everyone__';
                    const sectionStyle = isUntaggedGroup
                      ? null
                      : getFamilyMemberColorStyle(section.colorKey);
                    return (
                      <div key={section.key} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 px-1">
                          <div className="inline-flex items-center gap-1.5 min-w-0">
                            {sectionStyle ? (
                              <span
                                aria-hidden="true"
                                className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                                style={{ backgroundColor: sectionStyle.swatchHex }}
                              />
                            ) : (
                              <Users className="w-3.5 h-3.5 text-[#646E68] shrink-0" />
                            )}
                            <span
                              style={sectionStyle ? { color: sectionStyle.textHex } : undefined}
                              className="text-xs font-extrabold truncate text-[#4B544F]"
                            >
                              {isUntaggedGroup ? section.name : `For ${section.name}`}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-[#646E68] tabular-nums shrink-0">
                            {section.items.length}{' '}
                            {section.items.length === 1 ? 'item' : 'items'}
                          </span>
                        </div>
                        <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden shadow-2xs">
                          {section.items.map(renderUncheckedItemRow)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden shadow-2xs">
                  {uncheckedItems.map(renderUncheckedItemRow)}
                </div>
              )}
            </div>
          )}

          {/* Stacked Crossed Off Section */}
          {checkedItems.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#646E68] tabular-nums">
                  Crossed Off ({checkedItems.length})
                </span>
                <button
                  type="button"
                  onClick={clearCheckedItems}
                  className="text-xs font-bold text-[#146C43] hover:underline whitespace-nowrap"
                >
                  Clear Crossed Off
                </button>
              </div>

              <div className="rounded-2xl bg-white/80 border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden">
                {checkedItems.map((item) => {
                  const quoteEntry = quotesById.get(item.id);
                  const unitPrice = quoteEntry?.fallbackUnitPrice;
                  const cStyle = getFamilyMemberColorStyle(item.addedByColor);
                  const assignedName = item.assignedMemberName || item.forMemberName;
                  const assignedStyle =
                    assignedName || item.memberColour
                      ? getFamilyMemberColorStyle(item.memberColour)
                      : null;
                  const isSchoolItem =
                    item.sourceApp === 'rememberthings' || Boolean(item.lessonTitle);
                  return (
                    <div key={item.id} className="flex items-center gap-2 px-2.5 py-1.5">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={true}
                        aria-label={`Put ${item.name} back on Shopping List`}
                        onClick={() => toggleItemChecked(item)}
                        className="flex-1 min-w-0 min-h-[40px] py-0.5 flex items-center gap-2.5 text-left"
                      >
                        <span className="w-5 h-5 rounded-md bg-[#146C43] text-white flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-[#646E68] line-through leading-snug truncate">
                            {item.quantityCount > 1 && (
                              <span className="tabular-nums mr-1.5 font-extrabold">
                                ×{item.quantityCount}
                              </span>
                            )}
                            {item.amount ? (
                              <span className="tabular-nums mr-1.5">{item.amount}</span>
                            ) : null}
                            <span>{item.name}</span>
                          </div>
                          {(() => {
                            const boughtSource = classifyShoppingSource(item.recipeTitle, item.kind);
                            const BoughtSourceIcon = boughtSource?.Icon;
                            return (
                              <div className="text-[10px] text-[#8A928D] flex items-center gap-1 min-w-0 truncate">
                                {assignedName && assignedStyle && (
                                  <span
                                    style={{
                                      backgroundColor: assignedStyle.softBadgeRgba,
                                      color: assignedStyle.textHex,
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold shrink-0 opacity-85"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="w-1.5 h-1.5 rounded-full shrink-0 border border-black/10"
                                      style={{ backgroundColor: assignedStyle.swatchHex }}
                                    />
                                    <span>For {assignedName}</span>
                                  </span>
                                )}
                                {isSchoolItem && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FFF3E0] border border-[#C85A28]/25 font-bold text-[#9E3E14] shrink-0 opacity-85">
                                    <GraduationCap className="w-2.5 h-2.5 shrink-0" />
                                    <span>School</span>
                                  </span>
                                )}
                                {isFamilyMode && item.addedByName ? (
                                  <>
                                    <span
                                      style={{ color: cStyle.textHex }}
                                      className="truncate shrink-0 inline-flex items-center gap-1"
                                    >
                                      <span
                                        aria-hidden="true"
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: cStyle.swatchHex }}
                                      />
                                      <span>
                                        {item.addedByName}
                                        {item.checkedByName
                                          ? ` · Crossed off by ${item.checkedByName}`
                                          : ''}
                                      </span>
                                    </span>
                                    {boughtSource && BoughtSourceIcon && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-0.5 min-w-0 truncate">
                                          <BoughtSourceIcon className="w-2.5 h-2.5 shrink-0" />
                                          <span className="truncate">{boughtSource.label}</span>
                                        </span>
                                      </>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    {[item.brand, item.packSize].filter(Boolean).length > 0 && (
                                      <span className="truncate">
                                        {[item.brand, item.packSize].filter(Boolean).join(' · ')}
                                      </span>
                                    )}
                                    {boughtSource && BoughtSourceIcon ? (
                                      <>
                                        {[item.brand, item.packSize].filter(Boolean).length > 0 && (
                                          <span aria-hidden="true">·</span>
                                        )}
                                        <span className="inline-flex items-center gap-0.5 min-w-0 truncate">
                                          <BoughtSourceIcon className="w-2.5 h-2.5 shrink-0" />
                                          <span className="truncate">{boughtSource.label}</span>
                                        </span>
                                      </>
                                    ) : (
                                      !assignedName &&
                                      !isSchoolItem &&
                                      [item.brand, item.packSize].filter(Boolean).length === 0 && (
                                        <span>Bought</span>
                                      )
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      </button>

                      {unitPrice !== null && unitPrice !== undefined && unitPrice > 0 && (
                        <span className="text-xs font-bold text-[#8C948F] line-through tabular-nums shrink-0">
                          {formatPriceGBP(unitPrice * item.quantityCount)}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleItemChecked(item)}
                        className="min-h-[36px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#E7F2EC] border border-[#E4DDD0] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Need</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => removeItem(item)}
                        aria-label={`Remove ${item.name}`}
                        className="min-w-[44px] min-h-[44px] rounded-xl text-[#8C948F] hover:text-[#9E3E14] hover:bg-[#C85A28]/10 flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Distraction-Free In-Shop Mode Overlay */}
      <InShopScreen
        isOpen={isInShopOpen}
        listTitle={
          isFamilyMode && activeFamilyList ? activeFamilyList.title : 'Personal Shopping List'
        }
        isFamilyMode={isFamilyMode}
        items={filteredItems.map<InShopItemEntry>((item) => ({
          id: item.id,
          name: item.name,
          quantityCount: item.quantityCount,
          amount: item.amount || item.packSize || '',
          checked: item.checked,
          addedByName: item.addedByName,
          addedByColor: item.addedByColor,
          forMemberName: item.assignedMemberName || item.forMemberName,
          forMemberColor: item.memberColour,
          sourceApp: item.sourceApp,
          lessonTitle: item.lessonTitle,
        }))}
        onToggleItem={(id) => {
          const match = unifiedItems.find((entry) => entry.id === id);
          if (match) toggleItemChecked(match);
        }}
        onClearChecked={clearCheckedItems}
        onClose={() => setIsInShopOpen(false)}
      />

      {/* Multi-Select Individual Item Transfer Modal (Personal <-> Family) */}
      <FamilyListTransferModal
        isOpen={transferModal.isOpen}
        initialDirection={transferModal.direction}
        joinedFamilyLists={joinedFamilyLists}
        activeFamilyListId={activeFamilyListId}
        initialFamilyListId={transferModal.targetFamilyListId}
        currentUid={currentUid}
        restockList={restockList}
        checklist={checklist}
        activeFamilyItems={familyItems}
        onImportPersonalToFamily={(listRef, mode, selection) =>
          onImportPersonalToFamily(listRef, mode, selection)
        }
        onExportFamilyToPersonal={onExportFamilyToPersonal}
        onComplete={(msg) =>
          showActionToast({
            message: msg,
            tone: 'success',
          })
        }
        onClose={() =>
          setTransferModal((prev) => ({
            ...prev,
            isOpen: false,
          }))
        }
      />
    </section>
  );
};
