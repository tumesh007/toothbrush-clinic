import { describe, it, expect } from 'vitest';
import { allocateDuration, createAutoProtocol, countRinseBreaks } from '../allocation';
import { sanitizeRinseSettings } from '../../ports';
import { CHEWING_ZONES, ZONES_8, ZONES_12 } from '../zones';

interface BreakMarker {
  duration: number;
  cumulativeBrushBefore: number;
}

function breakMarkers(
  protocol: { slots: Array<{ id: string; duration: number; type?: 'brush' | 'break' }> },
): BreakMarker[] {
  let cumulative = 0;
  const markers: BreakMarker[] = [];
  for (const slot of protocol.slots) {
    if (slot.type === 'break') {
      markers.push({ duration: slot.duration, cumulativeBrushBefore: cumulative });
    } else {
      cumulative += slot.duration;
    }
  }
  return markers;
}

function okProtocol(
  totalSeconds: number,
  zoneMode: 8 | 12,
  chewing: boolean,
  rinseDurationSec: number,
  rinseIntervalSec: number,
) {
  const res = createAutoProtocol(totalSeconds, zoneMode, chewing, rinseDurationSec, rinseIntervalSec);
  if (!res.ok) throw new Error(`protocol failed: ${res.code}`);
  return res.value;
}

/** Replica of the previous scheduler, used only to prove default parity. */
function legacySlots(totalSeconds: number, zoneMode: 8 | 12, chewing: boolean) {
  const primaryZones = zoneMode === 8 ? ZONES_8 : ZONES_12;
  const activeZones = chewing ? [...primaryZones, ...CHEWING_ZONES] : [...primaryZones];
  const allocation = allocateDuration(totalSeconds, activeZones.length);
  if (!allocation.ok) throw new Error(`allocation failed: ${allocation.code}`);

  const brushSlots = activeZones.map((zone, i) => ({
    id: zone.id,
    duration: allocation.value[i],
    type: 'brush' as const,
  }));
  const breakCount = Math.floor((totalSeconds - 1) / 60);
  const slots: Array<{ id: string; duration: number; type: 'brush' | 'break' }> = [];
  let cumulative = 0;
  let nextBreakAt = 60;
  let breaksInserted = 0;

  for (const slot of brushSlots) {
    slots.push(slot);
    cumulative += slot.duration;
    while (breaksInserted < breakCount && nextBreakAt <= cumulative) {
      if (cumulative < totalSeconds) {
        slots.push({ id: `break_${breaksInserted}`, duration: 10, type: 'break' });
        breaksInserted++;
      }
      nextBreakAt += 60;
    }
  }
  return slots;
}

describe('Configurable rinse breaks', () => {
  it('defaults to 10s every 60s and preserves the legacy 180s chewing placement', () => {
    const p = okProtocol(180, 12, true, 10, 60);
    expect(p.slots.filter((s) => s.type === 'break').map((s) => s.duration)).toEqual([10, 10]);
    // Allocation is 4 x 12s then 12 x 11s; legacy breaks land after sections 6 and 11.
    expect(breakMarkers(p)).toEqual([
      { duration: 10, cumulativeBrushBefore: 70 },
      { duration: 10, cumulativeBrushBefore: 125 },
    ]);
    expect(p.computedTotalDuration).toBe(180);
  });

  it('5s rinse every 90s inserts one 5s break at the 90s brushing boundary', () => {
    const p = okProtocol(180, 12, false, 5, 90);
    expect(breakMarkers(p)).toEqual([{ duration: 5, cumulativeBrushBefore: 90 }]);
    expect(countRinseBreaks(180, 12, false, 5, 90)).toBe(1);
  });

  it('15s rinse every 120s inserts one 15s break at the 120s brushing boundary', () => {
    const p = okProtocol(180, 12, false, 15, 120);
    expect(breakMarkers(p)).toEqual([{ duration: 15, cumulativeBrushBefore: 120 }]);
  });

  it('handles uneven sections with the 90s interval (180s chewing, 4x12s + 12x11s)', () => {
    const p = okProtocol(180, 12, true, 5, 90);
    expect(breakMarkers(p)).toEqual([{ duration: 5, cumulativeBrushBefore: 92 }]);
  });

  it('Off (0s) never inserts a rinse break', () => {
    const p = okProtocol(180, 12, true, 0, 60);
    expect(p.slots.some((s) => s.type === 'break')).toBe(false);
    expect(p.slots).toHaveLength(16);
    expect(p.computedTotalDuration).toBe(180);
    expect(countRinseBreaks(180, 12, true, 0, 60)).toBe(0);
  });

  it('never inserts a rinse at the final brushing section boundary', () => {
    // 120s brushing with a 120s interval: the mark is reached exactly at the
    // end of the final section, so the session must go straight to completion.
    const p = okProtocol(120, 12, false, 10, 120);
    expect(p.slots.some((s) => s.type === 'break')).toBe(false);
    expect(p.computedTotalDuration).toBe(120);

    // 60s total with a 60s interval is also a final-boundary collision.
    const short = okProtocol(60, 12, false, 10, 60);
    expect(short.slots.some((s) => s.type === 'break')).toBe(false);
  });

  it('supports repeating intervals while brushing remains afterward', () => {
    // 240s / 12 zones = 20s each. Legacy default: breaks after 60, 120, 180s,
    // but never after the final 240s boundary.
    const legacy = okProtocol(240, 12, false, 10, 60);
    expect(breakMarkers(legacy)).toEqual([
      { duration: 10, cumulativeBrushBefore: 60 },
      { duration: 10, cumulativeBrushBefore: 120 },
      { duration: 10, cumulativeBrushBefore: 180 },
    ]);

    // 300s / 12 zones = 25s each. Default cadence still repeats every minute
    // and stops before the final 300s boundary.
    const long = okProtocol(300, 12, false, 10, 60);
    expect(breakMarkers(long).map((b) => b.cumulativeBrushBefore)).toEqual([75, 125, 200, 250]);
    expect(long.computedTotalDuration).toBe(300);

    // A non-default interval repeats from each rinse, not from session start.
    const interval90 = okProtocol(300, 12, false, 10, 90);
    expect(breakMarkers(interval90).map((b) => b.cumulativeBrushBefore)).toEqual([100, 200]);
  });

  it('default 10s/60s matches the previous scheduler for every supported preset', () => {
    for (const total of [120, 180, 240, 300, 360]) {
      for (const zoneMode of [8, 12] as const) {
        for (const chewing of [false, true]) {
          const next = createAutoProtocol(total, zoneMode, chewing, 10, 60);
          expect(next.ok).toBe(true);
          if (!next.ok) continue;
          expect(next.value.slots).toEqual(legacySlots(total, zoneMode, chewing));
        }
      }
    }
  });

  it('accepts 3s rinse breaks in protocol validation', () => {
    const p = okProtocol(180, 12, false, 3, 60);
    expect(breakMarkers(p).length).toBeGreaterThan(0);
    expect(breakMarkers(p).every((b) => b.duration === 3)).toBe(true);
  });

  it('normalizes invalid rinse values on protocol creation', () => {
    const p = okProtocol(180, 12, false, 7, 45);
    expect(breakMarkers(p).every((b) => b.duration === 10)).toBe(true);
    expect(breakMarkers(p).every((b) => b.cumulativeBrushBefore === 60 || b.cumulativeBrushBefore === 120)).toBe(true);
  });
});

describe('Rinse settings sanitization', () => {
  it('falls back per-field when values are missing or invalid', () => {
    expect(sanitizeRinseSettings(undefined)).toEqual({ rinseDurationSec: 10, rinseIntervalSec: 60 });
    expect(sanitizeRinseSettings({})).toEqual({ rinseDurationSec: 10, rinseIntervalSec: 60 });
    expect(sanitizeRinseSettings({ rinseDurationSec: 7, rinseIntervalSec: 45 }))
      .toEqual({ rinseDurationSec: 10, rinseIntervalSec: 60 });
    expect(sanitizeRinseSettings({ rinseDurationSec: '10', rinseIntervalSec: 90 }))
      .toEqual({ rinseDurationSec: 10, rinseIntervalSec: 90 });
    expect(sanitizeRinseSettings({ rinseDurationSec: 0, rinseIntervalSec: 120 }))
      .toEqual({ rinseDurationSec: 0, rinseIntervalSec: 120 });
    expect(sanitizeRinseSettings({ rinseDurationSec: 15, rinseIntervalSec: 0 }))
      .toEqual({ rinseDurationSec: 15, rinseIntervalSec: 60 });
  });
});