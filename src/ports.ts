export interface VoicePort {
  speak(text: string): Promise<void>;
  stop(): void;
  prime?(): void;
}

export interface SoundPort {
  playChime(): void;
  playTick(): void;
  prime?(): void;
}

export interface HapticPort {
  pulse(): void;
}

export interface KeepAwakePort {
  acquire(): Promise<void>;
  release(): Promise<void>;
}

export interface Settings {
  duration: number;
  zoneMode: 8 | 12;
  chewing: boolean;
  voice: boolean;
  sound: boolean;
  countdownSound: boolean;
  haptics: boolean;
  cameraMode: 'auto' | 'manual';
  reducedAnimation: boolean;
  /** Seconds to wait before the first brushing zone starts (apply toothpaste). 0 = start immediately. */
  getReadyDelaySeconds: number;

  /** Rinse break length in seconds. 0 disables rinse breaks entirely. */
  rinseDurationSec: RinseDurationSec;
  /** Brushing time between rinse breaks. */
  rinseIntervalSec: RinseIntervalSec;

  /** Testing mode: turns the "Next Section" card into a skip button. */
  testingMode: boolean;
}

export type RinseDurationSec = 0 | 3 | 5 | 10 | 15;
export type RinseIntervalSec = 60 | 90 | 120;

export const RINSE_DURATION_OPTIONS: readonly RinseDurationSec[] = [0, 3, 5, 10, 15];
export const RINSE_INTERVAL_OPTIONS: readonly RinseIntervalSec[] = [60, 90, 120];

export const DEFAULT_RINSE_DURATION_SEC: RinseDurationSec = 10;
export const DEFAULT_RINSE_INTERVAL_SEC: RinseIntervalSec = 60;

export function isRinseDurationSec(value: unknown): value is RinseDurationSec {
  return value === 0 || value === 3 || value === 5 || value === 10 || value === 15;
}

export function isRinseIntervalSec(value: unknown): value is RinseIntervalSec {
  return value === 60 || value === 90 || value === 120;
}

export interface RinseSettings {
  rinseDurationSec: RinseDurationSec;
  rinseIntervalSec: RinseIntervalSec;
}

/**
 * Per-field validation with safe defaults. Missing, corrupted, or out-of-range
 * values fall back to the shipped defaults so old `clinic_settings` payloads
 * migrate without crashing.
 */
export function sanitizeRinseSettings(input: Partial<Settings> | null | undefined): RinseSettings {
  const duration = input?.rinseDurationSec;
  const interval = input?.rinseIntervalSec;
  return {
    rinseDurationSec: isRinseDurationSec(duration) ? duration : DEFAULT_RINSE_DURATION_SEC,
    rinseIntervalSec: isRinseIntervalSec(interval) ? interval : DEFAULT_RINSE_INTERVAL_SEC,
  };
}

export interface SettingsStore {
  load(): Promise<Settings>;
  save(settings: Settings): Promise<void>;
}

// Fakes
export class FakeVoicePort implements VoicePort {
  async speak(text: string) { console.log(`[Voice] ${text}`); }
  stop() { console.log(`[Voice Stop]`); }
}

export class FakeSoundPort implements SoundPort {
  playChime() { console.log(`[Sound] Chime`); }
  playTick() { console.log(`[Sound] Tick`); }
}

export class FakeHapticPort implements HapticPort {
  pulse() { console.log(`[Haptic] Pulse`); }
}

export class FakeKeepAwakePort implements KeepAwakePort {
  async acquire() { console.log(`[KeepAwake] Acquire`); }
  async release() { console.log(`[KeepAwake] Release`); }
}

export class InMemorySettingsStore implements SettingsStore {
  private settings: Settings = {
    duration: 180,
    zoneMode: 12,
    chewing: false,
    voice: true,
    sound: true,
    countdownSound: false,
    haptics: true,
    cameraMode: 'auto',
    reducedAnimation: false,
    getReadyDelaySeconds: 30,
    rinseDurationSec: DEFAULT_RINSE_DURATION_SEC,
    rinseIntervalSec: DEFAULT_RINSE_INTERVAL_SEC,
    testingMode: false,
  };
  async load() {
    const settings = { ...this.settings };
    return { ...settings, ...sanitizeRinseSettings(settings) };
  }
  async save(settings: Settings) { this.settings = { ...settings }; }
}
