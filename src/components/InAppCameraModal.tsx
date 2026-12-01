import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, FlipHorizontal2, Loader2, Upload, X } from 'lucide-react';
import { captureVideoFrameSafe, prepareImageForOcr, type PreparedOcrImage } from '../lib/imageUtils';

interface InAppCameraModalProps {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  captureLabel?: string;
  maxEdge?: number;
  quality?: number;
  onCapture: (prepared: PreparedOcrImage) => void;
  onClose: () => void;
}

export const InAppCameraModal: React.FC<InAppCameraModalProps> = ({
  isOpen,
  title = 'Take Label Photo',
  subtitle = 'Hold the ingredients list steady inside the frame, then tap Capture.',
  captureLabel = 'Capture Photo',
  maxEdge = 960,
  quality = 0.78,
  onCapture,
  onClose,
}) => {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [starting, setStarting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileFallbackRef = useRef<HTMLInputElement | null>(null);
  const sessionRef = useRef(0);
  const isMountedRef = useRef(true);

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

  const startStream = useCallback(
    async (explicitDeviceId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Live camera is unavailable in this browser. Choose an image from your device instead.');
        return;
      }

      stopStream();
      const token = sessionRef.current;
      setStarting(true);
      setError(null);

      try {
        const targetDeviceId = explicitDeviceId ?? selectedDeviceId;
        const stream = await navigator.mediaDevices.getUserMedia({
          video: targetDeviceId
            ? {
                deviceId: { exact: targetDeviceId },
                width: { ideal: 1280, max: 1440 },
                height: { ideal: 720, max: 1080 },
              }
            : {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280, max: 1440 },
                height: { ideal: 720, max: 1080 },
              },
          audio: false,
        });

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
      return;
    }

    const timer = window.setTimeout(() => {
      void startStream();
    }, 30);

    const handleVisibility = () => {
      if (document.hidden) {
        stopStream();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      stopStream();
    };
  }, [isOpen, startStream, stopStream]);

  if (!isOpen) return null;

  const handleCycleCamera = () => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const next = devices[(currentIndex + 1) % devices.length];
    setSelectedDeviceId(next.deviceId);
    void startStream(next.deviceId);
  };

  const handleSnap = async () => {
    if (!videoRef.current || capturing || starting) return;
    setCapturing(true);
    setError(null);
    try {
      const prepared = await captureVideoFrameSafe(
        videoRef.current,
        maxEdge,
        quality,
        stopStream
      );
      if (!isMountedRef.current) return;
      onCapture(prepared);
      onClose();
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
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCapturing(true);
    setError(null);
    try {
      stopStream();
      const prepared = await prepareImageForOcr(file, maxEdge, quality);
      if (!isMountedRef.current) return;
      onCapture(prepared);
      onClose();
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] bg-[#1E2421]/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[#FAF7F2] rounded-t-[28px] sm:rounded-[28px] overflow-hidden shadow-2xl border border-[#E4DFD5] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-white border-b border-[#EAE4D9] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-[#1E2421] truncate">{title}</h3>
            <p className="text-[11px] text-[#646E68] truncate">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera"
            className="w-9 h-9 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] flex items-center justify-center text-[#1E2421] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {!error ? (
            <div className="relative rounded-2xl overflow-hidden bg-[#141C18] border border-[#2F4037] min-h-[240px] flex items-center justify-center">
              <video
                ref={videoRef}
                className="w-full h-[260px] object-cover"
                playsInline
                muted
                autoPlay
              />
              {starting && (
                <div className="absolute inset-0 bg-[#141C18]/80 flex flex-col items-center justify-center gap-2 text-white text-xs font-semibold">
                  <Loader2 className="w-5 h-5 animate-spin text-[#74C69D]" />
                  Starting camera...
                </div>
              )}
              {devices.length > 1 && !starting && (
                <button
                  type="button"
                  onClick={handleCycleCamera}
                  className="absolute top-3 right-3 min-h-[36px] px-3 py-1.5 rounded-xl bg-[#1E2421]/85 text-white text-xs font-bold border border-white/15 hover:bg-[#2F3733] inline-flex items-center gap-1.5"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                  Flip
                </button>
              )}
            </div>
          ) : (
            <div
              role="alert"
              className="rounded-2xl bg-[#C85A28]/12 border border-[#C85A28]/30 p-4 text-xs text-[#8A320C] space-y-2.5"
            >
              <p className="font-semibold">{error}</p>
              <button
                type="button"
                disabled={capturing}
                onClick={() => void startStream()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#1E2421] hover:bg-[#EFEAE1]"
              >
                Retry Camera
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            {!error && (
              <button
                type="button"
                disabled={starting || capturing}
                onClick={() => void handleSnap()}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm"
              >
                {capturing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                {capturing ? 'Preparing...' : captureLabel}
              </button>
            )}

            <button
              type="button"
              disabled={capturing}
              onClick={() => fileFallbackRef.current?.click()}
              className={`${
                error ? 'flex-1' : ''
              } min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center justify-center gap-1.5 whitespace-nowrap`}
            >
              <Upload className="w-3.5 h-3.5" />
              Choose Image
            </button>
          </div>

          <input
            ref={fileFallbackRef}
            type="file"
            accept="image/*"
            onChange={handleFallbackUpload}
            className="hidden"
            aria-label="Choose image from device"
          />
        </div>
      </div>
    </div>
  );
};
