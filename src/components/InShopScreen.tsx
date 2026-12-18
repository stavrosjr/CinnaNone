import React, { useEffect } from 'react';
import { ArrowLeft, Check, Eye, GraduationCap, ShoppingBasket, Trash2 } from 'lucide-react';
import { getFamilyMemberColorStyle } from '../lib/storage';
import { useBackHandler } from '../lib/useBackNavigation';
import { useWakeLock } from '../lib/useWakeLock';
import type { FamilyMemberColorKey } from '../types/allergen';

export interface InShopItemEntry {
  id: string;
  name: string;
  quantityCount: number;
  amount: string;
  checked: boolean;
  addedByName?: string;
  addedByColor?: FamilyMemberColorKey;
  forMemberName?: string;
  forMemberColor?: FamilyMemberColorKey;
  sourceApp?: string;
  lessonTitle?: string;
}

interface InShopScreenProps {
  isOpen: boolean;
  listTitle: string;
  isFamilyMode: boolean;
  items: InShopItemEntry[];
  onToggleItem: (id: string) => void;
  onClearChecked: () => void;
  onClose: () => void;
}

export const InShopScreen: React.FC<InShopScreenProps> = ({
  isOpen,
  listTitle,
  isFamilyMode,
  items,
  onToggleItem,
  onClearChecked,
  onClose,
}) => {
  useBackHandler(isOpen, onClose, 45);
  const wakeLock = useWakeLock(isOpen);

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

  if (!isOpen) return null;

  const toGetItems = items.filter((item) => !item.checked);
  const inBasketItems = items.filter((item) => item.checked);

  const formatQuantityLabel = (item: InShopItemEntry): string => {
    const parts: string[] = [];
    if (item.quantityCount > 1) parts.push(`×${item.quantityCount}`);
    if (item.amount.trim()) parts.push(item.amount.trim());
    return parts.join(' · ');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`In Shop mode for ${listTitle}`}
      className="fixed inset-0 z-[70] bg-[#FAF7F2] flex flex-col overflow-hidden"
    >
      {/* Compact Sticky Top Bar */}
      <header className="h-14 px-3 sm:px-6 bg-white/95 backdrop-blur-md border-b border-[#EAE4D9] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Exit In Shop mode"
          className="min-h-[44px] min-w-[44px] -ml-1.5 px-2.5 rounded-xl text-[#1E2421] hover:bg-[#EFEAE1] inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 shrink-0 text-[#146C43]" />
          <span>Back</span>
        </button>

        <div className="min-w-0 text-center flex-1 px-1">
          <h2 className="text-sm sm:text-base font-extrabold text-[#1E2421] font-display truncate">
            {listTitle}
          </h2>
          <p className="text-[11px] font-semibold text-[#646E68] tabular-nums leading-none mt-0.5">
            {toGetItems.length === 0
              ? 'All items in basket'
              : `${toGetItems.length} left to get`}
          </p>
        </div>

        <button
          type="button"
          onClick={wakeLock.toggle}
          aria-pressed={wakeLock.enabled}
          title={
            wakeLock.enabled
              ? 'Screen stays awake while shopping'
              : 'Keep screen awake while shopping'
          }
          className={`min-h-[40px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            wakeLock.enabled
              ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
              : 'bg-[#FAF7F2] border-[#DDD6C9] text-[#4B544F] hover:text-[#1E2421]'
          }`}
        >
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">
            {wakeLock.enabled ? 'Screen On' : 'Keep Screen On'}
          </span>
          <span className="sm:hidden">{wakeLock.enabled ? 'On' : 'Awake'}</span>
        </button>
      </header>

      {wakeLock.errorNotice && (
        <div className="bg-[#FFF6F2] border-b border-[#C85A28]/25 px-4 py-2 text-[11px] font-semibold text-[#9E3E14] flex items-center justify-between gap-2 shrink-0">
          <span>{wakeLock.errorNotice}</span>
          <button
            type="button"
            onClick={wakeLock.clearNotice}
            className="font-bold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Distraction-Free Scrollable Checklist */}
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-2xl mx-auto px-3 sm:px-6 py-4 space-y-5 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
          {items.length === 0 ? (
            <div className="rounded-3xl bg-white border border-[#EAE4D9] p-8 text-center space-y-2.5 mt-4">
              <div className="w-12 h-12 rounded-2xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center mx-auto">
                <ShoppingBasket className="w-6 h-6" />
              </div>
              <h3 className="text-base font-extrabold text-[#1E2421] font-display">
                No items on this list
              </h3>
              <p className="text-xs text-[#646E68]">
                Go back to add items before starting your shop.
              </p>
            </div>
          ) : (
            <>
              {/* Active To Get Items */}
              {toGetItems.length > 0 ? (
                <section aria-label="Items to get" className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#646E68] tabular-nums">
                      To Get ({toGetItems.length})
                    </span>
                  </div>

                  <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden shadow-2xs">
                    {toGetItems.map((item) => {
                      const qtyLabel = formatQuantityLabel(item);
                      const memberColor =
                        isFamilyMode && item.addedByColor
                          ? getFamilyMemberColorStyle(item.addedByColor)
                          : null;
                      const assignedMemberColor =
                        item.forMemberName || item.forMemberColor
                          ? getFamilyMemberColorStyle(item.forMemberColor)
                          : null;
                      const isSchoolItem =
                        item.sourceApp === 'rememberthings' || Boolean(item.lessonTitle);

                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="checkbox"
                          aria-checked={false}
                          aria-label={`Check off ${item.name}${qtyLabel ? `, ${qtyLabel}` : ''}${
                            item.forMemberName ? `, for ${item.forMemberName}` : ''
                          }${isSchoolItem ? ', school cooking item' : ''}${
                            isFamilyMode && item.addedByName
                              ? `, added by ${item.addedByName}`
                              : ''
                          }`}
                          onClick={() => onToggleItem(item.id)}
                          className="w-full min-h-[56px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-[#FAF7F2] active:bg-[#E7F2EC]/70 transition-colors group"
                        >
                          <span className="w-6 h-6 rounded-lg border-2 border-[#C7BEB0] group-hover:border-[#146C43] bg-white flex items-center justify-center shrink-0 transition-colors" />

                          <span className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-[15px] sm:text-base font-bold text-[#1E2421] leading-snug break-words">
                              {item.name}
                            </span>
                            {item.forMemberName && assignedMemberColor && (
                              <span
                                style={{
                                  backgroundColor: assignedMemberColor.softBadgeRgba,
                                  color: assignedMemberColor.textHex,
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold whitespace-nowrap"
                              >
                                <span
                                  aria-hidden="true"
                                  className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                                  style={{ backgroundColor: assignedMemberColor.swatchHex }}
                                />
                                <span>For {item.forMemberName}</span>
                              </span>
                            )}
                            {isSchoolItem && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#FFF3E0] border border-[#C85A28]/25 text-[10px] font-extrabold text-[#9E3E14] whitespace-nowrap">
                                <GraduationCap className="w-2.5 h-2.5 shrink-0" />
                                <span>School</span>
                              </span>
                            )}
                            {isSchoolItem && item.lessonTitle && (
                              <span className="text-[11px] font-semibold text-[#646E68] truncate max-w-full">
                                {item.lessonTitle}
                              </span>
                            )}
                          </span>

                          {(qtyLabel || memberColor) && (
                            <span className="flex items-center gap-2 shrink-0">
                              {qtyLabel && (
                                <span className="text-xs sm:text-sm font-extrabold text-[#146C43] tabular-nums whitespace-nowrap">
                                  {qtyLabel}
                                </span>
                              )}
                              {memberColor && (
                                <span
                                  title={item.addedByName || 'Family member'}
                                  aria-hidden="true"
                                  className="w-3 h-3 rounded-full shrink-0 border border-black/10"
                                  style={{ backgroundColor: memberColor.swatchHex }}
                                />
                              )}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : (
                <div className="rounded-2xl bg-[#E7F2EC]/75 border border-[#146C43]/20 p-5 text-center space-y-1.5">
                  <div className="w-10 h-10 rounded-full bg-[#146C43] text-white flex items-center justify-center mx-auto">
                    <Check className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <h3 className="text-sm sm:text-base font-extrabold text-[#0E4D30] font-display">
                    Everything is in your basket
                  </h3>
                  <p className="text-xs text-[#146C43]">
                    Tap any item below if you still need to grab it.
                  </p>
                </div>
              )}

              {/* Bottom In Basket Section */}
              {inBasketItems.length > 0 && (
                <section aria-label="Items in basket" className="space-y-2 pt-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#646E68] tabular-nums">
                      In Basket ({inBasketItems.length})
                    </span>
                    <button
                      type="button"
                      onClick={onClearChecked}
                      className="min-h-[34px] px-2 rounded-lg text-xs font-bold text-[#146C43] hover:bg-[#E7F2EC]/70 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Basket</span>
                    </button>
                  </div>

                  <div className="rounded-2xl bg-white/75 border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden">
                    {inBasketItems.map((item) => {
                      const qtyLabel = formatQuantityLabel(item);
                      const memberColor =
                        isFamilyMode && item.addedByColor
                          ? getFamilyMemberColorStyle(item.addedByColor)
                          : null;
                      const assignedMemberColor =
                        item.forMemberName || item.forMemberColor
                          ? getFamilyMemberColorStyle(item.forMemberColor)
                          : null;
                      const isSchoolItem =
                        item.sourceApp === 'rememberthings' || Boolean(item.lessonTitle);

                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="checkbox"
                          aria-checked={true}
                          aria-label={`Move ${item.name} back to To Get`}
                          onClick={() => onToggleItem(item.id)}
                          className="w-full min-h-[50px] px-4 py-2.5 flex items-center gap-3.5 text-left hover:bg-[#FAF7F2] active:bg-[#EFEAE1] transition-colors"
                        >
                          <span className="w-6 h-6 rounded-lg bg-[#146C43] text-white flex items-center justify-center shrink-0">
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </span>

                          <span className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm sm:text-[15px] font-semibold text-[#646E68] line-through leading-snug break-words">
                              {item.name}
                            </span>
                            {item.forMemberName && assignedMemberColor && (
                              <span
                                style={{
                                  backgroundColor: assignedMemberColor.softBadgeRgba,
                                  color: assignedMemberColor.textHex,
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap opacity-80"
                              >
                                <span
                                  aria-hidden="true"
                                  className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                                  style={{ backgroundColor: assignedMemberColor.swatchHex }}
                                />
                                <span>For {item.forMemberName}</span>
                              </span>
                            )}
                            {isSchoolItem && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#FFF3E0] border border-[#C85A28]/25 text-[10px] font-bold text-[#9E3E14] whitespace-nowrap opacity-85">
                                <GraduationCap className="w-2.5 h-2.5 shrink-0" />
                                <span>School</span>
                              </span>
                            )}
                          </span>

                          {(qtyLabel || memberColor) && (
                            <span className="flex items-center gap-2 shrink-0 opacity-75">
                              {qtyLabel && (
                                <span className="text-xs font-bold text-[#8C948F] line-through tabular-nums whitespace-nowrap">
                                  {qtyLabel}
                                </span>
                              )}
                              {memberColor && (
                                <span
                                  title={item.addedByName || 'Family member'}
                                  aria-hidden="true"
                                  className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                                  style={{ backgroundColor: memberColor.swatchHex }}
                                />
                              )}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
