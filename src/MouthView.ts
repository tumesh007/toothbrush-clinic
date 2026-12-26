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
import { createBrushPath, BrushPath } from './brushPath';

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

  // Coverage-based circular brushing path. The path spans the active zone's
  // world-space bounding box and adds a small circular loop so the motion reads
  // as circular brushing rather than a single-point orbit.
  private brushPath: BrushPath | null = null;
  private brushBounds: THREE.Box3 | null = null;
  private brushZoneId = '';
  private brushTime = 0;
  private brushDisplayPos = new THREE.Vector3();
  private brushDisplayInitialized = false;
  private brushRegionKey = '';
  private latestData: any = null;
  private latestProtocol: any = null;
  private modelLoaded = false;
  private lastFrameTime = 0;
  private visualSignature = '';

  private readonly brushUpAxis = new THREE.Vector3(0, 1, 0);
  private readonly brushTarget = new THREE.Vector3();
  private readonly brushDirection = new THREE.Vector3();
  private readonly brushQuaternion = new THREE.Quaternion();
  private readonly brushSpin = new THREE.Quaternion();
  private readonly cameraDirection = new THREE.Vector3();
  private readonly brushCenter = new THREE.Vector3();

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
    // Pausing keeps the current path and freezes brushTime in the render loop.
    if (data.state === 'PAUSED') return;

    if (data.state === 'COUNTDOWN' || data.state === 'COMPLETED' || data.state === 'CANCELLED') {
      if (this.brushPath || this.brushBounds) {
        this.brushPath = null;
        this.brushBounds = null;
        this.brushZoneId = '';
        this.brushRegionKey = '';
        this.brushDisplayInitialized = false;
      }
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
    const duration = zone?.duration ?? 0;
    const key = `${zoneId}:${duration}:${this.modelLoaded ? '1' : '0'}`;
    if (key === this.brushRegionKey) return;

    this.brushRegionKey = key;
    this.brushZoneId = zoneId;
    this.brushBounds = zoneId ? this.computeZoneBounds(zoneId) : null;
    this.brushPath = this.brushBounds && duration > 0
      ? createBrushPath(
          {
            minX: this.brushBounds.min.x,
            minY: this.brushBounds.min.y,
            maxX: this.brushBounds.max.x,
            maxY: this.brushBounds.max.y,
          },
          // Complete the sweep pattern within most of a section, bounded so a
          // long section does not loop endlessly in the same few seconds.
          { cycleSeconds: Math.min(16, Math.max(4, duration * 0.8)), loopPeriodSeconds: 1.6 },
        )
      : null;

    const path = this.brushPath;
    const bounds = this.brushBounds;
    if (!path || !bounds) {
      this.brushDisplayInitialized = false;
      this.brushTime = 0;
      return;
    }

    if (!this.brushDisplayInitialized) {
      const start = path.at(0);
      this.brushDisplayPos.set(start.x, start.y, this.frontZForBounds(bounds));
      this.brushDisplayInitialized = true;
    }

    // Each new section restarts the loop/cycle; the display position keeps
    // gliding from the previous region so the transition is not a jump.
    this.brushTime = 0;
  }

  private computeZoneBounds(zoneId: string): THREE.Box3 | null {
    const names = (ZONE_IDS_TO_PAIRS[zoneId] || [])
      .map((p: string) => MOUTH_MANIFEST[p])
      .filter((n): n is string => Boolean(n))
      .map((n) => this.meshes[n])
      .filter((m): m is THREE.Mesh => Boolean(m));
    if (names.length === 0) return null;

    this.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const mesh of names) box.expandByObject(mesh);
    return box.isEmpty() ? null : box;
  }

  private frontZForBounds(bounds: THREE.Box3): number {
    this.camera.getWorldDirection(this.cameraDirection);
    const depth = Math.max(0, bounds.max.z - bounds.min.z);
    const side = this.cameraDirection.z >= 0 ? -1 : 1;
    const center = bounds.getCenter(new THREE.Vector3());
    return center.z + side * depth / 2 + 0.45;
  }

  /** Used by BrushingController – kept but effectively superseded by focusZone. */
  highlightZone(_zoneId: string): void {
    // Visual state is driven by updateState; nothing extra needed here.
  }

  clearHighlight(): void {
    this.completedMeshNames.clear();
    this.activeMeshNames.clear();
    this.upcomingMeshNames.clear();
    this.brushPath = null;
    this.brushBounds = null;
    this.brushZoneId = '';
    this.brushRegionKey = '';
    this.brushDisplayInitialized = false;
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
  // Debug/testing helper: exposes the active brush path and its live position.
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
      bounds: this.brushBounds
        ? {
            minX: this.brushBounds.min.x,
            minY: this.brushBounds.min.y,
            maxX: this.brushBounds.max.x,
            maxY: this.brushBounds.max.y,
          }
        : null,
      loopRadius: this.brushPath?.loopRadius ?? 0,
      cycleSeconds: this.brushPath?.cycleSeconds ?? 0,
      amplitudeX: this.brushPath?.amplitudeX ?? 0,
      amplitudeY: this.brushPath?.amplitudeY ?? 0,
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
      padding:       '5px 11px',
      fontSize:      '12px',
      fontWeight:    '600',
      fontFamily:    'sans-serif',
      background:    'rgba(0,0,0,0.5)',
      color:         '#fff',
      border:        '1px solid rgba(255,255,255,0.4)',
      borderRadius:  '8px',
      cursor:        'pointer',
      display:       'none',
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
    const W = 1;

    const group = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3ba8e6, roughness: 0.35, metalness: 0.05 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.35, metalness: 0.05 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.50, metalness: 0.0 });

    // ---- Head backing plate: rounded stadium/oval, 2.2W x 0.95W x 0.32W ----
    const plateThickness = 0.32 * W;
    const plateHalfLen = 1.10 * W;     // length 2.2W
    const plateRx = 0.475 * W;         // width 0.95W
    const plateShape = new THREE.Shape();
    const zcTop = plateHalfLen - plateRx;
    const zcBot = -plateHalfLen + plateRx;
    plateShape.moveTo(-plateRx, zcBot);
    plateShape.lineTo(-plateRx, zcTop);
    plateShape.absarc(0, zcTop, plateRx, Math.PI, 0, true);
    plateShape.lineTo(plateRx, zcBot);
    plateShape.absarc(0, zcBot, plateRx, 0, Math.PI, true);
    plateShape.closePath();

    const plate = new THREE.Mesh(
      new THREE.ExtrudeGeometry(plateShape, { depth: plateThickness, bevelEnabled: false }),
      plateMat,
    );
    plate.rotation.x = -Math.PI / 2;          // extrude axis -> world +Y
    plate.position.y = -plateThickness / 2;   // centre the plate on the group origin
    group.add(plate);

    // ---- Bristle tufts: 3 x 6 = 18 individual tufts, protruding 0.65W ----
    const bristleHeight = 0.65 * W;
    const bristleBaseR = 0.055 * W;
    const bristleTipR = 0.015 * W;
    const bristleGeo = new THREE.CylinderGeometry(bristleBaseR, bristleTipR, bristleHeight, 8);
    bristleGeo.translate(0, bristleHeight / 2, 0); // local y=0 = tuft base at plate face

    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 });
    const aquaMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.55 });

    const rows = 6;
    const cols = 3;
    const rowStart = -plateHalfLen + (2 * plateHalfLen) / (rows + 1) / 2;
    const rowStep = (2 * plateHalfLen) / (rows + 1);
    const colStart = -plateRx + (2 * plateRx) / (cols + 1) / 2;
    const colStep = (2 * plateRx) / (cols + 1);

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
        dummy.position.set(inst.x, plateThickness / 2, inst.z);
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

    // ---- Angled ergonomic neck: length 2.0W, ~12 deg backward bend ----
    const neckLen = 2.0 * W;
    // Negative bend (about X) angles the handle toward +Z, i.e. toward the
    // camera and away from the teeth, so it clears the gums/lips visually.
    const neckBend = -THREE.MathUtils.degToRad(12);
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15 * W, 0.10 * W, neckLen, 12),
      bodyMat,
    );
    const bendDir = new THREE.Vector3(0, -1, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), neckBend);
    const plateBottom = new THREE.Vector3(0, -plateThickness / 2, 0);
    neck.position.copy(plateBottom).add(bendDir.clone().multiplyScalar(neckLen / 2));
    neck.rotation.x = neckBend;
    group.add(neck);
    const neckBottom = plateBottom.clone().add(bendDir.clone().multiplyScalar(neckLen));
    group.add(neck);

    // ---- Contoured kids' handle: length 6.5W, wider thumb-pad end, grip insert ----
    const handleLen = 6.5 * W;
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.30 * W, 0.23 * W, handleLen, 14),
      bodyMat,
    );
    handle.rotation.x = neckBend;
    handle.position.copy(neckBottom).add(bendDir.clone().multiplyScalar(handleLen / 2));
    handle.scale.set(1, 1, 0.82); // softly flattened ergonomic grip
    handle.updateMatrixWorld();
    group.add(handle);

    const gripLen = 0.45 * handleLen;
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.265 * W, 0.265 * W, gripLen, 12),
      gripMat,
    );
    grip.rotation.x = neckBend;
    grip.position.copy(neckBottom).add(bendDir.clone().multiplyScalar(0.775 * handleLen));
    grip.scale.set(1, 1, 0.82);
    grip.updateMatrixWorld();
    group.add(grip);

    // ---- Foam bubbles at the bristle contact point ----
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
    // brushTime is measured in seconds: brushPath/at() and the loop angle
    // both expect seconds, while dt is in milliseconds.
    if (this.brushPath && (this.currentState === 'BRUSHING' || this.currentState === 'ZONE_TRANSITION')) {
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
   * Move the procedural toothbrush along a coverage-based circular path.
   *
   * The path is a 2:3 Lissajous sweep across the active zone's bounding box
   * with a small circular loop riding on top. The display position is eased
   * toward the path so section changes glide instead of snapping. Bristles are
   * aligned toward the highlighted region and roll with the loop.
   */
  private animateToothbrush(dt: number): void {
    if (!this.toothbrush || this.reducedMotion) {
      if (this.toothbrush) this.toothbrush.visible = false;
      this.foamBubbles.forEach((b) => (b.visible = false));
      return;
    }
    if (!this.brushPath || !this.brushBounds) {
      this.toothbrush.visible = false;
      this.foamBubbles.forEach((b) => (b.visible = false));
      return;
    }

    const W = this.toothbrushW;
    const target = this.brushPath.at(this.brushTime);
    const targetZ = this.frontZForBounds(this.brushBounds);
    // Enamel surface facing the camera: frontZForBounds already adds the 0.45
    // unit camera-offset in front of the tooth face, so subtract it back.
    const surfaceZ = targetZ - 0.45;

    if (!this.brushDisplayInitialized) {
      this.brushDisplayPos.set(target.x, target.y, targetZ);
      this.brushDisplayInitialized = true;
    } else {
      // The follow time constant is short enough that the fast Lissajous sweep
      // still reaches the edges of the highlighted region; section changes
      // still glide because the target itself only changes on section reset.
      const alpha = 1 - Math.exp(-dt / 80);
      this.brushDisplayPos.x += (target.x - this.brushDisplayPos.x) * alpha;
      this.brushDisplayPos.y += (target.y - this.brushDisplayPos.y) * alpha;
      this.brushDisplayPos.z += (targetZ - this.brushDisplayPos.z) * alpha;
    }

    // Position the brush so the bristle tips lightly touch the enamel surface
    // at the orbital contact point. Bristles are modelled along +Y, so the
    // bristle axis must point along the direction into the tooth.
    this.brushBounds.getCenter(this.brushCenter);
    this.brushTarget.set(target.x, target.y, this.brushCenter.z);
    const tipReach = 0.16 * W + 0.65 * W; // plate half-thickness + bristle protrusion

    // Direction guess: from the contact point straight into the enamel.
    this.brushDirection.subVectors(
      this.brushTarget,
      new THREE.Vector3(target.x, target.y, surfaceZ - tipReach),
    );
    if (this.brushDirection.lengthSq() < 1e-8) this.brushDirection.set(0, -1, 0);
    this.brushDirection.normalize();

    // Brush position: contact point minus reach along the bristle axis, so the
    // tips sit exactly on the surface — never hovering in the gap, never
    // clipping deep inside the teeth.
    this.toothbrush.position
      .set(target.x, target.y, surfaceZ)
      .addScaledVector(this.brushDirection, -tipReach);

    // Refine the axis from the actual brush position toward the zone centre.
    this.brushDirection.subVectors(this.brushTarget, this.toothbrush.position);
    if (this.brushDirection.lengthSq() < 1e-8) this.brushDirection.set(0, -1, 0);
    this.brushDirection.normalize();

    this.toothbrush.visible = true;

    // The procedural toothbrush is modelled with bristles along +Y.
    this.brushQuaternion.setFromUnitVectors(this.brushUpAxis, this.brushDirection);
    // Subtle wrist rock only (±5 deg) — the circular read comes from the
    // orbital path, not from spinning the brush like a drill.
    const loopAngle = (this.brushTime / 0.70) * Math.PI * 2; // ~1.43 circles/sec
    this.brushSpin.setFromAxisAngle(this.brushDirection, Math.sin(loopAngle) * 0.09);
    this.brushQuaternion.premultiply(this.brushSpin);
    this.toothbrush.quaternion.copy(this.brushQuaternion);

    this.updateFoamBubbles(target.x, target.y, surfaceZ, this.brushDirection);
  }

  /** Tiny animated translucent foam bubbles around the bristle contact point. */
  private updateFoamBubbles(contactX: number, contactY: number, contactZ: number, dir?: THREE.Vector3): void {
    const W = this.toothbrushW;
    const normal = dir ?? new THREE.Vector3(0, 0, -1);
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
