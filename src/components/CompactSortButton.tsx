import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check } from 'lucide-react';
import { useBackHandler } from '../lib/useBackNavigation';

export interface CompactSortOption<T extends string> {
  value: T;
  label: string;
  shortLabel: string;
}

interface CompactSortButtonProps<T extends string> {
  value: T;
  defaultValue: T;
  options: ReadonlyArray<CompactSortOption<T>>;
  onChange: (next: T) => void;
  ariaLabel: string;
  minHeightClass?: string;
  compactOnMobile?: boolean;
}

export function CompactSortButton<T extends string>({
  value,
  defaultValue,
  options,
  onChange,
  ariaLabel,
  minHeightClass = 'min-h-[38px]',
  compactOnMobile = false,
}: CompactSortButtonProps<T>) {
  const [open, setOpen] = useState(false);
  const [menuAlign, setMenuAlign] = useState<'left' | 'right'>('right');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useBackHandler(open, () => setOpen(false), 45);

  const computeMenuAlign = useCallback((): 'left' | 'right' => {
    if (!containerRef.current || typeof window === 'undefined') return 'right';
    const rect = containerRef.current.getBoundingClientRect();
    const menuWidth = Math.min(208, Math.max(160, window.innerWidth - 24));
    const roomToRight = window.innerWidth - rect.left - 12;
    const roomToLeft = rect.right - 12;
    if (roomToLeft < menuWidth && roomToRight >= roomToLeft) {
      return 'left';
    }
    return 'right';
  }, []);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const handleResize = () => {
      setMenuAlign(computeMenuAlign());
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [open, computeMenuAlign]);

  const isActive = value !== defaultValue;
  const activeOption = options.find((opt) => opt.value === value) || options[0];

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              setMenuAlign(computeMenuAlign());
            }
            return next;
          });
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={isActive ? `${ariaLabel}: ${activeOption.label}` : ariaLabel}
        className={`${minHeightClass} ${
          compactOnMobile ? 'min-w-[38px] px-2 sm:px-2.5 justify-center' : 'px-2.5'
        } rounded-xl border text-xs font-bold inline-flex items-center gap-1 shrink-0 transition-colors whitespace-nowrap ${
          open || isActive
            ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
            : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
        }`}
      >
        <ArrowUpDown className="w-3.5 h-3.5 shrink-0" />
        <span className={compactOnMobile ? 'hidden sm:inline' : undefined}>Sort</span>
        {isActive && (
          <span className="hidden sm:inline font-semibold">· {activeOption.shortLabel}</span>
        )}
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute top-full mt-1.5 z-30 w-52 max-w-[calc(100vw-24px)] bg-white rounded-2xl border border-[#EAE4D9] shadow-[0_10px_30px_rgba(30,36,33,0.12)] py-1.5 ${
            menuAlign === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full min-h-[44px] px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                  selected
                    ? 'bg-[#E7F2EC]/70 text-[#146C43] font-bold'
                    : 'text-[#1E2421] font-semibold hover:bg-[#FAF7F2]'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {selected && <Check className="w-3.5 h-3.5 text-[#146C43] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
