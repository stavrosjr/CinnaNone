import { useEffect, useRef } from 'react';

interface OverlayBackEntry {
  id: number;
  priority: number;
  seq: number;
  onBack: () => void;
}

const GUARD_STATE_KEY = '__cinnanoneNavGuard';
const GUARD_SESSION_TOKEN = `cn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

let nextEntryId = 1;
let nextSeq = 1;
let overlays: OverlayBackEntry[] = [];
let tabBackDepth = 0;
let tabBackHandler: (() => void) | null = null;
let guardArmed = false;
let suppressNextPop = 0;
let listenerAttached = false;
let disarmTimerId: number | null = null;

function getHighestPriorityOverlay(): OverlayBackEntry | null {
  if (overlays.length === 0) return null;
  let best = overlays[0];
  for (let i = 1; i < overlays.length; i += 1) {
    const candidate = overlays[i];
    if (
      candidate.priority > best.priority ||
      (candidate.priority === best.priority && candidate.seq > best.seq)
    ) {
      best = candidate;
    }
  }
  return best;
}

function getNeededGuardDepth(): number {
  return overlays.length + Math.max(0, tabBackDepth);
}

function armGuardIfNeeded(): void {
  if (typeof window === 'undefined' || !window.history) return;
  if (disarmTimerId !== null) {
    window.clearTimeout(disarmTimerId);
    disarmTimerId = null;
  }
  if (getNeededGuardDepth() <= 0 || guardArmed) return;

  try {
    const currentState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    if (currentState[GUARD_STATE_KEY] !== GUARD_SESSION_TOKEN) {
      window.history.pushState(
        { ...currentState, [GUARD_STATE_KEY]: GUARD_SESSION_TOKEN },
        '',
        `${window.location.pathname}${window.location.search}${window.location.hash}`
      );
    }
    guardArmed = true;
  } catch {
    // Ignore history sandbox errors
  }
}

function scheduleDisarmCheck(): void {
  if (typeof window === 'undefined' || !window.history) return;
  if (disarmTimerId !== null) {
    window.clearTimeout(disarmTimerId);
  }
  disarmTimerId = window.setTimeout(() => {
    disarmTimerId = null;
    if (getNeededGuardDepth() > 0) {
      armGuardIfNeeded();
      return;
    }
    if (!guardArmed) return;
    try {
      const currentState =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as Record<string, unknown>)
          : {};
      if (currentState[GUARD_STATE_KEY] === GUARD_SESSION_TOKEN) {
        guardArmed = false;
        suppressNextPop += 1;
        window.history.back();
      } else {
        guardArmed = false;
      }
    } catch {
      guardArmed = false;
    }
  }, 0);
}

function handlePopState(): void {
  guardArmed = false;

  if (suppressNextPop > 0) {
    suppressNextPop -= 1;
    if (getNeededGuardDepth() > 0) {
      armGuardIfNeeded();
    }
    return;
  }

  const topOverlay = getHighestPriorityOverlay();
  if (topOverlay) {
    overlays = overlays.filter((entry) => entry.id !== topOverlay.id);
    try {
      topOverlay.onBack();
    } finally {
      window.setTimeout(() => {
        if (getNeededGuardDepth() > 0) {
          armGuardIfNeeded();
        }
      }, 0);
    }
    return;
  }

  if (tabBackDepth > 0 && tabBackHandler) {
    try {
      tabBackHandler();
    } finally {
      window.setTimeout(() => {
        if (getNeededGuardDepth() > 0) {
          armGuardIfNeeded();
        }
      }, 0);
    }
  }
}

function ensurePopStateListener(): void {
  if (listenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handlePopState);
  listenerAttached = true;
}

/**
 * Registers the root tab-history back step callback and depth (`tabHistory.length - 1`).
 */
export function useTabBackNavigation(backDepth: number, onStepBackTab: () => void): void {
  const onBackRef = useRef(onStepBackTab);
  onBackRef.current = onStepBackTab;

  useEffect(() => {
    ensurePopStateListener();
    tabBackHandler = () => onBackRef.current();
    return () => {
      tabBackHandler = null;
      tabBackDepth = 0;
    };
  }, []);

  useEffect(() => {
    ensurePopStateListener();
    tabBackDepth = Math.max(0, backDepth);
    if (getNeededGuardDepth() > 0) {
      armGuardIfNeeded();
    } else {
      scheduleDisarmCheck();
    }
  }, [backDepth]);
}

/**
 * Registers an open overlay/modal/drawer/popover so the phone Back button closes it
 * before stepping back through tabs or exiting the app.
 * Higher priority closes before lower priority (e.g. inner popup 35/40 > reader 20 > menu 10).
 */
export function useBackHandler(
  enabled: boolean,
  onBack: () => void,
  priority = 30
): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!enabled) return;
    ensurePopStateListener();

    const id = nextEntryId++;
    overlays.push({
      id,
      priority,
      seq: nextSeq++,
      onBack: () => onBackRef.current(),
    });
    armGuardIfNeeded();

    return () => {
      const existed = overlays.some((entry) => entry.id === id);
      if (existed) {
        overlays = overlays.filter((entry) => entry.id !== id);
      }
      if (getNeededGuardDepth() > 0) {
        armGuardIfNeeded();
      } else {
        scheduleDisarmCheck();
      }
    };
  }, [enabled, priority]);
}
