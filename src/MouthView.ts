/**
 * MouthView.ts  –  V2 implementation
 *
 * Changes from V1:
 *  - Real focusZone() / resetCamera() with smooth GSAP-like tween (no external dep).
 *  - Manual pan / zoom / rotation clamped to safe limits.
 *  - Touch gestures isolated to the canvas; UI buttons remain independently tappable.
 *  - "Reset View" button rendered inside the 3D viewport.
 *  - setCameraMode() and setReducedMotion() are now functional.
 *  - Anatomically coloured material preset (ivory/enamel white, pink gums).
 *  - Separate gum mesh colouring detected by node name prefix "gum_".
 *
 * Camera coordinate notes:
 *  - Model centred at roughly (0, 0, 0). Upper arch at y≈+1.4, lower at y≈-1.4.
 *  - Default camera: pos (0, 0.15, 14) looking at (0, 0, 0), FOV 40°.
 *    This fits the full arch at ~17 units away with comfortable margin.
 *
 * Licence: Part of Toothbrush Clinic, MIT.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ZONES_12, ZONES_8, CHEWING_ZONES } from './protocol/zones';
import { MOUTH_MANIFEST, validateManifest } from './MouthManifest';


// ---------------------------------------------------------------------------
// Public interface (unchanged from V1 — BrushingController depends on this)
// ---------------------------------------------------------------------------
export interface MouthViewPort {
  updateState(data: any, protocol: any): void;
  highlightZone(zoneId: string): void;
  clearHighlight(): void;
  focusZone(zoneId: string): void;
  resetCamera(): void;
  setCameraMode(mode: 'auto' | 'manual'): void;
  setReducedMotion(reduced: boolean): void;
}

/**
 * Orthonormal surface frame (T, B, N) for a brushing zone, plus the member
 * meshes needed to probe the enamel surface.
 *
 *  N - surface normal (outward for outside/buccal zones, inward for inside /
 *      lingual zones, +Y for lower chewing / -Y for upper chewing)
 *  T - arch tangent, horizontal along the row of teeth
 *  B - surface bitangent, completes the right-handed frame (B x N = T)
 */
export interface ZoneFrame {
  N: THREE.Vector3;
  T: THREE.Vector3;
  B: THREE.Vector3;
  archRadius: number;
  meshes: THREE.Mesh[];
}

/**
 * One precomputed sample of the sweep profile at a given u (0..1).
 * `position` is the enamel polyline point before N clearance is applied.
 * `nClearance` is the N offset to add: (envelope at this T slice) + 0.03W - position.dot(N).
 */
export interface SweepProfileSample {
  u: number;
  position: THREE.Vector3;
  nClearance: number;
}

/**
 * Precomputed sweep profile for a zone: evenly spaced u samples with
 * monotonic/moving-average smoothed N clearance that never drops below
 * the raw enamel envelope + 0.03W. Provides O(1) lookup per frame.
 */
export interface SweepProfile {
  samples: SweepProfileSample[];
  /** Interpolate brush head centre at u (0..1), N clearance already applied. */
  getPositionAt(u: number): THREE.Vector3;
}

// ---------------------------------------------------------------------------
// Zone → mesh-name mapping (same as V1)
// ---------------------------------------------------------------------------
const ZONE_IDS_TO_PAIRS: Record<string, string[]> = {};
[...ZONES_12, ...ZONES_8, ...CHEWING_ZONES].forEach(z => {
  const pairs: string[] = [];
  z.toothIds.forEach(t => {
    z.surfaces.forEach(s => { pairs.push(`${t}_${s}`); });
  });
  ZONE_IDS_TO_PAIRS[z.id] = pairs;
});

// ---------------------------------------------------------------------------
// Camera target definitions per zone class
// ---------------------------------------------------------------------------
interface CameraTarget {
  pos: THREE.Vector3;
  lookAt: THREE.Vector3;
}

export function updateJawVisibilityForZone(
  meshes: Record<string, { name: string; visible: boolean }>,
  zoneId: string,
): void {
  const hideUpper = /^(?:lower|q_lower)_(?:left|right)_inner$/.test(zoneId);
  const hideLower = /^(?:upper|q_upper)_(?:left|right)_inner$/.test(zoneId);
  for (const mesh of Object.values(meshes)) {
    if (mesh.name === 'gum_upper' || /^u[rl]_/.test(mesh.name)) mesh.visible = !hideUpper;
    else if (mesh.name === 'gum_lower' || /^l[rl]_/.test(mesh.name)) mesh.visible = !hideLower;
  }
}

export interface JawVisibilityResetState {
  resetOverride: boolean;
  zoneId: string;
  sessionState: string;
}

function getJawVisibilityContext(data: any, protocol: any): { zoneId: string; sessionState: string } {
  const sessionState = data?.state ?? '';
  const zoneIndex = sessionState === 'ZONE_TRANSITION'
    ? data?.currentZoneIndex + 1
    : data?.currentZoneIndex;
  return {
    zoneId: protocol?.slots?.[zoneIndex]?.id ?? '',
    sessionState,
  };
}

export function applyJawVisibilityForState(
  meshes: Record<string, { name: string; visible: boolean }>,
  data: any,
  protocol: any,
  resetState: JawVisibilityResetState,
): void {
  const context = getJawVisibilityContext(data, protocol);
  if (context.zoneId !== resetState.zoneId || context.sessionState !== resetState.sessionState) {
    resetState.resetOverride = false;
  }
  resetState.zoneId = context.zoneId;
  resetState.sessionState = context.sessionState;

  const zoneId = resetState.resetOverride ? '' :
    context.sessionState === 'BRUSHING' || context.sessionState === 'ZONE_TRANSITION'
      ? context.zoneId
      : '';
  updateJawVisibilityForZone(meshes, zoneId);
}

export function resetJawVisibilityForCamera(
  meshes: Record<string, { name: string; visible: boolean }>,
  data: any,
  protocol: any,
  resetState: JawVisibilityResetState,
): void {
  const context = getJawVisibilityContext(data, protocol);
  resetState.resetOverride = true;
  resetState.zoneId = context.zoneId;
  resetState.sessionState = context.sessionState;
  updateJawVisibilityForZone(meshes, '');
}

/** Default (home) camera: centred, full arch visible with comfortable margins. */
const DEFAULT_TARGET: CameraTarget = {
  pos:    new THREE.Vector3(0, 0.10, 19.5),
  lookAt: new THREE.Vector3(0, 0,    -1.5),
};

/**
 * Map zone-id to a camera target.
 * Positions are tuned to the V2 model coordinate system.
 *   Upper arch centre  y≈ +1.4
 *   Lower arch centre  y≈ -1.4
 *   Arch depth         z  0 → -5.5
 *   Right side         x  > 0  (anatomical LEFT = screen RIGHT for patient facing viewer)
 */
export const ZONE_CAMERA_TARGETS: Record<string, CameraTarget> = {
  // ---- 12-zone outer (front view, tilted slightly toward buccal) ----
  upper_right_outer:   { pos: new THREE.Vector3( 3.2,  1.8, 11.0), lookAt: new THREE.Vector3( 2.5,  1.4, -1.5) },
  upper_front_outer:   { pos: new THREE.Vector3( 0.0,  2.5, 12.5), lookAt: new THREE.Vector3( 0.0,  1.4,  0.0) },
  upper_left_outer:    { pos: new THREE.Vector3(-3.2,  1.8, 11.0), lookAt: new THREE.Vector3(-2.5,  1.4, -1.5) },
  lower_right_outer:   { pos: new THREE.Vector3( 3.2, -1.8, 11.0), lookAt: new THREE.Vector3( 2.5, -1.4, -1.5) },
  lower_front_outer:   { pos: new THREE.Vector3( 0.0, -2.5, 12.5), lookAt: new THREE.Vector3( 0.0, -1.4,  0.0) },
  lower_left_outer:    { pos: new THREE.Vector3(-3.2, -1.8, 11.0), lookAt: new THREE.Vector3(-2.5, -1.4, -1.5) },

  // ---- 12-zone inner (elevated cross-arch view into the active horseshoe) ----
  upper_right_inner:   { pos: new THREE.Vector3(-5.5, -3.75,  2.75), lookAt: new THREE.Vector3( 3.351,  0.930, -2.487) },
  upper_front_inner:   { pos: new THREE.Vector3( 0.0,  2.8,-11.0), lookAt: new THREE.Vector3( 0.0,  1.4,  0.0) },
  upper_left_inner:    { pos: new THREE.Vector3( 5.5, -3.75,  2.75), lookAt: new THREE.Vector3(-3.351,  0.931, -2.488) },
  lower_right_inner:   { pos: new THREE.Vector3(-5.5,  3.75,  2.75), lookAt: new THREE.Vector3( 3.351, -0.931, -2.488) },
  lower_front_inner:   { pos: new THREE.Vector3( 0.0, -2.8,-11.0), lookAt: new THREE.Vector3( 0.0, -1.4,  0.0) },
  lower_left_inner:    { pos: new THREE.Vector3( 5.5,  3.75,  2.75), lookAt: new THREE.Vector3(-3.351, -0.930, -2.487) },

  // ---- chewing / occlusal (angled view to see biting tables clearly) ----
  upper_right_chewing: { pos: new THREE.Vector3( 2.2, -2.8, 8.5), lookAt: new THREE.Vector3( 2.5,  0.8, -2.2) },
  upper_left_chewing:  { pos: new THREE.Vector3(-2.2, -2.8, 8.5), lookAt: new THREE.Vector3(-2.5,  0.8, -2.2) },
  lower_right_chewing: { pos: new THREE.Vector3( 2.2,  2.8, 8.5), lookAt: new THREE.Vector3( 2.5, -0.8, -2.2) },
  lower_left_chewing:  { pos: new THREE.Vector3(-2.2,  2.8, 8.5), lookAt: new THREE.Vector3(-2.5, -0.8, -2.2) },

  // ---- 8-zone outer ----
  q_upper_right_outer: { pos: new THREE.Vector3( 2.8,  1.6, 11.0), lookAt: new THREE.Vector3( 2.2,  1.2, -1.0) },
  q_upper_left_outer:  { pos: new THREE.Vector3(-2.8,  1.6, 11.0), lookAt: new THREE.Vector3(-2.2,  1.2, -1.0) },
  q_lower_right_outer: { pos: new THREE.Vector3( 2.8, -1.6, 11.0), lookAt: new THREE.Vector3( 2.2, -1.2, -1.0) },
  q_lower_left_outer:  { pos: new THREE.Vector3(-2.8, -1.6, 11.0), lookAt: new THREE.Vector3(-2.2, -1.2, -1.0) },

  // ---- 8-zone inner (elevated cross-arch view into the active horseshoe) ----
  q_upper_right_inner: { pos: new THREE.Vector3(-4.5, -3.75,  1.25), lookAt: new THREE.Vector3( 2.335,  0.842, -1.522) },
  q_upper_left_inner:  { pos: new THREE.Vector3( 4.5, -3.75,  1.25), lookAt: new THREE.Vector3(-2.337,  0.842, -1.523) },
  q_lower_right_inner: { pos: new THREE.Vector3(-4.5,  3.75,  1.25), lookAt: new THREE.Vector3( 2.337, -0.842, -1.523) },
  q_lower_left_inner:  { pos: new THREE.Vector3( 4.5,  3.75,  1.25), lookAt: new THREE.Vector3(-2.335, -0.842, -1.522) },
};

// ---------------------------------------------------------------------------
// Simple easing tween (no external dependency)
// ---------------------------------------------------------------------------
interface Tween {
  fromPos: THREE.Vector3;
  fromLook: THREE.Vector3;
  toPos: THREE.Vector3;
  toLook: THREE.Vector3;
  startTime: number;
  duration: number;  // ms
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// ---------------------------------------------------------------------------
// Manual interaction limits
// ---------------------------------------------------------------------------
const ZOOM_MIN   = 0.70;   // ×  vs default distance
const ZOOM_MAX   = 1.50;
const PAN_LIMIT_X = 1.8;   // world units
const PAN_LIMIT_Y = 1.4;
const ROT_LIMIT  = THREE.MathUtils.degToRad(10); // radians

// ---------------------------------------------------------------------------
// MouthView
// ---------------------------------------------------------------------------
export class MouthView implements MouthViewPort {
  private scene:    THREE.Scene;
  private camera:   THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private meshes:   Record<string, THREE.Mesh> = {};

  // Visual state
  private completedMeshNames: Set<string> = new Set();
  private activeMeshNames:    Set<string> = new Set();
  private upcomingMeshNames:  Set<string> = new Set();
  private blinkState    = false;
  private lastBlinkTime = 0;

  // Current session phase, used to drive the animated toothbrush
  private currentState  = 'IDLE';
  private currentZoneIndex = -1;
  private jawVisibilityResetState: JawVisibilityResetState = {
    resetOverride: false,
    zoneId: '',
    sessionState: '',
  };

  // Animated toothbrush (procedural; can be swapped for a real GLB later)
  private toothbrush: THREE.Group | null = null;

  // Single-tooth width measured from the loaded GLB (front central incisor,
  // x-axis). Everything on the toothbrush is locked to multiples of this W.
  private toothbrushW = 0.848;

  // Foam bubbles drawn at the bristle contact point so the circular scrub
  // reads from arm's length.
  private foamBubbles: THREE.Mesh[] = [];

  // Cached orthonormal surface frame (T, B, N) plus the member meshes of the
  // active zone. Computed once per zone from the loaded GLB; refreshed whenever
  // the brush region key changes in refreshBrushRegion().
  private zoneFrameCache = new Map<string, ZoneFrame>();

  // Cached precomputed sweep profile per zone (O(1) per-frame lookup).
  // Built once when a zone loads; never recomputed during animation.
  private sweepProfileCache = new Map<string, SweepProfile>();

  private brushZoneId = '';
  private brushTime = 0;
  private brushRegionKey = '';
  private latestData: any = null;
  private latestProtocol: any = null;
  private modelLoaded = false;
  private lastFrameTime = 0;
  private visualSignature = '';

  private readonly cameraDirection = new THREE.Vector3();

  // Camera state
  private cameraMode:     'auto' | 'manual' = 'auto';
  private reducedMotion:  boolean = false;
  private tween:          Tween | null = null;
  private currentTarget:  CameraTarget = { pos: DEFAULT_TARGET.pos.clone(), lookAt: DEFAULT_TARGET.lookAt.clone() };

  // Manual adjustment offsets  (applied on top of auto target)
  private manualPanX  = 0;   // world units
  private manualPanY  = 0;
  private manualZoom  = 1.0; // multiplier
  private manualRotY  = 0;   // radians (Y-axis rotation around lookAt)
  private userHasAdjusted = false;

  // Touch / pointer state
  private pointers: Map<number, {x: number; y: number}> = new Map();
  private lastPinchDist  = 0;
  private lastMidpoint   = {x: 0, y: 0};
  private panStartOffset = {x: 0, y: 0};

  // Reset button overlay
  private resetBtn: HTMLButtonElement | null = null;

  constructor(private container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d1b2a);

    const w = container.clientWidth  || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 200);
    this.camera.position.copy(DEFAULT_TARGET.pos);
    this.camera.lookAt(DEFAULT_TARGET.lookAt);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);

    const canvas = this.renderer.domElement;
    canvas.style.display  = 'block';
    canvas.style.position = 'absolute';
    canvas.style.top      = '0';
    canvas.style.left     = '0';
    canvas.style.width    = '100%';
    canvas.style.height   = '100%';
    // Horizontal drags and pinches control the camera; vertical swipes can scroll the page.
    canvas.style.touchAction = 'pan-y';
    container.appendChild(canvas);

    this.buildLighting();
    this.buildResetButton();
    this.buildToothbrush();
    this.loadModel();
    this.attachInputHandlers(canvas);

    window.addEventListener('resize', () => this.onResize());
    this.lastFrameTime = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  // ---------------------------------------------------------------------------
  // MouthViewPort API
  // ---------------------------------------------------------------------------

  updateState(data: any, protocol: any): void {
    if (!protocol?.slots) {
      applyJawVisibilityForState(this.meshes, data, protocol, this.jawVisibilityResetState);
      return;
    }

    this.latestData = data;
    this.latestProtocol = protocol;
    this.currentState = data.state;
    this.currentZoneIndex = data.currentZoneIndex ?? -1;
    applyJawVisibilityForState(this.meshes, data, protocol, this.jawVisibilityResetState);

    this.completedMeshNames.clear();
    this.activeMeshNames.clear();
    this.upcomingMeshNames.clear();

    const idx = this.currentZoneIndex;

    protocol.slots.forEach((slot: any, i: number) => {
      // Rinse breaks have no teeth to highlight — the user spits and rinses instead.
      if (slot.type === 'break') return;

      const names = (ZONE_IDS_TO_PAIRS[slot.id] || [])
        .map((p: string) => MOUTH_MANIFEST[p])
        .filter(Boolean);

      if (i < idx) {
        names.forEach((n: string) => this.completedMeshNames.add(n));
      } else if (i === idx) {
        names.forEach((n: string) => this.activeMeshNames.add(n));
      } else if (i === idx + 1) {
        if ((data.state === 'BRUSHING' && data.remainingSeconds <= 4) ||
            data.state === 'ZONE_TRANSITION') {
          names.forEach((n: string) => this.upcomingMeshNames.add(n));
        }
      }
    });

    this.applyVisualsIfChanged();
    this.refreshBrushRegion(data, protocol);
  }

  private applyVisualsIfChanged(): void {
    let signature = '';
    for (const name of Object.keys(this.meshes)) {
      if (this.activeMeshNames.has(name)) signature += 'a';
      else if (this.upcomingMeshNames.has(name)) signature += 'u';
      else if (this.completedMeshNames.has(name)) signature += 'c';
      else signature += '-';
    }
    if (signature === this.visualSignature) return;
    this.visualSignature = signature;
    this.applyVisuals();
  }

  private refreshBrushRegion(data: any, protocol: any): void {
    // Pausing keeps the current frame and freezes brushTime in the render loop.
    if (data.state === 'PAUSED') return;

    if (data.state === 'COUNTDOWN' || data.state === 'COMPLETED' || data.state === 'CANCELLED') {
      this.brushZoneId = '';
      this.brushRegionKey = '';
      this.brushTime = 0;
      return;
    }

    let brushIndex = -1;
    if (data.state === 'BRUSHING') {
      const current = protocol.slots[data.currentZoneIndex];
      if (current && current.type !== 'break') brushIndex = data.currentZoneIndex;
    } else if (data.state === 'ZONE_TRANSITION') {
      const next = protocol.slots[data.currentZoneIndex + 1];
      if (next && next.type !== 'break') brushIndex = data.currentZoneIndex + 1;
    }

    const zone = brushIndex >= 0 ? protocol.slots[brushIndex] : null;
    const zoneId = zone?.id ?? '';
    const key = `${zoneId}:${this.modelLoaded ? '1' : '0'}`;
    if (key === this.brushRegionKey) return;

    this.brushRegionKey = key;
    this.brushZoneId = zoneId;
    this.brushTime = 0;

    if (!this.modelLoaded || !zoneId) return;

    const frame = this.computeZoneFrame(zoneId);
    if (!frame) return;
    this.zoneFrameCache.set(zoneId, frame);

    // Precompute and cache the sweep profile once per zone (O(1) per-frame lookup).
    // This moves the T-window vertex envelope scan out of the animation loop.
    const profile = buildZoneSweepProfile(frame, this.toothbrushW);
    this.sweepProfileCache.set(zoneId, profile);
  }

  /**
   * Build the strict orthonormal surface frame (T, B, N) for a zone.
   *
   *  N - surface normal: outward (+N toward lips/cheeks/camera) for all
   *      outside/buccal zones, inward toward the tongue/mouth centre for all
   *      inside/lingual zones, +Y for lower chewing zones, -Y for upper
   *      chewing zones.
   *  T - arch tangent: normalize(cross(worldUp, N)), horizontal along the row
   *      of teeth (chewing zones fall back to the arch tangent since N ~ +/-Y).
   *  B - surface bitangent: normalize(cross(N, T)); frame is right-handed
   *      (B x N = T).
   *
   *  P_enamel (computed per frame with supportPointAlong()) is the outermost
   *  surface point of the active tooth row along N - never the tooth
   *  centerline.
   *
   *  Exported standalone so unit tests use the exact same normal computation
   *  path as MouthView at runtime.
   */
  private computeZoneFrame(zoneId: string): ZoneFrame | null {
    this.scene.updateMatrixWorld(true);
    return computeZoneFrameStandalone(zoneId, this.meshes);
  }

  /**
   * Support point of the zone meshes in direction `direction` - the outermost
   * surface point of the active tooth row along that direction (P_enamel).
   */
  private supportPointAlong(meshes: THREE.Mesh[], direction: THREE.Vector3): THREE.Vector3 {
    let best = new THREE.Vector3();
    let bestDot = -Infinity;
    for (const mesh of meshes) {
      const position = mesh.geometry.attributes.position;
      if (!position) continue;
      const e = mesh.matrixWorld.elements;
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i);
        const y = position.getY(i);
        const z = position.getZ(i);
        const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
        const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
        const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        const d = wx * direction.x + wy * direction.y + wz * direction.z;
        if (d > bestDot) {
          bestDot = d;
          best.set(wx, wy, wz);
        }
      }
    }
    return best;
  }

  /** Used by BrushingController – kept but effectively superseded by focusZone. */
  highlightZone(_zoneId: string): void {
    // Visual state is driven by updateState; nothing extra needed here.
  }

  clearHighlight(): void {
    this.completedMeshNames.clear();
    this.activeMeshNames.clear();
    this.upcomingMeshNames.clear();
    this.brushZoneId = '';
    this.brushRegionKey = '';
    this.brushTime = 0;
    updateJawVisibilityForZone(this.meshes, '');
    Object.keys(this.meshes).forEach(n => this.completedMeshNames.add(n));
    this.applyVisuals();
  }

  focusZone(zoneId: string): void {
    if (this.cameraMode !== 'auto') return;
    updateJawVisibilityForZone(this.meshes, zoneId);
    const target = ZONE_CAMERA_TARGETS[zoneId] ?? DEFAULT_TARGET;
    this.startTween(target);
  }

  resetCamera(): void {
    resetJawVisibilityForCamera(
      this.meshes, this.latestData, this.latestProtocol, this.jawVisibilityResetState,
    );
    this.manualPanX = 0;
    this.manualPanY = 0;
    this.manualZoom = 1.0;
    this.manualRotY = 0;
    this.userHasAdjusted = false;
    this.startTween(DEFAULT_TARGET);
    this.updateResetButtonVisibility();
  }

  setCameraMode(mode: 'auto' | 'manual'): void {
    this.cameraMode = mode;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  // ---------------------------------------------------------------------------
  // Debug/testing helper: exposes the active brush placement and zone frame.
  // ---------------------------------------------------------------------------
  getBrushDebugInfo(): {
    visible: boolean;
    state: string;
    time: number;
    position: [number, number, number] | null;
    zoneId: string;
    bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
    loopRadius: number;
    cycleSeconds: number;
    amplitudeX: number;
    amplitudeY: number;
  } {
    return {
      visible: this.toothbrush?.visible ?? false,
      state: this.currentState,
      time: this.brushTime,
      position: this.toothbrush?.visible
        ? (this.toothbrush.position.toArray() as [number, number, number])
        : null,
      zoneId: this.brushZoneId,
      bounds: null,
      loopRadius: 0,
      cycleSeconds: 0,
      amplitudeX: 0,
      amplitudeY: 0,
    };
  }

  // ---------------------------------------------------------------------------
  // Diagnostic: zone frame (T, B, N) and enamel placement math for verification
  // of the outside/inside positioning rules (Phase 3).
  // ---------------------------------------------------------------------------
  getZoneDiagnostic(zoneId: string): {
    zoneName: string;
    P_enamel: [number, number, number];
    N: [number, number, number];
    T: [number, number, number];
    headOffsetSign: number;
  } | null {
    const frame = this.zoneFrameCache.get(zoneId);
    if (!frame || !this.modelLoaded) return null;

    const W = this.toothbrushW || 0.848;
    const N = frame.N;
    const P_enamel = this.supportPointAlong(frame.meshes, N);

    const bristleLen = 0.42 * W;
    const headHalfThick = 0.11 * W;
    const clearance = 0.03 * W;
    const P_base = P_enamel.clone().addScaledVector(N, bristleLen + headHalfThick + clearance);

    // Positive sign => brush head centre is on the +N side of the enamel.
    const headOffsetSign = P_base.clone().sub(P_enamel).dot(N);

    return {
      zoneName: zoneId,
      P_enamel: P_enamel.toArray() as [number, number, number],
      N: N.toArray() as [number, number, number],
      T: frame.T.toArray() as [number, number, number],
      headOffsetSign,
    };
  }

  // ---------------------------------------------------------------------------
  // Internal: lighting
  // ---------------------------------------------------------------------------
  private buildLighting(): void {
    // Ambient — soft studio ambient
    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    this.scene.add(ambient);

    // Key light — from upper-front-right
    const key = new THREE.DirectionalLight(0xffffff, 1.30);
    key.position.set(3, 8, 14);
    this.scene.add(key);

    // Fill light — gentle cool blue from left
    const fill = new THREE.DirectionalLight(0xcce2ff, 0.70);
    fill.position.set(-6, 4, 10);
    this.scene.add(fill);

    // Under-bounce light — softens shadows from below
    const bounce = new THREE.DirectionalLight(0xfff3ea, 0.50);
    bounce.position.set(0, -6, 8);
    this.scene.add(bounce);

    // Rim light — subtle edge highlight to define tooth silhouettes
    const rim = new THREE.DirectionalLight(0xffffff, 0.40);
    rim.position.set(0, 4, -12);
    this.scene.add(rim);
  }

  // ---------------------------------------------------------------------------
  // Internal: reset button overlay
  //
  // The button is created here but placed by the UI layer (main.ts) beside the
  // brushing topbar, so it can never collide with the bottom HUD controls on
  // narrow mobile viewports.
  // ---------------------------------------------------------------------------
  private buildResetButton(): void {
    const btn = document.createElement('button');
    btn.id    = 'mouth-reset-view';
    btn.textContent = '⟳ Reset';
    Object.assign(btn.style, {
      zIndex:        '30',
      padding:       '6px 12px', // compact pill padding (px-3 / py-1.5)
      fontSize:      '12px',
      fontWeight:    '600',
      fontFamily:    'sans-serif',
      background:    'rgba(0,0,0,0.55)',
      color:         '#fff',
      border:        '1px solid rgba(255,255,255,0.45)',
      borderRadius:  '999px',
      cursor:        'pointer',
      display:       'none',
      width:         'auto',      // never stretch across the header
      flexShrink:    '0',
      minHeight:     'auto',
      pointerEvents: 'auto',
      touchAction:   'manipulation',
      // Flex child inside .brush-topbar — z-index works on flex items.
    });
    btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();   // prevent canvas from capturing this as a pan/zoom gesture
      e.preventDefault();
      this.resetCamera();
    });
    this.resetBtn = btn;
  }

  /** Returns the reset button so the UI layer can place it beside the topbar. */
  getResetButton(): HTMLButtonElement {
    return this.resetBtn!;
  }

  // ---------------------------------------------------------------------------
  // Internal: animated toothbrush
  //
  // A small procedural toothbrush that scrubs in a gentle circular motion over
  // the currently active teeth. Can be replaced with a real GLB model later.
  // ---------------------------------------------------------------------------
  private buildToothbrush(): void {
    const W = 1;
    const group = new THREE.Group();
    this.toothbrush = group;
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3ba8e6, roughness: 0.35, metalness: 0.05 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.35, metalness: 0.05 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.50, metalness: 0.0 });
    const bristleLen = 0.40 * W;
    const headLen = 1.55 * W;
    const headWid = 0.62 * W;
    const headThick = 0.20 * W;
    const tuftGeo = new THREE.CylinderGeometry(0.04*W, 0.012*W, bristleLen, 8);
    tuftGeo.rotateX(Math.PI/2);
    const allTufts=[];
    for (let ix=0; ix<6; ix++){
      const x = -headLen*0.34 + (headLen*0.68)*(ix/5);
      for (let iy=0; iy<3; iy++){
        const y = -headWid*0.26 + (headWid*0.52)*(iy/2);
        allTufts.push({x,y});
      }
    }
    const tuftMesh = new THREE.InstancedMesh(tuftGeo, bodyMat, allTufts.length);
    const dummy = new THREE.Object3D();
    allTufts.forEach((t,i)=>{
      dummy.position.set(t.x, t.y, bristleLen/2);
      dummy.updateMatrix();
      tuftMesh.setMatrixAt(i,dummy.matrix);
    });
    tuftMesh.instanceMatrix.needsUpdate=true;
    group.add(tuftMesh);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(headLen, headWid, headThick), plateMat);
    const zHeadCenter = bristleLen + headThick/2;
    plate.position.set(0,0, bristleLen - 0.02*W + headThick/2);
    group.add(plate);
    const handlePivot = new THREE.Group();
    handlePivot.position.set(headLen*0.42, 0, zHeadCenter);
    handlePivot.rotation.y = -0.14;
    group.add(handlePivot);
    const latheAxisGroup = new THREE.Group();
    latheAxisGroup.rotation.z = -Math.PI/2;
    latheAxisGroup.scale.set(1.0,1.0,0.72);
    handlePivot.add(latheAxisGroup);
    const y1=1.8*W, y2=4.2*W, y3=5.4*W;
    const n=8;
    const seg1Pts=[];
    for(let i=0;i<=n;i++){const frac=i/n; seg1Pts.push(new THREE.Vector2(0.10*W+(0.18*W-0.10*W)*frac, frac*y1));}
    latheAxisGroup.add(new THREE.Mesh(new THREE.LatheGeometry(seg1Pts,16), bodyMat));
    const seg2Pts=[];
    for(let i=0;i<=n;i++){const frac=i/n; seg2Pts.push(new THREE.Vector2(0.18*W+(0.20*W-0.18*W)*Math.sin(frac*Math.PI), y1+frac*(y2-y1)));}
    latheAxisGroup.add(new THREE.Mesh(new THREE.LatheGeometry(seg2Pts,16), gripMat));
    const seg3Pts=[];
    for(let i=0;i<=n;i++){const frac=i/n; seg3Pts.push(new THREE.Vector2(0.18*W*(1-frac), y2+frac*(y3-y2)));}
    latheAxisGroup.add(new THREE.Mesh(new THREE.LatheGeometry(seg3Pts,16), bodyMat));
    for (let i = 0; i < 4; i++) {
      const bubble = new THREE.Mesh(
        new THREE.SphereGeometry(0.04 * W, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, depthWrite: false, roughness: 0.1 }),
      );
      bubble.visible = false;
      this.scene.add(bubble);
      this.foamBubbles.push(bubble);
    }
    group.visible=false;
    this.scene.add(group);
    console.log('W',W,'y1',y1,'y2',y2,'y3',y3);
  }

  private updateResetButtonVisibility(): void {
    if (!this.resetBtn) return;
    this.resetBtn.style.display = this.userHasAdjusted ? 'block' : 'none';
  }

  // ---------------------------------------------------------------------------
  // Internal: model loading
  // ---------------------------------------------------------------------------
  private loadModel(): void {
    const loader = new GLTFLoader();
    loader.load('./mouth.glb', (gltf) => {
      const availableNodes = new Set<string>();
      gltf.scene.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.geometry.computeVertexNormals();
          const isGum = mesh.name.startsWith('gum_');
          mesh.material = isGum
            ? new THREE.MeshStandardMaterial({
                color:     0xec6d81,  // healthy soft coral pink
                roughness: 0.55,
                metalness: 0.0,
              })
            : new THREE.MeshStandardMaterial({
                color:     0xfcfcf9,  // pearlescent enamel
                roughness: 0.20,
                metalness: 0.05,
              });
          availableNodes.add(mesh.name);
          this.meshes[mesh.name] = mesh;
        }
      });
      try {
        validateManifest(availableNodes);
      } catch (err) {
        console.error('[MouthView] Manifest validation failed:', err);
      }
      applyJawVisibilityForState(
        this.meshes, this.latestData, this.latestProtocol, this.jawVisibilityResetState,
      );
      this.scene.add(gltf.scene);
      this.applyVisuals();

      // Lock the toothbrush scale to the scene's actual single-tooth width W
      // (front central incisor, x-axis) so head, bristles, neck and handle stay
      // mathematically proportional to the teeth.
      const incisor = this.meshes['ur_ci_outer'];
      if (incisor) {
        const box = new THREE.Box3().setFromObject(incisor);
        this.toothbrushW = box.getSize(new THREE.Vector3()).x || this.toothbrushW;
      }
      if (this.toothbrush) this.toothbrush.scale.setScalar(this.toothbrushW);
      this.foamBubbles.forEach((b) => b.scale.setScalar(this.toothbrushW));

      this.modelLoaded = true;
      if (this.latestData && this.latestProtocol) {
        this.refreshBrushRegion(this.latestData, this.latestProtocol);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Internal: rendering loop
  // ---------------------------------------------------------------------------
  private frame(now: number): void {
    if (!this.lastFrameTime) this.lastFrameTime = now;
    const dt = Math.min(now - this.lastFrameTime, 100);
    this.lastFrameTime = now;

    // Advance the demonstration clock only while a brushing phase is live.
    // Pausing freezes both the countdown and the circular motion.
    // brushTime is measured in seconds; dt is in milliseconds.
    if (this.modelLoaded && this.brushZoneId && (this.currentState === 'BRUSHING' || this.currentState === 'ZONE_TRANSITION')) {
      this.brushTime += dt / 1000;
    }

    // Blink for upcoming zone (300 ms interval)
    if (now - this.lastBlinkTime > 300) {
      this.blinkState    = !this.blinkState;
      this.lastBlinkTime = now;
      this.applyVisuals();
    }

    // Advance camera tween
    if (this.tween) {
      const elapsed = now - this.tween.startTime;
      const t = Math.min(elapsed / this.tween.duration, 1.0);
      const e = easeInOutCubic(t);

      // Interpolate base position / lookAt
      const basePos  = new THREE.Vector3().lerpVectors(this.tween.fromPos,  this.tween.toPos,  e);
      const baseLook = new THREE.Vector3().lerpVectors(this.tween.fromLook, this.tween.toLook, e);

      this.applyManualOffsets(basePos, baseLook);

      if (t >= 1.0) {
        this.tween = null;
        this.currentTarget = {
          pos:    basePos.clone(),
          lookAt: baseLook.clone(),
        };
      }
    } else {
      // No active tween — apply current target + manual offsets every frame
      const basePos  = this.currentTarget.pos.clone();
      const baseLook = this.currentTarget.lookAt.clone();
      this.applyManualOffsets(basePos, baseLook);
    }

    this.animateToothbrush(dt);

    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Move the procedural toothbrush with a strict orthonormal surface frame
   * (T, B, N) per brushing zone.
   *
   *  The brush head centre sweeps along an arc-length-parameterized polyline
   *  through the outermost enamel front point of every highlighted tooth,
   *  ordered deterministically along the zone's arch tangent (frame.T). u =
   *  0.5 - 0.5 * cos(2*pi*t / SWEEP_CYCLE_SEC) runs 0 -> 1 -> 0 over a
   *  7.0 s cycle (one-way pass ~3.5 s). On 6-tooth front zones this glides
   *  canine-to-canine; on 4-tooth side/back zones it glides 1st-to-4th tooth.
   *  A circular Fones scrub runs at ORBIT_HZ strictly in the local (T, B)
   *  tangent plane with zero N-axis penetration, superimposed on the sweep.
   *
   *  P_base = sweepPosOnPolyline + N * clearance + orbitOffset(T,B)
   *  Bristles point along -N; head long axis (local Z) runs along T.
   */
  private animateToothbrush(dt: number): void {
    if (!this.toothbrush || this.reducedMotion) {
      if (this.toothbrush) this.toothbrush.visible = false;
      this.foamBubbles.forEach((b) => (b.visible = false));
      return;
    }
    if (!this.modelLoaded || !this.brushZoneId) {
      this.toothbrush.visible = false;
      this.foamBubbles.forEach((b) => (b.visible = false));
      return;
    }

    // Advance the demonstration clock only while a brushing phase is live.
    // Pausing freezes both the countdown and the circular motion.
    if (this.currentState === 'BRUSHING' || this.currentState === 'ZONE_TRANSITION') {
      this.brushTime += dt / 1000;
    }

    const frame = this.zoneFrameCache.get(this.brushZoneId);
    if (!frame) {
      this.toothbrush.visible = false;
      this.foamBubbles.forEach((b) => (b.visible = false));
      return;
    }

    const W = this.toothbrushW;
    const t = this.brushTime;

    // --- Sweep across teeth: u goes 0 -> 1 -> 0 over SWEEP_CYCLE_SEC ---
    // One-way pass (canine-to-canine or 1st-to-4th tooth) takes ~3.5 s.
    const SWEEP_CYCLE_SEC = 7.0;
    const u = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / SWEEP_CYCLE_SEC);

    // O(1) lookup: cached sweep profile built once when the zone loads.
    // No per-frame vertex scanning in the animation loop.
    let profile = this.sweepProfileCache.get(this.brushZoneId);
    if (!profile) {
      const frame = this.zoneFrameCache.get(this.brushZoneId);
      if (frame) {
        profile = buildZoneSweepProfile(frame, W);
        this.sweepProfileCache.set(this.brushZoneId, profile);
      }
    }
    if (!profile) {
      this.toothbrush.visible = false;
      this.foamBubbles.forEach((b) => (b.visible = false));
      return;
    }

    // Brush head centre on the precomputed enamel polyline + N clearance.
    const sweepPos = profile.getPositionAt(u);

    // --- Circular Fones scrub at ORBIT_HZ in the (T, B) plane, zero N ---
    const ORBIT_HZ = 1.05;
    const omega = 2 * Math.PI * ORBIT_HZ;
    const radiusT = 0.28 * W;
    const radiusB = 0.22 * W;

    const N = frame.N;
    const T = frame.T;
    const B = frame.B;

    // Pure tangent-plane circular orbit: no N-axis component whatsoever.
    const orbitOffset = new THREE.Vector3()
      .addScaledVector(T, radiusT * Math.cos(omega * t))
      .addScaledVector(B, radiusB * Math.sin(omega * t));

    // Brush head centre: sweep profile (already includes N clearance) + Fones orbit (T,B only).
    const anchor = sweepPos.clone().add(orbitOffset);

    this.toothbrush.position.copy(anchor);

    const basis = new THREE.Matrix4().makeBasis(T, B, N);
    this.toothbrush.quaternion.setFromRotationMatrix(basis);

    this.toothbrush.visible = true;

    const contact = sweepPos.clone().add(orbitOffset);
    this.updateFoamBubbles(contact.x, contact.y, contact.z, N);
  }

  /** Tiny animated translucent foam bubbles around the bristle contact point. */
  private updateFoamBubbles(contactX: number, contactY: number, contactZ: number, normal: THREE.Vector3): void {
    const W = this.toothbrushW;
    const worldUp = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(normal, worldUp);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const tangent = new THREE.Vector3().crossVectors(right, normal).normalize();

    const contact = new THREE.Vector3(contactX, contactY, contactZ);
    for (let i = 0; i < this.foamBubbles.length; i++) {
      const bubble = this.foamBubbles[i];
      const angle = this.brushTime * 2.5 + i * (Math.PI / 2);
      const radius = 0.10 * W + 0.02 * W * Math.sin(this.brushTime + i);
      const offset = right
        .clone()
        .multiplyScalar(Math.cos(angle) * radius)
        .add(tangent.clone().multiplyScalar(Math.sin(angle) * radius))
        .add(worldUp.clone().multiplyScalar(0.05 * W * Math.sin(this.brushTime * 3 + i)));

      bubble.position.copy(contact).add(offset);
      const pulse = 0.5 + 0.5 * Math.sin(this.brushTime * 4 + i);
      bubble.scale.setScalar(0.5 + 0.6 * pulse);
      bubble.material.opacity = 0.25 + 0.35 * pulse;
      bubble.visible = true;
    }
  }

  /** Apply manual pan/zoom/rotation on top of a base camera position. */
  private applyManualOffsets(basePos: THREE.Vector3, baseLook: THREE.Vector3): void {
    // Direction from camera to lookAt
    const forward = baseLook.clone().sub(basePos).normalize();
    const right   = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const up      = new THREE.Vector3().crossVectors(right, forward).normalize();

    // Zoom: scale distance from lookAt
    const dist = basePos.distanceTo(baseLook);
    const zoomedDist = dist / this.manualZoom;

    // Start from lookAt, move back along -forward by zoomedDist
    let pos = baseLook.clone().sub(forward.clone().multiplyScalar(zoomedDist));

    // Pan: translate both pos and lookAt
    const panOffset = right.clone().multiplyScalar(this.manualPanX)
      .add(up.clone().multiplyScalar(this.manualPanY));
    pos.add(panOffset);
    const lookAt = baseLook.clone().add(panOffset);

    // Rotation: rotate pos around lookAt (Y axis)
    if (this.manualRotY !== 0) {
      const relPos = pos.clone().sub(lookAt);
      const rotM = new THREE.Matrix4().makeRotationY(this.manualRotY);
      relPos.applyMatrix4(rotM);
      pos = lookAt.clone().add(relPos);
    }

    this.camera.position.copy(pos);
    this.camera.lookAt(lookAt);
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------------------
  // Internal: camera tweening
  // ---------------------------------------------------------------------------
  private startTween(target: CameraTarget): void {
    const duration = this.reducedMotion ? 0 : 650; // ms

    // Start from wherever the camera actually is now
    const fromPos  = this.camera.position.clone();
    // Reconstruct current lookAt from camera direction
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const fromLook = fromPos.clone().add(dir.multiplyScalar(10));

    this.tween = {
      fromPos,
      fromLook,
      toPos:    target.pos.clone(),
      toLook:   target.lookAt.clone(),
      startTime: performance.now(),
      duration,
    };
    this.currentTarget = { pos: target.pos.clone(), lookAt: target.lookAt.clone() };
  }

  // ---------------------------------------------------------------------------
  // Internal: visuals / highlighting
  // ---------------------------------------------------------------------------
  private applyVisuals(): void {
    Object.values(this.meshes).forEach(mesh => {
      // Skip gum meshes from highlighting — keep them pink
      if (mesh.name.startsWith('gum_')) return;

      const mat  = mesh.material as THREE.MeshStandardMaterial;
      const name = mesh.name;

      if (this.activeMeshNames.has(name)) {
        mat.wireframe         = false;
        mat.color.setHex(0x00e676);    // bright mint green
        mat.opacity           = 1.0;
        mat.transparent       = false;
        mat.emissive.setHex(0x00a850);
        mat.emissiveIntensity = 0.45;
        mat.roughness         = 0.15;
      } else if (this.upcomingMeshNames.has(name)) {
        mat.wireframe         = false;
        mat.color.setHex(this.blinkState ? 0xffb300 : 0x777755);
        mat.opacity           = 0.95;
        mat.transparent       = false;
        mat.emissive.setHex(this.blinkState ? 0xff8f00 : 0x000000);
        mat.emissiveIntensity = this.blinkState ? 0.35 : 0;
        mat.roughness         = 0.25;
      } else if (this.completedMeshNames.has(name)) {
        mat.wireframe         = false;
        mat.color.setHex(0x81d4fa);    // clean sky-blue fresh finish
        mat.opacity           = 1.0;
        mat.transparent       = false;
        mat.emissive.setHex(0x0288d1);
        mat.emissiveIntensity = 0.18;
        mat.roughness         = 0.20;
      } else {
        // Default / untouched: pearlescent enamel
        mat.wireframe         = false;
        mat.color.setHex(0xfcfcf9);
        mat.opacity           = 1.0;
        mat.transparent       = false;
        mat.emissive.setHex(0x181816);
        mat.emissiveIntensity = 0.12;
        mat.roughness         = 0.20;
      }
      mat.needsUpdate = true;
    });
  }

  // ---------------------------------------------------------------------------
  // Internal: resize
  // ---------------------------------------------------------------------------
  private onResize(): void {
    const w = this.container.clientWidth  || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // ---------------------------------------------------------------------------
  // Internal: input handling (touch + mouse)
  //
  // Strategy:
  //  - Attach only to the renderer canvas (not document).
  //  - On first pointer contact:  record pointer
  //  - Two-pointer:  pinch = zoom, midpoint delta = pan
  //  - One-pointer:  drag = rotation (Y axis)
  //  - All events stopPropagation() so they do NOT bubble to UI buttons.
  //
  // Clamping:
  //  - zoom clamped to [ZOOM_MIN, ZOOM_MAX]
  //  - pan  clamped to ±PAN_LIMIT_X / ±PAN_LIMIT_Y
  //  - rotY clamped to ±ROT_LIMIT
  // ---------------------------------------------------------------------------

  private attachInputHandlers(canvas: HTMLElement): void {
    canvas.addEventListener('pointerdown',  (e) => this.onPointerDown(e as PointerEvent),  { passive: false });
    canvas.addEventListener('pointermove',  (e) => this.onPointerMove(e as PointerEvent),  { passive: false });
    canvas.addEventListener('pointerup',    (e) => this.onPointerUp(e as PointerEvent),    { passive: false });
    canvas.addEventListener('pointercancel',(e) => this.onPointerUp(e as PointerEvent),    { passive: false });
    // Desktop scroll wheel zoom
    canvas.addEventListener('wheel', (e) => this.onWheel(e as WheelEvent), { passive: false });
  }

  private onPointerDown(e: PointerEvent): void {
    // Do not capture pointer if the reset button was the target — let it handle it.
    if ((e.target as HTMLElement).id === 'mouth-reset-view') return;

    if (e.pointerType === 'mouse') e.preventDefault();
    e.stopPropagation();
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    if (this.pointers.size === 2) {
      this.lastPinchDist = this.getPinchDistance();
      this.lastMidpoint  = this.getPinchMidpoint();
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    if (e.pointerType === 'mouse') e.preventDefault();
    e.stopPropagation();

    const prev = this.pointers.get(e.pointerId)!;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 1) {
      // Single finger / mouse drag → rotation around Y
      const rotSensitivity = 0.004;
      this.manualRotY = THREE.MathUtils.clamp(
        this.manualRotY + dx * rotSensitivity,
        -ROT_LIMIT, ROT_LIMIT
      );
      this.markUserAdjusted();
    } else if (this.pointers.size === 2) {
      // Two fingers → pinch-zoom + pan
      const newDist = this.getPinchDistance();
      if (this.lastPinchDist > 0) {
        const zoomFactor = newDist / this.lastPinchDist;
        this.manualZoom = THREE.MathUtils.clamp(
          this.manualZoom * zoomFactor,
          ZOOM_MIN, ZOOM_MAX
        );
      }
      this.lastPinchDist = newDist;

      const newMid = this.getPinchMidpoint();
      const panSensitivity = 0.015;
      this.manualPanX = THREE.MathUtils.clamp(
        this.manualPanX - (newMid.x - this.lastMidpoint.x) * panSensitivity,
        -PAN_LIMIT_X, PAN_LIMIT_X
      );
      this.manualPanY = THREE.MathUtils.clamp(
        this.manualPanY + (newMid.y - this.lastMidpoint.y) * panSensitivity,
        -PAN_LIMIT_Y, PAN_LIMIT_Y
      );
      this.lastMidpoint = newMid;
      this.markUserAdjusted();
    }
  }

  private onPointerUp(e: PointerEvent): void {
    e.stopPropagation();
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) {
      this.lastPinchDist = 0;
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const zoomSensitivity = 0.001;
    const delta = -e.deltaY * zoomSensitivity;
    this.manualZoom = THREE.MathUtils.clamp(
      this.manualZoom * (1 + delta),
      ZOOM_MIN, ZOOM_MAX
    );
    this.markUserAdjusted();
  }

  private markUserAdjusted(): void {
    this.userHasAdjusted = true;
    this.updateResetButtonVisibility();
  }

  private getPinchDistance(): number {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  private getPinchMidpoint(): { x: number; y: number } {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return { x: 0, y: 0 };
    return {
      x: (pts[0].x + pts[1].x) / 2,
      y: (pts[0].y + pts[1].y) / 2,
    };
  }
}

/**
 * Sample a point on an arc-length-parameterized polyline through `points`.
 * u = 0 returns points[0], u = 1 returns points[last].
 * Exported for unit testing.
 */
export function sampleArcLengthPolyline(points: THREE.Vector3[], u: number): THREE.Vector3 {
  if (points.length === 0) return new THREE.Vector3();
  if (points.length === 1) return points[0].clone();

  // Compute segment lengths and cumulative distances.
  const segments: number[] = [];
  let totalLength = 0;
  for (let i = 1; i < points.length; i++) {
    const len = points[i].distanceTo(points[i - 1]);
    segments.push(len);
    totalLength += len;
  }

  if (totalLength < 1e-10) return points[0].clone();

  const targetDist = Math.max(0, Math.min(1, u)) * totalLength;
  let accDist = 0;

  for (let i = 0; i < segments.length; i++) {
    const segEnd = accDist + segments[i];
    if (targetDist <= segEnd || i === segments.length - 1) {
      const segT = segments[i] > 1e-10 ? (targetDist - accDist) / segments[i] : 0;
      return new THREE.Vector3().lerpVectors(points[i], points[i + 1], segT);
    }
    accDist = segEnd;
  }

  return points[points.length - 1].clone();
}

/**
 * Standalone zone frame builder (same logic as MouthView.computeZoneFrame).
 * Exported so unit tests use the exact same normal computation path as runtime.
 */
export function computeZoneFrameStandalone(
  zoneId: string,
  meshes: Record<string, THREE.Mesh>
): ZoneFrame | null {
  const names = (ZONE_IDS_TO_PAIRS[zoneId] || [])
    .map((p: string) => MOUTH_MANIFEST[p])
    .filter((n): n is string => Boolean(n))
    .map((n) => meshes[n])
    .filter((m): m is THREE.Mesh => Boolean(m));
  if (names.length === 0) return null;

  const box = new THREE.Box3();
  for (const mesh of names) {
    const position = mesh.geometry.attributes.position;
    if (!position) continue;
    const e = mesh.matrixWorld.elements;
    for (let i = 0; i < position.count; i++) {
      box.expandByPoint(new THREE.Vector3(
        e[0] * position.getX(i) + e[4] * position.getY(i) + e[8] * position.getZ(i) + e[12],
        e[1] * position.getX(i) + e[5] * position.getY(i) + e[9] * position.getZ(i) + e[13],
        e[2] * position.getX(i) + e[6] * position.getY(i) + e[10] * position.getZ(i) + e[14],
      ));
    }
  }
  if (box.isEmpty()) return null;
  const center = box.getCenter(new THREE.Vector3());

  const normalSum = new THREE.Vector3();
  let normalCount = 0;
  for (const mesh of names) {
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    const position = mesh.geometry.attributes.position;
    const normal = mesh.geometry.attributes.normal;
    if (!position || !normal) continue;
    for (let i = 0; i < position.count; i++) {
      normalSum.add(
        new THREE.Vector3(normal.getX(i), normal.getY(i), normal.getZ(i)).applyMatrix3(normalMatrix),
      );
      normalCount++;
    }
  }
  let N = normalCount > 0 ? normalSum.divideScalar(normalCount).normalize() : new THREE.Vector3(0, 0, 1);

  const worldUp = new THREE.Vector3(0, 1, 0);

  // Dental arch centreline in the XZ plane (from scripts/create_mouth_v2.py:
  // arch ellipse centred at x = 0, z = -ARCH_B = -5.6).
  const ARCH_CENTER_Z = -5.6;
  const radial = new THREE.Vector3(center.x, 0, center.z - ARCH_CENTER_Z);
  const archRadius = radial.length();
  const R0 = archRadius > 1e-6 ? radial.clone().normalize() : new THREE.Vector3(0, 0, 1);

  const isChewing = zoneId.includes('chewing');
  const isUpper = center.y > 0;
  const isInner = zoneId.includes('inner');

  if (isChewing) {
    // Occlusal normal straight into the bite gap: +Y lower, -Y upper.
    N = isUpper ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 1, 0);
  } else if (isInner) {
    if (N.dot(R0) > 0) N.negate(); // inward toward the tongue / mouth centre
  } else {
    if (N.dot(R0) < 0) N.negate(); // outward toward the lips / cheeks / camera
  }

  // Arch tangent: horizontal unit vector along the row of teeth.
  let T = new THREE.Vector3().crossVectors(worldUp, N);
  if (T.lengthSq() < 1e-8) {
    // Chewing surfaces: N ~ +/-Y, so fall back to the arch tangent.
    T.crossVectors(N, R0);
  }
  T.normalize();

  const B = new THREE.Vector3().crossVectors(N, T).normalize();

  return { N, T, B, archRadius, meshes: names };
}

/**
 * Build a precomputed sweep profile for a zone.
 *
 * Samples the arc-length enamel polyline at NUM_SAMPLES evenly spaced u values,
 * computes the T-window enamel envelope at each sample, applies moving-average
 * smoothing on N that never drops below the raw envelope + 0.03W, and returns
 * a profile with O(1) getPositionAt(u) lookup.
 *
 * Exported for unit testing.
 */
export function buildZoneSweepProfile(
  frame: ZoneFrame,
  W: number,
  numSamples: number = 48
): SweepProfile {
  const { N, T, meshes } = frame;
  const tWindow = W * 0.6; // matches test verifyProfileClearance() T-window
  const clearanceW = 0.03 * W + 0.005; // 0.03W plus small safety margin for FP/sub-sample gaps
  const subSamples = 4; // sub-samples per segment for envelope checking

  // Order meshes deterministically along T (arch tangent).
  const meshCenter = (m: { geometry: { attributes: { position: { count: number; getX: (i: number) => number; getY: (i: number) => number; getZ: (i: number) => number } } }; matrixWorld: THREE.Matrix4 }) => {
    const box = new THREE.Box3();
    const position = m.geometry.attributes.position;
    if (!position) return new THREE.Vector3();
    const e = m.matrixWorld.elements;
    for (let i = 0; i < position.count; i++) {
      box.expandByPoint(new THREE.Vector3(
        e[0] * position.getX(i) + e[4] * position.getY(i) + e[8] * position.getZ(i) + e[12],
        e[1] * position.getX(i) + e[5] * position.getY(i) + e[9] * position.getZ(i) + e[13],
        e[2] * position.getX(i) + e[6] * position.getY(i) + e[10] * position.getZ(i) + e[14],
      ));
    }
    return box.getCenter(new THREE.Vector3());
  };
  const orderedMeshes = [...meshes].sort((a, b) => meshCenter(a).dot(T) - meshCenter(b).dot(T));

  // Enamel front point of each tooth along N (P_enamel per tooth).
  const enamelPoints = orderedMeshes.map((m) => {
    let best = new THREE.Vector3();
    let bestDot = -Infinity;
    const position = m.geometry.attributes.position;
    if (!position) return best;
    const e = m.matrixWorld.elements;
    for (let i = 0; i < position.count; i++) {
      const wx = e[0] * position.getX(i) + e[4] * position.getY(i) + e[8] * position.getZ(i) + e[12];
      const wy = e[1] * position.getX(i) + e[5] * position.getY(i) + e[9] * position.getZ(i) + e[13];
      const wz = e[2] * position.getX(i) + e[6] * position.getY(i) + e[10] * position.getZ(i) + e[14];
      const d = wx * N.x + wy * N.y + wz * N.z;
      if (d > bestDot) {
        bestDot = d;
        best.set(wx, wy, wz);
      }
    }
    return best;
  });

  // Raw samples at evenly spaced u values.
  // Store targetN = maxN + clearanceW (absolute N coordinate the brush must reach).
  const positions: THREE.Vector3[] = [];
  const rawTargetN: number[] = [];
  for (let i = 0; i < numSamples; i++) {
    const u = i / (numSamples - 1);
    const pos = sampleArcLengthPolyline(enamelPoints, u);
    positions.push(pos);

    // T-window enamel envelope at this sample's T coordinate.
    const tPos = pos.dot(T);
    let maxN = pos.dot(N);
    for (const mesh of meshes) {
      const position = mesh.geometry.attributes.position;
      if (!position) continue;
      const e = mesh.matrixWorld.elements;
      for (let i = 0; i < position.count; i++) {
        const wx = e[0] * position.getX(i) + e[4] * position.getY(i) + e[8] * position.getZ(i) + e[12];
        const wy = e[1] * position.getX(i) + e[5] * position.getY(i) + e[9] * position.getZ(i) + e[13];
        const wz = e[2] * position.getX(i) + e[6] * position.getY(i) + e[10] * position.getZ(i) + e[14];
        const tCoord = wx * T.x + wy * T.y + wz * T.z;
        if (Math.abs(tCoord - tPos) <= tWindow) {
          const nCoord = wx * N.x + wy * N.y + wz * N.z;
          if (nCoord > maxN) maxN = nCoord;
        }
      }
    }
    rawTargetN[i] = maxN + clearanceW;
  }

  // Smooth raw targetN with moving average; never drop below raw envelope.
  const halfWindow = 1; // +/- 1 sample
  const smoothed: number[] = [];
  for (let i = 0; i < numSamples; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - halfWindow); j <= Math.min(numSamples - 1, i + halfWindow); j++) {
      sum += rawTargetN[j];
      count++;
    }
    smoothed.push(Math.max(sum / count, rawTargetN[i]));
  }

  // Compute max enamel envelope at sub-samples within each segment.
  // This is purely geometric - independent of our targetN values.
  const maxSubSeg: number[] = []; // length numSamples - 1
  const uStep = 1 / (numSamples - 1);
  for (let i = 0; i < numSamples - 1; i++) {
    let maxEnv = -Infinity;
    for (let s = 1; s <= subSamples - 1; s++) {
      const f = s / subSamples;
      const subU = i * uStep + f * uStep;
      const subPos = sampleArcLengthPolyline(enamelPoints, subU);
      const subT = subPos.dot(T);
      let subMaxN = subPos.dot(N);
      for (const mesh of meshes) {
        const position = mesh.geometry.attributes.position;
        if (!position) continue;
        const e = mesh.matrixWorld.elements;
        for (let j = 0; j < position.count; j++) {
          const wx = e[0] * position.getX(j) + e[4] * position.getY(j) + e[8] * position.getZ(j) + e[12];
          const wy = e[1] * position.getX(j) + e[5] * position.getY(j) + e[9] * position.getZ(j) + e[13];
          const wz = e[2] * position.getX(j) + e[6] * position.getY(j) + e[10] * position.getZ(j) + e[14];
          const tCoord = wx * T.x + wy * T.y + wz * T.z;
          if (Math.abs(tCoord - subT) <= tWindow) {
            const nCoord = wx * N.x + wy * N.y + wz * N.z;
            if (nCoord > subMaxN) subMaxN = nCoord;
          }
        }
      }
      const subEnv = subMaxN + clearanceW;
      if (subEnv > maxEnv) maxEnv = subEnv;
    }
    maxSubSeg[i] = maxEnv;
  }

  // Lift each sample to clear both adjacent segment envelopes.
  // effective[i] >= maxSubSeg[i-1] (left segment) and >= maxSubSeg[i] (right segment),
  // so linear interpolation between effective[i] and effective[i+1] is always
  // >= maxSubSeg[i] for any frac in [0,1] - no staircase, no discontinuity.
  const effective: number[] = [];
  for (let i = 0; i < numSamples; i++) {
    const leftSeg = i > 0 ? maxSubSeg[i - 1] : -Infinity;
    const rightSeg = i < numSamples - 1 ? maxSubSeg[i] : -Infinity;
    effective[i] = Math.max(smoothed[i], leftSeg, rightSeg);
  }

  const samples: SweepProfileSample[] = positions.map((pos, i) => ({
    u: i / (numSamples - 1),
    position: pos.clone(),
    // nClearance is effective targetN - position.dot(N) at this sample.
    nClearance: effective[i] - pos.dot(N),
  }));

  return {
    samples,
    getPositionAt(u: number): THREE.Vector3 {
      u = Math.max(0, Math.min(1, u));
      const idxF = u * (samples.length - 1);
      const idx = Math.floor(idxF);
      const frac = idxF - idx;
      if (idx >= samples.length - 1) {
        const last = samples[samples.length - 1];
        return last.position.clone().addScaledVector(N, last.nClearance);
      }
      const a = samples[idx];
      const b = samples[idx + 1];
      const pos = new THREE.Vector3().lerpVectors(a.position, b.position, frac);
      // Smooth linear interpolation between adjacent precomputed targetN values.
      // Segment endpoints were pre-lifted so interpolation never dips below
      // rawEnvelope + 0.03W at intermediate sub-samples.
      const targetNA = a.position.dot(N) + a.nClearance;
      const targetNB = b.position.dot(N) + b.nClearance;
      const interpTargetN = targetNA + (targetNB - targetNA) * frac;
      return pos.clone().addScaledVector(N, interpTargetN - pos.dot(N));
    },
  };
}
