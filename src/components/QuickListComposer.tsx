import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  ClipboardPaste,
  Loader2,
  Minus,
  Plus,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import {
  collectTypoFixes,
  estimateQuickListItemCount,
  needsAiSplitting,
  type ParsedShopImportItem,
  parseMessageLocally,
  readClipboardContent,
  requestAiMessageParse,
  type TypoCorrectionSummary,
} from '../lib/shopMessageParser';
import type { UserProfile } from '../types/allergen';

const REVIEW_PREF_STORAGE_KEY = 'cinnanone_quick_list_review_v1';

function loadAlwaysReviewPref(): boolean {
  try {
    return window.localStorage.getItem(REVIEW_PREF_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export interface QuickListCommitMeta {
  typoFixes: TypoCorrectionSummary[];
  rawText: string;
  fallbackNote?: string;
  shouldBackgroundRefine?: boolean;
}

interface QuickListComposerProps {
  value: string;
  onChange: (next: string) => void;
  showTargetLabel?: boolean;
  targetListLabel: string;
  activeProfile: UserProfile;
  autoFocusTrigger?: number;
  onCommitItems: (
    items: Array<{
      name: string;
      quantityCount: number;
      packSize?: string;
      note?: string;
      sourceLabel?: string;
    }>,
    meta: QuickListCommitMeta
  ) => Promise<void>;
  onOpenTextImport?: () => void;
  onOpenScreenshotImport: (files?: File[]) => void;
}

export const QuickListComposer: React.FC<QuickListComposerProps> = ({
  value,
  onChange,
  showTargetLabel = false,
  targetListLabel,
  activeProfile,
  autoFocusTrigger = 0,
  onCommitItems,
  onOpenTextImport,
  onOpenScreenshotImport,
}) => {
  const [alwaysReview, setAlwaysReview] = useState<boolean>(() =>
    typeof window !== 'undefined' ? loadAlwaysReviewPref() : false
  );
  const [isSplittingProse, setIsSplittingProse] = useState(false);
  const [isRefiningPreview, setIsRefiningPreview] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<{ message: string; showPasteGuide?: boolean } | null>(null);
  const [previewItems, setPreviewItems] = useState<ParsedShopImportItem[]>([]);
  const [previewReason, setPreviewReason] = useState<'allergen' | 'review' | null>(null);
  const [previewSource, setPreviewSource] = useState<'ai' | 'local' | null>(null);
  const [previewRawText, setPreviewRawText] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const userEditedPreviewRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (autoFocusTrigger > 0) {
      window.setTimeout(() => textareaRef.current?.focus(), 60);
    }
  }, [autoFocusTrigger]);

  // Compact 2-line baseline (56px) that auto-grows cleanly up to 180px as lines are typed
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(180, Math.max(56, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [value]);

  const toggleAlwaysReview = () => {
    setAlwaysReview((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(REVIEW_PREF_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const commitParsedBatch = useCallback(
    async (
      itemsToCommit: ParsedShopImportItem[],
      rawText: string,
      options?: { fallbackNote?: string; shouldBackgroundRefine?: boolean }
    ) => {
      const valid = itemsToCommit.filter((i) => i.selected && i.name.trim().length > 0);
      if (valid.length === 0) return;

      // Abort any pending preview AI refinement once the user commits
      abortRef.current?.abort();
      setIsRefiningPreview(false);
      setIsAdding(true);

      // Dismiss mobile keyboard right away so scrolling reveals the full list
      textareaRef.current?.blur();

      try {
        await onCommitItems(
          valid.map((item) => ({
            name: item.name.trim(),
            quantityCount: item.quantityCount,
            packSize: item.packSize.trim() || undefined,
            note:
              [
                item.note.trim(),
                item.matchedTriggers.length > 0
                  ? `Check for ${item.matchedTriggers.join(', ')}`
                  : '',
              ]
                .filter(Boolean)
                .join(' · ') || undefined,
            sourceLabel: 'Quick list',
          })),
          {
            typoFixes: collectTypoFixes(valid),
            rawText,
            fallbackNote: options?.fallbackNote,
            shouldBackgroundRefine: options?.shouldBackgroundRefine,
          }
        );
        if (!isMountedRef.current) return;
        onChange('');
        setPreviewItems([]);
        setPreviewReason(null);
        setPreviewSource(null);
        setPreviewRawText('');
        setError(null);
      } finally {
        if (isMountedRef.current) {
          setIsAdding(false);
        }
      }
    },
    [onChange, onCommitItems]
  );

  const openPreviewWithOptionalAiPolish = useCallback(
    (localItems: ParsedShopImportItem[], rawText: string, reason: 'allergen' | 'review') => {
      abortRef.current?.abort();
      userEditedPreviewRef.current = false;
      setPreviewItems(localItems);
      setPreviewReason(reason);
      setPreviewSource('local');
      setPreviewRawText(rawText);
      setError(null);

      // Quietly polish spelling & hidden allergen risks in place while user inspects
      const controller = new AbortController();
      abortRef.current = controller;
      setIsRefiningPreview(true);
      const timer = window.setTimeout(() => controller.abort(), 7500);

      void requestAiMessageParse(rawText, activeProfile, controller.signal)
        .then((aiItems) => {
          if (
            !isMountedRef.current ||
            controller.signal.aborted ||
            userEditedPreviewRef.current ||
            aiItems.length === 0
          ) {
            return;
          }
          const hasAlerts = aiItems.some((i) => i.matchedTriggers.length > 0);
          setPreviewItems(aiItems);
          setPreviewReason(hasAlerts ? 'allergen' : reason);
          setPreviewSource('ai');
        })
        .catch(() => {
          // Local preview is already visible; ignore offline/timeout failures silently
        })
        .finally(() => {
          window.clearTimeout(timer);
          if (isMountedRef.current) {
            setIsRefiningPreview(false);
          }
        });
    },
    [activeProfile]
  );

  const runInstantAdd = useCallback(
    async (inputText: string) => {
      const trimmed = inputText.trim();
      if (trimmed.length < 2) {
        setError({ message: 'Type or paste at least one item first.' });
        return;
      }

      setError(null);

      // Only wait for AI first when input is a long unstructured chat sentence with no line breaks/commas
      if (needsAiSplitting(trimmed)) {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setIsSplittingProse(true);
        const timer = window.setTimeout(() => controller.abort(), 7000);

        try {
          const aiItems = await requestAiMessageParse(trimmed, activeProfile, controller.signal);
          window.clearTimeout(timer);
          if (!isMountedRef.current || controller.signal.aborted) return;
          if (aiItems.length === 0) {
            setError({
              message: 'No shopping items detected. Try one item per line or separate with commas.',
            });
            return;
          }
          const hasAlerts = aiItems.some((i) => i.matchedTriggers.length > 0);
          if (hasAlerts || alwaysReview) {
            userEditedPreviewRef.current = false;
            setPreviewItems(aiItems);
            setPreviewReason(hasAlerts ? 'allergen' : 'review');
            setPreviewSource('ai');
            setPreviewRawText(trimmed);
            return;
          }
          await commitParsedBatch(aiItems, trimmed, { shouldBackgroundRefine: false });
          return;
        } catch (err) {
          window.clearTimeout(timer);
          if (!isMountedRef.current) return;
          // If aborted by user clicking Clear, stop; otherwise fall back to local split
          const timedOut = err instanceof DOMException && err.name === 'AbortError';
          if (timedOut && abortRef.current !== controller) return;
          const fallbackItems = parseMessageLocally(trimmed, activeProfile);
          if (fallbackItems.length === 0) {
            setError({
              message: 'Could not extract items. Try putting one item per line or using commas.',
            });
            return;
          }
          const hasAlerts = fallbackItems.some((i) => i.matchedTriggers.length > 0);
          if (hasAlerts || alwaysReview) {
            userEditedPreviewRef.current = false;
            setPreviewItems(fallbackItems);
            setPreviewReason(hasAlerts ? 'allergen' : 'review');
            setPreviewSource('local');
            setPreviewRawText(trimmed);
            return;
          }
          await commitParsedBatch(fallbackItems, trimmed, {
            fallbackNote: 'Added with instant local split.',
            shouldBackgroundRefine: false,
          });
          return;
        } finally {
          window.clearTimeout(timer);
          if (isMountedRef.current) {
            setIsSplittingProse(false);
          }
        }
      }

      // Fast path (< 1ms): parse locally with UK typo fixes + instant hidden-allergen check
      const localItems = parseMessageLocally(trimmed, activeProfile);
      if (localItems.length === 0) {
        setError({
          message: 'No shopping items detected. Try one item per line or separate with commas.',
        });
        return;
      }

      const hasLocalAllergen = localItems.some((i) => i.matchedTriggers.length > 0);
      if (hasLocalAllergen || alwaysReview) {
        openPreviewWithOptionalAiPolish(
          localItems,
          trimmed,
          hasLocalAllergen ? 'allergen' : 'review'
        );
        return;
      }

      // Commit immediately (0ms perceived latency) & silently check rare typos/hidden triggers in background
      await commitParsedBatch(localItems, trimmed, { shouldBackgroundRefine: true });
    },
    [activeProfile, alwaysReview, commitParsedBatch, openPreviewWithOptionalAiPolish]
  );

  const handlePasteFromClipboard = async () => {
    setError(null);
    const result = await readClipboardContent();
    if (!isMountedRef.current) return;

    if (result.kind === 'image') {
      onOpenScreenshotImport([result.file]);
      return;
    }
    if (result.kind === 'text') {
      const next = value.trim() ? `${value.trimEnd()}\n${result.text}` : result.text;
      const clipped = next.slice(0, 4000);
      onChange(clipped);
      await runInstantAdd(clipped);
      return;
    }
    if (result.kind === 'empty') {
      setError({
        message: 'Clipboard is empty — copy a message in WhatsApp first.',
        showPasteGuide: Boolean(onOpenTextImport),
      });
      textareaRef.current?.focus();
      return;
    }
    setError({
      message: 'Clipboard blocked — press & hold inside the box and tap Paste.',
      showPasteGuide: Boolean(onOpenTextImport),
    });
    textareaRef.current?.focus();
  };

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (items) {
      const pastedImages: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        onOpenScreenshotImport(pastedImages);
      }
    }
  };

  const hasText = value.trim().length > 0;
  const canSubmit = value.trim().length >= 2;
  const approxCount = estimateQuickListItemCount(value);
  const selectedPreview = previewItems.filter((i) => i.selected && i.name.trim().length > 0);
  const flaggedPreviewCount = previewItems.filter((i) => i.matchedTriggers.length > 0).length;
  const fixedPreviewCount = collectTypoFixes(previewItems).length;
  const isBusy = isSplittingProse || isAdding;

  const updatePreviewItem = (id: string, patch: Partial<ParsedShopImportItem>) => {
    userEditedPreviewRef.current = true;
    setPreviewItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  return (
    <div className="space-y-1.5">
      {showTargetLabel && (
        <p className="text-[11px] font-semibold text-[#646E68] truncate leading-tight">
          Adding to <strong className="text-[#146C43]">{targetListLabel}</strong>
        </p>
      )}

      <textarea
        ref={textareaRef}
        id="shop-quick-list-input"
        rows={2}
        maxLength={4000}
        value={value}
        onPaste={handleTextareaPaste}
        onChange={(e) => {
          onChange(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          // Enter creates a natural new line like WhatsApp; Cmd/Ctrl+Enter adds on desktop
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isBusy && canSubmit) {
            e.preventDefault();
            void runInstantAdd(value);
          }
        }}
        placeholder={'Type or paste a list like WhatsApp…\n2 oat mlk, 500g pasat, bannas'}
        aria-label="Add shopping list items"
        className="w-full rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white px-3 py-2 text-xs sm:text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none resize-none leading-snug transition-colors"
      />

      {/* Quiet contextual line shown only once typing begins */}
      {hasText && (
        <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#646E68]">
          <span className="tabular-nums truncate">
            {approxCount > 0
              ? `${approxCount} item${approxCount === 1 ? '' : 's'} · instant add`
              : 'Instant add · fixes typos'}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-1 cursor-pointer select-none whitespace-nowrap font-semibold text-[#4B544F]">
              <input
                type="checkbox"
                checked={alwaysReview}
                onChange={toggleAlwaysReview}
                className="w-3.5 h-3.5 accent-[#146C43] rounded"
              />
              <span>Review</span>
            </label>
            {!isBusy && (
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setIsRefiningPreview(false);
                  onChange('');
                  setPreviewItems([]);
                  setPreviewReason(null);
                  setError(null);
                  textareaRef.current?.focus();
                }}
                className="font-semibold text-[#646E68] hover:text-[#1E2421] whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Single Primary Add CTA + Paste List when empty */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={isBusy || !canSubmit}
          onClick={() => void runInstantAdd(value)}
          className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-45 text-white text-xs sm:text-[13px] font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap tabular-nums transition-colors"
        >
          {isSplittingProse ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Splitting message…</span>
            </>
          ) : isAdding ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Adding…</span>
            </>
          ) : (
            <>
              <Plus className="w-4 h-4 shrink-0" />
              <span>{approxCount > 1 ? `Add ${approxCount} Items` : 'Add to List'}</span>
            </>
          )}
        </button>

        {!hasText && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handlePasteFromClipboard()}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-45 border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
            <span>Paste List</span>
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-2.5 py-2 text-[11px] font-semibold text-[#9E3E14] flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#C85A28]" />
            <span>{error.message}</span>
          </div>
          {error.showPasteGuide && onOpenTextImport && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                onOpenTextImport();
              }}
              className="text-[11px] font-extrabold text-[#146C43] hover:underline whitespace-nowrap shrink-0"
            >
              WhatsApp guide
            </button>
          )}
        </div>
      )}

      {/* Compact Inline Review Checklist (shown when an allergen is flagged or Review is enabled) */}
      {previewItems.length > 0 && (
        <div className="rounded-xl border border-[#EAE4D9] bg-[#FAF7F2] p-2.5 space-y-2">
          <div className="space-y-0.5">
            {previewReason === 'allergen' && (
              <p className="text-[11px] font-extrabold text-[#9E3E14] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[#C85A28]" />
                <span>Paused to check allergen alert before adding</span>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#646E68] tabular-nums">
              <span className="font-bold text-[#1E2421]">
                {previewItems.length} item{previewItems.length === 1 ? '' : 's'}
              </span>
              {isRefiningPreview ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#646E68]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Checking typos…</span>
                  </span>
                </>
              ) : previewSource === 'ai' ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#146C43] font-semibold">Checked</span>
                </>
              ) : null}
              {fixedPreviewCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {fixedPreviewCount} typo{fixedPreviewCount === 1 ? '' : 's'} fixed
                  </span>
                </>
              )}
              {flaggedPreviewCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold text-[#9E3E14]">
                    {flaggedPreviewCount} alert{flaggedPreviewCount === 1 ? '' : 's'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="divide-y divide-[#F1ECE3] rounded-lg border border-[#EAE4D9] bg-white overflow-hidden max-h-[240px] overflow-y-auto">
            {previewItems.map((item) => {
              const hasAlert = item.matchedTriggers.length > 0;
              return (
                <div
                  key={item.id}
                  className={`px-2 py-1.5 space-y-0.5 ${
                    hasAlert
                      ? 'bg-[#FFF6F2]'
                      : item.selected
                        ? 'bg-white'
                        : 'bg-[#FAF7F2]/70 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updatePreviewItem(item.id, { selected: !item.selected })}
                      aria-label={item.selected ? `Deselect ${item.name}` : `Select ${item.name}`}
                      className="min-w-[34px] min-h-[34px] -ml-1 flex items-center justify-center text-[#146C43] shrink-0"
                    >
                      {item.selected ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-[#8C948F]" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) =>
                          updatePreviewItem(item.id, {
                            name: e.target.value,
                            correctedFrom: '',
                          })
                        }
                        aria-label="Item name"
                        className="w-full bg-transparent text-xs font-bold text-[#1E2421] outline-none border-b border-transparent focus:border-[#146C43]"
                      />
                      {(item.packSize || item.correctedFrom || item.note) && (
                        <p className="text-[10px] text-[#646E68] truncate tabular-nums">
                          {[
                            item.packSize,
                            item.correctedFrom ? `from "${item.correctedFrom}"` : '',
                            item.note ? `Note: ${item.note}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="inline-flex items-center rounded-lg bg-[#FAF7F2] border border-[#DDD6C9] shrink-0">
                      <button
                        type="button"
                        disabled={item.quantityCount <= 1}
                        onClick={() =>
                          updatePreviewItem(item.id, {
                            quantityCount: Math.max(1, item.quantityCount - 1),
                          })
                        }
                        aria-label={`Decrease quantity of ${item.name}`}
                        className="w-7 h-7 flex items-center justify-center text-[#4B544F] disabled:opacity-35"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="min-w-[18px] text-center text-[11px] font-extrabold text-[#1E2421] tabular-nums">
                        {item.quantityCount}
                      </span>
                      <button
                        type="button"
                        disabled={item.quantityCount >= 99}
                        onClick={() =>
                          updatePreviewItem(item.id, {
                            quantityCount: Math.min(99, item.quantityCount + 1),
                          })
                        }
                        aria-label={`Increase quantity of ${item.name}`}
                        className="w-7 h-7 flex items-center justify-center text-[#4B544F] disabled:opacity-35"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        userEditedPreviewRef.current = true;
                        setPreviewItems((prev) => prev.filter((x) => x.id !== item.id));
                      }}
                      aria-label={`Remove ${item.name}`}
                      className="w-7 h-7 flex items-center justify-center text-[#8C948F] hover:text-[#9E3E14] shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {hasAlert && (
                    <p className="pl-7 text-[10px] font-semibold text-[#9E3E14] leading-snug">
                      <strong>{item.matchedTriggers.join(', ')}:</strong>{' '}
                      {item.allergenWarning || 'Check ingredients label before buying.'}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setIsRefiningPreview(false);
                setPreviewItems([]);
                setPreviewReason(null);
                setPreviewSource(null);
              }}
              className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedPreview.length === 0 || isAdding}
              onClick={() =>
                void commitParsedBatch(selectedPreview, previewRawText || value.trim(), {
                  shouldBackgroundRefine: false,
                })
              }
              className="min-h-[38px] px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-45 text-white text-xs font-extrabold inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap"
            >
              {isAdding ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Adding…</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    Add {selectedPreview.length} item{selectedPreview.length === 1 ? '' : 's'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
