import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

type WakeLockRequestApi = {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
};

function getWakeLockApi(): WakeLockRequestApi | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as unknown as { wakeLock?: unknown }).wakeLock;
  if (
    candidate &&
    typeof candidate === 'object' &&
    'request' in candidate &&
    typeof (candidate as WakeLockRequestApi).request === 'function'
  ) {
    return candidate as WakeLockRequestApi;
  }
  return null;
}

export interface UseWakeLockResult {
  isSupported: boolean;
  enabled: boolean;
  isLocked: boolean;
  errorNotice: string | null;
  toggle: () => void;
  setEnabled: (next: boolean) => void;
  clearNotice: () => void;
}

export function useWakeLock(isActiveContext: boolean): UseWakeLockResult {
  const isSupported = Boolean(getWakeLockApi());
  const [enabled, setEnabledState] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const activeContextRef = useRef(isActiveContext);
  activeContextRef.current = isActiveContext;
  const releaseListenerRef = useRef<(() => void) | null>(null);

  const releaseCurrentSentinel = useCallback(async () => {
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    if (sentinel && releaseListenerRef.current && sentinel.removeEventListener) {
      sentinel.removeEventListener('release', releaseListenerRef.current);
    }
    releaseListenerRef.current = null;
    setIsLocked(false);

    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // Ignore errors when releasing an already-released sentinel
      }
    }
  }, []);

  const requestLock = useCallback(async () => {
    const api = getWakeLockApi();
    if (!api) {
      setEnabledState(false);
      setIsLocked(false);
      setErrorNotice(
        'Keep Screen On is not supported by this browser. Use your device display settings if your screen dims.'
      );
      return;
    }

    if (sentinelRef.current && !sentinelRef.current.released) {
      setIsLocked(true);
      return;
    }

    try {
      const sentinel = await api.request('screen');
      if (!activeContextRef.current || !enabledRef.current) {
        if (!sentinel.released) {
          await sentinel.release().catch(() => {});
        }
        return;
      }

      const handleSentinelRelease = () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
        }
        setIsLocked(false);
      };

      releaseListenerRef.current = handleSentinelRelease;
      sentinel.addEventListener?.('release', handleSentinelRelease);
      sentinelRef.current = sentinel;
      setIsLocked(true);
      setErrorNotice(null);
    } catch {
      sentinelRef.current = null;
      setIsLocked(false);
      setEnabledState(false);
      setErrorNotice(
        'Keep Screen On was blocked by browser or battery-saver settings in this view.'
      );
    }
  }, []);

  // Reset to Off by default whenever the reader closes
  useEffect(() => {
    if (!isActiveContext) {
      setEnabledState(false);
      setErrorNotice(null);
      void releaseCurrentSentinel();
    }
  }, [isActiveContext, releaseCurrentSentinel]);

  // Manage acquisition & visibilitychange re-acquisition while active & enabled
  useEffect(() => {
    if (!isActiveContext || !enabled) {
      void releaseCurrentSentinel();
      return;
    }

    let cancelled = false;
    const acquireIfVisible = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void requestLock();
    };

    acquireIfVisible();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && enabledRef.current && activeContextRef.current) {
        void requestLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void releaseCurrentSentinel();
    };
  }, [isActiveContext, enabled, requestLock, releaseCurrentSentinel]);

  const setEnabled = useCallback((next: boolean) => {
    if (!next) {
      setErrorNotice(null);
      setEnabledState(false);
      return;
    }
    if (!getWakeLockApi()) {
      setEnabledState(false);
      setErrorNotice(
        'Keep Screen On is not supported by this browser. Use your device display settings if your screen dims.'
      );
      return;
    }
    setErrorNotice(null);
    setEnabledState(true);
  }, []);

  const toggle = useCallback(() => {
    setEnabled(!enabledRef.current);
  }, [setEnabled]);

  const clearNotice = useCallback(() => {
    setErrorNotice(null);
  }, []);

  return {
    isSupported,
    enabled,
    isLocked,
    errorNotice,
    toggle,
    setEnabled,
    clearNotice,
  };
}
