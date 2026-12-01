import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';
import {
  FAMILY_MEMBER_COLOR_OPTIONS,
  getFamilyMemberColorStyle,
  isCustomHexFamilyColor,
} from '../lib/storage';
import type { FamilyMemberColorKey } from '../types/allergen';

interface FamilyColorPickerProps {
  value: FamilyMemberColorKey;
  onChange: (nextColor: FamilyMemberColorKey) => void;
  label?: string;
  excludeKeys?: string[];
  align?: 'left' | 'right';
}

export const FamilyColorPicker: React.FC<FamilyColorPickerProps> = ({
  value,
  onChange,
  label,
  excludeKeys,
  align = 'left',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonId = useId();
  const activeStyle = getFamilyMemberColorStyle(value);
  const isCustom = isCustomHexFamilyColor(value);

  const visiblePresets = excludeKeys?.length
    ? FAMILY_MEMBER_COLOR_OPTIONS.filter((opt) => !excludeKeys.includes(opt.key))
    : FAMILY_MEMBER_COLOR_OPTIONS;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-2">
      {label && (
        <label
          htmlFor={buttonId}
          className="text-[11px] font-bold text-[#646E68] whitespace-nowrap"
        >
          {label}
        </label>
      )}
      <button
        id={buttonId}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-2 whitespace-nowrap transition-colors"
      >
        <span
          className="w-4 h-4 rounded-full border border-black/15 shrink-0"
          style={{ backgroundColor: activeStyle.swatchHex }}
        />
        <span>{isCustom ? activeStyle.swatchHex : activeStyle.label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#646E68] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose colour palette"
          className={`absolute top-full mt-1.5 z-50 w-64 rounded-2xl bg-white border border-[#E4DDD0] shadow-xl p-3 space-y-2.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#646E68]">
              Pick Highlight Colour
            </span>
            <span
              className="text-[11px] font-extrabold"
              style={{ color: activeStyle.textHex }}
            >
              {isCustom ? activeStyle.swatchHex : activeStyle.label}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {visiblePresets.map((opt) => {
              const selected =
                value === opt.key || activeStyle.swatchHex.toUpperCase() === opt.swatchHex.toUpperCase();
              return (
                <button
                  key={opt.key}
                  type="button"
                  title={opt.label}
                  aria-label={`Select ${opt.label} colour`}
                  aria-pressed={selected}
                  onClick={() => {
                    onChange(opt.key);
                    setOpen(false);
                  }}
                  className={`min-h-[40px] rounded-xl flex items-center justify-center transition-transform active:scale-95 border ${
                    selected ? 'border-[#1E2421] ring-2 ring-[#1E2421]/20' : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: opt.swatchHex, color: opt.badgeTextHex }}
                >
                  {selected && <Check className="w-4 h-4 stroke-[3]" />}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[#F1ECE3] flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#646E68] inline-flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-[#146C43]" />
              Custom colour
            </span>
            <label className="min-h-[36px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#1E2421] inline-flex items-center gap-2 cursor-pointer">
              <input
                type="color"
                aria-label="Pick custom colour"
                value={activeStyle.swatchHex}
                onChange={(e) => {
                  const hex = e.target.value.toUpperCase();
                  if (/^#[0-9A-F]{6}$/.test(hex)) {
                    onChange(hex);
                  }
                }}
                className="w-5 h-5 p-0 border-0 bg-transparent cursor-pointer rounded"
              />
              <span className="tabular-nums font-mono text-[10px]">
                {activeStyle.swatchHex}
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
