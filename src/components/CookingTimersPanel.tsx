import React, { useEffect, useMemo, useState } from 'react';
import {
  BellOff,
  Check,
  Edit2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeEffectiveRemaining,
  formatShortDuration,
  formatTimerClock,
  TIMER_QUICK_PRESETS,
} from '../lib/cookingTimers';
import { useBackHandler } from '../lib/useBackNavigation';
import type { CookingTimer } from '../types/allergen';

interface CookingTimersPanelProps {
  timers: CookingTimer[];
  nowMs: number;
  variant?: 'drawer' | 'sidebar' | 'page';
  defaultRecipeTitle?: string;
  onCreateTimer: (params: {
    name: string;
    totalSeconds: number;
    recipeTitle?: string;
    stepKey?: string;
  }) => void;
  onTogglePauseTimer: (timerId: string) => void;
  onAddMinuteToTimer: (timerId: string) => void;
  onResetTimer: (timerId: string) => void;
  onRenameTimer: (timerId: string, nextName: string) => void;
  onDeleteTimer: (timerId: string) => void;
  onClearFinishedTimers: () => void;
  onClose?: () => void;
}

export const CookingTimersPanel: React.FC<CookingTimersPanelProps> = ({
  timers,
  nowMs,
  variant = 'drawer',
  defaultRecipeTitle,
  onCreateTimer,
  onTogglePauseTimer,
  onAddMinuteToTimer,
  onResetTimer,
  onRenameTimer,
  onDeleteTimer,
  onClearFinishedTimers,
  onClose,
}) => {
  const [nameInput, setNameInput] = useState('');
  const [minutesInput, setMinutesInput] = useState('15');
  const [secondsInput, setSecondsInput] = useState('0');
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [editingTimerId, setEditingTimerId] = useState<string | null>(null);
  const [editingNameDraft, setEditingNameDraft] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useBackHandler(
    customModalOpen,
    () => {
      setCustomModalOpen(false);
      setFormError(null);
    },
    40
  );

  useEffect(() => {
    if (!customModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCustomModalOpen(false);
        setFormError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [customModalOpen]);

  const sortedTimers = useMemo(() => {
    return [...timers].sort((a, b) => {
      const rank = (t: CookingTimer) =>
        t.status === 'finished' ? 0 : t.status === 'running' ? 1 : 2;
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      if (a.status === 'running' && b.status === 'running') {
        return computeEffectiveRemaining(a, nowMs) - computeEffectiveRemaining(b, nowMs);
      }
      return b.createdAtMs - a.createdAtMs;
    });
  }, [timers, nowMs]);

  const finishedCount = timers.filter((t) => t.status === 'finished').length;
  const activeCount = timers.filter((t) => t.status === 'running').length;

  const startTimerWithSeconds = (totalSeconds: number) => {
    const label =
      nameInput.trim() ||
      (defaultRecipeTitle
        ? `${defaultRecipeTitle.slice(0, 26)} (${formatShortDuration(totalSeconds)})`
        : `${formatShortDuration(totalSeconds)} timer`);
    onCreateTimer({
      name: label,
      totalSeconds,
      recipeTitle: defaultRecipeTitle,
    });
    setNameInput('');
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const mins = Math.max(0, Math.min(480, parseInt(minutesInput, 10) || 0));
    const secs = Math.max(0, Math.min(59, parseInt(secondsInput, 10) || 0));
    const totalSeconds = mins * 60 + secs;
    if (totalSeconds < 5) {
      setFormError('Set at least 5 seconds for a cooking timer.');
      return;
    }
    startTimerWithSeconds(totalSeconds);
    setCustomModalOpen(false);
  };

  const applyPreset = (presetSeconds: number) => {
    const mins = Math.floor(presetSeconds / 60);
    setMinutesInput(String(mins));
    setSecondsInput('0');
    setFormError(null);
  };

  const isSidebar = variant === 'sidebar';
  const isPage = variant === 'page';

  // Dedicated Timers Tab Redesign (Quick Timers + Active Timers)
  if (isPage) {
    return (
      <div className="space-y-3">
        {/* Quick Timers Card */}
        <section
          aria-label="Quick Timers"
          className="bg-white rounded-3xl p-3 sm:p-4 border border-[#EAE4D9] shadow-[0_4px_20px_rgba(30,36,33,0.05)] space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display truncate tabular-nums">
              Timers
              {sortedTimers.length > 0 && (
                <span className="text-[#646E68] font-bold text-sm ml-1">
                  ({sortedTimers.length})
                </span>
              )}
            </h2>
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setCustomModalOpen(true);
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#E7F2EC] hover:bg-[#D7E9DF] border border-[#146C43]/25 text-xs font-bold text-[#146C43] inline-flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Custom</span>
            </button>
          </div>

          <p className="text-xs text-[#646E68]">
            Tap a preset to start immediately
          </p>

          <div className="pt-2.5 border-t border-[#F1ECE3] space-y-2.5">
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              maxLength={60}
              placeholder="Label next timer (e.g. Yorkshire puddings)"
              aria-label="Label next timer"
              className="w-full min-h-[40px] bg-[#FAF7F2]/75 border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 py-2 text-xs sm:text-sm text-[#1E2421] placeholder:text-[#8C948F] outline-none transition-colors"
            />

            <div className="grid grid-cols-3 gap-2">
              {TIMER_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => startTimerWithSeconds(preset.seconds)}
                  className="min-h-[60px] sm:min-h-[68px] px-2 py-2 rounded-2xl bg-[#FAF7F2]/80 hover:bg-[#E7F2EC]/65 border border-[#E4DDD0] hover:border-[#146C43]/40 flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-[0.98]"
                >
                  <span className="text-base sm:text-lg font-extrabold text-[#1E2421] tabular-nums">
                    {preset.label}
                  </span>
                  <span className="text-[11px] font-semibold text-[#146C43] whitespace-nowrap">
                    Tap to start
                  </span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setCustomModalOpen(true);
                }}
                className="min-h-[60px] sm:min-h-[68px] px-2 py-2 rounded-2xl border-2 border-dashed border-[#146C43]/60 bg-[#E7F2EC]/30 hover:bg-[#E7F2EC]/65 flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-[0.98]"
              >
                <span className="text-sm sm:text-base font-extrabold text-[#146C43] whitespace-nowrap">
                  + Custom
                </span>
                <span className="text-[11px] font-medium text-[#146C43]/85 whitespace-nowrap">
                  Mins / Secs
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Active Timers Section */}
        <section aria-label="Active cooking timers" className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className="text-xs font-bold text-[#4B544F] tabular-nums">
              Active Timers ({sortedTimers.length})
            </h3>
            <div className="flex items-center gap-2 shrink-0">
              {finishedCount > 0 ? (
                <button
                  type="button"
                  onClick={onClearFinishedTimers}
                  className="min-h-[34px] px-3 rounded-full bg-[#C85A28] hover:brightness-110 text-[11px] font-extrabold text-white whitespace-nowrap inline-flex items-center gap-1 transition-colors"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  <span>{finishedCount > 1 ? 'Stop All' : 'Stop Alarm'}</span>
                </button>
              ) : sortedTimers.length > 0 ? (
                <span className="text-xs text-[#646E68]">Tap title to rename</span>
              ) : null}
            </div>
          </div>

          {sortedTimers.length === 0 ? (
            <div className="bg-white rounded-3xl p-5 border border-[#EAE4D9] text-center space-y-1.5">
              <p className="text-xs font-bold text-[#1E2421]">No active timers yet</p>
              <p className="text-[11px] text-[#646E68]">
                Tap any preset above, set a custom time, or start one from a recipe instruction.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sortedTimers.map((timer) => {
                const remaining = computeEffectiveRemaining(timer, nowMs);
                const isFinished = timer.status === 'finished' || remaining <= 0;
                const isPaused = timer.status === 'paused' && !isFinished;
                const pct =
                  timer.totalSeconds > 0
                    ? Math.min(
                        100,
                        Math.max(
                          0,
                          Math.round(((timer.totalSeconds - remaining) / timer.totalSeconds) * 100)
                        )
                      )
                    : 100;
                const isEditingName = editingTimerId === timer.id;

                return (
                  <div
                    key={timer.id}
                    className={`rounded-3xl border overflow-hidden transition-colors ${
                      isFinished
                        ? 'bg-[#FFF4EE] border-[#C85A28]/50 shadow-[0_4px_18px_rgba(200,90,40,0.08)]'
                        : 'bg-white border-[#EAE4D9] shadow-[0_4px_18px_rgba(30,36,33,0.04)]'
                    }`}
                  >
                    <div className="p-3.5 space-y-2">
                      {/* Title + Status Tag */}
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          {isEditingName ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (editingNameDraft.trim()) {
                                  onRenameTimer(timer.id, editingNameDraft.trim());
                                }
                                setEditingTimerId(null);
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <input
                                type="text"
                                autoFocus
                                maxLength={60}
                                value={editingNameDraft}
                                onChange={(e) => setEditingNameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setEditingTimerId(null);
                                  }
                                }}
                                aria-label="Rename cooking timer"
                                className="flex-1 min-w-0 min-h-[34px] bg-[#FAF7F2] border border-[#146C43] rounded-xl px-2.5 text-sm font-bold text-[#1E2421] outline-none"
                              />
                              <button
                                type="submit"
                                aria-label="Save timer name"
                                className="min-w-[34px] min-h-[34px] rounded-xl bg-[#146C43] text-white flex items-center justify-center shrink-0"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTimerId(timer.id);
                                setEditingNameDraft(timer.name);
                              }}
                              title="Tap to rename timer"
                              className="text-left group inline-flex items-center gap-1.5 max-w-full"
                            >
                              <span className="text-sm sm:text-base font-extrabold text-[#1E2421] truncate group-hover:text-[#146C43] transition-colors">
                                {timer.name}
                              </span>
                            </button>
                          )}
                          {timer.recipeTitle && (
                            <div className="text-[11px] font-medium text-[#646E68] truncate mt-0.5">
                              {timer.recipeTitle}
                            </div>
                          )}
                        </div>

                        <span
                          className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold whitespace-nowrap ${
                            isFinished
                              ? 'bg-[#C85A28] text-white'
                              : isPaused
                                ? 'bg-[#EFEAE1] text-[#646E68]'
                                : 'bg-[#E7F2EC] text-[#146C43]'
                          }`}
                        >
                          {isFinished ? 'Ringing' : isPaused ? 'Paused' : 'Running'}
                        </span>
                      </div>

                      {/* Countdown + Actions */}
                      <div className="flex items-center justify-between gap-2.5">
                        <div
                          className={`text-2xl sm:text-3xl font-extrabold tabular-nums tracking-tight ${
                            isFinished
                              ? 'text-[#B04819]'
                              : isPaused
                                ? 'text-[#646E68]'
                                : 'text-[#1E2421]'
                          }`}
                        >
                          {isFinished ? '00:00' : formatTimerClock(remaining)}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onAddMinuteToTimer(timer.id)}
                            aria-label={
                              isFinished
                                ? `Silence alarm and add 1 minute to ${timer.name}`
                                : `Add 1 minute to ${timer.name}`
                            }
                            className="min-h-[40px] px-3 rounded-full bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#1E2421] tabular-nums whitespace-nowrap transition-colors"
                          >
                            +1m
                          </button>

                          {isFinished ? (
                            <button
                              type="button"
                              onClick={() => onDeleteTimer(timer.id)}
                              aria-label={`Stop alarm for ${timer.name}`}
                              className="min-h-[40px] px-4 rounded-full bg-[#C85A28] hover:brightness-110 text-white text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                            >
                              <BellOff className="w-3.5 h-3.5" />
                              <span>Stop</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onTogglePauseTimer(timer.id)}
                              className={`min-h-[40px] px-4 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                                isPaused
                                  ? 'bg-[#146C43] hover:bg-[#198251] text-white'
                                  : 'bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-[#1E2421]'
                              }`}
                            >
                              {isPaused ? 'Resume' : 'Pause'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onDeleteTimer(timer.id)}
                            aria-label={`Remove ${timer.name}`}
                            className="w-10 h-10 rounded-full bg-white hover:bg-[#FFF4EE] border border-[#DDD6C9] hover:border-[#C85A28]/45 text-[#4B544F] hover:text-[#B04819] flex items-center justify-center shrink-0 transition-colors"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="h-1.5 w-full bg-[#EFEAE1]">
                      <div
                        className={`h-full transition-[width] duration-500 ${
                          isFinished
                            ? 'bg-[#C85A28]'
                            : isPaused
                              ? 'bg-[#98A09B]'
                              : 'bg-[#146C43]'
                        }`}
                        style={{ width: `${isFinished ? 100 : pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Custom Duration Modal */}
        {customModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="custom-timer-modal-title"
            onClick={() => {
              setCustomModalOpen(false);
              setFormError(null);
            }}
            className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white rounded-3xl p-5 border border-[#EAE4D9] shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="custom-timer-modal-title"
                  className="text-base font-extrabold text-[#1E2421] font-display"
                >
                  Custom Timer
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setCustomModalOpen(false);
                    setFormError(null);
                  }}
                  aria-label="Close modal"
                  className="w-9 h-9 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="custom-timer-name-input"
                    className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                  >
                    Timer Label (Optional)
                  </label>
                  <input
                    id="custom-timer-name-input"
                    type="text"
                    maxLength={60}
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="e.g. Yorkshire puddings"
                    className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="custom-timer-mins"
                      className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                    >
                      Minutes
                    </label>
                    <input
                      id="custom-timer-mins"
                      type="number"
                      autoFocus
                      min={0}
                      max={480}
                      value={minutesInput}
                      onChange={(e) => setMinutesInput(e.target.value)}
                      className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 text-sm font-extrabold text-[#1E2421] tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="custom-timer-secs"
                      className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                    >
                      Seconds
                    </label>
                    <input
                      id="custom-timer-secs"
                      type="number"
                      min={0}
                      max={59}
                      value={secondsInput}
                      onChange={(e) => setSecondsInput(e.target.value)}
                      className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3 text-sm font-extrabold text-[#1E2421] tabular-nums outline-none"
                    />
                  </div>
                </div>

                {formError && (
                  <p role="alert" className="text-xs font-semibold text-[#9E3E14]">
                    {formError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomModalOpen(false);
                      setFormError(null);
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-semibold text-[#1E2421] hover:bg-[#EFEAE1]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Start Timer
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Compact Cook Mode Sidebar / Drawer Variant
  return (
    <section
      aria-label="Cooking Timers"
      className={`bg-white border border-[#EAE4D9] overflow-hidden ${
        isSidebar
          ? 'rounded-3xl p-3 shadow-[0_4px_20px_rgba(30,36,33,0.04)] space-y-2.5'
          : 'rounded-3xl p-3.5 shadow-[0_4px_20px_rgba(30,36,33,0.05)] space-y-3'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
            <Timer className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-extrabold text-[#1E2421] truncate">
              Cooking Timers
            </h3>
            <p className="text-[11px] text-[#646E68] truncate tabular-nums">
              {timers.length === 0
                ? 'Name timers for dishes or steps'
                : `${activeCount} running${finishedCount > 0 ? ` · ${finishedCount} ringing` : ''}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {finishedCount > 0 && (
            <button
              type="button"
              onClick={onClearFinishedTimers}
              className="min-h-[36px] px-3 rounded-xl bg-[#C85A28] hover:brightness-110 text-[11px] font-extrabold text-white whitespace-nowrap inline-flex items-center gap-1"
            >
              <BellOff className="w-3.5 h-3.5" />
              <span>{finishedCount > 1 ? 'Stop All' : 'Stop Alarm'}</span>
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cooking timers"
              className="min-w-[36px] min-h-[36px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#FAF7F2] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Add Named Timer Form */}
      <form
        onSubmit={handleSubmit}
        className="pt-2.5 border-t border-[#F1ECE3] space-y-2"
      >
        <input
          type="text"
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
          maxLength={60}
          placeholder="Timer name (e.g. Yorkshire puddings)"
          aria-label="Cooking timer name"
          className="w-full min-h-[38px] bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-1.5 text-xs text-[#1E2421] placeholder:text-[#8C948F] outline-none"
        />

        {/* Quick Presets */}
        <div className="flex flex-wrap items-center gap-1">
          {TIMER_QUICK_PRESETS.map((preset) => {
            const active =
              (parseInt(minutesInput, 10) || 0) * 60 + (parseInt(secondsInput, 10) || 0) ===
              preset.seconds;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset.seconds)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors tabular-nums ${
                  active
                    ? 'bg-[#146C43] border-[#146C43] text-white'
                    : 'bg-white border-[#DDD6C9] text-[#4B544F] hover:text-[#1E2421]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-end gap-1.5">
          <div className="w-20 sm:w-20 min-w-[4.75rem]">
            <label
              htmlFor={`timer-mins-${variant}`}
              className="block text-[10px] font-bold text-[#646E68] mb-0.5"
            >
              Mins
            </label>
            <input
              id={`timer-mins-${variant}`}
              type="number"
              min={0}
              max={480}
              value={minutesInput}
              onChange={(e) => setMinutesInput(e.target.value)}
              className="w-full min-h-[38px] bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 text-xs font-bold text-[#1E2421] tabular-nums outline-none"
            />
          </div>
          <div className="w-20 sm:w-16 min-w-[4.5rem] sm:min-w-0">
            <label
              htmlFor={`timer-secs-${variant}`}
              className="block text-[10px] font-bold text-[#646E68] mb-0.5"
            >
              Secs
            </label>
            <input
              id={`timer-secs-${variant}`}
              type="number"
              min={0}
              max={59}
              value={secondsInput}
              onChange={(e) => setSecondsInput(e.target.value)}
              className="w-full min-h-[38px] bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 text-xs font-bold text-[#1E2421] tabular-nums outline-none"
            />
          </div>
          <button
            type="submit"
            className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Start Timer</span>
          </button>
        </div>

        {formError && (
          <p role="alert" className="text-[11px] font-semibold text-[#9E3E14]">
            {formError}
          </p>
        )}
      </form>

      {/* Active & Saved Timers List */}
      {sortedTimers.length > 0 && (
        <div className="space-y-2">
          {sortedTimers.map((timer) => {
            const remaining = computeEffectiveRemaining(timer, nowMs);
            const isFinished = timer.status === 'finished' || remaining <= 0;
            const isPaused = timer.status === 'paused' && !isFinished;
            const pct =
              timer.totalSeconds > 0
                ? Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(((timer.totalSeconds - remaining) / timer.totalSeconds) * 100)
                    )
                  )
                : 100;
            const isEditingName = editingTimerId === timer.id;

            return (
              <div
                key={timer.id}
                className={`rounded-2xl border overflow-hidden transition-colors ${
                  isFinished
                    ? 'bg-[#FFF4EE] border-[#C85A28]/45'
                    : isPaused
                      ? 'bg-[#FAF7F2] border-[#DDD6C9]'
                      : 'bg-white border-[#146C43]/30 shadow-2xs'
                }`}
              >
                <div className="p-2.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {isEditingName ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (editingNameDraft.trim()) {
                              onRenameTimer(timer.id, editingNameDraft.trim());
                            }
                            setEditingTimerId(null);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="text"
                            autoFocus
                            maxLength={60}
                            value={editingNameDraft}
                            onChange={(e) => setEditingNameDraft(e.target.value)}
                            aria-label="Rename cooking timer"
                            className="flex-1 min-w-0 min-h-[30px] bg-white border border-[#146C43] rounded-lg px-2 text-xs font-bold text-[#1E2421] outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Save timer name"
                            className="min-w-[30px] min-h-[30px] rounded-lg bg-[#146C43] text-white flex items-center justify-center shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-extrabold text-[#1E2421] truncate">
                            {timer.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTimerId(timer.id);
                              setEditingNameDraft(timer.name);
                            }}
                            aria-label={`Rename ${timer.name}`}
                            className="p-1 rounded-md text-[#8C948F] hover:text-[#1E2421] shrink-0"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                      {timer.recipeTitle && (
                        <div className="text-[10px] font-medium text-[#646E68] truncate">
                          {timer.recipeTitle}
                        </div>
                      )}
                    </div>

                    <div
                      className={`text-base sm:text-lg font-extrabold tabular-nums tracking-tight shrink-0 ${
                        isFinished
                          ? 'text-[#B04819]'
                          : isPaused
                            ? 'text-[#646E68]'
                            : 'text-[#146C43]'
                      }`}
                    >
                      {isFinished ? '00:00' : formatTimerClock(remaining)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      {isFinished ? (
                        <button
                          type="button"
                          onClick={() => onDeleteTimer(timer.id)}
                          aria-label={`Stop alarm for ${timer.name}`}
                          className="min-h-[34px] px-3 rounded-xl bg-[#C85A28] hover:brightness-110 text-white text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <BellOff className="w-3.5 h-3.5" />
                          <span>Stop</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onTogglePauseTimer(timer.id)}
                          className={`min-h-[34px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap ${
                            isPaused
                              ? 'bg-[#146C43] border-[#146C43] text-white'
                              : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                          }`}
                        >
                          {isPaused ? (
                            <>
                              <Play className="w-3 h-3 fill-current" />
                              <span>Resume</span>
                            </>
                          ) : (
                            <>
                              <Pause className="w-3 h-3" />
                              <span>Pause</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onAddMinuteToTimer(timer.id)}
                        aria-label={
                          isFinished
                            ? `Silence alarm and add 1 minute to ${timer.name}`
                            : `Add 1 minute to ${timer.name}`
                        }
                        className="min-h-[34px] px-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#1E2421] tabular-nums whitespace-nowrap"
                      >
                        +1m
                      </button>

                      <button
                        type="button"
                        onClick={() => onResetTimer(timer.id)}
                        aria-label={`Reset ${timer.name}`}
                        className="min-w-[34px] min-h-[34px] rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#646E68] hover:text-[#1E2421] flex items-center justify-center"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteTimer(timer.id)}
                      aria-label={`Delete ${timer.name}`}
                      className="min-w-[34px] min-h-[34px] rounded-xl text-[#8C948F] hover:text-[#9E3E14] hover:bg-[#C85A28]/10 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-1 w-full bg-[#EFEAE1]">
                  <div
                    className={`h-full transition-[width] duration-500 ${
                      isFinished ? 'bg-[#C85A28]' : 'bg-[#146C43]'
                    }`}
                    style={{ width: `${isFinished ? 100 : pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
