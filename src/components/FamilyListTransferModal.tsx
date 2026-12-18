import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckSquare,
  Copy,
  Loader2,
  Square,
  Users,
  X,
} from 'lucide-react';
import { fetchFamilyListItemsFromCloud } from '../lib/firestoreStore';
import { getFamilyMemberColorStyle } from '../lib/storage';
import { useBackHandler } from '../lib/useBackNavigation';
import type {
  FamilyListItem,
  JoinedFamilyListRef,
  RecipeChecklistItem,
  RestockItem,
} from '../types/allergen';

export type TransferDirection = 'personal_to_family' | 'family_to_personal';

export interface PersonalTransferSelection {
  restockIds: string[];
  checklistIds: string[];
  existingItemsOverride?: FamilyListItem[];
}

interface SelectablePersonalEntry {
  key: string;
  kind: 'restock' | 'checklist';
  id: string;
  name: string;
  quantityCount: number;
  amountOrPack: string;
  note: string;
  forMemberName?: string;
  checked: boolean;
  alreadyOnTarget: boolean;
}

interface FamilyListTransferModalProps {
  isOpen: boolean;
  initialDirection: TransferDirection;
  joinedFamilyLists: JoinedFamilyListRef[];
  activeFamilyListId: string | null;
  initialFamilyListId: string | null;
  currentUid: string | null;
  restockList: RestockItem[];
  checklist: RecipeChecklistItem[];
  activeFamilyItems: FamilyListItem[];
  onImportPersonalToFamily: (
    listRef: JoinedFamilyListRef,
    mode: 'copy' | 'move',
    selection: PersonalTransferSelection
  ) => Promise<number>;
  onExportFamilyToPersonal: (
    listRef: JoinedFamilyListRef,
    items: FamilyListItem[],
    mode: 'copy' | 'move'
  ) => Promise<number>;
  onComplete?: (message: string) => void;
  onClose: () => void;
}

function normalizeName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export const FamilyListTransferModal: React.FC<FamilyListTransferModalProps> = ({
  isOpen,
  initialDirection,
  joinedFamilyLists,
  activeFamilyListId,
  initialFamilyListId,
  currentUid,
  restockList,
  checklist,
  activeFamilyItems,
  onImportPersonalToFamily,
  onExportFamilyToPersonal,
  onComplete,
  onClose,
}) => {
  useBackHandler(isOpen, onClose, 42);

  const [direction, setDirection] = useState<TransferDirection>(initialDirection);
  const [selectedFamilyListId, setSelectedFamilyListId] = useState<string>(
    initialFamilyListId || activeFamilyListId || joinedFamilyLists[0]?.listId || ''
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [loadedItemsByListId, setLoadedItemsByListId] = useState<
    Record<string, FamilyListItem[]>
  >({});
  const [isLoadingFamilyItems, setIsLoadingFamilyItems] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const hasSeededSelectionRef = useRef<string>('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setDirection(initialDirection);
    const resolvedId =
      initialFamilyListId || activeFamilyListId || joinedFamilyLists[0]?.listId || '';
    setSelectedFamilyListId(resolvedId);
    setLoadedItemsByListId({});
    setErrorMsg(null);
    hasSeededSelectionRef.current = '';
  }, [isOpen, initialDirection, initialFamilyListId, activeFamilyListId, joinedFamilyLists]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const targetFamilyList = useMemo(
    () =>
      joinedFamilyLists.find((l) => l.listId === selectedFamilyListId) ||
      joinedFamilyLists[0] ||
      null,
    [joinedFamilyLists, selectedFamilyListId]
  );

  // Load items for non-active family list so duplicate detection & Family -> Personal works from any tab
  useEffect(() => {
    if (!isOpen || !targetFamilyList || !currentUid) return;
    if (targetFamilyList.listId === activeFamilyListId) return;
    if (loadedItemsByListId[targetFamilyList.listId]) return;

    let cancelled = false;
    setIsLoadingFamilyItems(true);
    void fetchFamilyListItemsFromCloud(
      targetFamilyList.listId,
      currentUid,
      targetFamilyList.role === 'owner'
    )
      .then((items) => {
        if (cancelled || !isMountedRef.current) return;
        setLoadedItemsByListId((prev) => ({
          ...prev,
          [targetFamilyList.listId]: items,
        }));
      })
      .catch(() => {
        if (!cancelled && isMountedRef.current) {
          setErrorMsg('Could not load items from that family list right now.');
        }
      })
      .finally(() => {
        if (!cancelled && isMountedRef.current) {
          setIsLoadingFamilyItems(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, targetFamilyList, currentUid, activeFamilyListId, loadedItemsByListId]);

  const targetFamilyItems = useMemo(() => {
    if (!targetFamilyList) return [];
    if (targetFamilyList.listId === activeFamilyListId) {
      return activeFamilyItems;
    }
    return loadedItemsByListId[targetFamilyList.listId] || [];
  }, [targetFamilyList, activeFamilyListId, activeFamilyItems, loadedItemsByListId]);

  const personalEntries = useMemo<SelectablePersonalEntry[]>(() => {
    const existingFamilyKeys = new Set(
      targetFamilyItems
        .filter((i) => !currentUid || i.addedByUid === currentUid)
        .map((i) => normalizeName(i.name))
    );

    const out: SelectablePersonalEntry[] = [];
    const seenPersonal = new Set<string>();

    for (const r of restockList) {
      const norm = normalizeName(r.name);
      if (!norm || seenPersonal.has(norm)) continue;
      seenPersonal.add(norm);
      out.push({
        key: `r:${r.id}`,
        kind: 'restock',
        id: r.id,
        name: r.name,
        quantityCount: Math.max(1, r.quantityCount || 1),
        amountOrPack: r.packSize || '',
        note: r.note || '',
        forMemberName: r.forMemberName,
        checked: Boolean(r.bought),
        alreadyOnTarget: existingFamilyKeys.has(norm),
      });
    }

    for (const c of checklist) {
      const norm = normalizeName(c.name);
      if (!norm || seenPersonal.has(norm)) continue;
      seenPersonal.add(norm);
      out.push({
        key: `c:${c.id}`,
        kind: 'checklist',
        id: c.id,
        name: c.name,
        quantityCount: Math.max(1, c.quantityCount || 1),
        amountOrPack: c.amount || '',
        note: c.recipeTitle || '',
        forMemberName: c.forMemberName,
        checked: Boolean(c.checked),
        alreadyOnTarget: existingFamilyKeys.has(norm),
      });
    }

    return out;
  }, [restockList, checklist, targetFamilyItems, currentUid]);

  const personalNormalizedNames = useMemo(() => {
    const set = new Set<string>();
    for (const r of restockList) {
      const n = normalizeName(r.name);
      if (n) set.add(n);
    }
    for (const c of checklist) {
      const n = normalizeName(c.name);
      if (n) set.add(n);
    }
    return set;
  }, [restockList, checklist]);

  const exportableFamilyEntries = useMemo(() => {
    if (!targetFamilyList || !currentUid) return [];
    const base =
      targetFamilyList.role === 'owner'
        ? targetFamilyItems
        : targetFamilyItems.filter((i) => i.addedByUid === currentUid);
    return base.map((fi) => ({
      key: `f:${fi.itemId}`,
      item: fi,
      alreadyOnTarget: personalNormalizedNames.has(normalizeName(fi.name)),
    }));
  }, [targetFamilyList, currentUid, targetFamilyItems, personalNormalizedNames]);

  // Seed initial selection once per direction + target list when items are ready
  useEffect(() => {
    if (!isOpen || !targetFamilyList) return;
    if (isLoadingFamilyItems) return;

    const seedToken = `${direction}:${targetFamilyList.listId}`;
    if (hasSeededSelectionRef.current === seedToken) return;
    hasSeededSelectionRef.current = seedToken;

    if (direction === 'personal_to_family') {
      const newOnly = personalEntries.filter((e) => !e.alreadyOnTarget).map((e) => e.key);
      setSelectedKeys(new Set(newOnly));
    } else {
      const newOnly = exportableFamilyEntries.filter((e) => !e.alreadyOnTarget).map((e) => e.key);
      setSelectedKeys(new Set(newOnly));
    }
  }, [
    isOpen,
    direction,
    targetFamilyList,
    isLoadingFamilyItems,
    personalEntries,
    exportableFamilyEntries,
  ]);

  if (!isOpen || !targetFamilyList) return null;

  const activeRowsCount =
    direction === 'personal_to_family' ? personalEntries.length : exportableFamilyEntries.length;

  const selectedPersonalEntries = personalEntries.filter((e) => selectedKeys.has(e.key));
  const selectedFamilyEntries = exportableFamilyEntries.filter((e) => selectedKeys.has(e.key));
  const selectedCount =
    direction === 'personal_to_family'
      ? selectedPersonalEntries.length
      : selectedFamilyEntries.length;

  const allSelected = activeRowsCount > 0 && selectedCount === activeRowsCount;

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAllToggle = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
      return;
    }
    if (direction === 'personal_to_family') {
      setSelectedKeys(new Set(personalEntries.map((e) => e.key)));
    } else {
      setSelectedKeys(new Set(exportableFamilyEntries.map((e) => e.key)));
    }
  };

  const handleSelectNewOnly = () => {
    if (direction === 'personal_to_family') {
      setSelectedKeys(new Set(personalEntries.filter((e) => !e.alreadyOnTarget).map((e) => e.key)));
    } else {
      setSelectedKeys(
        new Set(exportableFamilyEntries.filter((e) => !e.alreadyOnTarget).map((e) => e.key))
      );
    }
  };

  const handleExecuteTransfer = async (mode: 'copy' | 'move') => {
    if (selectedCount === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      if (direction === 'personal_to_family') {
        const restockIds = selectedPersonalEntries
          .filter((e) => e.kind === 'restock')
          .map((e) => e.id);
        const checklistIds = selectedPersonalEntries
          .filter((e) => e.kind === 'checklist')
          .map((e) => e.id);

        const importedCount = await onImportPersonalToFamily(targetFamilyList, mode, {
          restockIds,
          checklistIds,
          existingItemsOverride: targetFamilyItems,
        });

        const msg =
          mode === 'move'
            ? `Moved ${selectedCount} ${selectedCount === 1 ? 'item' : 'items'} to ${targetFamilyList.title}`
            : importedCount > 0
              ? `Copied ${importedCount} ${importedCount === 1 ? 'item' : 'items'} to ${targetFamilyList.title}`
              : `Selected items were already in ${targetFamilyList.title}`;

        onComplete?.(msg);
        onClose();
      } else {
        const itemsToExport = selectedFamilyEntries.map((e) => e.item);
        const count = await onExportFamilyToPersonal(targetFamilyList, itemsToExport, mode);
        const msg =
          mode === 'move'
            ? `Moved ${count} ${count === 1 ? 'item' : 'items'} to your Personal list`
            : `Copied ${count} ${count === 1 ? 'item' : 'items'} to your Personal list`;

        onComplete?.(msg);
        onClose();
      }
    } catch {
      if (isMountedRef.current) {
        setErrorMsg('Could not transfer items right now. Please try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const newAvailableCount =
    direction === 'personal_to_family'
      ? personalEntries.filter((e) => !e.alreadyOnTarget).length
      : exportableFamilyEntries.filter((e) => !e.alreadyOnTarget).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-items-modal-title"
      className="fixed inset-0 z-[65] bg-[#1E2421]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] bg-white rounded-t-[28px] sm:rounded-[28px] border border-[#E4DFD5] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile sheet drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 bg-[#FAF7F2] flex justify-center shrink-0">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-[#D5CEC1]" />
        </div>

        {/* Header */}
        <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#EAE4D9] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="transfer-items-modal-title"
                className="text-sm font-extrabold font-display text-[#1E2421] truncate"
              >
                Transfer Individual Items
              </h3>
              <p className="text-[11px] text-[#646E68] truncate">
                Choose which items to copy or move
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfer modal"
            className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls: Direction + Target Family List */}
        <div className="px-4 pt-3 pb-2.5 border-b border-[#F1ECE3] space-y-2.5 shrink-0 bg-white">
          <div
            role="tablist"
            aria-label="Transfer direction"
            className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#EFEAE1] border border-[#E4DDD0]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'personal_to_family'}
              onClick={() => {
                setDirection('personal_to_family');
                setErrorMsg(null);
              }}
              className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                direction === 'personal_to_family'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              <span>Personal</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
              <span>Family</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'family_to_personal'}
              onClick={() => {
                setDirection('family_to_personal');
                setErrorMsg(null);
              }}
              className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                direction === 'family_to_personal'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              <span>Family</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
              <span>Personal</span>
            </button>
          </div>

          {joinedFamilyLists.length > 1 ? (
            <div className="flex items-center gap-2">
              <label
                htmlFor="transfer-family-list-select"
                className="text-[11px] font-bold text-[#646E68] whitespace-nowrap shrink-0"
              >
                Family list:
              </label>
              <select
                id="transfer-family-list-select"
                value={targetFamilyList.listId}
                onChange={(e) => setSelectedFamilyListId(e.target.value)}
                className="flex-1 min-h-[38px] rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] px-2.5 py-1 text-xs font-bold text-[#1E2421] outline-none"
              >
                {joinedFamilyLists.map((list) => (
                  <option key={list.listId} value={list.listId}>
                    {list.title} ({list.role === 'owner' ? 'Central' : 'Contributor'})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-[#646E68]">
              <Users className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
              <span className="truncate">
                {direction === 'personal_to_family' ? 'Destination: ' : 'Source: '}
                <strong className="text-[#1E2421]">{targetFamilyList.title}</strong>
              </span>
            </div>
          )}

          {activeRowsCount > 0 && !isLoadingFamilyItems && (
            <div className="flex items-center justify-between gap-2 text-[11px] pt-0.5">
              <span className="font-semibold text-[#646E68] tabular-nums">
                {selectedCount} of {activeRowsCount} selected
              </span>
              <div className="flex items-center gap-3">
                {newAvailableCount > 0 && newAvailableCount < activeRowsCount && (
                  <button
                    type="button"
                    onClick={handleSelectNewOnly}
                    className="font-bold text-[#146C43] hover:underline whitespace-nowrap"
                  >
                    Select new ({newAvailableCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSelectAllToggle}
                  className="font-bold text-[#146C43] hover:underline whitespace-nowrap"
                >
                  {allSelected ? 'Clear selection' : 'Select all'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Checklist */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-3 py-2 text-xs font-semibold text-[#9E3E14]"
            >
              {errorMsg}
            </div>
          )}

          {isLoadingFamilyItems ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs font-semibold text-[#646E68]">
              <Loader2 className="w-4 h-4 animate-spin text-[#146C43]" />
              <span>Loading {targetFamilyList.title} items…</span>
            </div>
          ) : activeRowsCount === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <p className="text-xs font-bold text-[#1E2421]">
                {direction === 'personal_to_family'
                  ? 'No items on your Personal list'
                  : `No items to transfer from ${targetFamilyList.title}`}
              </p>
              <p className="text-[11px] text-[#646E68]">
                {direction === 'personal_to_family'
                  ? 'Add items to your Personal shopping list first.'
                  : 'Switch direction above to import from your Personal list instead.'}
              </p>
            </div>
          ) : direction === 'personal_to_family' ? (
            <div className="divide-y divide-[#F1ECE3] border border-[#EAE4D9] rounded-2xl overflow-hidden bg-white">
              {personalEntries.map((entry) => {
                const isSelected = selectedKeys.has(entry.key);
                const metaParts = [
                  entry.quantityCount > 1 ? `×${entry.quantityCount}` : '',
                  entry.amountOrPack,
                  entry.forMemberName ? `For ${entry.forMemberName}` : '',
                  entry.note,
                  entry.checked ? 'Crossed off' : '',
                  entry.alreadyOnTarget ? 'Already in family list' : '',
                ].filter(Boolean);

                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    onClick={() => toggleKey(entry.key)}
                    className={`w-full min-h-[48px] px-3 py-2.5 flex items-center gap-2.5 text-left transition-colors ${
                      isSelected ? 'bg-[#E7F2EC]/45' : 'bg-white hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <span className="shrink-0 text-[#146C43]">
                      {isSelected ? (
                        <CheckSquare className="w-4.5 h-4.5" />
                      ) : (
                        <Square className="w-4.5 h-4.5 text-[#8C948F]" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-xs sm:text-sm font-bold leading-snug truncate ${
                          entry.checked ? 'text-[#646E68] line-through' : 'text-[#1E2421]'
                        }`}
                      >
                        {entry.name}
                      </div>
                      {metaParts.length > 0 && (
                        <div className="text-[11px] text-[#646E68] truncate tabular-nums">
                          {metaParts.join(' · ')}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-[#F1ECE3] border border-[#EAE4D9] rounded-2xl overflow-hidden bg-white">
              {exportableFamilyEntries.map(({ key, item, alreadyOnTarget }) => {
                const isSelected = selectedKeys.has(key);
                const cStyle = getFamilyMemberColorStyle(item.addedByColor);
                const qty = item.quantityCount ?? 1;
                const metaParts = [
                  qty > 1 ? `×${qty}` : '',
                  item.amount,
                  item.forMemberName ? `For ${item.forMemberName}` : '',
                  item.addedByName || '',
                  item.checked ? 'Crossed off' : '',
                  alreadyOnTarget ? 'Already on Personal' : '',
                ].filter(Boolean);

                return (
                  <button
                    key={key}
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    onClick={() => toggleKey(key)}
                    className={`w-full min-h-[48px] px-3 py-2.5 flex items-center gap-2.5 text-left transition-colors ${
                      isSelected ? 'bg-[#E7F2EC]/45' : 'bg-white hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <span className="shrink-0 text-[#146C43]">
                      {isSelected ? (
                        <CheckSquare className="w-4.5 h-4.5" />
                      ) : (
                        <Square className="w-4.5 h-4.5 text-[#8C948F]" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-xs sm:text-sm font-bold leading-snug truncate ${
                          item.checked ? 'text-[#646E68] line-through' : 'text-[#1E2421]'
                        }`}
                      >
                        {item.name}
                      </div>
                      {metaParts.length > 0 && (
                        <div className="text-[11px] text-[#646E68] truncate tabular-nums">
                          {metaParts.join(' · ')}
                        </div>
                      )}
                    </div>

                    <span
                      title={item.addedByName || 'Family member'}
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                      style={{ backgroundColor: cStyle.swatchHex }}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Sticky Action Footer */}
        <div className="px-4 py-3 bg-[#FAF7F2] border-t border-[#EAE4D9] flex flex-wrap items-center justify-between gap-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-3.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap transition-colors"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={selectedCount === 0 || isSubmitting || isLoadingFamilyItems}
              onClick={() => void handleExecuteTransfer('copy')}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#E7F2EC] hover:bg-[#D5E9DE] disabled:opacity-45 text-[#146C43] text-xs font-extrabold inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap transition-colors"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>Copy ({selectedCount})</span>
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || isSubmitting || isLoadingFamilyItems}
              onClick={() => void handleExecuteTransfer('move')}
              className="min-h-[44px] px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-45 text-white text-xs font-extrabold inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap shadow-xs transition-colors"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>Move ({selectedCount})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
