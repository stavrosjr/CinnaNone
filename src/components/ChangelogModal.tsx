import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { APP_VERSION } from '../lib/appVersion';
import { APP_CHANGELOG } from '../lib/changelog';

interface ChangelogModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ChangelogModal: React.FC<ChangelogModalProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="changelog-modal-title"
      className="fixed inset-0 z-50 bg-[#1E2421]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-[#E4DFD5] shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="changelog-modal-title"
              className="text-base font-extrabold text-[#1E2421] font-display leading-tight"
            >
              Release History
            </h2>
            <p className="text-[11px] font-medium text-[#646E68] mt-0.5 tabular-nums">
              Running v{APP_VERSION} <span aria-hidden="true">·</span> v1.0.0 onward
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close release history"
            className="min-w-[44px] min-h-[44px] rounded-full bg-white border border-[#E4DDD0] hover:bg-[#EFEAE1] flex items-center justify-center text-[#1E2421] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto divide-y divide-[#F1ECE3] flex-1">
          {APP_CHANGELOG.map((entry, idx) => {
            const isCurrent = entry.version === APP_VERSION;
            return (
              <section
                key={entry.version}
                className={idx === 0 ? 'pb-4' : idx === APP_CHANGELOG.length - 1 ? 'pt-4' : 'py-4'}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                    <span
                      className={`text-sm font-extrabold tabular-nums ${
                        isCurrent ? 'text-[#146C43]' : 'text-[#1E2421]'
                      }`}
                    >
                      v{entry.version}
                    </span>
                    <span aria-hidden="true" className="text-xs text-[#A39B8F]">
                      ·
                    </span>
                    <h3 className="text-xs sm:text-[13px] font-bold text-[#1E2421]">
                      {entry.title}
                    </h3>
                  </div>

                  {isCurrent && (
                    <span className="text-[11px] font-extrabold text-[#146C43] shrink-0">
                      Current
                    </span>
                  )}
                </div>

                <ul className="mt-2 space-y-1.5">
                  {entry.changes.map((line) => (
                    <li
                      key={line}
                      className="flex items-start gap-2 text-xs text-[#4B544F] leading-relaxed"
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                          isCurrent ? 'bg-[#146C43]' : 'bg-[#B9B1A4]'
                        }`}
                      />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
