import { ZONES_8, ZONES_12, CHEWING_ZONES, ZoneDefinition } from './zones';
import {
  RinseDurationSec,
  RinseIntervalSec,
  isRinseDurationSec,
  isRinseIntervalSec,
  DEFAULT_RINSE_DURATION_SEC,
  DEFAULT_RINSE_INTERVAL_SEC,
} from '../ports';

export const MIN_ZONE_SECONDS = 5;
export const MAX_ZONE_SECONDS = 120;
export const MAX_TOTAL_SECONDS = 900;
export const GET_READY_SECONDS = 3;
export const TRANSITION_SECONDS = 1;
export const BREAK_SECONDS = 10;

/** Rinse lengths allowed in a generated protocol (0 is represented by no break slots). */
export const RINSE_BREAK_DURATIONS: readonly number[] = [3, 5, 10, 15];

export type ErrorCode = 
  | 'DURATION_NON_POSITIVE' 
  | 'DURATION_NON_INTEGER' 
  | 'DURATION_OUT_OF_RANGE' 
  | 'UNKNOWN_ZONE_ID' 
  | 'MISSING_REQUIRED_ZONE' 
  | 'DUPLICATE_ZONE' 
  | 'TOTAL_TOO_LARGE' 
  | 'IMPOSSIBLE_ALLOCATION';

export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode };

export interface Slot {
  id: string;
  duration: number;
  type?: 'brush' | 'break';
}

export interface Protocol {
  id: string;
  name: string;
  zoneMode: 8 | 12;
  slots: Slot[]; // order is implicit in array
  chewingSurfacePass: boolean;
  requestedBrushingDuration: number | null;
  computedTotalDuration: number;
}

export function allocateDuration(totalSeconds: number, slotsCount: number): Result<number[]> {
  if (totalSeconds <= 0) return { ok: false, code: 'DURATION_NON_POSITIVE' };
  if (!Number.isInteger(totalSeconds)) return { ok: false, code: 'DURATION_NON_INTEGER' };
  if (totalSeconds > MAX_TOTAL_SECONDS) return { ok: false, code: 'TOTAL_TOO_LARGE' };
  
  const base = Math.floor(totalSeconds / slotsCount);
  const r = totalSeconds % slotsCount;
  
  const durations: number[] = [];
  for (let i = 0; i < slotsCount; i++) {
    durations.push(i < r ? base + 1 : base);
  }
  
  for (const d of durations) {
    if (d < MIN_ZONE_SECONDS || d > MAX_ZONE_SECONDS) {
      return { ok: false, code: 'DURATION_OUT_OF_RANGE' };
    }
  }
  
  return { ok: true, value: durations };
}

function normalizeRinseSettings(
  rinseDurationSec: number,
  rinseIntervalSec: number,
): { rinseDurationSec: RinseDurationSec; rinseIntervalSec: RinseIntervalSec } {
  return {
    rinseDurationSec: isRinseDurationSec(rinseDurationSec)
      ? rinseDurationSec
      : DEFAULT_RINSE_DURATION_SEC,
    rinseIntervalSec: isRinseIntervalSec(rinseIntervalSec)
      ? rinseIntervalSec
      : DEFAULT_RINSE_INTERVAL_SEC,
  };
}

/**
 * Build the full slot list (brushing sections plus optional rinse breaks).
 *
 * Rinse breaks are inserted at section boundaries only. Rule 1: a duration of 0
 * produces no breaks. Rule 2: a break is never inserted at or after the final
 * brushing section, so the session goes straight to completion when the interval
 * mark is only reached by the end of the last section.
 */
function insertRinseBreaks(
  brushSlots: Slot[],
  rinseDurationSec: RinseDurationSec,
  rinseIntervalSec: RinseIntervalSec,
): Slot[] {
  if (rinseDurationSec === 0) return brushSlots.slice();

  const slots: Slot[] = [];
  let cumulative = 0;
  let nextBreakAt = rinseIntervalSec;
  let breakIndex = 0;
  // The shipped default is kept on its exact legacy cadence (60s marks measured
  // from the start, one rinse per boundary) so existing users see identical
  // sessions. Other combinations use "since the last rinse" thresholds.
  const isLegacyDefault = rinseDurationSec === 10 && rinseIntervalSec === 60;

  for (let i = 0; i < brushSlots.length; i++) {
    const slot = brushSlots[i];
    slots.push(slot);
    cumulative += slot.duration;

    // Rule 2: the last brushing section never gets a rinse after it.
    if (i === brushSlots.length - 1) continue;
    if (cumulative < nextBreakAt) continue;

    slots.push({ id: `break_${breakIndex++}`, duration: rinseDurationSec, type: 'break' });

    if (isLegacyDefault) {
      nextBreakAt += rinseIntervalSec;
      // Consume any further marks crossed by this oversized section without
      // emitting back-to-back breaks at the same boundary.
      while (nextBreakAt <= cumulative) nextBreakAt += rinseIntervalSec;
    } else {
      // Rule 3/4: the next interval is measured from this rinse in brushing time.
      nextBreakAt = cumulative + rinseIntervalSec;
    }
  }

  return slots;
}

export function createAutoProtocol(
  totalSeconds: number,
  zoneMode: 8 | 12,
  chewingEnabled: boolean,
  rinseDurationSec: number = DEFAULT_RINSE_DURATION_SEC,
  rinseIntervalSec: number = DEFAULT_RINSE_INTERVAL_SEC,
): Result<Protocol> {
  const primaryZones = zoneMode === 8 ? ZONES_8 : ZONES_12;
  const activeZones = [...primaryZones];
  if (chewingEnabled) {
    activeZones.push(...CHEWING_ZONES);
  }

  const allocation = allocateDuration(totalSeconds, activeZones.length);
  if (!allocation.ok) return allocation;

  const rinse = normalizeRinseSettings(rinseDurationSec, rinseIntervalSec);

  // Brushing zones first, then configurable rinse breaks are inserted after the
  // section boundary where cumulative brushing time reaches the interval.
  const brushSlots: Slot[] = activeZones.map((zone, i) => ({
    id: zone.id,
    duration: allocation.value[i],
    type: 'brush' as const,
  }));
  const slots = insertRinseBreaks(brushSlots, rinse.rinseDurationSec, rinse.rinseIntervalSec);

  const isDefaultRinse = rinse.rinseDurationSec === 10 && rinse.rinseIntervalSec === 60;
  const rinseSuffix = isDefaultRinse ? '' : `_rinse_${rinse.rinseDurationSec}_${rinse.rinseIntervalSec}`;

  return validateProtocol({
    id: `auto_${totalSeconds}_${zoneMode}_${chewingEnabled}${rinseSuffix}`,
    name: `Auto ${totalSeconds}s`,
    zoneMode,
    slots,
    chewingSurfacePass: chewingEnabled,
    requestedBrushingDuration: totalSeconds,
    computedTotalDuration: totalSeconds // validated in validateProtocol
  });
}

/** Number of rinse breaks a session with these settings would contain. */
export function countRinseBreaks(
  totalSeconds: number,
  zoneMode: 8 | 12,
  chewingEnabled: boolean,
  rinseDurationSec: number,
  rinseIntervalSec: number,
): number {
  const rinse = normalizeRinseSettings(rinseDurationSec, rinseIntervalSec);
  if (rinse.rinseDurationSec === 0) return 0;

  const primaryZones = zoneMode === 8 ? ZONES_8 : ZONES_12;
  const activeZones = chewingEnabled ? [...primaryZones, ...CHEWING_ZONES] : [...primaryZones];
  const allocation = allocateDuration(totalSeconds, activeZones.length);
  if (!allocation.ok) return 0;

  const brushSlots: Slot[] = activeZones.map((zone, i) => ({
    id: zone.id,
    duration: allocation.value[i],
    type: 'brush' as const,
  }));
  return insertRinseBreaks(brushSlots, rinse.rinseDurationSec, rinse.rinseIntervalSec)
    .filter((slot) => slot.type === 'break').length;
}

export function validateProtocol(protocol: Protocol): Result<Protocol> {
  // Validate total computed (rinse breaks are extra session time, not brushing time)
  let brushingTotal = 0;
  const seenIds = new Set<string>();
  
  for (const slot of protocol.slots) {
    if (!Number.isInteger(slot.duration)) return { ok: false, code: 'DURATION_NON_INTEGER' };
    // Rinse breaks are intentionally shorter than brushing zones; 3s is a
    // valid configured rinse length, so the brushing minimum does not apply.
    const validBreakDuration = slot.type === 'break'
      && RINSE_BREAK_DURATIONS.includes(slot.duration);
    if (slot.type === 'break' && !validBreakDuration) {
      return { ok: false, code: 'DURATION_OUT_OF_RANGE' };
    }
    if (slot.type !== 'break' && (slot.duration < MIN_ZONE_SECONDS || slot.duration > MAX_ZONE_SECONDS)) {
      return { ok: false, code: 'DURATION_OUT_OF_RANGE' };
    }
    
    if (seenIds.has(slot.id)) return { ok: false, code: 'DUPLICATE_ZONE' };
    seenIds.add(slot.id);
    
    if (slot.type !== 'break') brushingTotal += slot.duration;
  }
  
  if (protocol.requestedBrushingDuration !== null && brushingTotal !== protocol.requestedBrushingDuration) {
    return { ok: false, code: 'IMPOSSIBLE_ALLOCATION' };
  }
  
  if (brushingTotal > MAX_TOTAL_SECONDS) {
    return { ok: false, code: 'TOTAL_TOO_LARGE' };
  }
  
  // Validate zone IDs against mode (rinse break slots are exempt)
  const validPrimaryZones = protocol.zoneMode === 8 ? ZONES_8 : ZONES_12;
  const validIds = new Set([...validPrimaryZones.map(z => z.id)]);
  if (protocol.chewingSurfacePass) {
    CHEWING_ZONES.forEach(z => validIds.add(z.id));
  }
  
  for (const slot of protocol.slots) {
    if (slot.id.startsWith('break_')) continue;
    if (!validIds.has(slot.id)) return { ok: false, code: 'UNKNOWN_ZONE_ID' };
  }
  
  for (const z of validPrimaryZones) {
    if (!seenIds.has(z.id)) return { ok: false, code: 'MISSING_REQUIRED_ZONE' };
  }
  if (protocol.chewingSurfacePass) {
    for (const z of CHEWING_ZONES) {
      if (!seenIds.has(z.id)) return { ok: false, code: 'MISSING_REQUIRED_ZONE' };
    }
  }
  
  return { ok: true, value: { ...protocol, computedTotalDuration: brushingTotal } };
}
