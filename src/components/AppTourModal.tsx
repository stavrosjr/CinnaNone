import React, { useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChefHat,
  History,
  ScanLine,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';

export type TourTab = 'scan' | 'history' | 'shop' | 'recipes' | 'timers' | 'profile';

export interface AppTourStep {
  id: string;
  tab: TourTab;
  eyebrow: string;
  title: string;
  description: string;
  highlights: string[];
  actionLabel: string;
  accentClass: string;
  iconBgClass: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const APP_TOUR_STEPS: AppTourStep[] = [
  {
    id: 'profile',
    tab: 'profile',
    eyebrow: 'Profile & Triggers',
    title: 'Set your allergies, intolerances & diet once',
    description:
      'Open Allergens & Profile anytime from the top-right account menu to toggle triggers, set Standard, Vegetarian, or Vegan rules, add custom ingredients, and manage profiles.',
    highlights: [
      'Expandable Allergens & Intolerances list (open on first run)',
      'Standard, Vegetarian & Vegan profile dietary preference',
      'Spot hidden spice mixes, traces & cosmetic INCI names',
    ],
    actionLabel: 'Open Profile',
    accentClass: 'text-[#146C43]',
    iconBgClass: 'bg-[#E7F2EC] text-[#146C43]',
    Icon: SlidersHorizontal,
  },
  {
    id: 'scan',
    tab: 'scan',
    eyebrow: 'Scan & Lookup',
    title: 'One unified bar to search or enter barcodes, plus camera & label OCR',
    description:
      'Type any product name or barcode number in the top bar, or switch between Barcode camera, Label Photo OCR, and Paste Text for instant Safe or Avoid results.',
    highlights: [
      'Unified Search & Barcode bar plus live camera scanner',
      'Label Photo OCR & Paste Text ingredient breakdown',
      'Instant Safe or Avoid verdicts with personal Pantry Marks',
    ],
    actionLabel: 'Go to Scan',
    accentClass: 'text-[#146C43]',
    iconBgClass: 'bg-[#E7F2EC] text-[#146C43]',
    Icon: ScanLine,
  },
  {
    id: 'history',
    tab: 'history',
    eyebrow: 'Scan History & Marks',
    title: 'Newest scans first with personal Safe or Avoid marks',
    description:
      'Every scan and search logs automatically with the newest items at the top. Tag favourites Safe or Avoid, filter by category or diet, and sync across devices.',
    highlights: [
      'Sorted newest first automatically across local & cloud sync',
      'Tag items Safe, Avoid, or Needs Details with personal notes',
      'Sign in with Google to sync across phone & tablet',
    ],
    actionLabel: 'Explore History',
    accentClass: 'text-[#146C43]',
    iconBgClass: 'bg-[#E7F2EC] text-[#146C43]',
    Icon: History,
  },
  {
    id: 'shop',
    tab: 'shop',
    eyebrow: 'Shop · Shopping List & Price Watch',
    title: 'Build one shared Shopping List & compare UK supermarket prices',
    description:
      'Keep your Shopping List and family requests in one place, scan barcodes directly without cluttering History, and switch to Price Watch to track UK offers.',
    highlights: [
      'Unified search, rapid barcode scanner & Family Shared Lists',
      'Live UK supermarket price comparison & safety badges',
      'Heart items into Price Watch to track lowest seen offers',
    ],
    actionLabel: 'Open Shop',
    accentClass: 'text-[#C85A28]',
    iconBgClass: 'bg-[#FFF4EE] text-[#C85A28]',
    Icon: ShoppingBag,
  },
  {
    id: 'recipes',
    tab: 'recipes',
    eyebrow: 'Recipes & Timers',
    title: 'Save allergy-safe recipes, cook side-by-side & run named timers',
    description:
      'Store favourite meals, scale portions, convert US measures to UK g/ml/°C, cook side-by-side, and run named cooking timers from the Timers tab right next to Recipes.',
    highlights: [
      'Side-by-side ingredients & steps in landscape/tablet',
      'Automatic UK g/ml/°C conversion & portion scaler',
      'Named Cooking Timers tab with continuous alarm until stopped',
    ],
    actionLabel: 'Finish & Start Scanning',
    accentClass: 'text-[#146C43]',
    iconBgClass: 'bg-[#E7F2EC] text-[#146C43]',
    Icon: ChefHat,
  },
];

interface AppTourModalProps {
  isOpen: boolean;
  currentStep: number;
  activeProfileName: string;
  activeTriggerCount: number;
  hasZeroScans: boolean;
  onStepChange: (nextStep: number, tab: TourTab) => void;
  onClose: (targetTab?: TourTab) => void;
}

export const AppTourModal: React.FC<AppTourModalProps> = ({
  isOpen,
  currentStep,
  activeProfileName,
  activeTriggerCount,
  hasZeroScans,
  onStepChange,
  onClose,
}) => {
  const safeIndex = Math.max(0, Math.min(APP_TOUR_STEPS.length - 1, currentStep));
  const step = APP_TOUR_STEPS[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === APP_TOUR_STEPS.length - 1;
  const StepIcon = step.Icon;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && safeIndex < APP_TOUR_STEPS.length - 1) {
        const nextIdx = safeIndex + 1;
        onStepChange(nextIdx, APP_TOUR_STEPS[nextIdx].tab);
      } else if (e.key === 'ArrowLeft' && safeIndex > 0) {
        const prevIdx = safeIndex - 1;
        onStepChange(prevIdx, APP_TOUR_STEPS[prevIdx].tab);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, safeIndex, onClose, onStepChange]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-tour-title"
      className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md sm:max-w-2xl bg-white rounded-[28px] border border-[#E4DFD5] shadow-2xl max-h-[90vh] overflow-y-auto flex flex-col">
        {/* Top Tour Header */}
        <div className="px-4 py-3 border-b border-[#EAE4D9] bg-[#FAF7F2] flex items-center justify-between gap-2 sticky top-0 z-10">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#E7F2EC] text-[#146C43] text-[11px] font-extrabold whitespace-nowrap">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{hasZeroScans ? 'Welcome to CinnaNone' : 'Quick Tour'}</span>
            </span>
            <span className="text-[11px] font-bold text-[#646E68] tabular-nums whitespace-nowrap">
              Step {safeIndex + 1} of {APP_TOUR_STEPS.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onClose()}
              className="min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-bold text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] transition-colors whitespace-nowrap"
            >
              Skip Tour
            </button>
            <button
              type="button"
              onClick={() => onClose()}
              aria-label="Close app tour"
              className="w-9 h-9 rounded-full bg-white border border-[#E4DDD0] hover:bg-[#EFEAE1] flex items-center justify-center text-[#1E2421] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: 1 column on portrait mobile, 2 columns on landscape phone & tablet */}
        <div className="p-4 sm:p-5 sm:grid sm:grid-cols-12 sm:gap-5 sm:items-stretch space-y-4 sm:space-y-0">
          {/* Left Visual Summary & Step Navigator */}
          <div className="sm:col-span-5 rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 flex flex-col justify-between gap-3">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${step.iconBgClass}`}
                >
                  <StepIcon className="w-5 h-5" />
                </div>
                <span className="text-[11px] font-bold text-[#646E68] text-right truncate">
                  {activeProfileName} · {activeTriggerCount}{' '}
                  {activeTriggerCount === 1 ? 'trigger' : 'triggers'}
                </span>
              </div>

              <div>
                <div className={`text-[11px] font-extrabold uppercase tracking-wider ${step.accentClass}`}>
                  {step.eyebrow}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#646E68]">
                  <StepIcon className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
                  <span>Previewing the live {step.eyebrow.split('&')[0].trim()} screen behind</span>
                </div>
              </div>
            </div>

            {/* Interactive Step Selector */}
            <div className="space-y-1.5 pt-2 border-t border-[#EAE4D9]">
              <div className="flex items-center gap-1.5">
                {APP_TOUR_STEPS.map((s, idx) => {
                  const isCurrent = idx === safeIndex;
                  const isDone = idx < safeIndex;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onStepChange(idx, s.tab)}
                      aria-label={`Jump to step ${idx + 1}: ${s.eyebrow}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={`h-2.5 rounded-full transition-all flex-1 ${
                        isCurrent
                          ? 'bg-[#146C43]'
                          : isDone
                            ? 'bg-[#146C43]/40 hover:bg-[#146C43]/60'
                            : 'bg-[#DDD6C9] hover:bg-[#C7BEB0]'
                      }`}
                    />
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[10px] font-bold text-[#646E68]">
                <span>1. Profile</span>
                <span>2. Scan</span>
                <span>3. History</span>
                <span>4. Shop</span>
                <span>5. Recipes</span>
              </div>
            </div>
          </div>

          {/* Right Explanation, Checklist & Navigation Buttons */}
          <div className="sm:col-span-7 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <h2
                id="app-tour-title"
                className="text-lg font-extrabold text-[#1E2421] leading-snug font-display"
              >
                {step.title}
              </h2>
              <p className="text-xs text-[#4B544F] leading-relaxed">
                {step.description}
              </p>

              <ul className="space-y-1.5 pt-1">
                {step.highlights.map((line) => (
                  <li
                    key={line}
                    className="flex items-start gap-2 text-xs font-semibold text-[#1E2421]"
                  >
                    <CheckCircle2 className="w-4 h-4 text-[#146C43] shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pt-3 border-t border-[#F1ECE3] flex flex-wrap items-center justify-between gap-2">
              {!isLast ? (
                <button
                  type="button"
                  onClick={() => onClose(step.tab)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#146C43] transition-colors whitespace-nowrap"
                >
                  {step.actionLabel}
                </button>
              ) : (
                <span className="text-[11px] font-semibold text-[#646E68]">
                  Replay anytime from the top-right account menu
                </span>
              )}

              <div className="flex items-center gap-2 ml-auto">
                {!isFirst && (
                  <button
                    type="button"
                    onClick={() => {
                      const prevIdx = safeIndex - 1;
                      onStepChange(prevIdx, APP_TOUR_STEPS[prevIdx].tab);
                    }}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>
                )}

                {!isLast ? (
                  <button
                    type="button"
                    onClick={() => {
                      const nextIdx = safeIndex + 1;
                      onStepChange(nextIdx, APP_TOUR_STEPS[nextIdx].tab);
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shadow-xs"
                  >
                    <span>Next</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onClose('scan')}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shadow-xs"
                  >
                    <ScanLine className="w-3.5 h-3.5" />
                    <span>{step.actionLabel}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
