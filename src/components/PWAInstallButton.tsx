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
        className="px-2.5 py-1.5 rounded-full bg-[#E7F2EC] border border-[#146C43]/25 text-[#146C43] text-[11px] font-bold hover:brightness-95 transition-all inline-flex items-center gap-1 whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="px-2.5 py-1.5 rounded-full bg-white border border-[#E4DDD0] text-[#1E2421] text-[11px] font-bold hover:bg-[#EFEAE1] transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
      >
        <Smartphone className="w-3.5 h-3.5 text-[#146C43]" />
        Install
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/55 backdrop-blur-xs p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#FAF7F2] p-5 border border-[#E4DFD5] shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="CinnaNone app icon"
                  width={48}
                  height={48}
                  className="w-12 h-12 rounded-2xl border border-[#EAE4D9] shrink-0 object-cover"
                />
                <div>
                  <h3 id="install-guide-title" className="text-base font-extrabold text-[#1E2421]">
                    Install CinnaNone
                  </h3>
                  <p className="text-xs text-[#646E68] mt-0.5">
                    Add CinnaNone to your home screen.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="w-8 h-8 flex items-center justify-center rounded-full bg-white border border-[#EAE4D9] text-[#646E68] hover:text-[#1E2421]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
                <p className="font-bold text-[#1E2421]">iPhone / iPad (Safari)</p>
                <p>1. Open CinnaNone in <strong>Safari</strong>.</p>
                <p className="inline-flex items-center gap-1 flex-wrap">
                  2. Tap <strong>Share</strong> <Share className="w-3.5 h-3.5 inline" />.
                </p>
                <p>3. Tap <strong>Add to Home Screen</strong>.</p>
              </div>
            ) : (
              <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
                <p className="font-bold text-[#1E2421]">Android &amp; Desktop</p>
                <p>1. Open CinnaNone in Chrome or Edge.</p>
                <p>2. Open the browser menu (<strong>⋮</strong>) and tap <strong>Install CinnaNone</strong>.</p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold transition-colors"
            >
              Done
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
      className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-amber-500 px-4 py-2 text-xs font-bold text-[#1E2421] shadow-md whitespace-nowrap"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline — showing scan history</span>
    </div>
  );
};
