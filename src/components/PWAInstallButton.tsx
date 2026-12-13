import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { useBackHandler } from '../lib/useBackNavigation';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, platform, isEmbeddedFrame, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useBackHandler(showGuide, () => setShowGuide(false), 30);

  useEffect(() => {
    if (!showGuide) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGuide(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGuide]);

  useEffect(() => {
    if (!copiedUrl) return;
    const id = window.setTimeout(() => setCopiedUrl(false), 2200);
    return () => window.clearTimeout(id);
  }, [copiedUrl]);

  const handleCopyAppUrl = async () => {
    const appUrl =
      typeof window !== 'undefined' ? `${window.location.origin}/` : '';
    if (!appUrl) return;

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(appUrl);
        setCopiedUrl(true);
        return;
      }
    } catch {
      // Fallback below
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = appUrl;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedUrl(true);
    } catch {
      // Ignore clipboard failures
    }
  };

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

  const renderPlatformSteps = () => {
    if (platform === 'ios_safari') {
      return (
        <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
          <p className="font-bold text-[#1E2421]">iPhone &amp; iPad (Safari)</p>
          <p className="inline-flex items-center gap-1 flex-wrap">
            1. Tap the <strong>Share</strong> button <Share className="w-3.5 h-3.5 inline text-[#146C43]" /> in Safari&apos;s toolbar.
          </p>
          <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
          <p>3. Tap <strong>Add</strong> to place CinnaNone on your Home Screen.</p>
        </div>
      );
    }

    if (platform === 'ios_other') {
      return (
        <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
          <p className="font-bold text-[#1E2421]">iPhone &amp; iPad</p>
          <p>1. Tap <strong>Copy App URL</strong> below and open it in <strong>Safari</strong> (or tap <strong>Share</strong> in this browser).</p>
          <p>2. Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</p>
        </div>
      );
    }

    if (platform === 'mac_safari') {
      return (
        <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
          <p className="font-bold text-[#1E2421]">Mac (Safari)</p>
          <p className="inline-flex items-center gap-1 flex-wrap">
            1. Click <strong>Share</strong> <Share className="w-3.5 h-3.5 inline text-[#146C43]" /> in Safari&apos;s toolbar (or open <strong>File → Add to Dock</strong>).
          </p>
          <p>2. Click <strong>Add</strong> to run CinnaNone from your Dock as a standalone app.</p>
        </div>
      );
    }

    if (platform === 'amazon_silk') {
      return (
        <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
          <p className="font-bold text-[#1E2421]">Amazon Fire Tablet (Silk Browser)</p>
          <p>1. Open CinnaNone directly in <strong>Amazon Silk</strong> (use <strong>Copy App URL</strong> below if needed).</p>
          <p>2. Tap Silk&apos;s menu (<strong>≡</strong> or <strong>⋮</strong>) or the <strong>Bookmark / Star</strong> icon in the address bar.</p>
          <p>3. Choose <strong>Add to Home screen</strong> (if offered on your Fire OS version) or <strong>Add Bookmark / Favorites</strong> for one-tap access from Silk&apos;s start page.</p>
        </div>
      );
    }

    return (
      <div className="rounded-2xl bg-white border border-[#EAE4D9] p-4 text-xs text-[#646E68] space-y-1.5 leading-relaxed">
        <p className="font-bold text-[#1E2421]">Android &amp; Desktop</p>
        <p>1. Open CinnaNone directly in <strong>Chrome</strong> or <strong>Edge</strong>.</p>
        <p>2. Open the browser menu (<strong>⋮</strong>) and tap <strong>Install CinnaNone</strong> (or use the install icon in the address bar).</p>
      </div>
    );
  };

  const installGuideModal =
    showGuide && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1E2421]/55 backdrop-blur-xs p-3 sm:p-4"
            onClick={() => setShowGuide(false)}
          >
            <div
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-[#FAF7F2] p-5 border border-[#E4DFD5] shadow-xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src="/pwa-192x192.png"
                    alt="CinnaNone app icon"
                    width={48}
                    height={48}
                    className="w-12 h-12 rounded-2xl border border-[#EAE4D9] shrink-0 object-cover"
                  />
                  <div className="min-w-0">
                    <h3 id="install-guide-title" className="text-base font-extrabold text-[#1E2421]">
                      Install CinnaNone
                    </h3>
                    <p className="text-xs text-[#646E68] mt-0.5">
                      Add CinnaNone to your home screen or Dock.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install instructions"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white border border-[#EAE4D9] text-[#646E68] hover:text-[#1E2421] shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isEmbeddedFrame && (
                <div className="rounded-2xl bg-[#FFF7ED] border border-[#C85A28]/25 px-3.5 py-2.5 text-xs text-[#9E3E14] leading-relaxed">
                  You&apos;re viewing inside a preview frame. Tap <strong>Copy App URL</strong> below and open it directly in your browser before installing.
                </div>
              )}

              {renderPlatformSteps()}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyAppUrl()}
                  className="flex-1 min-h-[44px] px-3 py-2.5 rounded-xl bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#146C43] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>Copied App URL</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                      <span>Copy App URL</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="flex-1 min-h-[44px] px-3 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold transition-colors whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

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

      {installGuideModal}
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
