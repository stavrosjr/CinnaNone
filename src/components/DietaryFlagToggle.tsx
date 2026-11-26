import React from 'react';
import type { DietaryPreference } from '../types/allergen';

interface DietaryFlagToggleProps {
  value: DietaryPreference;
  onChange: (value: DietaryPreference) => void;
  compact?: boolean;
  showDescription?: boolean;
  label?: string;
}

const OPTIONS: ReadonlyArray<{
  id: DietaryPreference;
  label: string;
  description: string;
}> = [
  {
    id: 'none',
    label: 'Standard',
    description: 'Only flags your allergen and intolerance triggers (Vegetarian & Vegan status still shown for info).',
  },
  {
    id: 'vegetarian',
    label: 'Vegetarian',
    description: 'Also flags meat, fish, gelatine, animal rennet, and uncertain vegetarian ingredients.',
  },
  {
    id: 'vegan',
    label: 'Vegan',
    description: 'Also flags dairy, eggs, honey, meat, gelatine, and uncertain vegan ingredients.',
  },
];

export const DietaryFlagToggle: React.FC<DietaryFlagToggleProps> = ({
  value,
  onChange,
  compact = false,
  showDescription = false,
  label = 'Flag Mode',
}) => {
  const activeOption = OPTIONS.find((opt) => opt.id === value) || OPTIONS[0];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold text-[#1E2421] whitespace-nowrap">
          {label}
        </span>
        <div
          role="group"
          aria-label={label}
          className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-[#EFEAE1] shrink-0"
        >
          {OPTIONS.map((opt) => {
            const isActive = value === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onChange(opt.id)}
                className={`${
                  compact ? 'min-h-[34px] px-2.5 text-[11px]' : 'min-h-[40px] px-3 text-xs'
                } py-1 rounded-lg font-bold transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? opt.id === 'none'
                      ? 'bg-white text-[#1E2421] shadow-2xs'
                      : 'bg-white text-[#146C43] shadow-2xs'
                    : 'text-[#646E68] hover:text-[#1E2421]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {showDescription && (
        <p className="text-[11px] text-[#646E68] leading-snug">{activeOption.description}</p>
      )}
    </div>
  );
};
