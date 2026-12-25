import { describe, it, expect } from 'vitest';
import { ALL_TEETH, Surface, POSTERIOR_TEETH_UR, POSTERIOR_TEETH_UL, POSTERIOR_TEETH_LL, POSTERIOR_TEETH_LR } from '../anatomy';
import { ZONES_8, ZONES_12, CHEWING_ZONES } from '../zones';
import { createAutoProtocol, validateProtocol, allocateDuration, BREAK_SECONDS } from '../allocation';

// Rinses are extra session time on top of the brushing duration: one 10s break
// after every full minute of brushing, as long as more brushing remains.
function expectedBreaks(totalSeconds: number): number {
  return Math.floor((totalSeconds - 1) / 60);
}
function brushSlotsOf(slots: Array<{ type: string; duration: number }>) {
  return slots.filter((s) => s.type !== 'break');
}
function breakSlotsOf(slots: Array<{ type: string; duration: number }>) {
  return slots.filter((s) => s.type === 'break');
}

describe('Anatomy invariants', () => {
  it('has exactly 28 teeth', () => {
    expect(ALL_TEETH).toHaveLength(28);
    const unique = new Set(ALL_TEETH);
    expect(unique.size).toBe(28);
  });
});

describe('Zone coverage', () => {
  function getPairs(zones: typeof ZONES_8) {
    const pairs = new Set<string>();
    zones.forEach(zone => {
      zone.toothIds.forEach(t => {
        zone.surfaces.forEach(s => {
          const pair = `${t}:${s}`;
          if (pairs.has(pair)) throw new Error(`Duplicate pair: ${pair}`);
          pairs.add(pair);
        });
      });
    });
    return pairs;
  }

  it('12-zone mode covers exactly 56 pairs once', () => {
    const pairs = getPairs(ZONES_12);
    expect(pairs.size).toBe(56);
    ALL_TEETH.forEach(t => {
      expect(pairs.has(`${t}:outer`)).toBe(true);
      expect(pairs.has(`${t}:inner`)).toBe(true);
    });
  });

  it('8-zone mode covers exactly 56 pairs once', () => {
    const pairs = getPairs(ZONES_8);
    expect(pairs.size).toBe(56);
    ALL_TEETH.forEach(t => {
      expect(pairs.has(`${t}:outer`)).toBe(true);
      expect(pairs.has(`${t}:inner`)).toBe(true);
    });
  });

  it('8-zone equals 12-zone set', () => {
    const p12 = getPairs(ZONES_12);
    const p8 = getPairs(ZONES_8);
    expect(p12).toEqual(p8);
  });

  it('Chewing pass covers 16 posterior teeth', () => {
    const pairs = getPairs(CHEWING_ZONES);
    expect(pairs.size).toBe(16);
    const posteriors = [...POSTERIOR_TEETH_UR, ...POSTERIOR_TEETH_UL, ...POSTERIOR_TEETH_LR, ...POSTERIOR_TEETH_LL];
    expect(posteriors).toHaveLength(16);
    posteriors.forEach(t => {
      expect(pairs.has(`${t}:chewing`)).toBe(true);
    });
  });
});

describe('Timing vectors', () => {
  const cases12NoChewing: Array<[number, number]> = [
    [120, 10], [180, 15], [240, 20], [300, 25], [360, 30],
  ];
  cases12NoChewing.forEach(([totalSec, zoneSec]) => {
    it(`12 zones: ${totalSec} -> ${zoneSec}s each (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 12, false);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        expect(brush.length).toBe(12);
        expect(brush.every((s) => s.duration === zoneSec)).toBe(true);
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
        expect(p.value.computedTotalDuration).toBe(totalSec);
      }
    });
  });

  const cases12Chewing: Array<[number, number, number]> = [
    [120, 8, 7],   // first 8 slots = 8s, last 8 = 7s
    [180, 12, 11], // first 4 = 12s, last 12 = 11s
    [240, 15, 15], // all 15s
    [300, 19, 18], // first 12 = 19s, last 4 = 18s
    [360, 23, 22], // first 8 = 23s, last 8 = 22s
  ];
  cases12Chewing.forEach(([totalSec, firstSec, restSec]) => {
    it(`12 zones + chewing: ${totalSec} -> ${firstSec}s then ${restSec}s (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 12, true);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        const split = totalSec === 120 ? 8 : totalSec === 180 ? 4 : totalSec === 300 ? 12 : totalSec === 360 ? 8 : brush.length;
        expect(brush.slice(0, split).every((s) => s.duration === firstSec)).toBe(true);
        expect(brush.slice(split).every((s) => s.duration === restSec)).toBe(true);
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
        expect(p.value.computedTotalDuration).toBe(totalSec);
      }
    });
  });

  const cases8NoChewing: Array<[number, number | [number, number]]> = [
    [120, 15],
    [180, [23, 22]], // first 4 = 23s, last 4 = 22s
    [240, 30],
    [300, [38, 37]], // first 4 = 38s, last 4 = 37s
    [360, 45],
  ];
  cases8NoChewing.forEach(([totalSec, zoneSec]) => {
    it(`8 zones: ${totalSec} -> ${Array.isArray(zoneSec) ? zoneSec.join(' then ') : zoneSec + 's each'} (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 8, false);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        expect(brush.length).toBe(8);
        if (Array.isArray(zoneSec)) {
          expect(brush.slice(0, 4).every((s) => s.duration === zoneSec[0])).toBe(true);
          expect(brush.slice(4).every((s) => s.duration === zoneSec[1])).toBe(true);
        } else {
          expect(brush.every((s) => s.duration === zoneSec)).toBe(true);
        }
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
        expect(p.value.computedTotalDuration).toBe(totalSec);
      }
    });
  });

  it('8 zones + chewing: 120 -> 10s each (+1 rinse break)', () => {
    const p = createAutoProtocol(120, 8, true);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const brush = brushSlotsOf(p.value.slots);
      const breaks = breakSlotsOf(p.value.slots);
      expect(brush.length).toBe(12);
      expect(brush.every((s) => s.duration === 10)).toBe(true);
      expect(breaks.length).toBe(1);
      expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
      expect(p.value.computedTotalDuration).toBe(120);
    }
  });
});

describe('Rinse break placement', () => {
  it('inserts one 10s break after the 6th zone of a 120s 12-zone protocol', () => {
    const p = createAutoProtocol(120, 12, false);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const breakIdx = p.value.slots.findIndex((s) => s.type === 'break');
      expect(breakIdx).toBe(6);
      expect(p.value.slots[breakIdx]).toEqual({ id: 'break_0', duration: 10, type: 'break' });
    }
  });

  it('inserts two 10s breaks for a 180s 12-zone protocol', () => {
    const p = createAutoProtocol(180, 12, false);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const breaks = p.value.slots.filter((s) => s.type === 'break');
      expect(breaks.map((b) => b.id)).toEqual(['break_0', 'break_1']);
      expect(breaks.every((b) => b.duration === 10)).toBe(true);
    }
  });

  it('inserts no break when brushing time is under a minute', () => {
    const p = createAutoProtocol(60, 12, false);
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.value.slots.every((s) => s.type !== 'break')).toBe(true);
      expect(p.value.computedTotalDuration).toBe(60);
    }
  });
});

describe('Validation', () => {
  it('Validates custom protocol successfully', () => {
    const slots = [
      { id: 'upper_right_outer', duration: 20 },
      { id: 'upper_front_outer', duration: 10 },
      { id: 'upper_left_outer', duration: 20 },
      { id: 'lower_right_outer', duration: 20 },
      { id: 'lower_front_outer', duration: 10 },
      { id: 'lower_left_outer', duration: 20 },
      { id: 'upper_right_inner', duration: 15 },
      { id: 'upper_front_inner', duration: 15 },
      { id: 'upper_left_inner', duration: 15 },
      { id: 'lower_right_inner', duration: 15 },
      { id: 'lower_front_inner', duration: 15 },
      { id: 'lower_left_inner', duration: 15 },
    ];
    const p = validateProtocol({
      id: 'custom',
      name: 'Custom',
      zoneMode: 12,
      slots,
      chewingSurfacePass: false,
      requestedBrushingDuration: 190,
      computedTotalDuration: 0,
    });
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.value.computedTotalDuration).toBe(190);
  });

  it('Rejects non-integer duration', () => {
    const p = createAutoProtocol(120.5, 12, false);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.code).toBe('DURATION_NON_INTEGER');
  });

  it('Rejects duration out of range', () => {
    const p = createAutoProtocol(40, 12, false); // 40/12 = 3.33 < MIN_ZONE_SECONDS (5)
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.code).toBe('DURATION_OUT_OF_RANGE');
  });
});

// ─── V2 Tests ────────────────────────────────────────────────────────────────

describe('V2 — Surface coverage', () => {
  it('28 outer + 28 inner + 16 chewing = 72 total addressable surfaces', () => {
    // outer/inner for every tooth
    expect(ALL_TEETH.length).toBe(28);
    const posteriors = [...POSTERIOR_TEETH_UR, ...POSTERIOR_TEETH_UL, ...POSTERIOR_TEETH_LR, ...POSTERIOR_TEETH_LL];
    expect(posteriors.length).toBe(16);
    const total = ALL_TEETH.length * 2 + posteriors.length;
    expect(total).toBe(72);
  });
});

describe('V2 — 12-zone three-surface timing', () => {
  const cases: Array<[number, number, number, number, number]> = [
    // [totalSec, nSlots, base, remainder, +1slots]
    [120, 16,  7, 8,  8],  // 7*8 + 8*8 = 56+64=120  — base=7 r=8 → first 8 get 8
    [180, 16, 11, 4,  4],  // 11*12 + 12*4 = 132+48=180 — base=11 r=4
    [240, 16, 15, 0, 16],  // 15*16 = 240
    [300, 16, 18, 12, 12], // 18*4 + 19*12 = 72+228=300 — base=18 r=12
    [360, 16, 22, 8,  8],  // 22*8 + 23*8 = 176+184=360
  ];

  cases.forEach(([totalSec]) => {
    it(`${totalSec}s / 16 brushing slots sums exactly to ${totalSec} (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 12, true);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        const brushSum = brush.reduce((a, s) => a + s.duration, 0);
        expect(brushSum).toBe(totalSec);
        expect(brush.length).toBe(16);
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
        p.value.slots.forEach(s => expect(s.duration).toBeGreaterThanOrEqual(5));
      }
    });
  });
});

describe('V2 — 8-zone three-surface timing (12 slots)', () => {
  [120, 180, 240, 300, 360].forEach(totalSec => {
    it(`${totalSec}s / 12 brushing slots sums exactly to ${totalSec} (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 8, true);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        const brushSum = brush.reduce((a, s) => a + s.duration, 0);
        expect(brushSum).toBe(totalSec);
        expect(brush.length).toBe(12);
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
        p.value.slots.forEach(s => expect(s.duration).toBeGreaterThanOrEqual(5));
      }
    });
  });
});

describe('V2 — 12-zone side-only timing (12 slots)', () => {
  [120, 180, 240, 300, 360].forEach(totalSec => {
    it(`${totalSec}s / 12 brushing slots sums to ${totalSec} (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 12, false);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        const brushSum = brush.reduce((a, s) => a + s.duration, 0);
        expect(brushSum).toBe(totalSec);
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
        p.value.slots.forEach(s => expect(s.duration).toBeGreaterThanOrEqual(5));
      }
    });
  });
});

describe('V2 — 8-zone side-only timing (8 slots)', () => {
  [120, 180, 240, 300, 360].forEach(totalSec => {
    it(`${totalSec}s / 8 brushing slots sums to ${totalSec} (+${expectedBreaks(totalSec)} rinse break)`, () => {
      const p = createAutoProtocol(totalSec, 8, false);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const brush = brushSlotsOf(p.value.slots);
        const breaks = breakSlotsOf(p.value.slots);
        const brushSum = brush.reduce((a, s) => a + s.duration, 0);
        expect(brushSum).toBe(totalSec);
        expect(breaks.length).toBe(expectedBreaks(totalSec));
        expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
      }
    });
  });
});

describe('V2 — Chewing zones contain only posterior teeth', () => {
  it('CHEWING_ZONES contain exactly 16 posterior tooth-surface pairs', () => {
    let count = 0;
    CHEWING_ZONES.forEach(z => {
      expect(z.surfaces).toEqual(['chewing']);
      expect(z.toothIds.length).toBe(4);
      count += z.toothIds.length;
    });
    expect(count).toBe(16);
  });

  it('12-zone + chewing generates all 4 chewing zone IDs exactly once', () => {
    const p = createAutoProtocol(240, 12, true);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const ids = p.value.slots.map(s => s.id);
      ['upper_right_chewing','upper_left_chewing','lower_left_chewing','lower_right_chewing'].forEach(id => {
        expect(ids.filter(x => x === id).length).toBe(1);
      });
    }
  });
});

describe('V2 — 240s / 4 min exact allocation', () => {
  // 240s of brushing gets 3 rinse breaks (after minutes 1, 2 and 3).
  it('12 zones no chewing: 20s each (+3 rinse breaks)', () => {
    const p = createAutoProtocol(240, 12, false);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const brush = brushSlotsOf(p.value.slots);
      const breaks = breakSlotsOf(p.value.slots);
      expect(brush.every((s) => s.duration === 20)).toBe(true);
      expect(breaks.length).toBe(3);
      expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
      expect(p.value.computedTotalDuration).toBe(240);
    }
  });
  it('12 zones + chewing (16 slots): 15s each (+3 rinse breaks)', () => {
    const p = createAutoProtocol(240, 12, true);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const brush = brushSlotsOf(p.value.slots);
      const breaks = breakSlotsOf(p.value.slots);
      expect(brush.every((s) => s.duration === 15)).toBe(true);
      expect(breaks.length).toBe(3);
      expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
      expect(p.value.computedTotalDuration).toBe(240);
    }
  });
  it('8 zones no chewing: 30s each (+3 rinse breaks)', () => {
    const p = createAutoProtocol(240, 8, false);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const brush = brushSlotsOf(p.value.slots);
      const breaks = breakSlotsOf(p.value.slots);
      expect(brush.every((s) => s.duration === 30)).toBe(true);
      expect(breaks.length).toBe(3);
      expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
      expect(p.value.computedTotalDuration).toBe(240);
    }
  });
  it('8 zones + chewing (12 slots): 20s each (+3 rinse breaks)', () => {
    const p = createAutoProtocol(240, 8, true);
    expect(p.ok).toBe(true);
    if (p.ok) {
      const brush = brushSlotsOf(p.value.slots);
      const breaks = breakSlotsOf(p.value.slots);
      expect(brush.every((s) => s.duration === 20)).toBe(true);
      expect(breaks.length).toBe(3);
      expect(breaks.every((s) => s.duration === BREAK_SECONDS)).toBe(true);
      expect(p.value.computedTotalDuration).toBe(240);
    }
  });
});
