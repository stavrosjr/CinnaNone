import type { CookingTimer } from '../types/allergen';

const COOKING_TIMERS_STORAGE_KEY = 'cinnanone_cooking_timers_v1';

export const TIMER_QUICK_PRESETS: Array<{ label: string; seconds: number }> = [
  { label: '5m', seconds: 5 * 60 },
  { label: '10m', seconds: 10 * 60 },
  { label: '15m', seconds: 15 * 60 },
  { label: '20m', seconds: 20 * 60 },
  { label: '30m', seconds: 30 * 60 },
];

export function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatShortDuration(totalSeconds: number): string {
  const safe = Math.max(1, Math.round(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  if (mins > 0 && secs > 0) return `${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m`;
  return `${secs}s`;
}

export interface DetectedStepDuration {
  seconds: number;
  label: string;
}

export function extractStepDurations(stepText: string): DetectedStepDuration[] {
  const clean = stepText.trim();
  if (!clean) return [];

  const spans: Array<{ start: number; end: number; seconds: number }> = [];
  const overlapsExisting = (start: number, end: number) =>
    spans.some((s) => Math.max(s.start, start) < Math.min(s.end, end));

  const addMatch = (start: number, end: number, seconds: number) => {
    const rounded = Math.round(seconds);
    if (rounded < 5 || rounded > 8 * 3600) return;
    if (overlapsExisting(start, end)) return;
    spans.push({ start, end, seconds: rounded });
  };

  // 1. Compound "1 hr 20 mins", "1h 30m", "1 hour and 15 minutes"
  const compoundRe =
    /\b(\d{1,2})\s*(?:hours?|hrs?|h)\s*(?:and\s*)?(\d{1,2})\s*(?:minutes?|mins?|min|m)\b(?![lg])/gi;
  for (const m of clean.matchAll(compoundRe)) {
    const idx = m.index ?? 0;
    const h = parseInt(m[1], 10);
    const mins = parseInt(m[2], 10);
    addMatch(idx, idx + m[0].length, h * 3600 + mins * 60);
  }

  // 2. Ranges like "20-25 mins", "20 to 25 minutes", "10-15m" -> use lower bound so cook isn't late
  const rangeRe =
    /\b(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|min|seconds?|secs?|sec|[hms])\b(?![a-zA-Z])/gi;
  for (const m of clean.matchAll(rangeRe)) {
    const idx = m.index ?? 0;
    const val = parseFloat(m[1]);
    const unit = m[3].toLowerCase();
    const mult = unit.startsWith('h') ? 3600 : unit.startsWith('m') ? 60 : 1;
    addMatch(idx, idx + m[0].length, val * mult);
  }

  // 3. Natural phrases like "half an hour", "half hour", "an hour", "one hour", "a minute"
  const phraseRe = /\b(half\s+(?:an\s+)?hour|(?:an|one)\s+hour|(?:a|one)\s+minute)\b/gi;
  for (const m of clean.matchAll(phraseRe)) {
    const idx = m.index ?? 0;
    const phrase = m[1].toLowerCase();
    const secs = phrase.includes('half')
      ? 1800
      : phrase.includes('hour')
        ? 3600
        : 60;
    addMatch(idx, idx + m[0].length, secs);
  }

  // 4. Standalone durations like "25 minutes", "15 mins", "15m", "1.5 hours", "45 secs", "45s"
  const singleRe =
    /\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|min|seconds?|secs?|sec|[hms])\b(?![a-zA-Z])/gi;
  for (const m of clean.matchAll(singleRe)) {
    const idx = m.index ?? 0;
    const val = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    const mult = unit.startsWith('h') ? 3600 : unit.startsWith('m') ? 60 : 1;
    addMatch(idx, idx + m[0].length, val * mult);
  }

  spans.sort((a, b) => a.start - b.start);

  const results: DetectedStepDuration[] = [];
  const seenSeconds = new Set<number>();
  for (const s of spans) {
    if (seenSeconds.has(s.seconds)) continue;
    seenSeconds.add(s.seconds);
    results.push({ seconds: s.seconds, label: formatShortDuration(s.seconds) });
  }
  return results;
}

export function extractStepDurationSeconds(
  stepText: string
): { seconds: number; label: string } | null {
  return extractStepDurations(stepText)[0] || null;
}

export function computeEffectiveRemaining(timer: CookingTimer, nowMs: number = Date.now()): number {
  if (timer.status === 'finished') return 0;
  if (timer.status === 'paused' || timer.endAtMs === null) {
    return Math.max(0, timer.remainingSeconds);
  }
  return Math.max(0, Math.ceil((timer.endAtMs - nowMs) / 1000));
}

export function loadCookingTimers(): CookingTimer[] {
  try {
    const raw = localStorage.getItem(COOKING_TIMERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter(
        (t): t is CookingTimer =>
          Boolean(t) &&
          typeof t.id === 'string' &&
          typeof t.name === 'string' &&
          typeof t.totalSeconds === 'number' &&
          t.totalSeconds > 0
      )
      .slice(0, 12)
      .map((t) => {
        const status =
          t.status === 'paused' || t.status === 'finished' ? t.status : 'running';
        if (status === 'running' && typeof t.endAtMs === 'number') {
          const rem = Math.max(0, Math.ceil((t.endAtMs - now) / 1000));
          return {
            ...t,
            remainingSeconds: rem,
            status: rem <= 0 ? 'finished' : 'running',
            endAtMs: rem <= 0 ? null : t.endAtMs,
          };
        }
        return {
          ...t,
          remainingSeconds: Math.max(0, Math.round(t.remainingSeconds || 0)),
          status: t.remainingSeconds <= 0 ? 'finished' : status,
          endAtMs: null,
        };
      });
  } catch {
    return [];
  }
}

export function saveCookingTimers(timers: CookingTimer[]): void {
  try {
    localStorage.setItem(COOKING_TIMERS_STORAGE_KEY, JSON.stringify(timers.slice(0, 12)));
  } catch {
    // Ignore storage quota errors
  }
}

let sharedAudioCtx: AudioContext | null = null;
let alarmLoopId: number | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockTimerAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // Ignore audio permission/hardware errors
  }
}

export function playTimerChime(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    // Repeating kitchen timer double-beep burst (880Hz -> 1046.5Hz twice)
    const bursts: Array<{ offset: number; freq: number; duration: number }> = [
      { offset: 0, freq: 880, duration: 0.11 },
      { offset: 0.14, freq: 1046.5, duration: 0.13 },
      { offset: 0.36, freq: 880, duration: 0.11 },
      { offset: 0.5, freq: 1046.5, duration: 0.16 },
    ];
    for (const b of bursts) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(b.freq, now + b.offset);
      gain.gain.setValueAtTime(0.0001, now + b.offset);
      gain.gain.exponentialRampToValueAtTime(0.22, now + b.offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + b.offset + b.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + b.offset);
      osc.stop(now + b.offset + b.duration + 0.02);
    }
  } catch {
    // Ignore audio permission/hardware errors
  }
}

export function startTimerAlarmLoop(): void {
  if (typeof window === 'undefined') return;
  if (alarmLoopId !== null) return;
  playTimerChime();
  alarmLoopId = window.setInterval(() => {
    playTimerChime();
  }, 1250);
}

export function stopTimerAlarmLoop(): void {
  if (typeof window === 'undefined') return;
  if (alarmLoopId !== null) {
    window.clearInterval(alarmLoopId);
    alarmLoopId = null;
  }
}

