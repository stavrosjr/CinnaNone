import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  Minus,
  Plus,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { prepareImageForOcr, type PreparedOcrImage } from '../lib/imageUtils';
import {
  collectTypoFixes,
  type ParsedShopImportItem,
  parseMessageLocally,
  readClipboardContent,
  requestAiMessageParse,
  requestAiScreenshotParse,
  type TypoCorrectionSummary,
} from '../lib/shopMessageParser';
import { useBackHandler } from '../lib/useBackNavigation';
import type { UserProfile } from '../types/allergen';

export type { ParsedShopImportItem };
export type ShopImportMode = 'text' | 'screenshot';

interface StagedScreenshot {
  id: string;
  fileName: string;
  previewUrl: string;
  prepared: PreparedOcrImage;
}

const MAX_SCREENSHOTS = 3;

interface ImportShoppingListModalProps {
  isOpen: boolean;
  initialText?: string;
  initialMode?: ShopImportMode;
  initialFiles?: File[];
  autoParse?: boolean;
  focusTextareaOnOpen?: boolean;
  targetListLabel: string;
  activeProfile: UserProfile;
  onImportItems: (
    items: Array<{
      name: string;
      quantityCount: number;
      packSize?: string;
      note?: string;
      sourceLabel?: string;
    }>,
    meta?: {
      typoFixes: TypoCorrectionSummary[];
      sourceMode: ShopImportMode;
      rawText?: string;
    }
  ) => Promise<void> | void;
  onClose: () => void;
}

export const ImportShoppingListModal: React.FC<ImportShoppingListModalProps> = ({
  isOpen,
  initialText = '',
  initialMode = 'text',
  initialFiles,
  autoParse = false,
  focusTextareaOnOpen = false,
  targetListLabel,
  activeProfile,
  onImportItems,
  onClose,
}) => {
  useBackHandler(isOpen, onClose, 42);

  const [activeMode, setActiveMode] = useState<ShopImportMode>(initialMode);
  const [messageText, setMessageText] = useState(initialText);
  const [screenshots, setScreenshots] = useState<StagedScreenshot[]>([]);
  const [isPreparingImages, setIsPreparingImages] = useState(false);
  const [parsedItems, setParsedItems] = useState<ParsedShopImportItem[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [parseSource, setParseSource] = useState<'ai' | 'screenshot' | 'local' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasParsedOnce, setHasParsedOnce] = useState(false);
  const [showWhatsAppGuide, setShowWhatsAppGuide] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotsRef = useRef<StagedScreenshot[]>([]);

  const revokeScreenshots = useCallback((list: StagedScreenshot[]) => {
    for (const shot of list) {
      try {
        URL.revokeObjectURL(shot.previewUrl);
      } catch {
        // Ignore revoke errors
      }
    }
  }, []);

  useEffect(() => {
    screenshotsRef.current = screenshots;
  }, [screenshots]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
      revokeScreenshots(screenshotsRef.current);
    };
  }, [revokeScreenshots]);

  const runAiParseText = useCallback(
    async (textToParse: string) => {
      const trimmed = textToParse.trim();
      if (trimmed.length < 2) {
        setError('Paste or type a shopping message first.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsParsing(true);
      setError(null);

      try {
        const merged = await requestAiMessageParse(trimmed, activeProfile, controller.signal);
        if (!isMountedRef.current || controller.signal.aborted) return;

        setParsedItems(merged);
        setParseSource('ai');
        setHasParsedOnce(true);
        if (merged.length > 0) {
          setShowWhatsAppGuide(false);
        } else {
          setError('No shopping items were detected in that message. Try editing the text above.');
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!isMountedRef.current) return;
        // Seamless offline/error fallback to smart local parser with UK typo fixes
        const localItems = parseMessageLocally(trimmed, activeProfile);
        setParsedItems(localItems);
        setParseSource('local');
        setHasParsedOnce(true);
        if (localItems.length > 0) {
          setShowWhatsAppGuide(false);
          setError(
            'AI was unreachable — split items locally, fixed common typos, and checked allergens.'
          );
        } else {
          setError('Could not extract items from that message. Try putting one item per line.');
        }
      } finally {
        if (isMountedRef.current) {
          setIsParsing(false);
        }
      }
    },
    [activeProfile]
  );

  const runAiParseScreenshots = useCallback(
    async (shotsToScan: StagedScreenshot[]) => {
      if (shotsToScan.length === 0) {
        setError('Choose or paste at least 1 screenshot of a shopping list first.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsParsing(true);
      setError(null);

      try {
        const items = await requestAiScreenshotParse(
          shotsToScan.map((s) => s.prepared),
          activeProfile,
          controller.signal
        );
        if (!isMountedRef.current || controller.signal.aborted) return;

        setParsedItems(items);
        setParseSource('screenshot');
        setHasParsedOnce(true);
        if (items.length > 0) {
          setShowWhatsAppGuide(false);
        } else {
          setError(
            'No shopping items were found in that screenshot. Try a clearer crop or paste the message text.'
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!isMountedRef.current) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Could not read that screenshot right now. Please try again or paste the text.';
        setError(msg);
      } finally {
        if (isMountedRef.current) {
          setIsParsing(false);
        }
      }
    },
    [activeProfile]
  );

  const stageScreenshotFiles = useCallback(
    async (files: File[], options?: { replace?: boolean; autoScan?: boolean }) => {
      const imageFiles = files.filter(
        (f) => f && (f.type.startsWith('image/') || /\.(png|jpe?g|webp|heic|heif)$/i.test(f.name))
      );
      if (imageFiles.length === 0) {
        setError('Please choose JPEG, PNG, or WebP screenshot images.');
        return;
      }

      const existing = options?.replace ? [] : screenshotsRef.current;
      const slotsLeft = MAX_SCREENSHOTS - existing.length;
      if (slotsLeft <= 0) {
        setError(`You can scan up to ${MAX_SCREENSHOTS} screenshots at a time.`);
        return;
      }

      const selectedBatch = imageFiles.slice(0, slotsLeft);
      const trimmedExtra = imageFiles.length > slotsLeft;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsPreparingImages(true);
      setError(null);

      const newlyPrepared: StagedScreenshot[] = [];
      try {
        for (let i = 0; i < selectedBatch.length; i++) {
          const file = selectedBatch[i];
          // 1600px maxEdge engages tall portrait scrolling-screenshot handling in prepareImageForOcr
          const prepared = await prepareImageForOcr(file, 1600, 0.82, controller.signal);
          const previewUrl = URL.createObjectURL(file);
          newlyPrepared.push({
            id: `shot_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
            fileName: file.name || `Screenshot ${existing.length + i + 1}`,
            previewUrl,
            prepared,
          });
        }

        if (!isMountedRef.current || controller.signal.aborted) {
          revokeScreenshots(newlyPrepared);
          return;
        }

        if (options?.replace) {
          revokeScreenshots(screenshotsRef.current);
        }

        const nextShots = [...existing, ...newlyPrepared];
        screenshotsRef.current = nextShots;
        setScreenshots(nextShots);
        setActiveMode('screenshot');
        setIsPreparingImages(false);

        if (trimmedExtra) {
          setError(`Added the first ${MAX_SCREENSHOTS} screenshots (maximum per scan).`);
        }

        if (options?.autoScan !== false) {
          await runAiParseScreenshots(nextShots);
        }
      } catch (err) {
        revokeScreenshots(newlyPrepared);
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!isMountedRef.current) return;
        setIsPreparingImages(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Could not prepare that image on this device. Try a JPEG or PNG screenshot.'
        );
      }
    },
    [revokeScreenshots, runAiParseScreenshots]
  );

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      setIsPreparingImages(false);
      setIsParsing(false);
      setIsAdding(false);
      setError(null);
      if (screenshotsRef.current.length > 0) {
        revokeScreenshots(screenshotsRef.current);
        screenshotsRef.current = [];
        setScreenshots([]);
      }
      return;
    }

    setParsedItems([]);
    setParseSource(null);
    setHasParsedOnce(false);
    setError(null);
    setShowWhatsAppGuide(true);

    if (initialFiles && initialFiles.length > 0) {
      setActiveMode('screenshot');
      setMessageText('');
      void stageScreenshotFiles(initialFiles, { replace: true, autoScan: true });
      return;
    }

    setActiveMode(initialMode);
    if (initialText.trim()) {
      setMessageText(initialText);
      if (autoParse) {
        void runAiParseText(initialText);
      }
    } else {
      setMessageText('');
      if (initialMode === 'text' && focusTextareaOnOpen) {
        window.setTimeout(() => {
          textareaRef.current?.focus();
        }, 120);
      }
    }
  }, [
    isOpen,
    initialText,
    initialMode,
    initialFiles,
    autoParse,
    focusTextareaOnOpen,
    revokeScreenshots,
    runAiParseText,
    stageScreenshotFiles,
  ]);

  if (!isOpen) return null;

  const handlePasteClipboardAndExtract = async () => {
    setError(null);
    const result = await readClipboardContent();
    if (!isMountedRef.current) return;

    if (result.kind === 'image') {
      setActiveMode('screenshot');
      await stageScreenshotFiles([result.file], {
        replace: screenshotsRef.current.length >= MAX_SCREENSHOTS,
        autoScan: true,
      });
      return;
    }

    if (result.kind === 'text') {
      setActiveMode('text');
      setMessageText(result.text);
      await runAiParseText(result.text);
      return;
    }

    if (result.kind === 'empty') {
      setError('Your clipboard looks empty — copy a message or screenshot in WhatsApp first.');
      if (activeMode === 'text') textareaRef.current?.focus();
      return;
    }

    setError('Clipboard read was blocked — press & hold inside the box below and tap Paste.');
    setActiveMode('text');
    window.setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const handlePasteImageFromClipboard = async () => {
    setError(null);
    const result = await readClipboardContent();
    if (!isMountedRef.current) return;

    if (result.kind === 'image') {
      await stageScreenshotFiles([result.file], {
        replace: screenshotsRef.current.length >= MAX_SCREENSHOTS,
        autoScan: true,
      });
      return;
    }

    if (result.kind === 'text') {
      setActiveMode('text');
      setMessageText(result.text);
      await runAiParseText(result.text);
      return;
    }

    setError('No copied screenshot found — choose one from your Photos/Gallery below.');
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
        void stageScreenshotFiles(pastedImages, { autoScan: true });
        return;
      }
    }

    const pastedText = e.clipboardData?.getData('text/plain') || '';
    if (pastedText.trim().length >= 3 && messageText.trim().length === 0) {
      // Fresh paste into empty box -> fill full text and auto-extract right away
      e.preventDefault();
      const clipped = pastedText.slice(0, 4000);
      setMessageText(clipped);
      void runAiParseText(clipped);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    void stageScreenshotFiles(files, { autoScan: true });
  };

  const handleRemoveScreenshot = (id: string) => {
    const target = screenshotsRef.current.find((s) => s.id === id);
    if (target) {
      revokeScreenshots([target]);
    }
    const remaining = screenshotsRef.current.filter((s) => s.id !== id);
    screenshotsRef.current = remaining;
    setScreenshots(remaining);
    if (remaining.length === 0 && parseSource === 'screenshot') {
      setParsedItems([]);
      setParseSource(null);
      setHasParsedOnce(false);
    }
  };

  const handleQuickLocalSplit = () => {
    const trimmed = messageText.trim();
    if (trimmed.length < 2) {
      setError('Paste or type a shopping message first.');
      return;
    }
    const items = parseMessageLocally(trimmed, activeProfile);
    setParsedItems(items);
    setParseSource('local');
    setHasParsedOnce(true);
    if (items.length > 0) {
      setShowWhatsAppGuide(false);
      setError(null);
    } else {
      setError('No items found. Try separating items with new lines or commas.');
    }
  };

  const selectedItems = parsedItems.filter((item) => item.selected && item.name.trim().length > 0);
  const flaggedCount = parsedItems.filter((item) => item.matchedTriggers.length > 0).length;
  const typoFixes = collectTypoFixes(selectedItems);
  const totalFixedCount = collectTypoFixes(parsedItems).length;
  const allSelected = parsedItems.length > 0 && parsedItems.every((i) => i.selected);
  const isBusy = isParsing || isPreparingImages;

  const toggleAll = () => {
    setParsedItems((prev) => prev.map((item) => ({ ...item, selected: !allSelected })));
  };

  const updateItem = (id: string, patch: Partial<ParsedShopImportItem>) => {
    setParsedItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeItem = (id: string) => {
    setParsedItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleConfirmAdd = async () => {
    if (selectedItems.length === 0 || isAdding || isBusy) return;
    setIsAdding(true);
    try {
      const sourceMode: ShopImportMode = parseSource === 'screenshot' ? 'screenshot' : 'text';
      const sourceLabel = sourceMode === 'screenshot' ? 'Chat screenshot' : 'Shared message';
      await onImportItems(
        selectedItems.map((item) => ({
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
          sourceLabel,
        })),
        {
          typoFixes,
          sourceMode,
          rawText: sourceMode === 'text' ? messageText : undefined,
        }
      );
      onClose();
    } finally {
      if (isMountedRef.current) {
        setIsAdding(false);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import shopping list from message or screenshot"
      className="fixed inset-0 z-[65] bg-[#1E2421]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[92dvh] bg-white rounded-t-[28px] sm:rounded-[28px] border border-[#E4DFD5] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile sheet drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 bg-[#FAF7F2] flex justify-center shrink-0">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-[#D5CEC1]" />
        </div>

        {/* Header */}
        <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#EAE4D9] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
              {activeMode === 'screenshot' ? (
                <ImagePlus className="w-4 h-4" />
              ) : (
                <MessageSquarePlus className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold font-display text-[#1E2421] truncate">
                Import Shopping List
              </h3>
              <p className="text-[11px] text-[#646E68] truncate">
                <span>Adding to </span>
                <strong className="text-[#146C43]">{targetListLabel}</strong>
                <span aria-hidden="true"> · </span>
                <span>Checked for {activeProfile.name}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {/* Segmented Mode Control: Text | Screenshot */}
          <div
            role="tablist"
            aria-label="Import source type"
            className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#EFEAE1] border border-[#E4DDD0]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'text'}
              onClick={() => {
                setActiveMode('text');
                setError(null);
              }}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                activeMode === 'text'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
              <span>Message Text</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'screenshot'}
              onClick={() => {
                setActiveMode('screenshot');
                setError(null);
              }}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                activeMode === 'screenshot'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              <ImagePlus className="w-3.5 h-3.5 shrink-0" />
              <span>
                Screenshot{screenshots.length > 0 ? ` (${screenshots.length}/${MAX_SCREENSHOTS})` : ''}
              </span>
            </button>
          </div>

          {activeMode === 'text' ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="shop-import-message"
                  className="text-xs font-bold text-[#1E2421]"
                >
                  WhatsApp, SMS, or notes text
                </label>
                <div className="flex items-center gap-2">
                  {messageText.trim().length > 0 && !isBusy && (
                    <button
                      type="button"
                      onClick={() => {
                        abortRef.current?.abort();
                        setMessageText('');
                        setParsedItems([]);
                        setParseSource(null);
                        setHasParsedOnce(false);
                        setError(null);
                        setShowWhatsAppGuide(true);
                        textareaRef.current?.focus();
                      }}
                      className="min-h-[36px] px-1.5 text-[11px] font-bold text-[#646E68] hover:text-[#1E2421] whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handlePasteClipboardAndExtract()}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[#E7F2EC] hover:bg-[#DDF0E6] text-[11px] font-extrabold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
                    <span>Paste &amp; Extract</span>
                  </button>
                </div>
              </div>

              <textarea
                ref={textareaRef}
                id="shop-import-message"
                rows={4}
                maxLength={4000}
                value={messageText}
                onPaste={handleTextareaPaste}
                onChange={(e) => {
                  setMessageText(e.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isBusy) {
                    e.preventDefault();
                    void runAiParseText(messageText);
                  }
                }}
                placeholder={'Paste a copied WhatsApp message or type like a chat:\n2 oat mlk (unsweetened)\n500g pasat, bannas\nhot cros buns & loo rol'}
                className="w-full rounded-2xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white px-3.5 py-3 text-xs sm:text-sm text-[#1E2421] placeholder:text-[#8C948F] outline-none resize-y leading-relaxed transition-colors"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy || messageText.trim().length < 2}
                  onClick={() => void runAiParseText(messageText)}
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  {isParsing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>Extracting &amp; fixing typos...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>{hasParsedOnce ? 'Re-scan with AI' : 'Extract & Fix Typos'}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isBusy || messageText.trim().length < 2}
                  onClick={handleQuickLocalSplit}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-50 border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap transition-colors"
                >
                  Quick Split
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleFileInputChange}
                className="hidden"
                aria-label="Choose WhatsApp or shopping list screenshots"
              />

              {screenshots.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#C7BEB0] bg-[#FAF7F2] p-5 text-center space-y-3">
                  <div className="w-11 h-11 rounded-2xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center mx-auto">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-extrabold text-[#1E2421]">
                      Scan WhatsApp screenshots or paper lists
                    </p>
                    <p className="text-[11px] text-[#646E68] leading-relaxed max-w-sm mx-auto">
                      Pick up to {MAX_SCREENSHOTS} photos or scrolling chat screenshots. We ignore
                      chat headers, timestamps, and crossed-out items.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <ImagePlus className="w-4 h-4 shrink-0" />
                      <span>Choose Screenshot</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handlePasteImageFromClipboard()}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-[#EFEAE1] disabled:opacity-50 border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 shrink-0 text-[#146C43]" />
                      <span>Paste Copied Image</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#1E2421] tabular-nums">
                      {screenshots.length} of {MAX_SCREENSHOTS} screenshot
                      {screenshots.length === 1 ? '' : 's'}
                    </span>
                    <div className="flex items-center gap-2">
                      {screenshots.length < MAX_SCREENSHOTS && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => fileInputRef.current?.click()}
                          className="min-h-[36px] px-2.5 rounded-xl bg-[#E7F2EC] hover:bg-[#DDF0E6] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add another</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          revokeScreenshots(screenshotsRef.current);
                          screenshotsRef.current = [];
                          setScreenshots([]);
                          setParsedItems([]);
                          setParseSource(null);
                          setHasParsedOnce(false);
                          setError(null);
                        }}
                        className="min-h-[36px] px-1.5 text-[11px] font-bold text-[#646E68] hover:text-[#1E2421] whitespace-nowrap disabled:opacity-50"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {screenshots.map((shot) => (
                      <div
                        key={shot.id}
                        className="relative rounded-xl overflow-hidden border border-[#DDD6C9] bg-[#FAF7F2] aspect-[3/4]"
                      >
                        <img
                          src={shot.previewUrl}
                          alt={shot.fileName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover object-top"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRemoveScreenshot(shot.id)}
                          aria-label={`Remove ${shot.fileName}`}
                          className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-[#1E2421]/80 hover:bg-[#1E2421] text-white flex items-center justify-center transition-colors disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runAiParseScreenshots(screenshots)}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    {isPreparingImages ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Optimising screenshot...</span>
                      </>
                    ) : isParsing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Reading list &amp; checking allergens...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>{hasParsedOnce ? 'Re-scan Screenshots' : 'Extract Items from Screenshot'}</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {isPreparingImages && screenshots.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-2 text-xs font-semibold text-[#146C43]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Preparing screenshot for sharp text reading...</span>
                </div>
              )}
            </div>
          )}

          {/* Accurate Collapsible Cross-Platform WhatsApp Copy-Paste Tip */}
          <div className="border-t border-[#F1ECE3] pt-2.5">
            <button
              type="button"
              aria-expanded={showWhatsAppGuide}
              onClick={() => setShowWhatsAppGuide((prev) => !prev)}
              className="w-full min-h-[36px] flex items-center justify-between gap-2 text-left text-[11px] font-bold text-[#4B544F] hover:text-[#1E2421]"
            >
              <span>How to import from WhatsApp (Android &amp; iPhone)</span>
              {showWhatsAppGuide ? (
                <ChevronUp className="w-3.5 h-3.5 text-[#646E68] shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-[#646E68] shrink-0" />
              )}
            </button>
            {showWhatsAppGuide && (
              <ol className="mt-1.5 space-y-1 text-[11px] text-[#646E68] leading-relaxed pl-4 list-decimal">
                <li>
                  WhatsApp plain text messages only offer <strong className="text-[#1E2421]">Copy</strong> (not Share).{' '}
                  <strong className="text-[#1E2421]">Press &amp; hold</strong> the message, then tap{' '}
                  <strong className="text-[#1E2421]">Copy</strong>.
                </li>
                <li>
                  Return here and tap <strong className="text-[#1E2421]">Paste &amp; Extract</strong>{' '}
                  above — or paste straight into the Shopping List search bar.
                </li>
                <li>
                  Have a photo or long chat instead? Take a screenshot and switch to{' '}
                  <strong className="text-[#1E2421]">Screenshot</strong> above.
                </li>
                <li className="list-none -ml-4 pt-0.5 text-[10px] text-[#646E68]">
                  In Android apps that do allow text sharing (Notes, Google Keep, SMS, highlighted
                  web text), <strong className="text-[#1E2421]">Share → CinnaNone</strong> also opens
                  straight here when installed.
                </li>
              </ol>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-3 py-2.5 text-[11px] font-semibold text-[#9E3E14] flex items-start gap-2"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#C85A28]" />
              <span>{error}</span>
            </div>
          )}

          {parsedItems.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t border-[#EAE4D9]">
              {/* Clean unboxed metadata header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#646E68] min-w-0 tabular-nums">
                  <span className="font-extrabold text-[#1E2421]">
                    Found {parsedItems.length} item{parsedItems.length === 1 ? '' : 's'}
                  </span>
                  {parseSource === 'ai' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#146C43]">AI checked</span>
                    </>
                  )}
                  {parseSource === 'screenshot' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#146C43]">Read from screenshot</span>
                    </>
                  )}
                  {parseSource === 'local' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Quick split</span>
                    </>
                  )}
                  {totalFixedCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {totalFixedCount} typo{totalFixedCount === 1 ? '' : 's'} fixed
                      </span>
                    </>
                  )}
                  {flaggedCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-bold text-[#9E3E14]">
                        {flaggedCount} allergen alert{flaggedCount === 1 ? '' : 's'}
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={toggleAll}
                  className="min-h-[36px] px-1 text-[11px] font-bold text-[#146C43] hover:underline shrink-0 whitespace-nowrap"
                >
                  {allSelected ? 'Deselect all' : 'Select all'}
                </button>
              </div>

              <div className="divide-y divide-[#F1ECE3] border border-[#EAE4D9] rounded-2xl overflow-hidden bg-white">
                {parsedItems.map((item) => {
                  const hasAlert = item.matchedTriggers.length > 0;
                  return (
                    <div
                      key={item.id}
                      className={`p-2.5 sm:p-3 space-y-1 transition-colors ${
                        hasAlert
                          ? 'bg-[#FFF6F2]'
                          : item.selected
                            ? 'bg-white'
                            : 'bg-[#FAF7F2]/65 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          onClick={() => updateItem(item.id, { selected: !item.selected })}
                          aria-label={item.selected ? `Deselect ${item.name}` : `Select ${item.name}`}
                          className="min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center text-[#146C43] shrink-0"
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
                              updateItem(item.id, {
                                name: e.target.value,
                                correctedFrom: '',
                              })
                            }
                            aria-label="Item name"
                            className="w-full bg-transparent text-xs sm:text-sm font-bold text-[#1E2421] outline-none border-b border-transparent focus:border-[#146C43] py-0.5"
                          />
                          {(item.packSize || item.correctedFrom || item.note) && (
                            <p className="text-[11px] text-[#646E68] leading-snug truncate tabular-nums">
                              {[
                                item.packSize ? item.packSize : '',
                                item.correctedFrom ? `from "${item.correctedFrom}"` : '',
                                item.note ? `Note: ${item.note}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>

                        <div className="inline-flex items-center rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] shrink-0">
                          <button
                            type="button"
                            disabled={item.quantityCount <= 1}
                            onClick={() =>
                              updateItem(item.id, {
                                quantityCount: Math.max(1, item.quantityCount - 1),
                              })
                            }
                            aria-label={`Decrease quantity of ${item.name}`}
                            className="w-8 h-9 flex items-center justify-center text-[#4B544F] disabled:opacity-35"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="min-w-[20px] text-center text-xs font-extrabold text-[#1E2421] tabular-nums">
                            {item.quantityCount}
                          </span>
                          <button
                            type="button"
                            disabled={item.quantityCount >= 99}
                            onClick={() =>
                              updateItem(item.id, {
                                quantityCount: Math.min(99, item.quantityCount + 1),
                              })
                            }
                            aria-label={`Increase quantity of ${item.name}`}
                            className="w-8 h-9 flex items-center justify-center text-[#4B544F] disabled:opacity-35"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="min-w-[36px] min-h-[40px] rounded-xl text-[#8C948F] hover:text-[#9E3E14] flex items-center justify-center shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {hasAlert && (
                        <div className="pl-9 flex items-start gap-1.5 text-[11px] text-[#9E3E14] font-semibold leading-snug">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#C85A28]" />
                          <span>
                            <strong>{item.matchedTriggers.join(', ')}:</strong>{' '}
                            {item.allergenWarning || 'Check ingredients label before buying.'}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-[#FAF7F2] border-t border-[#EAE4D9] flex items-center justify-between gap-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedItems.length === 0 || isAdding || isBusy}
            onClick={() => void handleConfirmAdd()}
            className="min-h-[44px] px-5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-45 text-white text-xs font-extrabold inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap shadow-xs transition-colors"
          >
            {isAdding ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Adding...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>
                  Add {selectedItems.length} item{selectedItems.length === 1 ? '' : 's'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
