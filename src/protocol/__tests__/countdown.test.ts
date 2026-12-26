import { describe, it, expect } from 'vitest';
import { SessionStateMachine } from '../StateMachine';
import {
  getCountdownColor,
  getCountdownFraction,
  formatRemainingSeconds,
  isFreshCountdown,
} from '../countdown';

class FakeClock {
  private time = 0;
  now() { return this.time; }
  advance(ms: number) { this.time += ms; }
}

const protocol = {
  id: 'test_protocol',
  name: 'Test',
  zoneMode: 12,
  slots: [
    { id: 'z1', duration: 10 },
    { id: 'z2', duration: 10 },
  ],
  chewingSurfacePass: false,
  requestedBrushingDuration: 20,
  computedTotalDuration: 20,
};

function startSession() {
  const clock = new FakeClock();
  const sm = new SessionStateMachine(clock);
  sm.start(protocol, 0);
  sm.getEvents();
  return { clock, sm };
}

describe('countdown helpers', () => {
  it('formats seconds and mm:ss consistently', () => {
    expect(formatRemainingSeconds(0)).toBe('0');
    expect(formatRemainingSeconds(5)).toBe('5');
    expect(formatRemainingSeconds(59)).toBe('59');
    expect(formatRemainingSeconds(60)).toBe('1:00');
    expect(formatRemainingSeconds(65)).toBe('1:05');
    expect(formatRemainingSeconds(125)).toBe('2:05');
  });

  it('maps remaining fraction to green, yellow, then red', () => {
    expect(getCountdownColor(1)).toBe('green');
    expect(getCountdownColor(0.51)).toBe('green');
    expect(getCountdownColor(0.5)).toBe('yellow');
    expect(getCountdownColor(0.11)).toBe('yellow');
    expect(getCountdownColor(0.1)).toBe('red');
    expect(getCountdownColor(0)).toBe('red');
  });

  it('clamps fractions from invalid or out-of-range input', () => {
    expect(getCountdownFraction({ remainingMs: 5000, phaseDurationMs: 10000 })).toBe(0.5);
    expect(getCountdownFraction({ remainingMs: 20000, phaseDurationMs: 10000 })).toBe(1);
    expect(getCountdownFraction({ remainingMs: -100, phaseDurationMs: 10000 })).toBe(0);
    expect(getCountdownFraction({ remainingMs: 0, phaseDurationMs: 0 })).toBe(0);
  });

  it('detects a fresh section reset', () => {
    expect(isFreshCountdown(null, { state: 'BRUSHING', currentZone: 'z1' })).toBe(true);
    expect(isFreshCountdown(
      { state: 'BRUSHING', currentZone: 'z1' },
      { state: 'BRUSHING', currentZone: 'z1' },
    )).toBe(false);
    expect(isFreshCountdown(
      { state: 'BRUSHING', currentZone: 'z1' },
      { state: 'BRUSHING', currentZone: 'z2' },
    )).toBe(true);
    expect(isFreshCountdown(
      { state: 'ZONE_TRANSITION', currentZone: 'z1' },
      { state: 'BRUSHING', currentZone: 'z2' },
    )).toBe(true);
  });
});

describe('countdown driven by the state machine', () => {
  it('advances green -> yellow -> red and resets green on the next section', () => {
    const { clock, sm } = startSession();

    // Prep is 0, so this tick moves into the first 10s brushing zone.
    clock.advance(3000);
    sm.tick(clock.now());
    let data = sm.getSessionData();
    expect(data.state).toBe('BRUSHING');
    expect(data.currentZone).toBe('z1');
    expect(data.remainingMs).toBeGreaterThan(0);
    expect(data.phaseDurationMs).toBe(10000);
    expect(getCountdownColor(getCountdownFraction(data))).toBe('green');

    // 6s elapsed -> 4s left (yellow).
    clock.advance(3000);
    sm.tick(clock.now());
    data = sm.getSessionData();
    expect(data.remainingMs).toBeCloseTo(4000, 10);
    expect(getCountdownColor(getCountdownFraction(data))).toBe('yellow');

    // 9.1s elapsed -> 0.9s left (red).
    clock.advance(3100);
    sm.tick(clock.now());
    data = sm.getSessionData();
    expect(data.remainingMs).toBeCloseTo(900, 10);
    expect(getCountdownColor(getCountdownFraction(data))).toBe('red');

    // Enter the transition, then the second zone: the visual must restart green.
    clock.advance(1900);
    sm.tick(clock.now());
    expect(sm.getSessionData().state).toBe('BRUSHING');
    expect(sm.getSessionData().currentZone).toBe('z2');
    data = sm.getSessionData();
    expect(getCountdownFraction(data)).toBeCloseTo(1, 5);
    expect(getCountdownColor(getCountdownFraction(data))).toBe('green');
  });

  it('freezes the countdown and ring progress while paused and resumes exactly', () => {
    const { clock, sm } = startSession();

    clock.advance(5000);
    sm.tick(clock.now()); // 5s into z1, 5s left
    const prePausePhaseDuration = sm.getSessionData().phaseDurationMs;
    expect(sm.pause().ok).toBe(true);

    const paused = sm.getSessionData();
    expect(paused.state).toBe('PAUSED');
    expect(paused.remainingMs).toBeCloseTo(5000, 10);
    const frozenFraction = getCountdownFraction(paused);

    // Time passes while paused: the ring must not move.
    clock.advance(10_000);
    sm.tick(clock.now());
    expect(sm.getSessionData().state).toBe('PAUSED');
    expect(getCountdownFraction(sm.getSessionData())).toBeCloseTo(frozenFraction, 10);

    // Resume and advance a little: progress continues from the same point and
    // the phase length is preserved so the ring does not rescale.
    expect(sm.resume().ok).toBe(true);
    const justResumed = sm.getSessionData();
    expect(justResumed.phaseDurationMs).toBeCloseTo(prePausePhaseDuration, 10);
    expect(getCountdownFraction(justResumed)).toBeCloseTo(frozenFraction, 10);
    clock.advance(2000);
    sm.tick(clock.now());
    const resumed = sm.getSessionData();
    expect(resumed.state).toBe('BRUSHING');
    expect(resumed.remainingMs).toBeCloseTo(3000, 10);
    expect(resumed.phaseDurationMs).toBeCloseTo(prePausePhaseDuration, 10);
    expect(getCountdownFraction(resumed)).toBeLessThan(frozenFraction);
  });
});