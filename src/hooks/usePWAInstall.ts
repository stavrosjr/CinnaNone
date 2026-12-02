import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PWAInstallPlatform =
  | 'ios_safari'
  | 'ios_other'
  | 'mac_safari'
  | 'amazon_silk'
  | 'android_desktop';

function detectInstallPlatform(): {
  platform: PWAInstallPlatform;
  isIOS: boolean;
  isEmbeddedFrame: boolean;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { platform: 'android_desktop', isIOS: false, isEmbeddedFrame: false };
  }

  let isEmbeddedFrame = false;
  try {
    isEmbeddedFrame = window.self !== window.top;
  } catch {
    isEmbeddedFrame = true;
  }

  const ua = navigator.userAgent || '';
  const isAmazonSilk = /\bsilk\b/i.test(ua);
  if (isAmazonSilk) {
    return { platform: 'amazon_silk', isIOS: false, isEmbeddedFrame };
  }

  const isIPhoneOrIPod = /iphone|ipod/i.test(ua);
  const isExplicitIPad = /ipad/i.test(ua);
  const isTouchMac =
    /macintosh/i.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  const isIOSDevice = isIPhoneOrIPod || isExplicitIPad || isTouchMac;

  if (isIOSDevice) {
    const isThirdPartyIOSBrowser = /crios|fxios|edgios|opios|duckduckgo|gsa\b/i.test(ua);
    return {
      platform: isThirdPartyIOSBrowser ? 'ios_other' : 'ios_safari',
      isIOS: true,
      isEmbeddedFrame,
    };
  }

  const isMacDesktopSafari =
    /macintosh/i.test(ua) &&
    /safari/i.test(ua) &&
    !/chrome|crios|chromium|edg|opr|firefox|fxios/i.test(ua);

  if (isMacDesktopSafari) {
    return { platform: 'mac_safari', isIOS: false, isEmbeddedFrame };
  }

  return { platform: 'android_desktop', isIOS: false, isEmbeddedFrame };
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [platform, setPlatform] = useState<PWAInstallPlatform>('android_desktop');
  const [isEmbeddedFrame, setIsEmbeddedFrame] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const checkStandalone = () => {
      const standalone =
        mediaQuery.matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
    };
    checkStandalone();

    const detected = detectInstallPlatform();
    setIsIOS(detected.isIOS);
    setPlatform(detected.platform);
    setIsEmbeddedFrame(detected.isEmbeddedFrame);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery.addEventListener?.('change', checkStandalone);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery.removeEventListener?.('change', checkStandalone);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    platform,
    isEmbeddedFrame,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
