import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  FlipHorizontal2,
  Loader2,
  Maximize2,
  Minimize2,
  Upload,
  X,
} from 'lucide-react';
import { captureVideoFrameSafe, prepareImageForOcr, type PreparedOcrImage } from '../lib/imageUtils';
import { useBackHandler } from '../lib/useBackNavigation';

interface CapturedShot {
  id: string;
  prepared: PreparedOcrImage;
  label: string;
}

interface InAppCameraModalProps {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  captureLabel?: string;
  maxEdge?: number;
  quality?: number;
  /** When true, stays open after each shot so the user can photograph multiple pages before tapping Done. */
  multiCapture?: boolean;
  /** Maximum total pages allowed (including existingCount) when multiCapture is enabled. */
  maxCaptures?: number;
  /** Already-staged page count shown alongside new shots in multiCapture mode. */
  existingCount?: number;
  /** Single-shot callback (also used if multiCapture is true and onBatchCapture is omitted). */
  onCapture: (prepared: PreparedOcrImage) => void;
  /** Called once when the user taps Done in multiCapture mode with all captured shots in order. */
  onBatchCapture?: (items: PreparedOcrImage[]) => void;
  onClose: () => void;
}

export const InAppCameraModal: React.FC<InAppCameraModalProps> = ({
  isOpen,
  title = 'Take Label Photo',
  subtitle = 'Hold the page steady inside the frame, then tap shutter.',
  captureLabel = 'Capture Photo',
  maxEdge = 960,
  quality = 0.78,
  multiCapture = false,
  maxCaptures = 15,
  existingCount = 0,
  onCapture,
  onBatchCapture,
  onClose,
}) => {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [starting, setStarting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [error, setError] = useState<string | null>(null);
  const [shots, setShots] = useState<CapturedShot[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileFallbackRef = useRef<HTMLInputElement | null>(null);
  const stripEndRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef(0);
  const isMountedRef = useRef(true);

  const remainingSlots = Math.max(0, maxCaptures - existingCount - shots.length);
  const totalCount = existingCount + shots.length;

  const stopStream = useCallback(() => {
    sessionRef.current += 1;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    const videoEl = videoRef.current;
    if (videoEl) {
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
        // Ignore video reset errors
      }
    }
  }, []);

  const handleClose = useCallback(() => {
    stopStream();
    setShots([]);
    onClose();
  }, [onClose, stopStream]);

  const handleFinishBatch = useCallback(() => {
    if (shots.length === 0) {
      handleClose();
      return;
    }
    const items = shots.map((s) => s.prepared);
    stopStream();
    setShots([]);
    if (onBatchCapture) {
      onBatchCapture(items);
    } else {
      for (const item of items) {
        onCapture(item);
      }
    }
    onClose();
  }, [handleClose, onBatchCapture, onCapture, onClose, shots, stopStream]);

  useBackHandler(isOpen, handleClose, 50);

  const startStream = useCallback(
    async (explicitDeviceId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          'Live camera is unavailable in this browser. Choose an image from your device instead.'
        );
        return;
      }

      stopStream();
      const token = sessionRef.current;
      setStarting(true);
      setError(null);

      try {
        const targetDeviceId = explicitDeviceId ?? selectedDeviceId;
        const primaryConstraints: MediaTrackConstraints = targetDeviceId
          ? {
              deviceId: { exact: targetDeviceId },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: primaryConstraints,
            audio: false,
          });
        } catch {
          // Graceful fallback if device rejects higher ideal resolution
          stream = await navigator.mediaDevices.getUserMedia({
            video: targetDeviceId
              ? { deviceId: { exact: targetDeviceId } }
              : { facingMode: { ideal: 'environment' } },
            audio: false,
          });
        }

        if (!isMountedRef.current || sessionRef.current !== token || !videoRef.current) {
          for (const track of stream.getTracks()) {
            try {
              track.stop();
            } catch {
              // Ignore cleanup errors
            }
          }
          return;
        }

        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          // autoPlay handles playback
        }

        if (navigator.mediaDevices.enumerateDevices) {
          try {
            const allDevices = await navigator.mediaDevices.enumerateDevices();
            if (isMountedRef.current && sessionRef.current === token) {
              setDevices(allDevices.filter((d) => d.kind === 'videoinput'));
            }
          } catch {
            // Ignore enumerateDevices errors
          }
        }
      } catch (err) {
        if (!isMountedRef.current || sessionRef.current !== token) return;
        stopStream();
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('permission') || msg.includes('denied') || msg.includes('notallowed')) {
          setError('Camera permission was blocked. Allow camera access or choose an image below.');
        } else {
          setError('Could not start live camera. Choose an image from your device instead.');
        }
      } finally {
        if (isMountedRef.current && sessionRef.current === token) {
          setStarting(false);
        }
      }
    },
    [selectedDeviceId, stopStream]
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopStream();
    };
  }, [stopStream]);

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setError(null);
      setCapturing(false);
      setStarting(false);
      setShutterFlash(false);
      setShots([]);
      return;
    }

    // Lock background scroll while full-screen viewfinder is open
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const timer = window.setTimeout(() => {
      void startStream();
    }, 30);

    const handleVisibility = () => {
      if (document.hidden) {
        stopStream();
      } else if (isMountedRef.current) {
        void startStream();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      stopStream();
    };
  }, [isOpen, startStream, stopStream]);

  useEffect(() => {
    if (shots.length > 0) {
      stripEndRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'end', block: 'nearest' });
    }
  }, [shots.length]);

  if (!isOpen) return null;

  const handleCycleCamera = () => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const next = devices[(currentIndex + 1) % devices.length];
    setSelectedDeviceId(next.deviceId);
    void startStream(next.deviceId);
  };

  const triggerShutterFlash = () => {
    setShutterFlash(true);
    window.setTimeout(() => {
      if (isMountedRef.current) setShutterFlash(false);
    }, 140);
  };

  const handleSnap = async () => {
    if (!videoRef.current || capturing || starting) return;
    if (multiCapture && remainingSlots <= 0) return;

    setCapturing(true);
    setError(null);
    try {
      // Keep the camera stream alive during multi-capture so the user can snap pages rapidly
      const prepared = await captureVideoFrameSafe(
        videoRef.current,
        maxEdge,
        quality,
        multiCapture ? undefined : stopStream
      );
      if (!isMountedRef.current) return;

      if (multiCapture) {
        triggerShutterFlash();
        setShots((prev) => {
          const nextNum = existingCount + prev.length + 1;
          return [
            ...prev,
            {
              id: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              prepared,
              label: `Page ${nextNum}`,
            },
          ];
        });
      } else {
        onCapture(prepared);
        onClose();
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not capture photo from camera.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setCapturing(false);
      }
    }
  };

  const handleFallbackUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    setCapturing(true);
    setError(null);
    try {
      if (multiCapture) {
        const allowed = fileList.slice(0, Math.max(0, remainingSlots));
        const preparedBatch: CapturedShot[] = [];
        for (let i = 0; i < allowed.length; i++) {
          const prepared = await prepareImageForOcr(allowed[i], maxEdge, quality);
          if (!isMountedRef.current) return;
          preparedBatch.push({
            id: `shot_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
            prepared,
            label: `Page ${existingCount + shots.length + i + 1}`,
          });
        }
        setShots((prev) => [...prev, ...preparedBatch]);
      } else {
        stopStream();
        const prepared = await prepareImageForOcr(fileList[0], maxEdge, quality);
        if (!isMountedRef.current) return;
        onCapture(prepared);
        onClose();
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not prepare that image.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setCapturing(false);
      }
    }
  };

  const removeShot = (id: string) => {
    setShots((prev) => prev.filter((s) => s.id !== id));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[80] h-[100dvh] w-screen bg-black flex flex-col select-none overflow-hidden"
    >
      {/* Top Floating Bar */}
      <header className="relative z-20 shrink-0 px-3 sm:px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 bg-gradient-to-b from-black/85 via-black/55 to-transparent flex items-center justify-between gap-2 text-white">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold tracking-tight truncate">
              {title}
            </h3>
            {multiCapture && (
              <span className="shrink-0 px-2 py-0.5 rounded-md bg-white/15 border border-white/20 text-[11px] font-bold tabular-nums">
                {totalCount}/{maxCaptures}
              </span>
            )}
          </div>
          <p className="text-[11px] text-white/75 truncate">
            {multiCapture
              ? remainingSlots > 0
                ? 'Full frame shown · Snap each page, then tap Done'
                : `Maximum ${maxCaptures} pages reached — tap Done to continue`
              : subtitle}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!error && !starting && (
            <button
              type="button"
              onClick={() => setFitMode((prev) => (prev === 'contain' ? 'cover' : 'contain'))}
              title={fitMode === 'contain' ? 'Fill screen (crops preview)' : 'Show full uncropped frame'}
              aria-label={fitMode === 'contain' ? 'Fill screen preview' : 'Show full uncropped frame'}
              className="min-h-[38px] px-2.5 rounded-xl bg-black/55 hover:bg-white/20 border border-white/20 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
            >
              {fitMode === 'contain' ? (
                <>
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Fill</span>
                </>
              ) : (
                <>
                  <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Full Frame</span>
                </>
              )}
            </button>
          )}

          {devices.length > 1 && !error && !starting && (
            <button
              type="button"
              onClick={handleCycleCamera}
              aria-label="Flip camera"
              title="Flip camera"
              className="min-h-[38px] px-2.5 rounded-xl bg-black/55 hover:bg-white/20 border border-white/20 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Flip</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close camera"
            title="Close camera"
            className="w-10 h-10 rounded-full bg-black/55 hover:bg-white/20 border border-white/20 flex items-center justify-center text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Edge-to-Edge Live Viewfinder */}
      <div className="relative flex-1 min-h-0 w-full flex items-center justify-center bg-black overflow-hidden">
        {!error ? (
          <>
            <video
              ref={videoRef}
              className={`w-full h-full ${
                fitMode === 'contain' ? 'object-contain' : 'object-cover'
              }`}
              playsInline
              muted
              autoPlay
            />

            {/* Subtle corner alignment ticks so full frame remains completely unobstructed */}
            {!starting && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-4 sm:inset-8"
              >
                <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-white/55 rounded-tl-sm" />
                <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-white/55 rounded-tr-sm" />
                <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-white/55 rounded-bl-sm" />
                <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-white/55 rounded-br-sm" />
              </div>
            )}

            {/* Instant shutter feedback flash */}
            {shutterFlash && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-white/70 transition-opacity duration-150"
              />
            )}

            {starting && (
              <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2.5 text-white text-xs font-semibold">
                <Loader2 className="w-6 h-6 animate-spin text-[#74C69D]" />
                <span>Starting full-screen camera...</span>
              </div>
            )}
          </>
        ) : (
          <div className="px-6 max-w-sm w-full">
            <div
              role="alert"
              className="rounded-2xl bg-[#1E2421] border border-[#C85A28]/50 p-5 text-xs text-white space-y-3 text-center"
            >
              <p className="font-semibold leading-relaxed text-[#FFD7C4]">{error}</p>
              <button
                type="button"
                disabled={capturing}
                onClick={() => void startStream()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white text-xs font-bold text-[#1E2421] hover:bg-[#EFEAE1] transition-colors"
              >
                Retry Camera
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Floating Controls & Multi-Shot Strip */}
      <footer className="relative z-20 shrink-0 bg-gradient-to-t from-black/95 via-black/80 to-black/40 px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
        {multiCapture && shots.length > 0 && (
          <div
            aria-label="Captured pages preview"
            className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar"
          >
            {shots.map((shot, idx) => (
              <div
                key={shot.id}
                className="relative shrink-0 w-14 h-16 rounded-xl overflow-hidden border border-white/35 bg-black"
              >
                <img
                  src={shot.prepared.imageBase64}
                  alt={shot.label}
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-0 inset-x-0 bg-black/75 text-white text-[9px] font-extrabold text-center py-0.5 tabular-nums">
                  P{existingCount + idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => removeShot(shot.id)}
                  aria-label={`Remove ${shot.label}`}
                  className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/80 text-white flex items-center justify-center hover:bg-[#C85A28]"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            <div ref={stripEndRef} className="w-1 shrink-0" />
          </div>
        )}

        <div className="max-w-lg mx-auto grid grid-cols-3 items-center gap-3">
          {/* Left: Gallery fallback */}
          <div className="flex justify-start">
            <button
              type="button"
              disabled={capturing || (multiCapture && remainingSlots <= 0)}
              onClick={() => fileFallbackRef.current?.click()}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-40 border border-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>{multiCapture ? 'Gallery' : 'Choose'}</span>
            </button>
          </div>

          {/* Center: Big Shutter Button */}
          <div className="flex justify-center">
            {!error ? (
              <button
                type="button"
                disabled={starting || capturing || (multiCapture && remainingSlots <= 0)}
                onClick={() => void handleSnap()}
                aria-label={
                  capturing
                    ? 'Preparing photo'
                    : multiCapture
                      ? `Capture page ${totalCount + 1}`
                      : captureLabel
                }
                className="w-[70px] h-[70px] rounded-full p-1.5 border-[3px] border-white bg-white/15 hover:bg-white/25 active:scale-95 disabled:opacity-40 transition-all flex items-center justify-center shadow-lg"
              >
                <span className="w-full h-full rounded-full bg-white flex items-center justify-center text-[#1E2421]">
                  {capturing ? (
                    <Loader2 className="w-6 h-6 animate-spin text-[#146C43]" />
                  ) : (
                    <Camera className="w-6 h-6 text-[#1E2421]" />
                  )}
                </span>
              </button>
            ) : (
              <div className="w-[70px] h-[70px]" />
            )}
          </div>

          {/* Right: Done (multi-capture) or Cancel spacer */}
          <div className="flex justify-end">
            {multiCapture ? (
              <button
                type="button"
                disabled={capturing || shots.length === 0}
                onClick={handleFinishBatch}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:bg-white/10 disabled:text-white/40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors tabular-nums shadow-sm"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>Done{shots.length > 0 ? ` (${shots.length})` : ''}</span>
              </button>
            ) : (
              <span className="text-[11px] font-semibold text-white/60 text-right leading-tight">
                {fitMode === 'contain' ? 'Full frame' : 'Cropped fill'}
              </span>
            )}
          </div>
        </div>

        <input
          ref={fileFallbackRef}
          type="file"
          accept="image/*"
          multiple={multiCapture}
          onChange={handleFallbackUpload}
          className="hidden"
          aria-label="Choose image from device"
        />
      </footer>
    </div>
  );
};
