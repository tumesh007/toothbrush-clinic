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
const ZONE_CAMERA_TARGETS: Record<string, CameraTarget> = {
  // ---- 12-zone outer (front view, tilted slightly toward buccal) ----
  upper_right_outer:   { pos: new THREE.Vector3( 3.2,  1.8, 11.0), lookAt: new THREE.Vector3( 2.5,  1.4, -1.5) },
  upper_front_outer:   { pos: new THREE.Vector3( 0.0,  2.5, 12.5), lookAt: new THREE.Vector3( 0.0,  1.4,  0.0) },
  upper_left_outer:    { pos: new THREE.Vector3(-3.2,  1.8, 11.0), lookAt: new THREE.Vector3(-2.5,  1.4, -1.5) },
  lower_right_outer:   { pos: new THREE.Vector3( 3.2, -1.8, 11.0), lookAt: new THREE.Vector3( 2.5, -1.4, -1.5) },
  lower_front_outer:   { pos: new THREE.Vector3( 0.0, -2.5, 12.5), lookAt: new THREE.Vector3( 0.0, -1.4,  0.0) },
  lower_left_outer:    { pos: new THREE.Vector3(-3.2, -1.8, 11.0), lookAt: new THREE.Vector3(-2.5, -1.4, -1.5) },

  // ---- 12-zone inner (camera behind the arch — shifted to z < 0) ----
  upper_right_inner:   { pos: new THREE.Vector3( 3.0,  2.2, -9.5), lookAt: new THREE.Vector3( 2.5,  1.4, -1.5) },
  upper_front_inner:   { pos: new THREE.Vector3( 0.0,  2.8,-11.0), lookAt: new THREE.Vector3( 0.0,  1.4,  0.0) },
  upper_left_inner:    { pos: new THREE.Vector3(-3.0,  2.2, -9.5), lookAt: new THREE.Vector3(-2.5,  1.4, -1.5) },
  lower_right_inner:   { pos: new THREE.Vector3( 3.0, -2.2, -9.5), lookAt: new THREE.Vector3( 2.5, -1.4, -1.5) },
  lower_front_inner:   { pos: new THREE.Vector3( 0.0, -2.8,-11.0), lookAt: new THREE.Vector3( 0.0, -1.4,  0.0) },
  lower_left_inner:    { pos: new THREE.Vector3(-3.0, -2.2, -9.5), lookAt: new THREE.Vector3(-2.5, -1.4, -1.5) },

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

  // ---- 8-zone inner ----
  q_upper_right_inner: { pos: new THREE.Vector3( 2.8,  2.0, -9.0), lookAt: new THREE.Vector3( 2.2,  1.2, -1.0) },
  q_upper_left_inner:  { pos: new THREE.Vector3(-2.8,  2.0, -9.0), lookAt: new THREE.Vector3(-2.2,  1.2, -1.0) },
  q_lower_right_inner: { pos: new THREE.Vector3( 2.8, -2.0, -9.0), lookAt: new THREE.Vector3( 2.2, -1.2, -1.0) },
  q_lower_left_inner:  { pos: new THREE.Vector3(-2.8, -2.0, -9.0), lookAt: new THREE.Vector3(-2.2, -1.2, -1.0) },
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
    if (!protocol?.slots) return;

    this.latestData = data;
    this.latestProtocol = protocol;
    this.currentState = data.state;
    this.currentZoneIndex = data.currentZoneIndex ?? -1;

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
   */
  private computeZoneFrame(zoneId: string): ZoneFrame | null {
    const names = (ZONE_IDS_TO_PAIRS[zoneId] || [])
      .map((p: string) => MOUTH_MANIFEST[p])
      .filter((n): n is string => Boolean(n))
      .map((n) => this.meshes[n])
      .filter((m): m is THREE.Mesh => Boolean(m));
    if (names.length === 0) return null;

    this.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const mesh of names) box.expandByObject(mesh);
    if (box.isEmpty()) return null;
    const center = box.getCenter(new THREE.Vector3());

    // Average vertex normal of the active surfaces, transformed to world space.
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
    Object.keys(this.meshes).forEach(n => this.completedMeshNames.add(n));
    this.applyVisuals();
  }

  focusZone(zoneId: string): void {
    if (this.cameraMode !== 'auto') return;
    const target = ZONE_CAMERA_TARGETS[zoneId] ?? DEFAULT_TARGET;
    this.startTween(target);
  }

  resetCamera(): void {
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
    // All dimensions below are expressed in units of W (the single-tooth width
    // measured from the loaded GLB). The group is scaled by W once the model
    // has loaded, so the toothbrush stays mathematically proportional to the
    // teeth regardless of the model's unit scale.
    //
    // Local frame of the toothbrush group:
    //   local Z  - head long axis (along the dental arch when placed)
    //   local X  - head width (vertical along tooth height for outside/inside)
    //   local Y  - head thickness; plate occupies y in [0, plateThick]
    //              y = 0 is the inner face where bristles emerge,
    //              y = plateThick is the back face where the neck attaches.
    // Bristles are modelled along local -Y (from the inner face toward the
    // enamel). At placement, local -Y maps to -N so bristles point into enamel.
    const W = 1;

    const group = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3ba8e6, roughness: 0.35, metalness: 0.05 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.35, metalness: 0.05 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.50, metalness: 0.0 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 });
    const aquaMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.55 });

    // ---- Head backing plate: compact rounded stadium/oval ----
    // length 1.60W x width 0.65W x thickness 0.22W
    const plateLen = 1.60 * W;
    const plateWid = 0.65 * W;
    const plateThick = 0.22 * W;
    const plateHalfLen = plateLen / 2;
    const plateRx = plateWid / 2; // end radius of the stadium
    const plateShape = new THREE.Shape();
    const zc = plateHalfLen - plateRx; // centre of the end caps
    plateShape.moveTo(-plateRx, -zc);
    plateShape.lineTo(-plateRx, zc);
    plateShape.absarc(0, zc, plateRx, Math.PI, 0, true);
    plateShape.lineTo(plateRx, -zc);
    plateShape.absarc(0, -zc, plateRx, 0, Math.PI, true);
    plateShape.closePath();

    const plate = new THREE.Mesh(
      new THREE.ExtrudeGeometry(plateShape, { depth: plateThick, bevelEnabled: false }),
      plateMat,
    );
    // ExtrudeGeometry extrudes along local Z; rotate so thickness runs along
    // local Y, inner face at y = 0 and back face at y = plateThick.
    plate.rotation.x = -Math.PI / 2;
    plate.position.y = 0;
    group.add(plate);

    // ---- Bristle tufts: 3 x 5 distinct cylindrical tufts, protruding 0.42W
    // from the inner face of the head (local -Y direction) ----
    const bristleLen = 0.42 * W;
    const bristleBaseR = 0.035 * W;
    const bristleTipR = 0.010 * W;
    const bristleGeo = new THREE.CylinderGeometry(bristleBaseR, bristleTipR, bristleLen, 8);
    bristleGeo.translate(0, -bristleLen / 2, 0); // local y in [-bristleLen, 0], base at inner face

    const rows = 5;
    const cols = 3;
    const rowPad = 0.20 * W;
    const colPad = 0.20 * W;
    const rowStart = -plateHalfLen + rowPad;
    const rowStep = (plateLen - 2 * rowPad) / (rows - 1);
    const colStart = -plateWid / 2 + colPad;
    const colStep = plateWid - 2 * colPad;

    const whiteInstances: { x: number; z: number }[] = [];
    const aquaInstances: { x: number; z: number }[] = [];
    for (let r = 0; r < rows; r++) {
      const z = rowStart + r * rowStep;
      for (let c = 0; c < cols; c++) {
        const x = colStart + c * colStep;
        (c === 1 ? aquaInstances : whiteInstances).push({ x, z });
      }
    }

    const makeInstanced = (mat: THREE.MeshStandardMaterial, instances: { x: number; z: number }[]) => {
      const mesh = new THREE.InstancedMesh(bristleGeo, mat, instances.length);
      const dummy = new THREE.Object3D();
      instances.forEach((inst, i) => {
        dummy.position.set(inst.x, 0, inst.z); // tuft base on the inner face y = 0
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      group.add(mesh);
      return mesh;
    };
    makeInstanced(whiteMat, whiteInstances);
    makeInstanced(aquaMat, aquaInstances);

    // ---- Slim neck: diameter 0.20W, attached to the proximal (rear, narrow)
    // end of the oval head, inline with the head long axis, ~10 deg ergonomic
    // bend toward +Y (back of the head, away from the teeth) ----
    const neckLen = 1.5 * W;
    const neckRadius = 0.10 * W; // diameter 0.20W
    const neckBend = THREE.MathUtils.degToRad(10);
    // Aim the neck along -Z (behind the head) with a +Y tilt so it never
    // overlaps the active teeth or blocks the user's view.
    const neckAim = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(1, 0, 0), neckBend);
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(neckRadius, neckRadius, neckLen, 12),
      bodyMat,
    );
    // CylinderGeometry's axis is local Y; rotate about X so local Y -> neckAim.
    neck.rotation.x = -neckBend;
    const neckBase = new THREE.Vector3(0, plateThick, -plateHalfLen); // back face, proximal end
    neck.position.copy(neckBase).addScaledVector(neckAim, neckLen / 2);
    neck.updateMatrixWorld();
    group.add(neck);
    const neckEnd = neckBase.clone().addScaledVector(neckAim, neckLen);

    // ---- Slim handle: thickness (diameter) 0.35W ----
    // Built as a single segment overlapping the neck axially; radii differ so
    // no coplanar faces exist between neck and handle.
    const handleLen = 3.5 * W;
    const handleRadius = 0.175 * W; // diameter 0.35W
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(handleRadius, handleRadius, handleLen, 14),
      bodyMat,
    );
    handle.rotation.x = -neckBend;
    const handleOverlap = 0.12 * W; // axial overlap, different radius -> no coplanar faces
    handle.position.copy(neckEnd).addScaledVector(neckAim, handleLen / 2 - handleOverlap);
    handle.updateMatrixWorld();
    group.add(handle);
    const handleEnd = neckEnd.clone().addScaledVector(neckAim, handleLen - handleOverlap);

    // ---- Grip sleeve: radius strictly outward (handleRadius + 0.025W),
    // beveled tapered end, axially overlapping the handle end ----
    const gripLen = 1.2 * W;
    const gripRadius = handleRadius + 0.025 * W; // 0.20W, strictly outward
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(gripRadius, gripRadius * 0.82, gripLen, 12),
      gripMat,
    );
    grip.rotation.x = -neckBend;
    const gripOverlap = 0.18 * W;
    grip.position.copy(handleEnd).addScaledVector(neckAim, gripLen / 2 - gripOverlap);
    grip.updateMatrixWorld();
    group.add(grip);

    // ---- Foam bubbles drawn at the bristle contact point ----
    for (let i = 0; i < 4; i++) {
      const bubble = new THREE.Mesh(
        new THREE.SphereGeometry(0.04 * W, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, depthWrite: false, roughness: 0.1 }),
      );
      bubble.visible = false;
      this.scene.add(bubble);
      this.foamBubbles.push(bubble);
    }

    group.visible = false;
    this.scene.add(group);
    this.toothbrush = group;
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
   *  P_base = P_enamel + N * (bristleLen + headHalfThick + clearance)
   *      where P_enamel is the outermost surface point along N (support point),
   *      so the whole brush stays on the +N side of the enamel and the bristle
   *      tips kiss the surface with a small clearance.
   *  Bristles (modelled along local -Y) point along -N; head long axis (local
   *  Z) runs along T (horizontal along the dental arch).
   *  Circular scrubbing lives strictly in the (T, B) plane:
   *      orbitOffset = T * (radiusT * cos(omega * t)) + B * (radiusB * sin(omega * t))
   *  with zero N-axis oscillation, so an outside zone can never swing behind
   *  the teeth onto the inside. As the orbit sweeps along the arch tangent the
   *  frame is recomputed at the current sweep angle so the brush hugs the
   *  curved enamel instead of chord-cutting through the teeth.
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
    const worldUp = new THREE.Vector3(0, 1, 0);
    const t = this.brushTime;

    // ~1.43 scrub circles per second.
    const omega = (2 * Math.PI) / 0.70;
    const radiusT = 0.28 * W;
    const radiusB = 0.22 * W;

    // Sweep position along the arch tangent; the frame follows the arch
    // curvature so the brush never chord-cuts through the teeth.
    const sweep = radiusT * Math.cos(omega * t);
    const delta = frame.archRadius > 1e-6 ? sweep / frame.archRadius : 0;

    // Surface normal at the swept position (arch-following rotation about Y).
    const N = frame.N.clone().applyAxisAngle(worldUp, delta).normalize();

    // Arch tangent: horizontal along the row of teeth.
    let T = new THREE.Vector3().crossVectors(worldUp, N);
    if (T.lengthSq() < 1e-8) {
      T.copy(frame.T); // chewing surfaces: N ~ +/- Y, keep the zone tangent
    }
    T.normalize();
    const B = new THREE.Vector3().crossVectors(N, T).normalize();

    // Pure tangent-plane circular orbit: no N-axis component whatsoever.
    const orbitOffset = new THREE.Vector3()
      .addScaledVector(T, radiusT * Math.cos(omega * t))
      .addScaledVector(B, radiusB * Math.sin(omega * t));

    // Outermost enamel point along the surface normal at this sweep point.
    const P_enamel = this.supportPointAlong(frame.meshes, N);

    const bristleLen = 0.42 * W;
    const headHalfThick = 0.11 * W; // plateThick / 2
    const clearance = 0.03 * W;

    // Brush head centre on the +N side of the enamel. Bristle tips land at
    // P_enamel + N * clearance + orbitOffset, i.e. visibly kissing the enamel
    // while plate, neck, handle and grip stay 100% on the +N side.
    const anchor = P_enamel.clone()
      .addScaledVector(N, bristleLen + headHalfThick + clearance)
      .add(orbitOffset);

    // Local head centre sits at y = +headHalfThick (plate spans [0, plateThick]).
    this.toothbrush.position.copy(anchor).addScaledVector(N, -headHalfThick);

    // Right-handed local->world basis: local X -> B, local Y -> N, local Z -> T
    // (B x N = T). Bristles (local -Y) therefore point along -N (into enamel)
    // and the head long axis (local Z) runs along T (along the arch).
    const basis = new THREE.Matrix4().makeBasis(B, N, T);
    this.toothbrush.quaternion.setFromRotationMatrix(basis);

    this.toothbrush.visible = true;

    const contact = P_enamel.clone().add(orbitOffset);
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
