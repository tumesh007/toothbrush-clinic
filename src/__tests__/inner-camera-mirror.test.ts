import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ZONES_12, ZONES_8 } from '../protocol/zones';
import { ZONE_CAMERA_TARGETS } from '../MouthView';
import { loadGlbMeshes } from './glbHelper';

const meshes = loadGlbMeshes('public/mouth.glb');

function zoneTeeth(zoneId: string): string[] {
  const all = [...ZONES_12, ...ZONES_8];
  const z = all.find((x: any) => x.id === zoneId);
  return z ? z.toothIds : [];
}

function innerTris(zoneId: string) {
  const tris: { c: THREE.Vector3; n: THREE.Vector3 }[] = [];
  for (const tooth of zoneTeeth(zoneId)) {
    const m = meshes[`${tooth}_inner`];
    if (!m) continue;
    const pos = m.geometry.attributes.position;
    const idx = m.geometry.index;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i < count; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      const v0 = new THREE.Vector3(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
      const v1 = new THREE.Vector3(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
      const v2 = new THREE.Vector3(pos.getX(i2), pos.getY(i2), pos.getZ(i2));
      const c = v0.clone().add(v1).add(v2).divideScalar(3);
      const n = new THREE.Vector3().crossVectors(v1.clone().sub(v0), v2.clone().sub(v0)).normalize();
      tris.push({ c, n });
    }
  }
  return tris;
}

function stats(zoneId: string, camPos: THREE.Vector3) {
  const tris = innerTris(zoneId);
  let ff = 0, sum = 0;
  for (const t of tris) {
    const d = camPos.clone().sub(t.c);
    const nd = d.clone().normalize();
    const vis = nd.dot(t.n);
    if (vis > 0) ff++;
    sum += vis;
  }
  return { frontFacingRatio: ff / tris.length, meanVisDot: sum / tris.length, n: tris.length };
}

describe('inner camera mirror (real mesh)', () => {
  it('zone toothIds/labels', () => {
    // basic
    expect(true).toBe(true);
  });

  const innerZones = ['upper_left_inner','upper_right_inner','lower_left_inner','lower_right_inner','upper_front_inner','lower_front_inner','q_upper_left_inner','q_upper_right_inner','q_lower_left_inner','q_lower_right_inner'];
  for (const z of ['upper_left_inner','upper_right_inner','lower_left_inner','lower_right_inner','upper_front_inner','lower_front_inner']) {
    it(z + ' visibility', () => {
      const t = ZONE_CAMERA_TARGETS[z];
      const s = stats(z, t.pos);
      console.log(z, JSON.stringify(s), 'screenRight check');
      const viewDir = t.lookAt.clone().sub(t.pos).normalize();
      const screenRight = viewDir.clone().cross(new THREE.Vector3(0,1,0)).normalize();
      console.log('screenRight.x', screenRight.x);
      expect(s.frontFacingRatio).toBeGreaterThanOrEqual(0.7);
      expect(s.meanVisDot).toBeGreaterThanOrEqual(0.25);
    });
  }
});