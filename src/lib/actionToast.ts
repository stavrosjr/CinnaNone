export type ActionToastTone = 'neutral' | 'success' | 'warning' | 'error';

export interface ActionToastOptions {
  message: string;
  tone?: ActionToastTone;
  durationMs?: number;
  undoLabel?: string;
  onUndo?: () => void;
}

export interface ActionToastItem {
  id: string;
  message: string;
  tone: ActionToastTone;
  durationMs: number;
  undoLabel?: string;
  onUndo?: () => void;
}

type ToastListener = (toast: ActionToastItem | null) => void;

const listeners = new Set<ToastListener>();
let currentToast: ActionToastItem | null = null;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

function notify(): void {
  for (const listener of listeners) {
    listener(currentToast);
  }
}

export function dismissActionToast(id?: string): void {
  if (id && currentToast && currentToast.id !== id) return;
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  currentToast = null;
  notify();
}

export function showActionToast(options: ActionToastOptions): string {
  const message = options.message.trim();
  if (!message) return '';
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const durationMs =
    typeof options.durationMs === 'number' && options.durationMs > 0
      ? options.durationMs
      : options.onUndo
        ? 4500
        : 2800;

  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }

  currentToast = {
    id,
    message,
    tone: options.tone ?? 'neutral',
    durationMs,
    undoLabel: options.undoLabel,
    onUndo: options.onUndo,
  };
  notify();

  dismissTimer = setTimeout(() => {
    dismissActionToast(id);
  }, durationMs);

  return id;
}

export function subscribeActionToast(listener: ToastListener): () => void {
  listeners.add(listener);
  listener(currentToast);
  return () => {
    listeners.delete(listener);
  };
}
