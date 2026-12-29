import { MouthView } from './MouthView';
import { Capacitor } from '@capacitor/core';
import confetti from 'canvas-confetti';
import { SessionStateMachine } from './protocol/StateMachine';
import { BrushingController } from './BrushingController';
import { LocalStorageSettingsStore, WebVoicePort, WebSoundPort, WebHapticPort, WebKeepAwakePort } from './adapters';
import {
  RINSE_DURATION_OPTIONS,
  RINSE_INTERVAL_OPTIONS,
  RinseDurationSec,
  RinseIntervalSec,
} from './ports';
import { createAutoProtocol, countRinseBreaks } from './protocol/allocation';
import { SessionData } from './protocol/StateMachine';
import { ZONES_12, ZONES_8, CHEWING_ZONES } from './protocol/zones';
import {
  COUNTDOWN_COLORS,
  getCountdownColor,
  getCountdownFraction,
  formatRemainingSeconds,
} from './protocol/countdown';

const COUNTDOWN_RING_R = 20;
const COUNTDOWN_CIRCUMFERENCE = 2 * Math.PI * COUNTDOWN_RING_R;

class ClockAdapter {
  now() { return performance.now(); }
}

async function init() {
  const container = document.getElementById('app')!;
  
  // Keep the app in document flow so screens can grow and scroll naturally.
  container.style.position = 'relative';
  container.style.width = '100%';

  const mouthViewContainer = document.createElement('div');
  mouthViewContainer.id = 'mouth-view-container';
  mouthViewContainer.style.width = '100%';
  mouthViewContainer.style.height = '100vh';
  mouthViewContainer.style.height = '100dvh';
  mouthViewContainer.style.position = 'fixed';
  mouthViewContainer.style.inset = '0';
  mouthViewContainer.style.zIndex = '1';
  mouthViewContainer.style.touchAction = 'pan-y';
  container.appendChild(mouthViewContainer);

  // Small forced layout to ensure clientWidth/clientHeight are non-zero before Three.js reads them
  mouthViewContainer.getBoundingClientRect();

  const mouthView = new MouthView(mouthViewContainer);
  (window as any).mouthView = mouthView;
  (window as any).ZONES = {};
  [...ZONES_12, ...ZONES_8, ...CHEWING_ZONES].forEach(z => {
      (window as any).ZONES[z.id] = true;
  });

  const uiLayer = document.createElement('div');
  uiLayer.id = 'ui-layer';
  uiLayer.style.position = 'relative';
  uiLayer.style.width = '100%';
  uiLayer.style.minHeight = '100vh';
  uiLayer.style.minHeight = '100dvh';
  uiLayer.style.zIndex = '10';
  uiLayer.style.pointerEvents = 'none';
  container.appendChild(uiLayer);

  const store = new LocalStorageSettingsStore();
  let settings = await store.load();
  
  mouthView.setCameraMode(settings.cameraMode);
  mouthView.setReducedMotion(settings.reducedAnimation);
  
  const clock = new ClockAdapter();
  const sm = new SessionStateMachine(clock);
  const voice = new WebVoicePort();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch (e) {}
  }
  const sound = new WebSoundPort();
  const haptics = new WebHapticPort();
  const keepAwake = new WebKeepAwakePort();
  
  let controller: BrushingController | null = null;
  let lastNextSectionTap = 0; // debounce timestamp for testing-mode next-section skips

  function renderUI(html: string) {
    uiLayer.innerHTML = html;
  }
  
  function zoneLabel(zoneId: string): string {
    if (zoneId?.startsWith('break_')) return 'Rinse break';
    const labels: Record<string, string> = {
      'upper_right_outer':   'Upper right — outside',
      'upper_front_outer':   'Upper front — outside',
      'upper_left_outer':    'Upper left — outside',
      'lower_right_outer':   'Lower right — outside',
      'lower_front_outer':   'Lower front — outside',
      'lower_left_outer':    'Lower left — outside',
      // NOTE: Inside labels intentionally swapped to match mirrored inside animation. Do not revert without fixing animation.
      // Zone IDs and step order are unchanged; only the user-facing inside labels are swapped.
      'upper_right_inner':   'Upper left — inside',
      'upper_front_inner':   'Upper front — inside',
      'upper_left_inner':    'Upper right — inside',
      'lower_right_inner':   'Lower left — inside',
      'lower_front_inner':   'Lower front — inside',
      'lower_left_inner':    'Lower right — inside',
      'upper_right_chewing': 'Upper right — chewing surface',
      'upper_left_chewing':  'Upper left — chewing surface',
      'lower_right_chewing': 'Lower right — chewing surface',
      'lower_left_chewing':  'Lower left — chewing surface',
      'q_upper_right_outer': 'Upper right — outside',
      'q_upper_left_outer':  'Upper left — outside',
      'q_lower_right_outer': 'Lower right — outside',
      'q_lower_left_outer':  'Lower left — outside',
      // NOTE: Inside labels intentionally swapped to match mirrored inside animation. Do not revert without fixing animation.
      // Zone IDs are unchanged: these labels describe the side shown by the inner animation.
      'q_upper_right_inner': 'Upper left — inside',
      'q_upper_left_inner':  'Upper right — inside',
      'q_lower_right_inner': 'Lower left — inside',
      'q_lower_left_inner':  'Lower right — inside',
    };
    return labels[zoneId] ?? zoneId.replace(/_/g, ' ');
  }

  function sectionCount(): number {
    return settings.chewing ? settings.zoneMode + 4 : settings.zoneMode;
  }

  function rinseIntervalLabel(seconds: RinseIntervalSec): string {
    return seconds === 60 ? '1 min' : seconds === 90 ? '1.5 min' : '2 min';
  }

  function rinseDurationLabel(seconds: RinseDurationSec): string {
    return seconds === 0 ? 'Off' : `${seconds}s`;
  }

  function rinseHomeText(): string {
    if (settings.rinseDurationSec === 0) return '';
    const count = countRinseBreaks(
      settings.duration,
      settings.zoneMode,
      settings.chewing,
      settings.rinseDurationSec,
      settings.rinseIntervalSec,
    );
    if (count === 0) {
      // Preserve the old home-screen silence for the shipped 10s/1min default
      // when a full interval does not fit in the session.
      if (settings.rinseDurationSec === 10 && settings.rinseIntervalSec === 60) return '';
      return ` &middot; ${settings.rinseDurationSec}s rinse every ${rinseIntervalLabel(settings.rinseIntervalSec)} (no break fits)`;
    }
    const cadence = settings.rinseIntervalSec === 60
      ? 'after each minute'
      : `every ${rinseIntervalLabel(settings.rinseIntervalSec)}`;
    return ` &middot; ${settings.rinseDurationSec}s rinse break ${cadence} (${count})`;
  }

  const rinseDurationOptions = RINSE_DURATION_OPTIONS.map((value) => ({
    value,
    label: rinseDurationLabel(value),
  }));
  const rinseIntervalOptions = RINSE_INTERVAL_OPTIONS.map((value) => ({
    value,
    label: rinseIntervalLabel(value),
  }));

  function segmentedRinseOptions(
    name: string,
    options: readonly { value: number; label: string }[],
    selected: number,
    disabled: boolean,
    groupLabel: string,
  ): string {
    return `
      <div role="radiogroup" aria-label="${groupLabel}" aria-disabled="${disabled}" id="${name}-group" style="display:flex; flex-wrap:wrap; gap:8px; ${disabled ? 'opacity:0.45; filter:grayscale(1); pointer-events:none;' : ''}">
        ${options.map((option) => {
          const isSelected = option.value === selected;
          return `
            <label style="flex:1 1 auto; min-width:74px; box-sizing:border-box; display:flex; align-items:center; justify-content:center; gap:8px; padding:11px 10px; border:2px solid ${isSelected ? '#007bff' : '#ccc'}; border-radius:10px; background:${isSelected ? '#eaf2ff' : 'white'}; color:${disabled ? '#9ca3af' : '#111827'}; font-size:14px; font-weight:600; cursor:${disabled ? 'not-allowed' : 'pointer'};">
              <input type="radio" name="${name}" value="${option.value}" ${isSelected ? 'checked' : ''} ${disabled ? 'disabled' : ''} style="margin:0; accent-color:#007bff;">
              ${option.label}
            </label>`;
        }).join('')}
      </div>`;
  }

  function syncRinseIntervalState(): void {
    const durationInput = document.querySelector('input[name="rinse-duration"]:checked') as HTMLInputElement | null;
    const intervalInput = document.querySelector('input[name="rinse-interval"]:checked') as HTMLInputElement | null;
    const off = durationInput?.value === '0';
    const group = document.getElementById('rinse-interval-group') as HTMLElement | null;
    if (!group) return;

    group.querySelectorAll('input[name="rinse-interval"]').forEach((input) => {
      (input as HTMLInputElement).disabled = off;
    });
    group.style.opacity = off ? '0.45' : '1';
    group.style.filter = off ? 'grayscale(1)' : 'none';
    group.style.pointerEvents = off ? 'none' : 'auto';
    group.setAttribute('aria-disabled', String(off));

    const status = document.getElementById('rinse-status');
    if (status) {
      status.textContent = off
        ? 'Rinse breaks are off. No rinse breaks will be inserted.'
        : `${Number(durationInput?.value ?? 10)}s rinse every ${rinseIntervalLabel((intervalInput ? Number(intervalInput.value) : 60) as RinseIntervalSec)}.`;
    }
  }

  function countdownOffset(data: SessionData): number {
    return COUNTDOWN_CIRCUMFERENCE * (1 - getCountdownFraction(data));
  }

  function countdownColor(data: SessionData): string {
    return COUNTDOWN_COLORS[getCountdownColor(getCountdownFraction(data))];
  }

  function countdownButtonHTML(data: SessionData): string {
    return `
      <button id="btn-pause" class="pause-countdown" type="button"
        style="--countdown-color:${countdownColor(data)}"
        aria-label="Pause brushing, ${formatRemainingSeconds(data.remainingSeconds)} remaining">
        <span class="pause-ring" aria-hidden="true">
          <svg viewBox="0 0 48 48" focusable="false">
            <circle class="ring-track" cx="24" cy="24" r="20"></circle>
            <circle class="ring-progress" id="countdown-ring" cx="24" cy="24" r="20"
              stroke-dasharray="${COUNTDOWN_CIRCUMFERENCE.toFixed(3)}"
              stroke-dashoffset="${countdownOffset(data).toFixed(3)}"></circle>
          </svg>
          <svg class="pause-icon" viewBox="0 0 16 16" focusable="false">
            <rect x="4" y="3" width="3.2" height="10" rx="1.1"></rect>
            <rect x="8.8" y="3" width="3.2" height="10" rx="1.1"></rect>
          </svg>
        </span>
        <span class="pause-copy">
          <span class="pause-label">Pause</span>
          <span class="pause-time"><span id="remaining-seconds">${formatRemainingSeconds(data.remainingSeconds)}</span></span>
        </span>
      </button>
    `;
  }

  function pausedCountdownHTML(data: SessionData): string {
    return `
      <div class="paused-countdown" style="--countdown-color:${countdownColor(data)}">
        <span class="paused-ring" aria-hidden="true">
          <svg viewBox="0 0 48 48" focusable="false">
            <circle class="ring-track" cx="24" cy="24" r="20"></circle>
            <circle class="ring-progress is-frozen" cx="24" cy="24" r="20"
              stroke-dasharray="${COUNTDOWN_CIRCUMFERENCE.toFixed(3)}"
              stroke-dashoffset="${countdownOffset(data).toFixed(3)}"></circle>
          </svg>
        </span>
        <span class="paused-copy">
          <span class="paused-eyebrow">Time paused</span>
          <span class="paused-time">${formatRemainingSeconds(data.remainingSeconds)} left</span>
        </span>
      </div>
    `;
  }

  function updateCountdownUI(data: SessionData): void {
    const ring = document.getElementById('countdown-ring') as SVGCircleElement | null;
    const button = document.getElementById('btn-pause') as HTMLButtonElement | null;
    const time = document.getElementById('remaining-seconds');
    if (!ring || !button || !time) return;

    ring.style.strokeDashoffset = String(countdownOffset(data));
    button.style.setProperty('--countdown-color', countdownColor(data));
    time.textContent = formatRemainingSeconds(data.remainingSeconds);
    button.setAttribute(
      'aria-label',
      `Pause brushing, ${formatRemainingSeconds(data.remainingSeconds)} remaining`,
    );
  }

  function showHome() {
    mouthViewContainer.style.visibility = 'hidden';
    mouthView.resetCamera();
    mouthView.clearHighlight();

    const mins  = Math.floor(settings.duration / 60);
    const sects = sectionCount();

    renderUI(`
      <div class="ui-screen" style="background:white; display:flex; flex-direction:column; align-items:center; justify-content:center; font-family:sans-serif; pointer-events:auto;">
        <h1 style="margin-bottom:4px;">&#129463; Toothbrush Clinic</h1>
        <p style="color:#555; margin:4px 0 20px;">${mins} min &middot; ${sects} sections${settings.chewing ? ' &middot; chewing surfaces' : ''}${rinseHomeText()}</p>
        <button id="btn-start" style="padding:16px 40px; font-size:22px; margin:8px; border-radius:10px; border:none; background:#007bff; color:white; width:80%;">Start Brushing</button>
        <button id="btn-settings" style="padding:14px 40px; font-size:18px; margin:8px; border-radius:10px; border:1px solid #ccc; background:white; width:80%;">&#9881; Settings</button>
      </div>
    `);

    document.getElementById('btn-start')!.onclick = startBrushing;
    document.getElementById('btn-settings')!.onclick = () => showParentGate(showSettings);
  }

  function showParentGate(onSuccess: () => void) {
    renderUI(`
      <div class="ui-screen" style="background: white; display:flex; flex-direction:column; align-items:center; justify-content:center; font-family:sans-serif; pointer-events: auto;">
        <h2>Parent Gate</h2>
        <p>What is 2 + 3?</p>
        <div>
          <button class="ans" data-val="4" style="padding:15px; margin:5px;">4</button>
          <button class="ans" data-val="5" style="padding:15px; margin:5px;">5</button>
          <button class="ans" data-val="6" style="padding:15px; margin:5px;">6</button>
        </div>
        <button id="btn-cancel" style="margin-top: 20px;">Cancel</button>
      </div>
    `);

    document.querySelectorAll('.ans').forEach(btn => {
      (btn as HTMLElement).onclick = () => {
        if (btn.getAttribute('data-val') === '5') { onSuccess(); } else { showHome(); }
      };
    });
    document.getElementById('btn-cancel')!.onclick = showHome;
  }

  function showSettings() {
    renderUI(`
      <div class="ui-screen ui-screen--settings" style="background:white; display:flex; flex-direction:column; align-items:center; font-family:sans-serif; pointer-events:auto;">
        <h2>Settings</h2>
        <div style="width:90%; max-width:400px;">
          <p style="font-weight:bold; margin-bottom:6px;">Brushing time</p>
          ${[2,3,4,5,6].map((m: number) => `
            <label style="display:flex; align-items:center; padding:10px; margin:4px 0; border:2px solid ${settings.duration===m*60?'#007bff':'#ccc'}; border-radius:8px; cursor:pointer;">
              <input type="radio" name="duration" value="${m*60}" ${settings.duration===m*60?'checked':''} style="margin-right:10px;">
              ${m} minutes
            </label>`).join('')}
          <p style="font-weight:bold; margin:16px 0 6px;">Get ready before start (apply toothpaste)</p>
          ${[0, 5, 10, 20, 30, 40, 50, 60].map((s: number) => `
            <label style="display:flex; align-items:center; padding:10px; margin:4px 0; border:2px solid ${settings.getReadyDelaySeconds===s?'#007bff':'#ccc'}; border-radius:8px; cursor:pointer;">
              <input type="radio" name="get-ready-delay" value="${s}" ${settings.getReadyDelaySeconds===s?'checked':''} style="margin-right:10px;">
              ${s === 0 ? 'None — start immediately' : s + ' seconds'}
            </label>`).join('')}
          <p style="font-weight:bold; margin:16px 0 6px;">Brushing sections</p>
          <label style="display:flex; align-items:center; padding:10px; margin:4px 0; border:2px solid ${settings.zoneMode===12?'#007bff':'#ccc'}; border-radius:8px; cursor:pointer;">
            <input type="radio" name="zones" value="12" ${settings.zoneMode===12?'checked':''} style="margin-right:10px;"> 12 sections
          </label>
          <label style="display:flex; align-items:center; padding:10px; margin:4px 0; border:2px solid ${settings.zoneMode===8?'#007bff':'#ccc'}; border-radius:8px; cursor:pointer;">
            <input type="radio" name="zones" value="8" ${settings.zoneMode===8?'checked':''} style="margin-right:10px;"> 8 sections
          </label>
          <p style="font-weight:bold; margin:16px 0 6px;">Rinse break</p>
          <p style="margin:0 0 8px; font-size:12px; color:#666;">Pause brushing to spit and rinse. Choose the rinse length and how often it happens.</p>
          <p style="font-weight:bold; margin:12px 0 6px; font-size:13px;">Rinse duration</p>
          ${segmentedRinseOptions('rinse-duration', rinseDurationOptions, settings.rinseDurationSec, false, 'Rinse duration')}
          <p style="font-weight:bold; margin:16px 0 6px; font-size:13px;">Rinse interval</p>
          ${segmentedRinseOptions('rinse-interval', rinseIntervalOptions, settings.rinseIntervalSec, settings.rinseDurationSec === 0, 'Rinse interval')}
          <p id="rinse-status" style="margin:8px 0 0; font-size:12px; color:#555;">${settings.rinseDurationSec === 0 ? 'Rinse breaks are off. No rinse breaks will be inserted.' : `${settings.rinseDurationSec}s rinse every ${rinseIntervalLabel(settings.rinseIntervalSec)}.`}</p>
          <p style="font-weight:bold; margin:16px 0 6px;">Mouth view</p>
          <label style="display:block; padding:8px 0;"><input type="radio" name="camera-mode" value="auto" ${settings.cameraMode==='auto'?'checked':''}> Follow brushing zones</label>
          <label style="display:block; padding:8px 0;"><input type="radio" name="camera-mode" value="manual" ${settings.cameraMode==='manual'?'checked':''}> Manual camera controls</label>
          <label style="display:block; padding:8px 0;"><input type="checkbox" id="chk-reduced-motion" ${settings.reducedAnimation?'checked':''}> Reduce camera motion</label>
          <p style="font-weight:bold; margin:16px 0 6px;">Chewing surfaces</p>
          <label style="display:flex; align-items:center; padding:12px; border:2px solid ${settings.chewing?'#007bff':'#ccc'}; border-radius:8px; cursor:pointer;">
            <input type="checkbox" id="chk-chewing" ${settings.chewing?'checked':''} style="margin-right:10px; width:18px; height:18px;">
            <span><strong>Brush chewing surfaces</strong><br><small style="color:#666;">Brush the top/chewing surfaces of your back teeth too.</small></span>
          </label>
          <p style="font-weight:bold; margin:16px 0 6px;">Sound &amp; feedback</p>
          <label style="display:block; padding:8px 0;"><input type="checkbox" id="chk-voice" ${settings.voice?'checked':''}> Voice instructions</label>
          <label style="display:block; padding:8px 0;"><input type="checkbox" id="chk-sound" ${settings.sound?'checked':''}> Sound effects</label>
          <label style="display:block; padding:8px 0;"><input type="checkbox" id="chk-haptics" ${settings.haptics?'checked':''}> Vibration</label>
          <p style="font-weight:bold; margin:20px 0 6px;">Testing</p>
          <label style="display:block; padding:10px; margin:4px 0; border:2px solid #ccc; border-radius:8px; cursor:pointer;">
            <input type="checkbox" id="chk-testing-mode" ${settings.testingMode?'checked':''} style="margin-right:10px; width:18px; height:18px; accent-color:#007bff;">
            <span><strong>Testing Mode</strong><br><small style="color:#666;">Turn the "Next Section" card into a button to skip sections quickly.</small></span>
          </label>
          <button id="btn-save" style="width:100%; padding:16px; font-size:20px; margin-top:24px; border-radius:10px; border:none; background:#28a745; color:white;">Save &amp; Exit</button>
          ${Capacitor.isNativePlatform() ? '' : '<a href="https://tumesh007.github.io/" style="display:block; width:100%; box-sizing:border-box; padding:14px; margin:8px 0 24px; border:1px solid #ccc; border-radius:10px; color:#333; text-align:center; text-decoration:none;">Home</a>'}
        </div>
      </div>
    `);

    document.querySelectorAll('input[name="rinse-duration"]').forEach((input) => {
      input.addEventListener('change', syncRinseIntervalState);
    });
    syncRinseIntervalState();

    document.getElementById('btn-save')!.onclick = async () => {
      const durationEl = document.querySelector('input[name="duration"]:checked') as HTMLInputElement;
      const zonesEl   = document.querySelector('input[name="zones"]:checked')    as HTMLInputElement;
      const delayEl   = document.querySelector('input[name="get-ready-delay"]:checked') as HTMLInputElement;
      settings.duration  = durationEl ? parseInt(durationEl.value) : settings.duration;
      settings.zoneMode  = zonesEl    ? parseInt(zonesEl.value) as 8|12 : settings.zoneMode;
      settings.getReadyDelaySeconds = delayEl ? parseInt(delayEl.value) : settings.getReadyDelaySeconds;
      const rinseDurationEl = document.querySelector('input[name="rinse-duration"]:checked') as HTMLInputElement | null;
      const rinseIntervalEl = document.querySelector('input[name="rinse-interval"]:checked') as HTMLInputElement | null;
      settings.rinseDurationSec = rinseDurationEl
        ? parseInt(rinseDurationEl.value, 10) as RinseDurationSec
        : settings.rinseDurationSec;
      settings.rinseIntervalSec = rinseIntervalEl
        ? parseInt(rinseIntervalEl.value, 10) as RinseIntervalSec
        : settings.rinseIntervalSec;
      const cameraEl = document.querySelector('input[name="camera-mode"]:checked') as HTMLInputElement;
      settings.cameraMode = cameraEl ? cameraEl.value as 'auto'|'manual' : settings.cameraMode;
      settings.reducedAnimation = (document.getElementById('chk-reduced-motion') as HTMLInputElement).checked;
      settings.chewing   = (document.getElementById('chk-chewing')  as HTMLInputElement).checked;
      settings.voice     = (document.getElementById('chk-voice')    as HTMLInputElement).checked;
      settings.sound     = (document.getElementById('chk-sound')    as HTMLInputElement).checked;
      settings.haptics   = (document.getElementById('chk-haptics')  as HTMLInputElement).checked;
      settings.testingMode = (document.getElementById('chk-testing-mode') as HTMLInputElement).checked;
      mouthView.setCameraMode(settings.cameraMode);
      mouthView.setReducedMotion(settings.reducedAnimation);
      await store.save(settings);
      showHome();
    };
  }

  async function startBrushing() {
    voice.prime?.();
    sound.prime?.();
    mouthViewContainer.style.visibility = 'visible';
    renderUI('');

    const pRes = createAutoProtocol(
      settings.duration,
      settings.zoneMode,
      settings.chewing,
      settings.rinseDurationSec,
      settings.rinseIntervalSec,
    );
    if (!pRes.ok) { alert("Error creating protocol: " + pRes.code); showHome(); return; }

    controller = new BrushingController(
      sm, mouthView, voice, sound, haptics, keepAwake, settings,
      (data) => updateBrushingUI(data, pRes.value),
      (data) => updateCountdownUI(data),
    );
    await controller.start(pRes.value);
  }

  function updateBrushingUI(data: SessionData, protocol: any) {
    if (data.state === 'COMPLETED') { showComplete(data, protocol); return; }
    if (data.state === 'CANCELLED') { showHome(); return; }
    if (data.state === 'PAUSED')    { showPaused(data); return; }

    const existingClock = document.getElementById('remaining-seconds');
    const existingZone = document.getElementById('current-zone');
    if (existingClock && existingZone && existingZone.dataset.state === data.state &&
        existingZone.dataset.zone === (data.currentZone ?? '')) {
      // Same section: update the countdown in place. No DOM rebuild, so the
      // ring stays smooth and the 3D scene keeps rendering without flicker.
      existingClock.textContent = formatRemainingSeconds(data.remainingSeconds);
      updateCountdownUI(data);
      return;
    }

    const isBreak = data.currentZone?.startsWith('break_');
    const currentLabel = data.state === 'COUNTDOWN'
      ? 'GET READY'
      : isBreak
        ? 'RINSE BREAK'
        : (data.currentZone ? zoneLabel(data.currentZone) : '');

    const nextIdx = data.currentZoneIndex + 1;
    const nextLabel = nextIdx < protocol.slots.length
      ? zoneLabel(protocol.slots[nextIdx].id)
      : 'Done!';

    const isChewing = data.currentZone?.includes('chewing');
    const zoneInstruction = isBreak
      ? 'Spit and rinse your mouth.'
      : isChewing
        ? 'Top/chewing surface of back teeth'
        : 'Brush with gentle circular motions on each tooth.';

    const mode = isBreak ? 'break' : data.state;

    renderUI(`
      <div class="ui-screen brushing-screen" data-mode="${mode}">
        <div class="brush-topbar">
          <div class="brand"><span aria-hidden="true">🦷</span> Toothbrush Clinic</div>
        </div>

        <div class="position-chip" title="${zoneInstruction}">
          <span class="position-pulse" aria-hidden="true"></span>
          <div class="position-copy">
            <span class="position-eyebrow">Brushing position</span>
            <span id="current-zone" class="position-zone" data-state="${data.state}" data-zone="${data.currentZone ?? ''}" aria-live="polite">${currentLabel}</span>
          </div>
          <span class="position-hint">Circular motions</span>
        </div>

        <div class="brush-spacer"></div>

        <div class="brush-dock">
          ${countdownButtonHTML(data)}
          ${settings.testingMode
            ? `
            <button id="btn-next-section" class="next-section-btn next-section-btn--testing" type="button"
              aria-label="Skip to next section (testing mode)">
              <span class="next-eyebrow">Next section</span>
              <div class="next-row">
                <span id="next-section" class="next-zone">${nextLabel}</span>
                <span class="skip-pill">SKIP \u23F9</span>
              </div>
            </button>`
            : `
            <div class="next-chip">
              <span class="next-eyebrow">Next section</span>
              <span id="next-section" class="next-zone">${nextLabel}</span>
            </div>`
          }
        </div>
      </div>
    `);
    document.getElementById('btn-pause')!.onclick = () => controller?.pause();

    const nextBtn = document.getElementById('btn-next-section') as HTMLButtonElement | null;
    if (nextBtn) {
      nextBtn.onclick = (e) => {
        e.preventDefault();
        const now = performance.now();
        if (now - lastNextSectionTap < 250) return; // debounce: ignore rapid taps
        lastNextSectionTap = now;
        controller?.skipSection();
      };
    }

    // Place the 3D viewport's Reset View pill beside the brushing topbar so it
    // can never collide with the bottom HUD controls on narrow viewports.
    const resetBtn = mouthView.getResetButton();
    const topbar = document.querySelector('.brush-topbar') as HTMLElement | null;
    if (topbar && resetBtn && !topbar.contains(resetBtn)) {
      topbar.appendChild(resetBtn);
    }
    updateCountdownUI(data);
  }

  function showPaused(data: SessionData) {
    renderUI(`
      <div class="ui-screen paused-screen">
        <div class="paused-card">
          <div class="paused-icon" aria-hidden="true">⏸</div>
          <h2>BRUSHING PAUSED</h2>
          ${pausedCountdownHTML(data)}
          <button id="btn-resume" class="paused-button paused-button--primary">Resume</button>
          <button id="btn-restart" class="paused-button">Restart</button>
          <button id="btn-exit" class="paused-button paused-button--danger">Exit</button>
        </div>
      </div>
    `);
    document.getElementById('btn-resume')!.onclick = () => controller?.resume();
    document.getElementById('btn-restart')!.onclick = async () => { await controller?.cancel(); startBrushing(); };
    document.getElementById('btn-exit')!.onclick = () => { if (confirm("Are you sure you want to exit?")) controller?.cancel(); };
  }

  function triggerCelebration() {
    try {
      confetti({
        particleCount: 90,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#00e676', '#ffb300', '#007bff', '#ec6d81', '#9c27b0'],
      });
      setTimeout(() => {
        confetti({
          particleCount: 45,
          angle: 60,
          spread: 55,
          origin: { x: 0.1, y: 0.7 },
          colors: ['#00e676', '#ffb300', '#007bff'],
        });
      }, 200);
      setTimeout(() => {
        confetti({
          particleCount: 45,
          angle: 120,
          spread: 55,
          origin: { x: 0.9, y: 0.7 },
          colors: ['#00e676', '#ffb300', '#ec6d81'],
        });
      }, 400);
    } catch (e) {
      // Confetti is a visual enhancement; safe to ignore in environments without canvas
    }
  }

  function showComplete(data: SessionData, protocol: any) {
    mouthViewContainer.style.visibility = 'hidden';
    const mins  = Math.floor(protocol.requestedBrushingDuration / 60);
    const sects = protocol.slots.length;
    renderUI(`
      <div class="ui-screen" style="background:white; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; font-family:sans-serif; pointer-events:auto;">
        <div style="font-size:72px; line-height:1; margin-bottom:8px;">&#127881;</div>
        <div style="display:inline-block; background:#e8f5e9; color:#2e7d32; font-weight:bold; font-size:14px; padding:6px 16px; border-radius:20px; margin-bottom:12px; letter-spacing:0.5px;">&#11088; SUPER BRUSHER &#11088;</div>
        <h2 style="margin:4px 0 8px; font-size:26px; color:#1a202c;">BRUSHING COMPLETE!</h2>
        <p style="color:#555; font-size:16px; margin:0 0 20px;">All teeth surfaces are clean and sparkling!</p>
        <div style="background:#f7fafc; border:1px solid #e2e8f0; border-radius:12px; padding:16px 28px; margin-bottom:24px; min-width:220px;">
          <div style="font-size:24px; font-weight:bold; color:#2b6cb0;">${mins} minute${mins !== 1 ? 's' : ''}</div>
          <div style="font-size:15px; color:#718096; margin-top:4px;">${sects} sections completed</div>
        </div>
        <button id="btn-done" style="padding:16px 48px; font-size:20px; font-weight:bold; border-radius:12px; border:none; background:#007bff; color:white; box-shadow:0 4px 14px rgba(0,123,255,0.3); width:80%; max-width:320px;">Done</button>
      </div>
    `);
    triggerCelebration();
    document.getElementById('btn-done')!.onclick = showHome;
  }
  
  // Background/Foreground handling
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && controller) {
      const data = sm.getSessionData();
      if (data.state === 'COUNTDOWN' || data.state === 'BRUSHING' || data.state === 'ZONE_TRANSITION') {
        controller.pause();
      }
    }
  });

  showHome();
}

init();
