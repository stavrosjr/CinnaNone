import React, { useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#D3E8DD] text-[#0E2018] text-xs font-medium hover:brightness-95 transition-all inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#EFF4F0] text-[#191C1A] text-xs font-medium hover:bg-[#D3E8DD] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
      >
        <Smartphone className="w-3.5 h-3.5 text-[#0D6E52]" />
        {isIOS ? 'Install on iPhone' : 'Install App'}
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-[28px] bg-white p-6 border border-[#DDE4DE] shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="CinnaNone app icon"
                  width={52}
                  height={52}
                  className="w-13 h-13 rounded-2xl border border-[#DDE4DE] shrink-0 object-cover"
                />
                <div>
                  <h3 id="install-guide-title" className="text-lg font-bold text-[#191C1A]">
                    Install CinnaNone on Your Device
                  </h3>
                  <p className="text-xs text-[#404943] mt-0.5">
                    Add CinnaNone to your home screen for one-tap supermarket scanning.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#404943] hover:bg-[#EFF4F0]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="rounded-2xl bg-[#EFF4F0] p-4 text-sm text-[#191C1A] space-y-2 leading-relaxed">
                <p className="font-semibold">iPhone / iPad (Safari)</p>
                <p className="text-xs text-[#404943]">
                  1. Open the Shared App URL in <strong>Safari</strong> (outside any embedded preview frame).
                </p>
                <p className="text-xs text-[#404943] inline-flex items-center gap-1 flex-wrap">
                  2. Tap the <strong>Share</strong> <Share className="w-3.5 h-3.5 inline" /> button in Safari&apos;s toolbar.
                </p>
                <p className="text-xs text-[#404943]">
                  3. Scroll down and tap <strong>Add to Home Screen</strong>.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#EFF4F0] p-4 text-sm text-[#191C1A] space-y-2 leading-relaxed">
                <p className="font-semibold">Android &amp; Desktop (Chrome / Edge)</p>
                <p className="text-xs text-[#404943]">
                  1. Open CinnaNone in its own browser tab (using the Shared App URL).
                </p>
                <p className="text-xs text-[#404943]">
                  2. Tap the browser menu (<strong>⋮</strong>) or the install icon in the address bar and choose <strong>Install CinnaNone</strong> / <strong>Add to Home screen</strong>.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[44px] rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 transition-all"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-full bg-[#FFDF9E] border border-[#8C5000]/30 px-4 py-2 text-xs font-medium text-[#3B2800] shadow-md"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Showing cached scans</span>
    </div>
  );
};
