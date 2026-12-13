import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  dismissActionToast,
  subscribeActionToast,
  type ActionToastItem,
} from '../lib/actionToast';

export const ActionToastHost: React.FC = () => {
  const [toast, setToast] = useState<ActionToastItem | null>(null);

  useEffect(() => {
    return subscribeActionToast(setToast);
  }, []);

  if (!toast) return null;

  const toneClasses =
    toast.tone === 'success'
      ? 'bg-[#146C43] text-white border-[#146C43]'
      : toast.tone === 'error'
        ? 'bg-[#9E3E14] text-white border-[#9E3E14]'
        : toast.tone === 'warning'
          ? 'bg-[#8A4B08] text-white border-[#8A4B08]'
          : 'bg-[#1E2421] text-white border-[#2E3632]';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6 z-[70] w-[calc(100%-2rem)] max-w-md pointer-events-none flex justify-center"
    >
      <div
        className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl border shadow-lg text-xs font-semibold ${toneClasses}`}
      >
        <span className="min-w-0 flex-1 leading-snug">{toast.message}</span>
        {toast.onUndo && (
          <button
            type="button"
            onClick={() => {
              const handler = toast.onUndo;
              dismissActionToast(toast.id);
              handler?.();
            }}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-extrabold transition-colors"
          >
            {toast.undoLabel || 'Undo'}
          </button>
        )}
        <button
          type="button"
          onClick={() => dismissActionToast(toast.id)}
          aria-label="Dismiss notification"
          className="shrink-0 w-6 h-6 rounded-lg hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
