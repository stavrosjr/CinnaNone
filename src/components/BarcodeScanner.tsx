import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { buildBarcodeReader } from '../lib/barcodeUtils';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  FileScan,
  FlipHorizontal2,
  Loader2,
  ScanLine,
  Search,
  Upload,
} from 'lucide-react';
import { analyzeIngredientText } from '../lib/allergenEngine';
import { fetchApiJson } from '../lib/apiClient';
import {
  captureVideoFrameSafe,
  prepareBarcodeImageUrl,
  prepareImageForOcr,
} from '../lib/imageUtils';
import type { ProductData, UserProfile } from '../types/allergen';
import { OcrSavePanel } from './OcrSavePanel';
import { DietaryTicks, ResultBanner } from './StatusBadge';

export type ScannerInputMode = 'barcode' | 'label' | 'paste';

interface BarcodeScannerProps {
  onBarcodeSubmit: (barcode: string) => void;
  isLoading: boolean;
  lastScannedBarcode?: string;
  activeProfile: UserProfile;
  onSaveProductToDatabase?: (product: ProductData) => void;
  onOpenSavedProduct?: (product: ProductData) => void;
  onOpenProfile?: () => void;
  onStartManualAdd?: (barcode: string) => void;
  embedded?: boolean;
  mode?: ScannerInputMode;
  onModeChange?: (mode: ScannerInputMode) => void;
  pasteContent?: React.ReactNode;
  hideManualInput?: boolean;
}

const OCR_DRAFT_STORAGE_KEY = 'cinnanone_label_ocr_draft_v1';

interface OcrDraftState {
  scanMode: ScannerInputMode;
  productName: string;
  brand: string;
  ingredients: string;
  traces: string;
  successMessage: string | null;
}

function loadOcrDraft(): OcrDraftState {
  try {
    const raw = sessionStorage.getItem(OCR_DRAFT_STORAGE_KEY);
    if (!raw) {
      return {
        scanMode: 'barcode',
        productName: '',
        brand: '',
        ingredients: '',
        traces: '',
        successMessage: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<OcrDraftState>;
    return {
      scanMode:
        parsed.scanMode === 'label' || parsed.scanMode === 'paste'
          ? parsed.scanMode
          : 'barcode',
      productName: typeof parsed.productName === 'string' ? parsed.productName : '',
      brand: typeof parsed.brand === 'string' ? parsed.brand : '',
      ingredients: typeof parsed.ingredients === 'string' ? parsed.ingredients : '',
      traces: typeof parsed.traces === 'string' ? parsed.traces : '',
      successMessage: typeof parsed.successMessage === 'string' ? parsed.successMessage : null,
    };
  } catch {
    return {
      scanMode: 'barcode',
      productName: '',
      brand: '',
      ingredients: '',
      traces: '',
      successMessage: null,
    };
  }
}

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  onBarcodeSubmit,
  isLoading,
  lastScannedBarcode,
  activeProfile,
  onSaveProductToDatabase,
  onOpenSavedProduct,
  onOpenProfile,
  onStartManualAdd,
  embedded = false,
  mode,
  onModeChange,
  pasteContent,
  hideManualInput = false,
}) => {
  const initialDraft = useMemo(() => loadOcrDraft(), []);

  const [scanMode, setScanMode] = useState<ScannerInputMode>(initialDraft.scanMode);
  const activeScanMode: ScannerInputMode =
    mode ?? (scanMode === 'paste' && !pasteContent ? 'barcode' : scanMode);
  const updateScanMode = useCallback(
    (next: ScannerInputMode) => {
      setScanMode(next);
      onModeChange?.(next);
    },
    [onModeChange]
  );
  const [manualCode, setManualCode] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);

  // Label Photo OCR State (session-persisted so native mobile camera never loses draft)
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStage, setOcrStage] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrSuccessMessage, setOcrSuccessMessage] = useState<string | null>(
    initialDraft.successMessage
  );
  const [ocrProductName, setOcrProductName] = useState(initialDraft.productName);
  const [ocrBrand, setOcrBrand] = useState(initialDraft.brand);
  const [ocrIngredients, setOcrIngredients] = useState(initialDraft.ingredients);
  const [ocrTraces, setOcrTraces] = useState(initialDraft.traces);
  const [labelCamActive, setLabelCamActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const labelVideoRef = useRef<HTMLVideoElement | null>(null);
  const labelStreamRef = useRef<MediaStream | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ocrInputRef = useRef<HTMLInputElement | null>(null);
  const ocrResultsRef = useRef<HTMLDivElement | null>(null);
  const lastReadRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const isMountedRef = useRef(true);
  const cameraSessionRef = useRef(0);
  const labelCamSessionRef = useRef(0);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const photoAbortRef = useRef<AbortController | null>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      const draft: OcrDraftState = {
        scanMode: activeScanMode,
        productName: ocrProductName,
        brand: ocrBrand,
        ingredients: ocrIngredients,
        traces: ocrTraces,
        successMessage: ocrSuccessMessage,
      };
      sessionStorage.setItem(OCR_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Ignore storage errors
    }
  }, [activeScanMode, ocrProductName, ocrBrand, ocrIngredients, ocrTraces, ocrSuccessMessage]);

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

  const stopLabelCamera = useCallback(() => {
    labelCamSessionRef.current += 1;
    if (labelStreamRef.current) {
      for (const track of labelStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      labelStreamRef.current = null;
    }
    clearVideoElementStream(labelVideoRef.current);
    setLabelCamActive(false);
  }, [clearVideoElementStream]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
      photoAbortRef.current?.abort();
      photoAbortRef.current = null;
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      stopCamera();
      stopLabelCamera();
    };
  }, [stopCamera, stopLabelCamera]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopCamera();
        stopLabelCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [stopCamera, stopLabelCamera]);

  useEffect(() => {
    if (activeScanMode !== 'barcode') {
      photoAbortRef.current?.abort();
      photoAbortRef.current = null;
      stopCamera();
    }
    if (activeScanMode !== 'label') {
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
      stopLabelCamera();
    }
  }, [activeScanMode, stopCamera, stopLabelCamera]);

  const handleDetectedCode = useCallback(
    (rawCode: string) => {
      const cleaned = rawCode.replace(/[^0-9]/g, '');
      if (cleaned.length < 7 || cleaned.length > 14) return;
      const now = Date.now();
      if (lastReadRef.current.code === cleaned && now - lastReadRef.current.at < 2600) {
        return;
      }
      lastReadRef.current = { code: cleaned, at: now };

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(60);
        } catch {
          // Ignore vibration unsupported
        }
      }

      setManualCode(cleaned);
      stopCamera();
      onBarcodeSubmit(cleaned);
    },
    [onBarcodeSubmit, stopCamera]
  );

  const startCamera = useCallback(
    async (explicitDeviceId?: string) => {
      setCameraError(null);
      setPhotoStatus(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera access is unavailable here. Upload a photo or type the barcode number below.'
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
                handleDetectedCode(result.getText());
              }
            }
          );
        } else {
          controls = await reader.decodeFromConstraints(
            {
              video: {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280, max: 1440 },
                height: { ideal: 720, max: 1080 },
              },
            },
            videoRef.current,
            (result) => {
              if (result) {
                handleDetectedCode(result.getText());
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
            'Could not start the camera. Try uploading a photo or typing the barcode number.'
          );
        }
      }
    },
    [clearVideoElementStream, handleDetectedCode, selectedDeviceId, stopCamera]
  );

  const handleCycleCamera = () => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextDevice = devices[(currentIndex + 1) % devices.length];
    setSelectedDeviceId(nextDevice.deviceId);
    if (cameraActive) {
      startCamera(nextDevice.deviceId);
    }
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
      if (code.length >= 7) {
        setPhotoStatus(null);
        setManualCode(code);
        onBarcodeSubmit(code);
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

  const runOcrRequest = async (
    imageBase64: string,
    mimeType: string,
    controller: AbortController
  ) => {
    setOcrStage('Reading ingredients...');
    setOcrSuccessMessage(null);

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 28_000);
    try {
      const { res, data } = await fetchApiJson<{
        error?: string;
        productName?: string;
        brand?: string;
        ingredientsText?: string;
        tracesText?: string;
      }>('/api/ocr-ingredients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64, mimeType }),
        signal: controller.signal,
        fallbackError: 'Could not read that label photo.',
      });
      if (!res.ok) {
        throw new Error(data.error || 'Could not read that label photo.');
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      if (!data.ingredientsText) {
        setOcrError(
          'No legible ingredients list was spotted in that photo. Try a closer shot of the ingredients panel.'
        );
        setOcrSuccessMessage(null);
      } else {
        setOcrError(null);
        setOcrSuccessMessage(
          'Ingredients scanned successfully — review highlighted triggers & save below.'
        );
      }
      setOcrProductName(data.productName || '');
      setOcrBrand(data.brand || '');
      setOcrIngredients(data.ingredientsText || '');
      setOcrTraces(data.tracesText || '');

      if (data.ingredientsText) {
        if (scrollTimerRef.current !== null) {
          window.clearTimeout(scrollTimerRef.current);
        }
        scrollTimerRef.current = window.setTimeout(() => {
          scrollTimerRef.current = null;
          ocrResultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 60);
      }
    } catch (err) {
      if (timedOut) {
        throw new Error('Label reading timed out. Try a clearer, closer shot.');
      }
      throw err;
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const processLabelImageFile = async (file: File) => {
    if (ocrLoading) return;
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setOcrError(null);
    setOcrLoading(true);
    setOcrStage('Optimising image...');

    try {
      const prepared = await prepareImageForOcr(file, 1080, 0.78, controller.signal);
      if (!isMountedRef.current || controller.signal.aborted) return;
      await runOcrRequest(prepared.imageBase64, prepared.mimeType, controller);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setOcrError(
          err instanceof Error ? err.message : 'Could not read the label from that image.'
        );
      }
    } finally {
      if (ocrAbortRef.current === controller) {
        ocrAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setOcrLoading(false);
        setOcrStage(null);
      }
    }
  };

  const handleLabelPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processLabelImageFile(file);
  };

  const handleLabelDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (ocrLoading) return;
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      await processLabelImageFile(file);
    }
  };

  const startLabelCamera = async () => {
    setOcrError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setOcrError('Live camera is unavailable here. Use Take or Upload Photo instead.');
      return;
    }

    stopLabelCamera();
    const sessionToken = labelCamSessionRef.current;
    setLabelCamActive(true);
    await new Promise((r) => setTimeout(r, 40));

    if (!isMountedRef.current || labelCamSessionRef.current !== sessionToken) {
      if (isMountedRef.current) setLabelCamActive(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280, max: 1440 },
          height: { ideal: 720, max: 1080 },
        },
        audio: false,
      });
      if (
        !isMountedRef.current ||
        labelCamSessionRef.current !== sessionToken ||
        !labelVideoRef.current
      ) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Ignore
          }
        }
        if (isMountedRef.current) setLabelCamActive(false);
        return;
      }
      labelStreamRef.current = stream;
      labelVideoRef.current.srcObject = stream;
      try {
        await labelVideoRef.current.play();
      } catch {
        // autoPlay handles playback
      }
    } catch {
      if (!isMountedRef.current || labelCamSessionRef.current !== sessionToken) {
        return;
      }
      stopLabelCamera();
      setOcrError('Could not access camera. Allow permission or upload a photo.');
    }
  };

  const handleSnapLiveLabel = async () => {
    if (!labelVideoRef.current || ocrLoading) return;
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setOcrError(null);
    setOcrLoading(true);
    setOcrStage('Capturing frame...');
    try {
      const captured = await captureVideoFrameSafe(
        labelVideoRef.current,
        960,
        0.78,
        stopLabelCamera
      );
      if (!isMountedRef.current || controller.signal.aborted) return;
      await runOcrRequest(captured.imageBase64, captured.mimeType, controller);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setOcrError(
          err instanceof Error ? err.message : 'Could not read the captured label.'
        );
      }
    } finally {
      if (ocrAbortRef.current === controller) {
        ocrAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setOcrLoading(false);
        setOcrStage(null);
      }
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.replace(/[^0-9]/g, '');
    if (cleaned.length < 7 || cleaned.length > 14) {
      setPhotoStatus('Please enter a valid barcode number.');
      return;
    }
    setPhotoStatus(null);
    onBarcodeSubmit(cleaned);
  };

  const combinedOcrText = ocrTraces.trim()
    ? `${ocrIngredients.trim()}. May contain: ${ocrTraces.trim()}`
    : ocrIngredients.trim();

  const ocrAnalysis = useMemo(() => {
    if (!combinedOcrText) return null;
    return analyzeIngredientText(combinedOcrText, activeProfile);
  }, [combinedOcrText, activeProfile]);

  const activeTriggerNames = activeProfile.triggers
    .filter((t) => t.enabled)
    .map((t) => t.name);

  const requirementItems = activeTriggerNames;

  const HeaderOrSectionWrapper = embedded ? 'div' : 'section';

  return (
    <HeaderOrSectionWrapper
      aria-label="Food scanner"
      className={
        embedded
          ? 'space-y-3.5'
          : 'bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3.5'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!embedded && (
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold text-[#1E2421] tracking-tight">
              {activeScanMode === 'barcode'
                ? 'Scan Barcode'
                : activeScanMode === 'label'
                  ? 'Scan Label Photo'
                  : 'Paste Ingredients'}
            </h1>
            <p className="text-xs text-[#646E68] mt-0.5 leading-snug">
              {requirementItems.length > 0 ? (
                <>
                  Checking:{' '}
                  <span className="font-semibold text-[#1E2421]">
                    {requirementItems.join(' · ')}
                  </span>
                </>
              ) : (
                'No profile requirements set — select triggers below'
              )}
            </p>
          </div>
        )}

        <div
          role="tablist"
          aria-label="Scan mode"
          className={`inline-flex rounded-xl bg-[#EFEAE1] p-1 ${
            embedded ? 'w-full grid grid-cols-3 gap-1' : 'shrink-0'
          }`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeScanMode === 'barcode'}
            onClick={() => updateScanMode('barcode')}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              activeScanMode === 'barcode'
                ? 'bg-white text-[#1E2421] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            Barcode
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeScanMode === 'label'}
            onClick={() => updateScanMode('label')}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              activeScanMode === 'label'
                ? 'bg-white text-[#1E2421] shadow-xs'
                : 'text-[#646E68] hover:text-[#1E2421]'
            }`}
          >
            Label Photo
          </button>
          {pasteContent && (
            <button
              type="button"
              role="tab"
              aria-selected={activeScanMode === 'paste'}
              onClick={() => updateScanMode('paste')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                activeScanMode === 'paste'
                  ? 'bg-white text-[#1E2421] shadow-xs'
                  : 'text-[#646E68] hover:text-[#1E2421]'
              }`}
            >
              Paste Text
            </button>
          )}
        </div>
      </div>

      {activeScanMode === 'barcode' ? (
        <>
          {/* Camera Viewfinder */}
          <div className="relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#23312A] via-[#1B2620] to-[#141C18] text-white min-h-[175px] sm:min-h-[205px] flex flex-col items-center justify-center text-center border border-[#2F4037]">
            {cameraActive ? (
              <>
                <video
                  ref={videoRef}
                  className="w-full h-[195px] sm:h-[225px] object-cover"
                  playsInline
                  muted
                  autoPlay
                />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
                  <div className="w-full max-w-[260px] h-28 relative">
                    <span className="absolute top-0 left-0 w-6 h-6 border-t-[3px] border-l-[3px] border-[#52B788] rounded-tl-lg" />
                    <span className="absolute top-0 right-0 w-6 h-6 border-t-[3px] border-r-[3px] border-[#52B788] rounded-tr-lg" />
                    <span className="absolute bottom-0 left-0 w-6 h-6 border-b-[3px] border-l-[3px] border-[#52B788] rounded-bl-lg" />
                    <span className="absolute bottom-0 right-0 w-6 h-6 border-b-[3px] border-r-[3px] border-[#52B788] rounded-br-lg" />
                    <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-gradient-to-r from-transparent via-[#4ADE80] to-transparent shadow-[0_0_10px_#4ADE80]" />
                  </div>
                </div>
                <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1E2421]/90 text-white text-xs font-bold border border-white/15 hover:bg-[#2F3733] flex items-center gap-1.5"
                  >
                    <CameraOff className="w-4 h-4" />
                    Stop Camera
                  </button>
                  {devices.length > 1 && (
                    <button
                      type="button"
                      onClick={handleCycleCamera}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1E2421]/90 text-white text-xs font-bold border border-white/15 hover:bg-[#2F3733] flex items-center gap-1.5"
                    >
                      <FlipHorizontal2 className="w-4 h-4" />
                      Switch
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="p-4 flex flex-col items-center justify-center w-full">
                <div className="absolute top-3 left-3 w-5 h-5 border-t-[3px] border-l-[3px] border-[#52B788] rounded-tl-lg pointer-events-none" />
                <div className="absolute top-3 right-3 w-5 h-5 border-t-[3px] border-r-[3px] border-[#52B788] rounded-tr-lg pointer-events-none" />
                <div className="absolute bottom-3 left-3 w-5 h-5 border-b-[3px] border-l-[3px] border-[#52B788] rounded-bl-lg pointer-events-none" />
                <div className="absolute bottom-3 right-3 w-5 h-5 border-b-[3px] border-r-[3px] border-[#52B788] rounded-br-lg pointer-events-none" />

                <div className="w-10 h-10 rounded-2xl bg-white/10 backdrop-blur-xs flex items-center justify-center mb-2 border border-white/15">
                  <ScanLine className="w-5 h-5 text-[#74C69D]" />
                </div>

                <p className="text-sm font-bold tracking-tight">Ready to Scan</p>
                <p className="text-[11px] text-white/70 max-w-[230px] mt-0.5 mb-3">
                  Point your camera at a barcode, or upload a photo.
                </p>

                <div className="flex flex-col sm:flex-row items-center gap-2 w-full max-w-[260px] z-10">
                  <button
                    type="button"
                    onClick={() => startCamera()}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] active:scale-[0.98] text-white font-bold text-xs shadow-lg shadow-[#146C43]/30 flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    Start Camera
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2.5 px-3.5 rounded-xl bg-white/12 hover:bg-white/20 text-white/95 font-semibold text-xs border border-white/15 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Image
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                  aria-label="Upload a barcode image"
                />
              </div>
            )}
          </div>

          {(cameraError || photoStatus) && (
            <div
              role="status"
              className="rounded-xl bg-amber-500/15 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed"
            >
              {cameraError || photoStatus}
            </div>
          )}

          {/* Manual Barcode Input */}
          {!hideManualInput && (
            <form onSubmit={handleManualSubmit} className="space-y-1.5">
              <label
                htmlFor="manual-barcode-input"
                className="block text-xs font-bold text-[#1E2421]"
              >
                Or Enter Barcode Number
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="manual-barcode-input"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9\s]*"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder={lastScannedBarcode || 'e.g. 5410126116953'}
                  className="flex-1 bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:ring-2 focus:ring-[#146C43]/15 rounded-xl px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#1E2421] placeholder:text-[#98A09B] outline-none transition-all"
                />
                <button
                  type="submit"
                  disabled={isLoading}
                  className="px-4 py-2.5 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] active:scale-[0.98] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0"
                >
                  <Search className="w-3.5 h-3.5" />
                  {isLoading ? 'Checking...' : 'Check'}
                </button>
              </div>
            </form>
          )}

          {onStartManualAdd && (
            <button
              type="button"
              onClick={() => onStartManualAdd(manualCode.replace(/[^0-9]/g, ''))}
              className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] transition-colors"
            >
              Can&apos;t find barcode? Add product manually
            </button>
          )}
        </>
      ) : activeScanMode === 'paste' && pasteContent ? (
        <div>{pasteContent}</div>
      ) : (
        <div className="space-y-3">
          {/* Back-of-Pack Label Photo / Live Snap Box */}
          {labelCamActive ? (
            <div className="relative rounded-2xl overflow-hidden bg-[#141C18] border border-[#2F4037]">
              <video
                ref={labelVideoRef}
                className="w-full h-[195px] sm:h-[215px] object-cover"
                playsInline
                muted
                autoPlay
              />
              <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={stopLabelCamera}
                  className="px-3 py-2 rounded-xl bg-[#1E2421]/90 text-white text-xs font-bold border border-white/15 inline-flex items-center gap-1.5"
                >
                  <CameraOff className="w-4 h-4" />
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={handleSnapLiveLabel}
                  className="flex-1 py-2 px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-lg"
                >
                  {ocrLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                  {ocrLoading ? ocrStage || 'Reading...' : 'Capture Label'}
                </button>
              </div>
            </div>
          ) : ocrIngredients ? (
            <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#1E2421]">
                {ocrLoading ? ocrStage || 'Scanning new label...' : 'Label photo active'}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={startLabelCamera}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Rescan Camera
                </button>
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={() => ocrInputRef.current?.click()}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#EFEAE1] disabled:opacity-60 text-[#1E2421] border border-[#DDD6C9] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload
                </button>
              </div>
              <input
                ref={ocrInputRef}
                type="file"
                accept="image/*"
                onChange={handleLabelPhotoUpload}
                className="hidden"
                aria-label="Upload an ingredients label image"
              />
            </div>
          ) : (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleLabelDrop}
              className="rounded-2xl bg-[#FAF7F2] border border-dashed border-[#CFC7B8] p-3.5 flex flex-col items-center text-center space-y-2"
            >
              <div className="w-10 h-10 rounded-2xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center">
                {ocrLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <FileScan className="w-5 h-5" />
                )}
              </div>
              <div>
                <p className="text-xs font-extrabold text-[#1E2421]">
                  {ocrLoading
                    ? ocrStage || 'Reading ingredients label...'
                    : 'Use camera or upload an ingredients image'}
                </p>
                <p className="text-[11px] text-[#646E68] mt-0.5">
                  Reads ingredients text fast &amp; lets you save to your database or Open Food Facts.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-center gap-2 w-full max-w-[300px]">
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={startLabelCamera}
                  className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  {ocrLoading ? ocrStage || 'Reading...' : 'Use Camera'}
                </button>
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={() => ocrInputRef.current?.click()}
                  className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl bg-white hover:bg-[#EFEAE1] disabled:opacity-60 text-[#1E2421] border border-[#DDD6C9] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Image
                </button>
              </div>
              <input
                ref={ocrInputRef}
                type="file"
                accept="image/*"
                onChange={handleLabelPhotoUpload}
                className="hidden"
                aria-label="Upload an ingredients label image"
              />
            </div>
          )}

          {ocrError && (
            <div
              role="alert"
              className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3.5 py-2.5 text-xs text-[#8A320C]"
            >
              {ocrError}
            </div>
          )}

          {ocrSuccessMessage && ocrIngredients && (
            <div
              role="status"
              className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/30 px-3.5 py-2.5 text-xs font-semibold text-[#146C43] flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{ocrSuccessMessage}</span>
            </div>
          )}

          {ocrIngredients && (
            <div ref={ocrResultsRef} className="space-y-2.5">
              {(ocrProductName || ocrBrand) && (
                <div className="text-xs font-bold text-[#1E2421]">
                  {[ocrBrand, ocrProductName].filter(Boolean).join(' · ')}
                </div>
              )}

              {ocrAnalysis && (
                <>
                  <ResultBanner analysis={ocrAnalysis} />
                  <DietaryTicks suitability={ocrAnalysis.dietarySuitability} />
                </>
              )}

              {ocrAnalysis && ocrAnalysis.segments.length > 0 && (
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 space-y-1">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                    Highlighted Label Check
                  </span>
                  <p className="text-xs leading-relaxed text-[#2F3733]">
                    {ocrAnalysis.segments.map((seg, i) => {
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
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="ocr-ingredients-edit"
                    className="text-[11px] font-bold text-[#646E68]"
                  >
                    Edit extracted text if needed
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setOcrIngredients('');
                      setOcrTraces('');
                      setOcrProductName('');
                      setOcrBrand('');
                      setOcrError(null);
                      setOcrSuccessMessage(null);
                    }}
                    className="text-[11px] font-bold text-[#146C43] hover:underline"
                  >
                    Clear
                  </button>
                </div>
                <textarea
                  id="ocr-ingredients-edit"
                  rows={3}
                  value={ocrIngredients}
                  onChange={(e) => setOcrIngredients(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl p-2.5 text-xs text-[#1E2421] outline-none"
                />
              </div>

              {onSaveProductToDatabase && (
                <OcrSavePanel
                  productName={ocrProductName}
                  brand={ocrBrand}
                  ingredientsText={ocrIngredients}
                  tracesText={ocrTraces}
                  lastScannedBarcode={lastScannedBarcode}
                  onChangeProductName={setOcrProductName}
                  onChangeBrand={setOcrBrand}
                  onChangeTraces={setOcrTraces}
                  onSaveToDatabase={onSaveProductToDatabase}
                  onOpenProduct={onOpenSavedProduct}
                  onOpenProfile={onOpenProfile}
                />
              )}
            </div>
          )}
        </div>
      )}
    </HeaderOrSectionWrapper>
  );
};
