/**
 * countdown.ts – pure helpers for the compact pause-button countdown.
 *
 * The session state machine remains the single source of truth for timing.
 * These helpers only turn the machine's remaining/phase durations into a
 * normalised progress value, a colour, and a display string.
 */

export type CountdownColor = 'green' | 'yellow' | 'red';

export interface CountdownState {
  /** Milliseconds remaining in the current phase (countdown, brushing, or transition). */
  remainingMs: number;
  /** Total duration of the current phase in milliseconds. */
  phaseDurationMs: number;
}

export const COUNTDOWN_COLORS: Record<CountdownColor, string> = {
  green: '#16a34a',
  yellow: '#d97706',
  red: '#dc2626',
};

/** 0 = fully elapsed, 1 = just started. Clamped so bad input cannot break the ring. */
export function getCountdownFraction({ remainingMs, phaseDurationMs }: CountdownState): number {
  if (!Number.isFinite(remainingMs) || !Number.isFinite(phaseDurationMs) || phaseDurationMs <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, remainingMs / phaseDurationMs));
}

/**
 * Green: plenty of time. Yellow: approaching the end. Red: critically low.
 * Thresholds are intentionally simple so the ring and the label never disagree.
 */
export function getCountdownColor(fraction: number): CountdownColor {
  if (fraction > 0.5) return 'green';
  if (fraction > 0.1) return 'yellow';
  return 'red';
}

export function formatRemainingSeconds(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  if (total >= 60) {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  return String(total);
}

/** True when the next session data represents a freshly started brushing phase. */
export function isFreshCountdown(
  previous: { state: string; currentZone: string | null } | null,
  next: { state: string; currentZone: string | null },
): boolean {
  if (!previous) return true;
  if (previous.state !== next.state) return true;
  // A new zone always resets the visual; a transition into a brush does too.
  if (next.state === 'BRUSHING' || next.state === 'COUNTDOWN') {
    return previous.currentZone !== next.currentZone;
  }
  return false;
}