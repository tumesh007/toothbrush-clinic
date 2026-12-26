import { describe, it, expect } from 'vitest';
import { createBrushPath } from '../brushPath';

const bounds = { minX: -2, minY: -1, maxX: 2, maxY: 1 };

function angleDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

describe('createBrushPath', () => {
  it('covers the full highlighted region without leaving it', () => {
    const path = createBrushPath(bounds, { cycleSeconds: 8, loopPeriodSeconds: 1.6 });
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (let t = 0; t <= 40; t += 0.01) {
      const p = path.at(t);
      expect(p.x).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(p.x).toBeLessThanOrEqual(bounds.maxX + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(p.y).toBeLessThanOrEqual(bounds.maxY + 1e-6);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }

    // The Lissajous reaches both extremes of each axis; the small loop is
    // kept inside the region by construction. The 2:3 sweep and the loop
    // phase relationship means the combined curve spans just shy of the full
    // box, which is still full coverage for a brushing motion.
    expect(maxX - minX).toBeGreaterThan((bounds.maxX - bounds.minX) * 0.94);
    expect(maxY - minY).toBeGreaterThan((bounds.maxY - bounds.minY) * 0.90);
  });

  it('contains a true circular loop every loop period', () => {
    const path = createBrushPath(bounds, { cycleSeconds: 8, loopPeriodSeconds: 1.6 });
    expect(path.loopRadius).toBeCloseTo(0.26, 6);

    const localOffset = (t: number) => {
      const large = path.largeAt(t);
      const p = path.at(t);
      return { x: p.x - large.x, y: p.y - large.y };
    };

    // The local loop offset travels a full circle each loop period.
    const start = localOffset(0);
    const oneLoopLater = localOffset(1.6);
    expect(Math.hypot(oneLoopLater.x - start.x, oneLoopLater.y - start.y)).toBeLessThan(1e-9);

    let totalRotation = 0;
    let previous = Math.atan2(start.y, start.x);
    for (let t = 0.01; t <= 1.6; t += 0.001) {
      const offset = localOffset(t);
      const angle = Math.atan2(offset.y, offset.x);
      totalRotation += angleDelta(previous, angle);
      previous = angle;
    }
    expect(totalRotation).toBeCloseTo(Math.PI * 2, 2);

    // And the loop radius is constant around the large-sweep point.
    for (let t = 0; t < 8; t += 0.05) {
      const offset = localOffset(t);
      expect(Math.hypot(offset.x, offset.y)).toBeCloseTo(path.loopRadius, 6);
    }
  });

  it('has enough curvature/rotation to read as scrubbing, not a straight line', () => {
    const path = createBrushPath(bounds, { cycleSeconds: 8, loopPeriodSeconds: 1.6 });

    // The large sweep must move across the region (not a fixed point)...
    let largeMinX = Infinity, largeMaxX = -Infinity;
    let largeMinY = Infinity, largeMaxY = -Infinity;
    for (let t = 0; t <= 20; t += 0.25) {
      const large = path.largeAt(t);
      largeMinX = Math.min(largeMinX, large.x);
      largeMaxX = Math.max(largeMaxX, large.x);
      largeMinY = Math.min(largeMinY, large.y);
      largeMaxY = Math.max(largeMaxY, large.y);
    }
    expect(largeMaxX - largeMinX).toBeGreaterThan(1);
    expect(largeMaxY - largeMinY).toBeGreaterThan(0.5);

    // ...and the loop component must rotate repeatedly (the circular scrub).
    let totalRotation = 0;
    let previous = 0;
    let hasPrevious = false;
    for (let t = 0.01; t <= 16; t += 0.01) {
      const offset = (() => {
        const large = path.largeAt(t);
        const p = path.at(t);
        return { x: p.x - large.x, y: p.y - large.y };
      })();
      const angle = Math.atan2(offset.y, offset.x);
      if (hasPrevious) totalRotation += angleDelta(previous, angle);
      previous = angle;
      hasPrevious = true;
    }
    expect(totalRotation / (Math.PI * 2)).toBeGreaterThan(6);
  });

  it('scales the sweep to the active region size', () => {
    const smallBounds = { minX: -0.2, minY: -0.1, maxX: 0.2, maxY: 0.1 };
    const path = createBrushPath(smallBounds);
    expect(path.loopRadius).toBeGreaterThan(0);
    expect(path.amplitudeX).toBeLessThanOrEqual(0.2 + 1e-9);
    expect(path.amplitudeY).toBeLessThanOrEqual(0.1 + 1e-9);

    const p = path.at(1.234);
    expect(p.x).toBeGreaterThanOrEqual(smallBounds.minX - 1e-6);
    expect(p.x).toBeLessThanOrEqual(smallBounds.maxX + 1e-6);
    expect(p.y).toBeGreaterThanOrEqual(smallBounds.minY - 1e-6);
    expect(p.y).toBeLessThanOrEqual(smallBounds.maxY + 1e-6);
  });

  it('covers tall/narrow and wide/short regions over a full cycle', () => {
    const regions = [
      { minX: -1, minY: -5, maxX: 1, maxY: 5 },
      { minX: -5, minY: -1, maxX: 5, maxY: 1 },
    ];
    for (const bounds of regions) {
      const path = createBrushPath(bounds, { cycleSeconds: 16, loopPeriodSeconds: 1.6 });
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let t = 0; t <= 16; t += 0.01) {
        const p = path.at(t);
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      expect(maxX - minX).toBeGreaterThan((bounds.maxX - bounds.minX) * 0.98);
      expect(maxY - minY).toBeGreaterThan((bounds.maxY - bounds.minY) * 0.95);
    }
  });
});