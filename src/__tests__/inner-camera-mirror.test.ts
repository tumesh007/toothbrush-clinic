import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { ZONES_12, ZONES_8 } from '../protocol/zones';
import {
  applyJawVisibilityForState,
  resetJawVisibilityForCamera,
  updateJawVisibilityForZone,
  ZONE_CAMERA_TARGETS,
  type JawVisibilityResetState,
} from '../MouthView';
import { readLingualTriangles } from './glb-lingual-facets';

function toothSet(zones: { id: string; toothIds: string[] }[], id: string) {
  return new Set(zones.find((zone) => zone.id === id)?.toothIds ?? []);
}

const innerZoneIds = [
  'upper_right_inner', 'upper_left_inner', 'lower_right_inner', 'lower_left_inner',
  'q_upper_right_inner', 'q_upper_left_inner', 'q_lower_right_inner', 'q_lower_left_inner',
];
const allInnerZones = [...ZONES_12, ...ZONES_8].filter((zone) => innerZoneIds.includes(zone.id));
const lingualTriangles = readLingualTriangles(allInnerZones);

function evaluateVisibility(zoneId: string, cameraPos: Vector3) {
  const triangles = lingualTriangles[zoneId];
  const dots = triangles.map(({ centroid, normal }) =>
    cameraPos.clone().sub(centroid).normalize().dot(normal),
  );
  return {
    count: triangles.length,
    frontFacingRatio: dots.filter((dot) => dot > 0).length / dots.length,
    meanVisDot: dots.reduce((sum, dot) => sum + dot, 0) / dots.length,
  };
}

describe('inner zone mapping + camera mirror', () => {
  it('keeps the reset overview visible through same-context updates and late model loading', () => {
    const meshes = Object.fromEntries([
      'ur_m1_inner', 'gum_upper', 'lr_m1_inner', 'gum_lower',
    ].map((name) => [name, { name, visible: true }]));
    const resetState: JawVisibilityResetState = {
      resetOverride: false,
      zoneId: '',
      sessionState: '',
    };
    const protocol = { slots: [{ id: 'lower_right_inner' }, { id: 'upper_left_inner' }] };
    const brushing = { state: 'BRUSHING', currentZoneIndex: 0 };

    applyJawVisibilityForState(meshes, brushing, protocol, resetState);
    expect(meshes.ur_m1_inner.visible).toBe(false);
    expect(meshes.gum_upper.visible).toBe(false);

    resetJawVisibilityForCamera(meshes, brushing, protocol, resetState);
    applyJawVisibilityForState(meshes, brushing, protocol, resetState);
    expect(resetState.resetOverride).toBe(true);
    expect(meshes.ur_m1_inner.visible).toBe(true);
    expect(meshes.gum_upper.visible).toBe(true);
    expect(meshes.lr_m1_inner.visible).toBe(true);
    expect(meshes.gum_lower.visible).toBe(true);

    applyJawVisibilityForState(meshes, brushing, protocol, resetState);
    expect(resetState.resetOverride).toBe(true);
    expect(meshes.gum_upper.visible).toBe(true);
    expect(meshes.gum_lower.visible).toBe(true);

    applyJawVisibilityForState(
      meshes, { state: 'ZONE_TRANSITION', currentZoneIndex: 0 }, protocol, resetState,
    );
    expect(resetState.resetOverride).toBe(false);
    expect(meshes.lr_m1_inner.visible).toBe(false);
    expect(meshes.gum_lower.visible).toBe(false);
    expect(meshes.ur_m1_inner.visible).toBe(true);
    expect(meshes.gum_upper.visible).toBe(true);
  });

  it('keeps late-loaded jaw meshes consistent with a pending reset overview', () => {
    const resetState: JawVisibilityResetState = {
      resetOverride: false,
      zoneId: '',
      sessionState: '',
    };
    const protocol = { slots: [{ id: 'lower_right_inner' }] };
    const brushing = { state: 'BRUSHING', currentZoneIndex: 0 };
    const beforeLoad = { ur_m1_inner: { name: 'ur_m1_inner', visible: true } };

    resetJawVisibilityForCamera(beforeLoad, brushing, protocol, resetState);
    const loadedMeshes = Object.fromEntries([
      'ur_m1_inner', 'gum_upper', 'lr_m1_inner', 'gum_lower',
    ].map((name) => [name, { name, visible: true }]));
    applyJawVisibilityForState(loadedMeshes, brushing, protocol, resetState);

    expect(resetState.resetOverride).toBe(true);
    expect(Object.values(loadedMeshes).every((mesh) => mesh.visible)).toBe(true);
  });

  it('hides only the inactive jaw for side-inner zones and restores both jaws elsewhere', () => {
    const meshes = Object.fromEntries([
      'ur_m1_inner', 'ul_ci_outer', 'gum_upper', 'lr_m1_inner', 'll_ci_outer',
      'gum_lower', 'brush_head',
    ].map((name) => [name, { name, visible: true }]));

    updateJawVisibilityForZone(meshes, 'lower_right_inner');
    expect(meshes.ur_m1_inner.visible).toBe(false);
    expect(meshes.ul_ci_outer.visible).toBe(false);
    expect(meshes.gum_upper.visible).toBe(false);
    expect(meshes.lr_m1_inner.visible).toBe(true);
    expect(meshes.ll_ci_outer.visible).toBe(true);
    expect(meshes.gum_lower.visible).toBe(true);
    expect(meshes.brush_head.visible).toBe(true);

    updateJawVisibilityForZone(meshes, 'q_upper_left_inner');
    expect(meshes.ur_m1_inner.visible).toBe(true);
    expect(meshes.ul_ci_outer.visible).toBe(true);
    expect(meshes.gum_upper.visible).toBe(true);
    expect(meshes.lr_m1_inner.visible).toBe(false);
    expect(meshes.ll_ci_outer.visible).toBe(false);
    expect(meshes.gum_lower.visible).toBe(false);

    for (const zoneId of ['upper_right_outer', 'lower_left_chewing', 'IDLE']) {
      updateJawVisibilityForZone(meshes, zoneId);
      expect(meshes.ur_m1_inner.visible).toBe(true);
      expect(meshes.gum_upper.visible).toBe(true);
      expect(meshes.lr_m1_inner.visible).toBe(true);
      expect(meshes.gum_lower.visible).toBe(true);
    }
  });

  it('12-zone left/right toothIds match across surfaces', () => {
    for (const arch of ['upper', 'lower']) {
      for (const side of ['left', 'right']) {
        const outer = toothSet(ZONES_12, `${arch}_${side}_outer`);
        const inner = toothSet(ZONES_12, `${arch}_${side}_inner`);
        expect(inner).toEqual(outer);
      }
    }
  });

  it('8-zone left/right toothIds match across surfaces', () => {
    for (const arch of ['upper', 'lower']) {
      for (const side of ['left', 'right']) {
        const outer = toothSet(ZONES_8, `q_${arch}_${side}_outer`);
        const inner = toothSet(ZONES_8, `q_${arch}_${side}_inner`);
        expect(inner).toEqual(outer);
      }
    }
  });

  it('upper/lower and left/right inner camera targets are mirrored symmetrically', () => {
    for (const prefix of ['upper', 'lower', 'q_upper', 'q_lower']) {
      const right = ZONE_CAMERA_TARGETS[`${prefix}_right_inner`];
      const left = ZONE_CAMERA_TARGETS[`${prefix}_left_inner`];
      expect(right.pos.x).toBeCloseTo(-left.pos.x, 6);
      expect(right.pos.y).toBeCloseTo(left.pos.y, 6);
      expect(right.pos.z).toBeCloseTo(left.pos.z, 6);
      expect(right.lookAt.x).toBeCloseTo(-left.lookAt.x, 2);
      expect(right.lookAt.y).toBeCloseTo(left.lookAt.y, 2);
      expect(right.lookAt.z).toBeCloseTo(left.lookAt.z, 2);
    }
  });

  it('all eight real lingual cameras see their inner facets and reject the outer-camera control', () => {
    const table: string[] = [];
    for (const zone of allInnerZones) {
      const { id } = zone;
      const target = ZONE_CAMERA_TARGETS[id];
      const inner = evaluateVisibility(id, target.pos);
      const distance = target.pos.distanceTo(target.lookAt);
      const meanCentroid = lingualTriangles[id]
        .reduce((sum, triangle) => sum.add(triangle.centroid), new Vector3())
        .divideScalar(inner.count);
      const viewDir = target.lookAt.clone().sub(target.pos).normalize();
      const screenRight = viewDir.clone().cross(new Vector3(0, 1, 0)).normalize();
      const outerId = id.replace('_inner', '_outer');
      const outer = evaluateVisibility(id, ZONE_CAMERA_TARGETS[outerId].pos);

      expect(inner.count, `${id} must have real lingual triangles`).toBeGreaterThan(0);
      expect(target.lookAt.distanceTo(meanCentroid), `${id} lookAt must frame the real facets`).toBeLessThan(0.01);
      expect(distance, `${id} camera distance`).toBeGreaterThanOrEqual(8);
      expect(distance, `${id} camera distance`).toBeLessThanOrEqual(11.5);
      expect(inner.frontFacingRatio, `${id} frontFacingRatio`).toBeGreaterThanOrEqual(0.80);
      expect(inner.meanVisDot, `${id} meanVisDot`).toBeGreaterThanOrEqual(0.35);
      expect(screenRight.x, `${id} bathroom-mirror side`).toBeGreaterThanOrEqual(0.35);
      expect(outer.frontFacingRatio, `${outerId} negative-control frontFacingRatio`).toBeLessThan(0.40);
      expect(outer.meanVisDot, `${outerId} negative-control meanVisDot`).toBeLessThan(0);
      table.push([
        id,
        target.pos.toArray().map((n) => n.toFixed(3)).join(','),
        target.lookAt.toArray().map((n) => n.toFixed(3)).join(','),
        distance.toFixed(3),
        screenRight.x.toFixed(3),
        inner.frontFacingRatio.toFixed(3),
        inner.meanVisDot.toFixed(3),
        outer.meanVisDot.toFixed(3),
      ].join(' | '));
    }
    console.log([
      'Zone ID | camPos | lookAt | distance | screenRight.x | inner frontFacingRatio | inner meanVisDot | outer-control meanVisDot',
      ...table,
    ].join('\n'));
  });
});
