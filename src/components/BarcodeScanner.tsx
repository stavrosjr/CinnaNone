import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  Camera,
  CameraOff,
  Check,
  FlipHorizontal2,
  ImageUp,
  Leaf,
  Search,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { DietaryPreference } from '../types/allergen';

interface BarcodeScannerProps {
  onBarcodeSubmit: (barcode: string) => void;
  isLoading: boolean;
  lastScannedBarcode?: string;
  dietaryPreference: DietaryPreference;
  onChangeDietaryPreference: (pref: DietaryPreference) => void;
}

const VERIFIED_UK_SAMPLES = [
  { barcode: '5410126116953', label: 'Lotus Biscoff Spread', hint: 'Cinnamon · Vegan' },
  { barcode: '5000157024671', label: 'Heinz Beanz', hint: 'Spice Extracts · Vegan' },
  { barcode: '5000159461122', label: 'Snickers Bar', hint: 'Peanuts & Milk · Veg' },
  { barcode: '5010029000016', label: 'Weetabix Original', hint: 'Wheat & Barley · Vegan' },
  { barcode: '5010477348678', label: 'Jordans Special Muesli', hint: 'Nuts & Oats · Vegan' },
];

function playBeepSound() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // Ignore audio context restriction errors
  }
}

function buildBarcodeReader() {
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  onBarcodeSubmit,
  isLoading,
  lastScannedBarcode,
  dietaryPreference,
  onChangeDietaryPreference,
}) => {
  const [manualCode, setManualCode] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastReadRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  const stopCamera = useCallback(() => {
    if (controlsRef.current) {
      try {
        controlsRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      controlsRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleDetectedCode = useCallback(
    (rawCode: string) => {
      const cleaned = rawCode.replace(/[^0-9]/g, '');
      if (cleaned.length < 7 || cleaned.length > 14) return;
      const now = Date.now();
      if (lastReadRef.current.code === cleaned && now - lastReadRef.current.at < 2600) {
        return;
      }
      lastReadRef.current = { code: cleaned, at: now };

      if (soundEnabled) {
        playBeepSound();
      }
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
    [onBarcodeSubmit, soundEnabled, stopCamera]
  );

  const startCamera = useCallback(
    async (explicitDeviceId?: string) => {
      setCameraError(null);
      setPhotoStatus(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Live camera access is unavailable in this browser context. Upload a barcode photo or enter the barcode digits below.'
        );
        return;
      }

      stopCamera();
      setCameraActive(true);

      await new Promise((r) => setTimeout(r, 40));
      if (!videoRef.current) {
        setCameraActive(false);
        return;
      }

      try {
        const reader = buildBarcodeReader();
        const availableDevices = await BrowserMultiFormatReader.listVideoInputDevices();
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
                width: { ideal: 1280 },
                height: { ideal: 720 },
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

        controlsRef.current = controls;
      } catch (err) {
        stopCamera();
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
          setCameraError(
            'Camera permission was denied. Enable camera access in browser settings, or upload a barcode photo below.'
          );
        } else {
          setCameraError(
            'Could not start camera stream on this device. Try uploading a photo of the barcode or typing the EAN number.'
          );
        }
      }
    },
    [handleDetectedCode, selectedDeviceId, stopCamera]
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

    setCameraError(null);
    setPhotoStatus('Reading barcode from image...');
    const objectUrl = URL.createObjectURL(file);

    try {
      const reader = buildBarcodeReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      const code = result.getText().replace(/[^0-9]/g, '');
      if (code.length >= 7) {
        setPhotoStatus(null);
        setManualCode(code);
        onBarcodeSubmit(code);
      } else {
        setPhotoStatus('A code was detected, but it does not look like a food EAN/UPC barcode.');
      }
    } catch {
      setPhotoStatus(
        'Could not read a barcode from that image. Ensure the bars are crisp and well-lit, or type the digits manually.'
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.replace(/[^0-9]/g, '');
    if (cleaned.length < 7 || cleaned.length > 14) {
      setPhotoStatus('Enter a valid 8 to 14 digit UK/EU food barcode (EAN-8, UPC-A, or EAN-13).');
      return;
    }
    setPhotoStatus(null);
    onBarcodeSubmit(cleaned);
  };

  return (
    <section
      aria-label="Barcode scanner"
      className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs"
    >
      <div className="flex items-center justify-between gap-4 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-[#191C1A]">Scan UK Food Barcode</h2>
          <p className="text-sm text-[#404943]">
            Point at an EAN-13 or EAN-8 barcode, upload a photo, or type the digits.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSoundEnabled((prev) => !prev)}
          aria-label={soundEnabled ? 'Mute scan beep' : 'Enable scan beep'}
          title={soundEnabled ? 'Scan sound on' : 'Scan sound muted'}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-[#EFF4F0] text-[#404943] hover:bg-[#E8EEE9] hover:text-[#191C1A] transition-colors shrink-0"
        >
          {soundEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
        </button>
      </div>

      {/* Optional Vegetarian / Vegan Check Toggle */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() =>
            onChangeDietaryPreference(
              dietaryPreference === 'none' ? 'vegetarian' : 'none'
            )
          }
          aria-pressed={dietaryPreference !== 'none'}
          className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors ${
            dietaryPreference !== 'none'
              ? 'bg-[#D3E8DD] text-[#0E2018]'
              : 'border border-[#707973]/40 text-[#404943] hover:bg-[#EFF4F0]'
          }`}
        >
          {dietaryPreference !== 'none' ? (
            <Check className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Leaf className="w-3.5 h-3.5 shrink-0 text-[#0D6E52]" />
          )}
          <span>Check Vegetarian / Vegan (Optional)</span>
        </button>

        {dietaryPreference !== 'none' && (
          <div
            role="group"
            aria-label="Vegetarian or Vegan mode"
            className="inline-flex rounded-full border border-[#707973]/50 overflow-hidden bg-white"
          >
            {(
              [
                { id: 'vegetarian', label: 'Vegetarian' },
                { id: 'vegan', label: 'Vegan' },
              ] as const
            ).map((opt, idx) => {
              const active = dietaryPreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeDietaryPreference(opt.id)}
                  className={`min-h-[38px] px-3.5 py-1 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    idx > 0 ? 'border-l border-[#707973]/40' : ''
                  } ${
                    active
                      ? 'bg-[#BCEFD8] text-[#002116]'
                      : 'text-[#404943] hover:bg-[#EFF4F0]'
                  }`}
                >
                  {active && <Check className="w-3 h-3 shrink-0" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Camera Viewfinder */}
      <div className="relative overflow-hidden rounded-2xl bg-[#111412] border border-[#2C322E] aspect-[16/10] sm:aspect-[16/11] flex items-center justify-center">
        {cameraActive ? (
          <>
            <video
              ref={videoRef}
              className="w-full h-full object-cover"
              playsInline
              muted
              autoPlay
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="w-full max-w-[280px] h-36 relative">
                <span className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-[#7CEBB8] rounded-tl-md" />
                <span className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-[#7CEBB8] rounded-tr-md" />
                <span className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-[#7CEBB8] rounded-bl-md" />
                <span className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-[#7CEBB8] rounded-br-md" />
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-[#7CEBB8]/85 shadow-[0_0_8px_rgba(124,235,184,0.85)]" />
              </div>
            </div>
            <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={stopCamera}
                className="min-h-[44px] px-4 py-2 rounded-full bg-[#191C1A]/90 text-white text-sm font-medium border border-white/15 hover:bg-[#2A2F2C] transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <CameraOff className="w-4 h-4" />
                Stop Camera
              </button>
              {devices.length > 1 && (
                <button
                  type="button"
                  onClick={handleCycleCamera}
                  className="min-h-[44px] px-4 py-2 rounded-full bg-[#191C1A]/90 text-white text-sm font-medium border border-white/15 hover:bg-[#2A2F2C] transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                  Switch
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="px-6 py-8 text-center flex flex-col items-center justify-center max-w-sm">
            <div className="w-12 h-12 rounded-2xl bg-[#1F2521] border border-[#2F3732] flex items-center justify-center text-[#BCEFD8] mb-3">
              <Camera className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium text-[#F7FAF7] mb-1">
              Camera scanner ready
            </p>
            <p className="text-xs text-[#A3ADA6] mb-4 leading-relaxed">
              Start your camera to scan barcodes in-store, or upload a photo of the packaging barcode.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => startCamera()}
                className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 active:scale-[0.98] transition-all flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Camera className="w-4 h-4" />
                Start Camera
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-4 py-2.5 rounded-full bg-[#242B26] text-[#EFF4F0] text-sm font-medium border border-[#3B443E] hover:bg-[#2E3631] active:scale-[0.98] transition-all flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <ImageUp className="w-4 h-4" />
                Upload Photo
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoUpload}
              className="hidden"
              aria-label="Upload or capture a barcode photo"
            />
          </div>
        )}
      </div>

      {(cameraError || photoStatus) && (
        <div
          role="status"
          className="mt-3 rounded-2xl bg-[#FFDF9E] px-4 py-3 text-xs text-[#3B2800] leading-relaxed"
        >
          {cameraError || photoStatus}
        </div>
      )}

      {/* M3 Outlined Text Field for Manual Barcode */}
      <form onSubmit={handleManualSubmit} className="mt-4">
        <label
          htmlFor="manual-barcode-input"
          className="block text-xs font-medium text-[#404943] mb-1.5"
        >
          Enter Barcode Number (EAN-13 / EAN-8)
        </label>
        <div className="flex items-stretch gap-2">
          <input
            id="manual-barcode-input"
            type="text"
            inputMode="numeric"
            pattern="[0-9\s]*"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={lastScannedBarcode || 'e.g. 5410126116953'}
            className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-[#707973]/60 bg-white text-[#191C1A] font-mono tabular-nums text-sm placeholder:text-[#707973] focus:outline-none focus:ring-2 focus:ring-[#0D6E52] focus:border-[#0D6E52]"
          />
          <button
            type="submit"
            disabled={isLoading}
            className="min-h-[44px] px-5 py-2 rounded-full bg-[#191C1A] text-white text-sm font-medium hover:brightness-125 disabled:opacity-50 transition-all flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Search className="w-4 h-4" />
            {isLoading ? 'Checking...' : 'Check'}
          </button>
        </div>
      </form>

      {/* Verified UK Samples */}
      <div className="mt-5 pt-4 border-t border-[#E8EEE9]">
        <p className="text-xs font-medium text-[#404943] mb-2.5">
          Try verified UK supermarket barcodes:
        </p>
        <div className="flex flex-wrap gap-2">
          {VERIFIED_UK_SAMPLES.map((sample) => (
            <button
              key={sample.barcode}
              type="button"
              onClick={() => {
                setManualCode(sample.barcode);
                onBarcodeSubmit(sample.barcode);
              }}
              disabled={isLoading}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#EFF4F0] hover:bg-[#D3E8DD] text-left transition-colors disabled:opacity-50"
            >
              <span className="block text-xs font-medium text-[#191C1A] whitespace-nowrap">
                {sample.label}
              </span>
              <span className="block text-[11px] text-[#404943] whitespace-nowrap">
                {sample.hint}
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
