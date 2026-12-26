/**
 * brushPath.ts – a deterministic, coverage-based circular brushing path.
 *
 * The path is a large Lissajous sweep across the active region plus a small
 * circular loop. The large sweep guarantees the brush travels across the full
 * highlighted area; the small loop makes the circular scrubbing motion obvious
 * on mobile screens. Both components are continuous sinusoids, so there are no
 * abrupt direction changes or jumps between sections.
 *
 * The loop is centered on the moving large-sweep point. `loopAt()` exposes the
 * loop offset relative to that point; `at()` is the actual rendered position.
 */

export interface RectBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface BrushPathOptions {
  /** Seconds for one complete 2:3 Lissajous pattern. Defaults to 8. */
  cycleSeconds?: number;
  /** Seconds per small circular loop. Defaults to 1.6. */
  loopPeriodSeconds?: number;
  /** Radians offset for the large sweep. Defaults to Math.PI / 2. */
  phaseOffset?: number;
  /** When set, forces the circular loop radius (in world units), clamped so the
   *  loop never leaves the highlighted region. Used to lock the scrub circle to
   *  a multiple of the single-tooth width. */
  fixedLoopRadius?: number;
}

export interface BrushPath {
  /** Actual brush position at time t (seconds). */
  at(t: number): { x: number; y: number };
  /** Large sweeping component at time t (without the loop offset). */
  largeAt(t: number): { x: number; y: number };
  /** Circular loop offset, relative to the moving large-sweep point. */
  loopAt(t: number): { x: number; y: number };
  readonly loopRadius: number;
  readonly amplitudeX: number;
  readonly amplitudeY: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly cycleSeconds: number;
  readonly loopPeriodSeconds: number;
}

const TWO_PI = Math.PI * 2;
const EPSILON = 0.0001;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createBrushPath(
  bounds: RectBounds,
  options: BrushPathOptions = {},
): BrushPath {
  const minX = Math.min(bounds.minX, bounds.maxX);
  const maxX = Math.max(bounds.minX, bounds.maxX);
  const minY = Math.min(bounds.minY, bounds.maxY);
  const maxY = Math.max(bounds.minY, bounds.maxY);

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const halfX = Math.max(0, (maxX - minX) / 2);
  const halfY = Math.max(0, (maxY - minY) / 2);

  // Keep the small loop fully inside the highlighted region. For very small
  // regions (single tooth) the loop shrinks instead of spilling out.
  let loopRadius: number;
  if (options.fixedLoopRadius !== undefined && options.fixedLoopRadius > 0) {
    // Caller-locked radius (e.g. a multiple of the single-tooth width), clamped
    // so the visible scrub circle stays inside the active region.
    loopRadius = Math.min(options.fixedLoopRadius, Math.max(0.01, Math.min(halfX, halfY)));
  } else {
    loopRadius = Math.max(0.01, Math.min(halfX, halfY) * 0.26);
  }
  const amplitudeX = Math.max(EPSILON, halfX - loopRadius);
  const amplitudeY = Math.max(EPSILON, halfY - loopRadius);

  const cycleSeconds = clamp(options.cycleSeconds ?? 8, 2, 60);
  const loopPeriodSeconds = clamp(options.loopPeriodSeconds ?? 1.6, 0.4, 10);
  const phaseOffset = options.phaseOffset ?? Math.PI / 2;

  // 2:3 Lissajous: two horizontal cycles and three vertical cycles per
  // pattern. This creates a repeating, dense sweep rather than a single
  // back-and-forth line or a rotation around one fixed point.
  const largeFrequencyX = (TWO_PI * 2) / cycleSeconds;
  const largeFrequencyY = (TWO_PI * 3) / cycleSeconds;

  const loopAngle = (t: number) => (t / loopPeriodSeconds) * TWO_PI;

  const largeAt = (t: number) => ({
    x: centerX + Math.sin(t * largeFrequencyX + phaseOffset) * amplitudeX,
    y: centerY + Math.sin(t * largeFrequencyY) * amplitudeY,
  });

  const loopAt = (t: number) => {
    const angle = loopAngle(t);
    return {
      x: Math.cos(angle) * loopRadius,
      y: Math.sin(angle) * loopRadius,
    };
  };

  return {
    cycleSeconds,
    loopPeriodSeconds,
    loopRadius,
    amplitudeX,
    amplitudeY,
    centerX,
    centerY,
    largeAt,
    loopAt,
    at(t: number) {
      const large = largeAt(t);
      const loop = loopAt(t);
      // Add the loop offset relative to the path centre so the circle rides
      // on top of the large sweep.
      return {
        x: large.x + loop.x,
        y: large.y + loop.y,
      };
    },
  };
}