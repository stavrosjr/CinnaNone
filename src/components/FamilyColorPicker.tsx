import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';
import {
  FAMILY_MEMBER_COLOR_OPTIONS,
  getFamilyMemberColorStyle,
  isCustomHexFamilyColor,
  normalizeHexColorInput,
} from '../lib/storage';
import type { FamilyMemberColorKey } from '../types/allergen';

interface FamilyColorPickerProps {
  value: FamilyMemberColorKey;
  onChange: (nextColor: FamilyMemberColorKey) => void;
  label?: string;
  excludeKeys?: string[];
  align?: 'left' | 'right';
  compact?: boolean;
  disabled?: boolean;
}

export const FamilyColorPicker: React.FC<FamilyColorPickerProps> = ({
  value,
  onChange,
  label,
  excludeKeys,
  align = 'left',
  compact = false,
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonId = useId();
  const hexInputId = useId();
  const activeStyle = getFamilyMemberColorStyle(value);
  const isCustom = isCustomHexFamilyColor(value);
  const [hexDraft, setHexDraft] = useState(activeStyle.swatchHex);

  useEffect(() => {
    setHexDraft(activeStyle.swatchHex);
  }, [activeStyle.swatchHex]);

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

  const commitHexDraft = (raw: string) => {
    const normalized = normalizeHexColorInput(raw);
    if (normalized) {
      setHexDraft(normalized);
      if (normalized !== activeStyle.swatchHex.toUpperCase()) {
        onChange(normalized);
      }
    } else {
      setHexDraft(activeStyle.swatchHex);
    }
  };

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
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`${
          compact ? 'min-h-[34px] px-2.5 py-1' : 'min-h-[40px] px-3 py-1.5'
        } rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-55 border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-2 whitespace-nowrap transition-colors`}
      >
        <span
          className="w-4 h-4 rounded-full border border-black/15 shrink-0"
          style={{ backgroundColor: activeStyle.swatchHex }}
        />
        <span className={isCustom ? 'font-mono text-[11px] tabular-nums' : ''}>
          {isCustom ? activeStyle.swatchHex : activeStyle.label}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#646E68] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose colour palette"
          className={`absolute top-full mt-1.5 z-50 w-68 rounded-2xl bg-white border border-[#E4DDD0] shadow-xl p-3 space-y-2.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#646E68]">
              Pick Highlight Colour
            </span>
            <span
              className="text-[11px] font-extrabold font-mono tabular-nums"
              style={{ color: activeStyle.textHex }}
            >
              {isCustom ? activeStyle.swatchHex : activeStyle.label}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {visiblePresets.map((opt) => {
              const selected =
                value === opt.key ||
                activeStyle.swatchHex.toUpperCase() === opt.swatchHex.toUpperCase();
              return (
                <button
                  key={opt.key}
                  type="button"
                  title={opt.label}
                  aria-label={`Select ${opt.label} colour`}
                  aria-pressed={selected}
                  onClick={() => {
                    onChange(opt.key);
                    setHexDraft(opt.swatchHex);
                    setOpen(false);
                  }}
                  className={`min-h-[38px] rounded-xl flex items-center justify-center transition-transform active:scale-95 border ${
                    selected
                      ? 'border-[#1E2421] ring-2 ring-[#1E2421]/20'
                      : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: opt.swatchHex, color: opt.badgeTextHex }}
                >
                  {selected && <Check className="w-4 h-4 stroke-[3]" />}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[#F1ECE3] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={hexInputId}
                className="text-[11px] font-semibold text-[#646E68] inline-flex items-center gap-1.5"
              >
                <Palette className="w-3.5 h-3.5 text-[#146C43]" />
                <span>Custom hex</span>
              </label>

              <div className="flex items-center gap-1.5">
                <label
                  title="Pick any colour"
                  className="w-9 h-9 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <input
                    type="color"
                    aria-label="Pick custom colour"
                    value={activeStyle.swatchHex}
                    onChange={(e) => {
                      const hex = normalizeHexColorInput(e.target.value);
                      if (hex) {
                        setHexDraft(hex);
                        onChange(hex);
                      }
                    }}
                    className="w-6 h-6 p-0 border-0 bg-transparent cursor-pointer rounded"
                  />
                </label>

                <input
                  id={hexInputId}
                  type="text"
                  value={hexDraft}
                  maxLength={7}
                  spellCheck={false}
                  autoCapitalize="characters"
                  placeholder="#146C43"
                  aria-label="Hex colour code"
                  onChange={(e) => {
                    const raw = e.target.value.toUpperCase();
                    const cleaned = raw.startsWith('#')
                      ? `#${raw.slice(1).replace(/[^0-9A-F]/g, '').slice(0, 6)}`
                      : `#${raw.replace(/[^0-9A-F]/g, '').slice(0, 6)}`;
                    setHexDraft(cleaned);
                    if (/^#[0-9A-F]{6}$/.test(cleaned)) {
                      onChange(cleaned);
                    }
                  }}
                  onBlur={() => commitHexDraft(hexDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitHexDraft(hexDraft);
                      setOpen(false);
                    }
                  }}
                  className="w-[92px] min-h-[36px] px-2.5 py-1 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] font-mono text-xs font-bold text-[#1E2421] tabular-nums outline-none uppercase"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
