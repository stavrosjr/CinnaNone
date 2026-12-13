import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  FlipHorizontal2,
  HelpCircle,
  Loader2,
  Package,
  Pause,
  Play,
  Plus,
  ScanLine,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { analyzeProduct, formatTriggerDisplayNames } from '../lib/allergenEngine';
import { buildBarcodeReader } from '../lib/barcodeUtils';
import { prepareBarcodeImageUrl } from '../lib/imageUtils';
import { resolveProductByBarcode } from '../lib/productLookup';
import { formatPriceGBP, getEffectiveQuotePrice, sortRestockQuotes } from '../lib/restockPrices';
import { buildRestockItemId } from '../lib/storage';
import { useBackHandler } from '../lib/useBackNavigation';
import type {
  FamilyListItem,
  ProductData,
  RestockItem,
  ScanHistoryItem,
  ScanVerdict,
  UserProfile,
} from '../types/allergen';

interface BuyAgainScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeProfile: UserProfile;
  history: ScanHistoryItem[];
  restockList: RestockItem[];
  targetListLabel?: string;
  familyItems?: FamilyListItem[];
  onAddFamilyScannedItem?: (draft: {
    name: string;
    brand?: string;
    packSize?: string;
    barcode?: string;
    note?: string;
  }) => Promise<FamilyListItem | null>;
  onAddOrMergeRestockItem: (draft: Partial<RestockItem> & { name: string }) => RestockItem;
  onTriggerPriceLookup: (item: RestockItem) => void;
  onProductCached?: (product: ProductData) => void;
}

interface SessionScannedEntry {
  key: string;
  restockItemId: string;
  barcode: string;
  name: string;
  brand: string;
  packSize: string;
  imageUrl: string | null;
  verdict: ScanVerdict;
  triggerNames: string[];
  isManualFallback?: boolean;
  scannedCountInSession: number;
}

interface NotFoundPromptState {
  barcode: string;
  message: string;
}

export function getSafetyBadgeMeta(verdict: ScanVerdict, triggerNames: string[]) {
  switch (verdict) {
    case 'safe':
      return {
        label: 'Safe',
        detail: '',
        textClass: 'text-[#146C43]',
        bgClass: 'bg-[#E7F2EC] border-[#146C43]/25',
        Icon: CheckCircle2,
      };
    case 'may_contain':
      return {
        label: 'May contain',
        detail: triggerNames.slice(0, 2).join(', '),
        textClass: 'text-[#9A5D00]',
        bgClass: 'bg-[#FEF4DF] border-[#D99B26]/35',
        Icon: AlertTriangle,
      };
    case 'hidden_risk':
      return {
        label: 'Hidden risk',
        detail: triggerNames.slice(0, 2).join(', '),
        textClass: 'text-[#9A5D00]',
        bgClass: 'bg-[#FEF4DF] border-[#D99B26]/35',
        Icon: AlertTriangle,
      };
    case 'avoid':
      return {
        label: 'Avoid',
        detail: triggerNames.slice(0, 2).join(', '),
        textClass: 'text-[#A23A0D]',
        bgClass: 'bg-[#FDECE4] border-[#C85A28]/35',
        Icon: ShieldAlert,
      };
    default:
      return {
        label: 'No ingredients',
        detail: '',
        textClass: 'text-[#5C6660]',
        bgClass: 'bg-[#F4EFE6] border-[#DDD6C9]',
        Icon: HelpCircle,
      };
  }
}

export const BuyAgainScannerModal: React.FC<BuyAgainScannerModalProps> = ({
  isOpen,
  onClose,
  activeProfile,
  history,
  restockList,
  targetListLabel,
  familyItems = [],
  onAddFamilyScannedItem,
  onAddOrMergeRestockItem,
  onTriggerPriceLookup,
  onProductCached,
}) => {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useBackHandler(isOpen, () => onCloseRef.current(), 35);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);
  const [lookupBarcode, setLookupBarcode] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [sessionScans, setSessionScans] = useState<SessionScannedEntry[]>([]);
  const [notFoundPrompt, setNotFoundPrompt] = useState<NotFoundPromptState | null>(null);
  const [fallbackName, setFallbackName] = useState('');
  const [fallbackNote, setFallbackNote] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackNameInputRef = useRef<HTMLInputElement | null>(null);

  const isMountedRef = useRef(true);
  const cameraSessionRef = useRef(0);
  const lastReadRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const inFlightCodesRef = useRef<Set<string>>(new Set());
  const lookupControllersRef = useRef<Set<AbortController>>(new Set());
  const photoAbortRef = useRef<AbortController | null>(null);
  const cameraPausedRef = useRef(cameraPaused);
  cameraPausedRef.current = cameraPaused;

  const restockById = useMemo(() => {
    const map = new Map<string, RestockItem>();
    for (const item of restockList) {
      map.set(item.id, item);
    }
    return map;
  }, [restockList]);

  const familyItemById = useMemo(() => {
    const map = new Map<string, FamilyListItem>();
    for (const item of familyItems) {
      map.set(item.itemId, item);
    }
    return map;
  }, [familyItems]);

  const clearVideoElementStream = useCallback((videoEl: HTMLVideoElement | null) => {
    if (!videoEl) return;
    try {
      videoEl.pause();
    } catch {
      // Ignore pause errors
    }
    const attached = videoEl.srcObject as MediaStream | null;
    if (attached && typeof attached.getTracks === 'function') {
      for (const track of attached.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
    }
    videoEl.srcObject = null;
    videoEl.removeAttribute('src');
    try {
      videoEl.load();
    } catch {
      // Ignore reload reset errors
    }
  }, []);

  const stopCamera = useCallback(() => {
    cameraSessionRef.current += 1;
    if (controlsRef.current) {
      try {
        controlsRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      controlsRef.current = null;
    }
    clearVideoElementStream(videoRef.current);
    setCameraActive(false);
  }, [clearVideoElementStream]);

  const abortPendingRequests = useCallback(() => {
    photoAbortRef.current?.abort();
    photoAbortRef.current = null;
    for (const controller of lookupControllersRef.current) {
      controller.abort();
    }
    lookupControllersRef.current.clear();
    inFlightCodesRef.current.clear();
    setLookupBarcode(null);
  }, []);

  const processScannedBarcode = useCallback(
    async (rawCode: string, options?: { fromCamera?: boolean }) => {
      const cleaned = rawCode.replace(/[^0-9]/g, '');
      if (cleaned.length < 7 || cleaned.length > 14) {
        setStatusBanner({
          tone: 'error',
          text: 'Enter or scan a valid 7 to 14 digit barcode.',
        });
        return;
      }

      if (inFlightCodesRef.current.has(cleaned)) return;

      if (options?.fromCamera) {
        const now = Date.now();
        if (lastReadRef.current.code === cleaned && now - lastReadRef.current.at < 2600) {
          return;
        }
        lastReadRef.current = { code: cleaned, at: now };
      }

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(55);
        } catch {
          // Ignore vibration unsupported
        }
      }

      inFlightCodesRef.current.add(cleaned);
      setLookupBarcode(cleaned);
      setStatusBanner(null);

      const controller = new AbortController();
      lookupControllersRef.current.add(controller);

      try {
        const result = await resolveProductByBarcode(cleaned, {
          history,
          signal: controller.signal,
        });

        if (!isMountedRef.current || controller.signal.aborted) return;

        if (!result.found || !result.product) {
          stopCamera();
          setNotFoundPrompt({
            barcode: cleaned,
            message: `Barcode ${cleaned} wasn't found in the product database.`,
          });
          setFallbackName('');
          setFallbackNote('');
          return;
        }

        const product = result.product;
        onProductCached?.(product);

        const analysis = analyzeProduct(product, activeProfile);
        const triggerNames = formatTriggerDisplayNames(analysis.matches);

        let sessionEntryId = '';
        if (onAddFamilyScannedItem) {
          const famAdded = await onAddFamilyScannedItem({
            name: product.name,
            brand: product.brand || '',
            packSize: product.quantity || '',
            barcode: product.barcode || cleaned,
          });
          sessionEntryId = famAdded?.itemId || `fam_${cleaned}`;
        } else {
          const candidateId = buildRestockItemId({
            barcode: product.barcode,
            brand: product.brand,
            name: product.name,
          });

          // Omit quantityCount and note so existing active items auto-increment (+1) and preserve user notes
          const added = onAddOrMergeRestockItem({
            id: candidateId,
            name: product.name,
            brand: product.brand || '',
            packSize: product.quantity || '',
            barcode: product.barcode || cleaned,
            imageUrl: product.thumbnailUrl || product.imageUrl || null,
            bought: false,
          });

          onTriggerPriceLookup(added);
          sessionEntryId = added.id;
        }

        setSessionScans((prev) => {
          const existingIdx = prev.findIndex((entry) => entry.restockItemId === sessionEntryId);
          if (existingIdx !== -1) {
            const current = prev[existingIdx];
            const updated: SessionScannedEntry = {
              ...current,
              verdict: analysis.verdict,
              triggerNames,
              scannedCountInSession: current.scannedCountInSession + 1,
            };
            return [updated, ...prev.filter((_, idx) => idx !== existingIdx)];
          }
          return [
            {
              key: `${sessionEntryId}-${Date.now()}`,
              restockItemId: sessionEntryId,
              barcode: product.barcode || cleaned,
              name: product.name,
              brand: product.brand || '',
              packSize: product.quantity || '',
              imageUrl: product.thumbnailUrl || product.imageUrl || null,
              verdict: analysis.verdict,
              triggerNames,
              scannedCountInSession: 1,
            },
            ...prev,
          ];
        });

        setManualCode('');
        const badgeMeta = getSafetyBadgeMeta(analysis.verdict, triggerNames);
        const verdictSuffix =
          badgeMeta.detail && analysis.verdict !== 'safe'
            ? `${badgeMeta.label}: ${badgeMeta.detail}`
            : badgeMeta.label;
        setStatusBanner({
          tone: analysis.verdict === 'avoid' ? 'warn' : 'ok',
          text: `Added ${product.name} (${verdictSuffix}) · checking prices`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!isMountedRef.current) return;
        stopCamera();
        const reason =
          err instanceof Error && err.message
            ? err.message
            : `Could not look up barcode ${cleaned}.`;
        setNotFoundPrompt({
          barcode: cleaned,
          message: reason,
        });
        setFallbackName('');
        setFallbackNote('');
      } finally {
        lookupControllersRef.current.delete(controller);
        inFlightCodesRef.current.delete(cleaned);
        if (isMountedRef.current) {
          setLookupBarcode((curr) => (curr === cleaned ? null : curr));
        }
      }
    },
    [
      activeProfile,
      history,
      onAddFamilyScannedItem,
      onAddOrMergeRestockItem,
      onProductCached,
      onTriggerPriceLookup,
      stopCamera,
    ]
  );

  const processScannedBarcodeRef = useRef(processScannedBarcode);
  processScannedBarcodeRef.current = processScannedBarcode;

  const startCamera = useCallback(
    async (explicitDeviceId?: string) => {
      setCameraError(null);
      setPhotoStatus(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera access is unavailable here. Upload a barcode photo or enter the barcode numbers below.'
        );
        return;
      }

      stopCamera();
      const sessionToken = cameraSessionRef.current;
      setCameraActive(true);

      await new Promise((r) => setTimeout(r, 40));
      if (
        !isMountedRef.current ||
        cameraSessionRef.current !== sessionToken ||
        !videoRef.current
      ) {
        if (isMountedRef.current) setCameraActive(false);
        return;
      }

      try {
        const reader = buildBarcodeReader();
        const availableDevices = await BrowserMultiFormatReader.listVideoInputDevices();
        if (!isMountedRef.current || cameraSessionRef.current !== sessionToken) {
          return;
        }
        setDevices(availableDevices);

        const targetDeviceId = explicitDeviceId ?? selectedDeviceId;

        let controls: IScannerControls;
        if (targetDeviceId) {
          controls = await reader.decodeFromVideoDevice(
            targetDeviceId,
            videoRef.current,
            (result) => {
              if (result) {
                void processScannedBarcodeRef.current(result.getText(), { fromCamera: true });
              }
            }
          );
        } else {
          controls = await reader.decodeFromConstraints(
            {
              video: {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
            },
            videoRef.current,
            (result) => {
              if (result) {
                void processScannedBarcodeRef.current(result.getText(), { fromCamera: true });
              }
            }
          );
        }

        if (!isMountedRef.current || cameraSessionRef.current !== sessionToken) {
          try {
            controls.stop();
          } catch {
            // Ignore late cleanup error
          }
          clearVideoElementStream(videoRef.current);
          return;
        }

        controlsRef.current = controls;
      } catch (err) {
        if (!isMountedRef.current || cameraSessionRef.current !== sessionToken) {
          return;
        }
        stopCamera();
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
          setCameraError(
            'Camera permission was blocked. Allow camera access in your browser settings, or upload a photo below.'
          );
        } else {
          setCameraError(
            'Could not start the camera. Upload a barcode photo or enter the numbers below.'
          );
        }
      }
    },
    [clearVideoElementStream, selectedDeviceId, stopCamera]
  );

  // Reset session state cleanly whenever modal opens or closes
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      abortPendingRequests();
      setCameraPaused(false);
      setCameraError(null);
      setPhotoStatus(null);
      setStatusBanner(null);
      setManualCode('');
      setNotFoundPrompt(null);
      setFallbackName('');
      setFallbackNote('');
      setSessionScans([]);
      lastReadRef.current = { code: '', at: 0 };
      return;
    }

    if (!notFoundPrompt && !cameraPaused) {
      void startCamera();
    }

    return () => {
      stopCamera();
    };
  }, [isOpen, notFoundPrompt, cameraPaused, startCamera, stopCamera, abortPendingRequests]);

  // Ensure full cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortPendingRequests();
      stopCamera();
    };
  }, [abortPendingRequests, stopCamera]);

  // Stop camera if tab moves to background
  useEffect(() => {
    if (!isOpen) return;
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopCamera();
      } else if (!notFoundPrompt && !cameraPausedRef.current) {
        void startCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOpen, notFoundPrompt, startCamera, stopCamera]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  // Focus inline fallback input when a barcode is unrecognized
  useEffect(() => {
    if (!notFoundPrompt) return;
    const timer = window.setTimeout(() => {
      fallbackNameInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [notFoundPrompt]);

  const handleCycleCamera = () => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextDevice = devices[(currentIndex + 1) % devices.length];
    setSelectedDeviceId(nextDevice.deviceId);
  };

  const handleTogglePause = () => {
    setCameraPaused((prev) => {
      const next = !prev;
      if (next) {
        stopCamera();
      }
      return next;
    });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    photoAbortRef.current?.abort();
    const controller = new AbortController();
    photoAbortRef.current = controller;

    setCameraError(null);
    setPhotoStatus('Reading barcode from photo...');
    let cleanupImage: (() => void) | null = null;

    try {
      const prepared = await prepareBarcodeImageUrl(file, 1500, controller.signal);
      cleanupImage = prepared.cleanup;
      if (!isMountedRef.current || controller.signal.aborted) return;

      const reader = buildBarcodeReader();
      const result = await reader.decodeFromImageUrl(prepared.url);
      if (!isMountedRef.current || controller.signal.aborted) return;

      const code = result.getText().replace(/[^0-9]/g, '');
      if (code.length >= 7 && code.length <= 14) {
        setPhotoStatus(null);
        await processScannedBarcode(code, { fromCamera: false });
      } else {
        setPhotoStatus('That code does not look like a food barcode. Try again or type the numbers below.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setPhotoStatus(
          err instanceof Error && err.message.includes('device memory')
            ? err.message
            : 'Could not read a barcode from that photo. Try a clearer photo or type the numbers below.'
        );
      }
    } finally {
      cleanupImage?.();
      if (photoAbortRef.current === controller) {
        photoAbortRef.current = null;
      }
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void processScannedBarcode(manualCode, { fromCamera: false });
  };

  const handleConfirmNotFoundFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notFoundPrompt) return;
    const cleanName = fallbackName.trim();
    if (!cleanName) return;

    const cleanNote = fallbackNote.trim();
    let entryId = '';
    if (onAddFamilyScannedItem) {
      const famAdded = await onAddFamilyScannedItem({
        name: cleanName,
        barcode: notFoundPrompt.barcode,
        ...(cleanNote ? { note: cleanNote } : {}),
      });
      entryId = famAdded?.itemId || `fam_${notFoundPrompt.barcode}`;
    } else {
      const added = onAddOrMergeRestockItem({
        name: cleanName,
        barcode: notFoundPrompt.barcode,
        ...(cleanNote ? { note: cleanNote } : {}),
        bought: false,
      });
      onTriggerPriceLookup(added);
      entryId = added.id;
    }

    setSessionScans((prev) => [
      {
        key: `${entryId}-${Date.now()}`,
        restockItemId: entryId,
        barcode: notFoundPrompt.barcode,
        name: cleanName,
        brand: '',
        packSize: '',
        imageUrl: null,
        verdict: 'unknown',
        triggerNames: [],
        isManualFallback: true,
        scannedCountInSession: 1,
      },
      ...prev.filter((entry) => entry.restockItemId !== entryId),
    ]);

    setStatusBanner({
      tone: 'ok',
      text: `Added "${cleanName}" with barcode ${notFoundPrompt.barcode} · checking prices`,
    });
    setNotFoundPrompt(null);
    setFallbackName('');
    setFallbackNote('');
  };

  const handleSkipNotFound = () => {
    setNotFoundPrompt(null);
    setFallbackName('');
    setFallbackNote('');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="buy-again-scanner-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-2xl max-h-[92dvh] bg-[#FFFDF8] rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-[0_20px_50px_rgba(18,24,21,0.28)] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 bg-white border-b border-[#EAE4D9] shrink-0">
          <div className="min-w-0">
            <h3
              id="buy-again-scanner-title"
              className="text-base font-extrabold text-[#1E2421] truncate"
            >
              {targetListLabel ? `Scan for ${targetListLabel}` : 'Scan for Shopping List'}
            </h3>
            <p className="text-xs text-[#646E68] truncate">
              Rapid multi-item mode · {activeProfile.name} · Not saved to History
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Shopping List scanner"
            className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
            <span>Done</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Status Banner */}
          {statusBanner && (
            <div
              role="status"
              className={`rounded-2xl px-3.5 py-2.5 border text-xs font-bold flex items-center gap-2 ${
                statusBanner.tone === 'warn'
                  ? 'bg-[#FDECE4] border-[#C85A28]/35 text-[#8A320C]'
                  : statusBanner.tone === 'error'
                    ? 'bg-[#FDECE4] border-[#C85A28]/35 text-[#8A320C]'
                    : 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
              }`}
            >
              {statusBanner.tone === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span className="leading-snug">{statusBanner.text}</span>
            </div>
          )}

          {/* Unknown Barcode Inline Name Fallback */}
          {notFoundPrompt ? (
            <form
              onSubmit={handleConfirmNotFoundFallback}
              className="rounded-2xl bg-white border border-[#C85A28]/35 p-4 space-y-3 shadow-2xs"
            >
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FDECE4] text-[#C85A28] flex items-center justify-center shrink-0">
                  <HelpCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-sm font-extrabold text-[#1E2421]">
                    Barcode not found
                  </div>
                  <p className="text-xs text-[#646E68] leading-snug">
                    {notFoundPrompt.message} Enter the item name below and we&apos;ll attach barcode{' '}
                    <span className="font-mono font-bold text-[#1E2421] tabular-nums">
                      {notFoundPrompt.barcode}
                    </span>{' '}
                    and check supermarket prices.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <input
                  ref={fallbackNameInputRef}
                  type="text"
                  value={fallbackName}
                  onChange={(e) => setFallbackName(e.target.value)}
                  maxLength={180}
                  required
                  placeholder="Item name (e.g. Sainsbury's Greek Yogurt 500g)"
                  aria-label="Item name for unrecognized barcode"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white text-sm text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                />
                <input
                  type="text"
                  value={fallbackNote}
                  onChange={(e) => setFallbackNote(e.target.value)}
                  maxLength={160}
                  placeholder="Optional pack note (e.g. Get 2 if on offer)"
                  aria-label="Optional note"
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="submit"
                  disabled={!fallbackName.trim()}
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-45 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {targetListLabel ? `Add to ${targetListLabel}` : 'Add to Shopping List'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleSkipNotFound}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] whitespace-nowrap transition-colors"
                >
                  Skip &amp; Scan Next
                </button>
              </div>
            </form>
          ) : (
            /* Live Camera Viewfinder + Controls */
            <div className="space-y-3">
              <div className="relative rounded-2xl overflow-hidden bg-[#181D1A] border border-[#2D3530] aspect-[16/10] sm:aspect-[16/9] flex items-center justify-center">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  autoPlay
                  className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                />

                {cameraActive && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4">
                    <div className="w-60 max-w-[78%] h-24 rounded-2xl border-2 border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.32)] flex items-center justify-center">
                      <ScanLine className="w-7 h-7 text-[#7FE0AE] opacity-85" />
                    </div>
                    <span className="mt-2.5 px-2.5 py-1 rounded-lg bg-black/60 text-[11px] font-semibold text-white">
                      {lookupBarcode
                        ? `Looking up ${lookupBarcode}...`
                        : 'Point at each barcode — stays ready for next item'}
                    </span>
                  </div>
                )}

                {!cameraActive && (
                  <div className="p-5 text-center space-y-2.5 max-w-sm">
                    <div className="w-11 h-11 rounded-2xl bg-white/10 text-white/85 flex items-center justify-center mx-auto">
                      {cameraPaused ? (
                        <Pause className="w-5 h-5" />
                      ) : (
                        <CameraOff className="w-5 h-5" />
                      )}
                    </div>
                    <p className="text-xs text-white/85 leading-relaxed">
                      {cameraError ||
                        (cameraPaused
                          ? 'Camera paused. Resume anytime to keep scanning.'
                          : 'Starting camera...')}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setCameraPaused(false);
                        void startCamera();
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{cameraPaused ? 'Resume Camera' : 'Retry Camera'}</span>
                    </button>
                  </div>
                )}

                {lookupBarcode && (
                  <div className="absolute top-2.5 right-2.5 px-2.5 py-1.5 rounded-xl bg-black/70 text-white text-[11px] font-bold inline-flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span className="tabular-nums">{lookupBarcode}</span>
                  </div>
                )}
              </div>

              {/* Camera Controls + Photo Upload */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  {cameraPaused ? (
                    <>
                      <Play className="w-3.5 h-3.5 text-[#146C43]" />
                      <span>Resume Camera</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5 text-[#646E68]" />
                      <span>Pause Camera</span>
                    </>
                  )}
                </button>

                {devices.length > 1 && (
                  <button
                    type="button"
                    onClick={handleCycleCamera}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5 text-[#646E68]" />
                    <span>Switch Lens</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Photo</span>
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </div>

              {photoStatus && (
                <div className="text-xs font-semibold text-[#646E68] px-1">
                  {photoStatus}
                </div>
              )}

              {/* Manual Barcode Entry Fallback */}
              <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  maxLength={18}
                  placeholder="Or type barcode digits (e.g. 5000159461122)"
                  aria-label="Enter barcode number manually"
                  className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
                />
                <button
                  type="submit"
                  disabled={Boolean(lookupBarcode)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
                >
                  Add Code
                </button>
              </form>
            </div>
          )}

          {/* Scanned This Session Tray */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#646E68] tabular-nums">
                Scanned This Session ({sessionScans.length})
              </span>
              {sessionScans.length > 0 && (
                <span className="text-[11px] text-[#646E68]">
                  {targetListLabel
                    ? `Added to ${targetListLabel} only`
                    : 'Added to Shopping List only'}
                </span>
              )}
            </div>

            {sessionScans.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-center text-xs text-[#646E68]">
                Scan any product barcode to add it straight to{' '}
                {targetListLabel || 'your Shopping List'} with an allergen check and live prices.
              </div>
            ) : (
              <div className="rounded-2xl bg-white border border-[#EAE4D9] divide-y divide-[#F1ECE3] overflow-hidden">
                {sessionScans.map((entry) => {
                  const liveItem = restockById.get(entry.restockItemId);
                  const liveFamItem = familyItemById.get(entry.restockItemId);
                  const badge = getSafetyBadgeMeta(entry.verdict, entry.triggerNames);
                  const BadgeIcon = badge.Icon;

                  const liveQuotes = Array.isArray(liveItem?.storeQuotes)
                    ? sortRestockQuotes(liveItem.storeQuotes)
                    : Array.isArray(liveFamItem?.priceQuotes)
                      ? sortRestockQuotes(liveFamItem.priceQuotes)
                      : [];
                  const topQuote = liveQuotes[0] || null;
                  const topQuotePrice = topQuote ? getEffectiveQuotePrice(topQuote) : null;
                  const displayPrice =
                    topQuotePrice ??
                    (typeof liveItem?.bestPrice === 'number' && liveItem.bestPrice > 0
                      ? liveItem.bestPrice
                      : null);
                  const displayStore = topQuote?.storeName || liveItem?.bestStoreName || '';
                  const activePriceStatus = liveItem?.priceStatus || liveFamItem?.priceStatus;

                  return (
                    <div key={entry.key} className="p-3 flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] overflow-hidden flex items-center justify-center shrink-0">
                        {entry.imageUrl ? (
                          <img
                            src={entry.imageUrl}
                            alt={entry.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain p-0.5"
                          />
                        ) : (
                          <Package className="w-4 h-4 text-[#8C948F]" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-xs font-extrabold text-[#1E2421] truncate">
                            {entry.name}
                          </span>
                          {liveItem && liveItem.quantityCount > 1 && (
                            <span className="text-[11px] font-extrabold text-[#146C43] tabular-nums shrink-0">
                              ×{liveItem.quantityCount}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold ${badge.bgClass} ${badge.textClass}`}
                          >
                            <BadgeIcon className="w-3 h-3 shrink-0" />
                            <span>
                              {badge.detail && entry.verdict !== 'safe'
                                ? `${badge.label} · ${badge.detail}`
                                : badge.label}
                            </span>
                          </span>

                          {(entry.brand || entry.packSize) && (
                            <span className="text-[#646E68] truncate">
                              {[entry.brand, entry.packSize].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {activePriceStatus === 'loading' ? (
                          <span className="text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Prices</span>
                          </span>
                        ) : displayPrice !== null && displayPrice > 0 ? (
                          <div>
                            <div className="text-xs font-extrabold text-[#1E2421] tabular-nums">
                              {formatPriceGBP(displayPrice)}
                            </div>
                            {displayStore && (
                              <div className="text-[10px] font-bold text-[#146C43] truncate max-w-[84px]">
                                {displayStore}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[10px] font-semibold text-[#8C948F]">
                            {activePriceStatus === 'unavailable' ? 'No match' : 'Queued'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
