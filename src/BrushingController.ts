import { SessionStateMachine, Event, SessionData, CommandResult } from './protocol/StateMachine';
import { Protocol } from './protocol/allocation';
import { MouthViewPort } from './MouthView';
import { VoicePort, SoundPort, HapticPort, KeepAwakePort, Settings } from './ports';

export class BrushingController {
  private lastSessionData: SessionData | null = null;
  private timerId: any = null;
  private currentProtocol: Protocol | null = null;

  constructor(
    private sm: SessionStateMachine,
    private mouthView: MouthViewPort,
    private voice: VoicePort,
    private sound: SoundPort,
    private haptics: HapticPort,
    private keepAwake: KeepAwakePort,
    private settings: Settings,
    private onStateChange: (data: SessionData) => void,
    private onCountdownTick?: (data: SessionData) => void,
  ) {}

  async start(protocol: Protocol): Promise<CommandResult> {
    const res = this.sm.start(protocol, this.settings.getReadyDelaySeconds);
    if (!res.ok) return res;
    
    this.currentProtocol = protocol;
    if (this.settings.voice) {
      this.voice.speak("Let's start brushing.");
    }
    this.processEvents(this.sm.getEvents());
    this.notifyUI();
    this.startLoop();
    this.keepAwake.acquire().catch(() => {});
    
    return res;
  }

  pause(): CommandResult {
    const res = this.sm.pause();
    if (res.ok) {
      this.processEvents(this.sm.getEvents());
      this.notifyUI();
      this.stopLoop();
    }
    return res;
  }

  resume(): CommandResult {
    const res = this.sm.resume();
    if (res.ok) {
      this.processEvents(this.sm.getEvents());
      this.notifyUI();
      this.startLoop();
    }
    return res;
  }

  async cancel(): Promise<CommandResult> {
    const res = this.sm.cancel();
    if (res.ok) {
      this.processEvents(this.sm.getEvents());
      this.notifyUI();
      this.stopLoop();
      await this.keepAwake.release();
      this.mouthView.clearHighlight();
      this.mouthView.resetCamera();
    }
    return res;
  }

  /**
   * Testing-mode skip: cancels any in-flight voice cue, then advances to the
   * next section through the state machine's canonical section-advance path
   * (ZoneEnded -> TransitionStarted -> next ZoneStarted), so voice cues,
   * highlights, brush target and camera transitions behave exactly as in a
   * non-testing session. The next section starts at real-now with its full
   * duration, so the countdown timer resets cleanly. On the final brushing
   * section the machine reaches COMPLETED and the normal completion state
   * follows.
   */
  async skipSection(): Promise<CommandResult> {
    // Cancel any in-flight voice / Web Speech cue before the next cue starts.
    this.voice.stop();

    const res = this.sm.skipSection(performance.now());
    if (!res.ok) return res;

    this.processEvents(this.sm.getEvents());
    this.notifyUI();
    return { ok: true };
  }
  
  private startLoop() {
    this.stopLoop();
    this.timerId = setInterval(() => {
      this.sm.tick(performance.now());
      this.processEvents(this.sm.getEvents());
      this.notifyUI();
      
      const state = this.sm.getSessionData().state;
      if (state === 'COMPLETED' || state === 'CANCELLED') {
        this.stopLoop();
        this.keepAwake.release();
      }
    }, 100); // 10hz is enough for 1-second accurate UI updates + fast transitions
  }
  
  private stopLoop() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private notifyUI() {
    const data = this.sm.getSessionData();
    this.mouthView.updateState(data, this.currentProtocol);

    // Only re-render the full UI when the section/state changes. The countdown
    // ring is updated separately at the controller tick rate so the timer stays
    // accurate without re-creating the DOM on every animation frame.
    if (
      !this.lastSessionData ||
      this.lastSessionData.state !== data.state ||
      this.lastSessionData.remainingSeconds !== data.remainingSeconds ||
      this.lastSessionData.currentZone !== data.currentZone
    ) {
      this.lastSessionData = data;
      this.onStateChange(data);
    }

    if (
      this.onCountdownTick &&
      (data.state === 'COUNTDOWN' || data.state === 'BRUSHING' || data.state === 'ZONE_TRANSITION')
    ) {
      this.onCountdownTick(data);
    }

    if (data.state === 'COUNTDOWN' && data.remainingSeconds > 0 && data.remainingSeconds <= 3 && this.settings.countdownSound) {
      this.sound.playTick();
    }
  }

  private processEvents(events: Event[]) {
    for (const ev of events) {
      switch (ev.type) {
        case 'ZoneStarted': {
          const slot = this.currentProtocol?.slots[ev.index];
          const isBreak = slot?.type === 'break';
          if (this.settings.voice) {
            if (isBreak) {
              this.voice.speak("Rinse break. Spit and rinse your mouth.");
            } else {
              // Speak every zone, including the first one, so the user knows which side to start on.
              this.voice.speak(this.zoneInstruction(ev.zoneId));
            }
          }
          this.mouthView.highlightZone(ev.zoneId);
          this.mouthView.focusZone(ev.zoneId);
          break;
        }
        case 'FinalZoneStarted':
          if (this.settings.voice) {
            this.voice.speak("Almost finished. " + this.zoneInstruction(ev.zoneId));
          }
          this.mouthView.highlightZone(ev.zoneId);
          this.mouthView.focusZone(ev.zoneId);
          break;
        case 'ZoneEnded':
          if (this.settings.haptics) this.haptics.pulse();
          if (this.settings.sound) this.sound.playChime();
          break;
        case 'TransitionStarted':
          if (this.settings.voice) {
            this.voice.speak("Good. Next section.");
          }
          // Start framing the next zone during the transition so the camera
          // and the circular brushing motion arrive together.
          this.mouthView.focusZone(ev.toZoneId);
          break;
        case 'Halfway':
          if (this.settings.voice) {
            this.voice.speak("You're halfway there. Keep going!");
          }
          break;
        case 'Completed':
          this.mouthView.clearHighlight();
          this.mouthView.resetCamera();
          if (this.settings.voice) {
            this.voice.speak("All done. Excellent brushing!");
          }
          break;
      }
    }
  }

  /** Returns a child-friendly spoken instruction for a given zone ID. */
  private zoneInstruction(zoneId: string): string {
    const map: Record<string, string> = {
      // 12-zone outer
      'upper_right_outer':  'Upper right — outside.',
      'upper_front_outer':  'Upper front — outside.',
      'upper_left_outer':   'Upper left — outside.',
      'lower_right_outer':  'Lower right — outside.',
      'lower_front_outer':  'Lower front — outside.',
      'lower_left_outer':   'Lower left — outside.',
      // 12-zone inner
      // NOTE: Inside labels intentionally swapped to match mirrored inside animation. Do not revert without fixing animation.
      // Zone IDs and step order are unchanged; only the user-facing inside labels are swapped.
      'upper_right_inner':  'Upper left — inside.',
      'upper_front_inner':  'Upper front — inside.',
      'upper_left_inner':   'Upper right — inside.',
      'lower_right_inner':  'Lower left — inside.',
      'lower_front_inner':  'Lower front — inside.',
      'lower_left_inner':   'Lower right — inside.',
      // chewing surfaces
      'upper_right_chewing': 'Now brush the chewing surfaces on the upper right.',
      'upper_left_chewing':  'Now brush the chewing surfaces on the upper left.',
      'lower_right_chewing': 'Now brush the chewing surfaces on the lower right.',
      'lower_left_chewing':  'Now brush the chewing surfaces on the lower left.',
      // 8-zone outer
      'q_upper_right_outer': 'Upper right — outside.',
      'q_upper_left_outer':  'Upper left — outside.',
      'q_lower_right_outer': 'Lower right — outside.',
      'q_lower_left_outer':  'Lower left — outside.',
      // 8-zone inner
      // NOTE: Inside labels intentionally swapped to match mirrored inside animation. Do not revert without fixing animation.
      // Zone IDs are unchanged: these labels describe the side shown by the inner animation.
      'q_upper_right_inner': 'Upper left — inside.',
      'q_upper_left_inner':  'Upper right — inside.',
      'q_lower_right_inner': 'Lower left — inside.',
      'q_lower_left_inner':  'Lower right — inside.',
    };
    return map[zoneId] ?? 'Next section.';
  }
}
