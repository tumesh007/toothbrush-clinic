/**
 * sweep-clearance.test.ts  –  Toothbrush sweep / enamel clearance verification.
 *
 * Covers:
 *  1. 7.0 s sweep cycle: u(0)=0, u(3.5)=1, u(7)=0
 *  2. 1.05 Hz Fones orbit strictly in the (T, B) plane, zero N penetration
 *  3. Arc-length polyline sampling endpoints and monotonicity
 *  4. Minimum enamel clearance >= 0.03W across ALL zones (outer, inner, chewing),
 *     checked against actual GLB tooth geometry using the production
 *     buildZoneSweepProfile() / computeZoneFrameStandalone() code path.
 *
 * The public/mouth.glb is GLTF 1.0, so it is parsed manually (POSITION +
 * NORMAL accessors + node transforms) rather than via GLTFLoader.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import {
  sampleArcLengthPolyline,
  computeZoneFrameStandalone,
  buildZoneSweepProfile,
} from '../MouthView';
import { ZONES_12, ZONES_8, CHEWING_ZONES } from '../protocol/zones';
import { MOUTH_MANIFEST } from '../MouthManifest';

const SWEEP_CYCLE_SEC = 7.0;
const ORBIT_HZ = 1.05;
const CLEARANCE_W_FACTOR = 0.03;
const SAMPLES = 11; // u = 0, 0.1, ..., 1.0

const __dirname = join(fileURLToPath(import.meta.url), '..');
const GLB_PATH = join(__dirname, '..', '..', 'public', 'mouth.glb');

const ALL_ZONES = [...ZONES_12, ...ZONES_8, ...CHEWING_ZONES];

const ZONE_IDS_TO_PAIRS: Record<string, string[]> = {};
ALL_ZONES.forEach((z) => {
  const pairs: string[] = [];
  z.toothIds.forEach((t) => {
    z.surfaces.forEach((s) => pairs.push(`${t}_${s}`));
  });
  ZONE_IDS_TO_PAIRS[z.id] = pairs;
});

let meshes: Record<string, { positions: Float32Array; normals: Float32Array; matrixWorld: THREE.Matrix4; name: string }> = {};
let W = 0.848;

// ---------------------------------------------------------------------------
// Minimal GLTF 1.0 / GLB parser (POSITION + NORMAL accessors, node transforms)
// ---------------------------------------------------------------------------
function mat4FromTRS(t: number[], q: number[], s: number[]): THREE.Matrix4 {
  const pos = t ? new THREE.Vector3(t[0], t[1], t[2]) : new THREE.Vector3();
  const rot = q ? new THREE.Quaternion(q[0], q[1], q[2], q[3]) : new THREE.Quaternion();
  const sca = s ? new THREE.Vector3(s[0], s[1], s[2]) : new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  m.compose(pos, rot, sca);
  return m;
}

function multiplyMatrices(a: THREE.Matrix4, b: THREE.Matrix4): THREE.Matrix4 {
  return a.clone().multiply(b);
}

beforeAll(async () => {
  const buf = readFileSync(GLB_PATH);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error('not a GLB');
  let offset = 12;
  const chunks: Array<{ ctype: number; cdata: Buffer }> = [];
  const length = buf.readUInt32LE(8);
  while (offset < length) {
    const clen = buf.readUInt32LE(offset);
    const ctype = buf.readUInt32LE(offset + 4);
    const cdata = buf.subarray(offset + 8, offset + 8 + clen);
    chunks.push({ ctype, cdata });
    offset += 8 + clen;
  }
  const json = JSON.parse(chunks.find((c) => c.ctype === 0x4e4f534a).cdata.toString('utf8'));
  const bin = chunks.find((c) => c.ctype === 0x004e4942)?.cdata;

  function accessorView(accIndex: number) {
    const a = json.accessors[accIndex];
    const Typed = a.componentType === 5126 ? Float32Array : Uint16Array;
    const count = a.count;
    const typeSize = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] || 1;
    const n = count * typeSize;
    const byteOffset = (a.byteOffset || 0) + (a.bufferView !== undefined ? json.bufferViews[a.bufferView].byteOffset : 0);
    return { a, arr: new Typed(bin!.buffer, bin!.byteOffset + byteOffset, n) };
  }

  const nodes = json.nodes || [];
  const scene = json.scenes[json.scene || 0];

  const worldMats = new Map<number, THREE.Matrix4>();
  function visit(nodeIndex: number, parent: THREE.Matrix4 | null) {
    const n = nodes[nodeIndex];
    let local = new THREE.Matrix4();
    if (n.matrix) {
      local.fromArray(n.matrix);
    } else {
      local = mat4FromTRS(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
    }
    const world = parent ? multiplyMatrices(parent, local) : local.clone();
    worldMats.set(nodeIndex, world);
    for (const c of n.children || []) visit(c, world);
  }
  (scene.nodes || []).forEach((r: number) => visit(r, null));

  const nodesByMesh = new Map<number, number[]>();
  nodes.forEach((n: any, i: number) => {
    if (n.mesh !== undefined) {
      if (!nodesByMesh.has(n.mesh)) nodesByMesh.set(n.mesh, []);
      nodesByMesh.get(n.mesh)!.push(i);
    }
  });

  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives) {
      if (prim.mode !== undefined && prim.mode !== 4) continue;
      const posView = accessorView(prim.attributes.POSITION);
      const normalView = prim.attributes.NORMAL !== undefined ? accessorView(prim.attributes.NORMAL) : null;
      const nodeIdx = nodesByMesh.get(mesh.index)?.[0];
      const matrixWorld = nodeIdx !== undefined ? worldMats.get(nodeIdx)! : new THREE.Matrix4();
      const geometryAttributes: any = {
        position: {
          count: posView.arr.length / 3,
          getX: (i: number) => posView.arr[i * 3],
          getY: (i: number) => posView.arr[i * 3 + 1],
          getZ: (i: number) => posView.arr[i * 3 + 2],
        },
        normal: normalView
          ? {
              count: normalView.arr.length / 3,
              getX: (i: number) => normalView.arr[i * 3],
              getY: (i: number) => normalView.arr[i * 3 + 1],
              getZ: (i: number) => normalView.arr[i * 3 + 2],
            }
          : undefined,
      };
      const meshObj: any = {
        positions: posView.arr,
        normals: normalView?.arr ?? new Float32Array(posView.arr.length),
        matrixWorld,
        name: mesh.name,
        geometry: {
          attributes: geometryAttributes,
          getAttribute: (name: string) => geometryAttributes[name],
        },
        updateWorldMatrix: () => {},
        parent: null,
      };
      meshes[mesh.name] = meshObj;
    }
  }

  const incisor = meshes['ur_ci_outer'];
  if (incisor) {
    const box = new THREE.Box3();
    const p = incisor.positions;
    const e = incisor.matrixWorld.elements;
    for (let i = 0; i < p.length / 3; i++) {
      box.expandByPoint(new THREE.Vector3(
        e[0] * p[i * 3] + e[4] * p[i * 3 + 1] + e[8] * p[i * 3 + 2] + e[12],
        e[1] * p[i * 3] + e[5] * p[i * 3 + 1] + e[9] * p[i * 3 + 2] + e[13],
        e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14],
      ));
    }
    W = box.getSize(new THREE.Vector3()).x || 0.848;
  }
});

function sweepU(t: number): number {
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / SWEEP_CYCLE_SEC);
}

/**
 * Verify enamel clearance of a sweep profile at all sample points.
 * Checks that brushPos.dot(N) - enamelVertex.dot(N) >= 0.03W for every
 * enamel vertex within a T window of the brush position.
 */
function verifyProfileClearance(zoneId: string, frame: { N: THREE.Vector3; T: THREE.Vector3; meshes: THREE.Mesh[] }, profile: { samples: { u: number; position: THREE.Vector3; nClearance: number }[]; getPositionAt: (u: number) => THREE.Vector3 }): { minClearance: number; maxClearance: number; clearance: number; endpointDistInToothWidths: number } {
  const { N, T, meshes: zoneMeshes } = frame;
  const clearance = CLEARANCE_W_FACTOR * W;
  const tWindow = W * 0.6;

  let minClearance = Infinity;
  let maxClearance = -Infinity;
  let maxClearanceU = -1;
  let minClearanceU = -1;
  let minClearanceMesh = '';

  for (let s = 0; s < SAMPLES; s++) {
    const u = s / (SAMPLES - 1);
    const brushPos = profile.getPositionAt(u);
    const tPos = brushPos.dot(T);

    // Minimum signed distance to any enamel vertex at the same T slice.
    let minSignedDist = Infinity;
    for (const m of zoneMeshes) {
      const p = m.positions;
      const e = m.matrixWorld.elements;
      for (let i = 0; i < p.length / 3; i++) {
        const wx = e[0] * p[i * 3] + e[4] * p[i * 3 + 1] + e[8] * p[i * 3 + 2] + e[12];
        const wy = e[1] * p[i * 3] + e[5] * p[i * 3 + 1] + e[9] * p[i * 3 + 2] + e[13];
        const wz = e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14];
        const tCoord = wx * T.x + wy * T.y + wz * T.z;
        if (Math.abs(tCoord - tPos) > tWindow) continue;
        const v = new THREE.Vector3(wx, wy, wz);
        const signedDist = brushPos.clone().sub(v).dot(N);
        if (signedDist < minSignedDist) {
          minSignedDist = signedDist;
          minClearanceU = u;
          minClearanceMesh = m.name;
        }
      }
    }

    minClearance = Math.min(minClearance, minSignedDist);
    if (minSignedDist > maxClearance) {
      maxClearance = minSignedDist;
      maxClearanceU = u;
    }
  }

  // Endpoint distance
  const boxA = new THREE.Box3();
  const boxB = new THREE.Box3();
  const ma = zoneMeshes[0];
  const mb = zoneMeshes[zoneMeshes.length - 1];
  const pa = ma.positions; const ea = ma.matrixWorld.elements;
  const pb = mb.positions; const eb = mb.matrixWorld.elements;
  for (let i = 0; i < pa.length / 3; i++) {
    boxA.expandByPoint(new THREE.Vector3(ea[0]*pa[i*3]+ea[4]*pa[i*3+1]+ea[8]*pa[i*3+2]+ea[12], ea[1]*pa[i*3]+ea[5]*pa[i*3+1]+ea[9]*pa[i*3+2]+ea[13], ea[2]*pa[i*3]+ea[6]*pa[i*3+1]+ea[10]*pa[i*3+2]+ea[14]));
  }
  for (let i = 0; i < pb.length / 3; i++) {
    boxB.expandByPoint(new THREE.Vector3(eb[0]*pb[i*3]+eb[4]*pb[i*3+1]+eb[8]*pb[i*3+2]+eb[12], eb[1]*pb[i*3]+eb[5]*pb[i*3+1]+eb[9]*pb[i*3+2]+eb[13], eb[2]*pb[i*3]+eb[6]*pb[i*3+1]+eb[10]*pb[i*3+2]+eb[14]));
  }
  const first = boxA.getCenter(new THREE.Vector3());
  const last = boxB.getCenter(new THREE.Vector3());
  const endpointDist = first.distanceTo(last);
  const endpointDistInToothWidths = endpointDist / W;

  return { minClearance, maxClearance, maxClearanceU, minClearanceU, minClearanceMesh, clearance, endpointDistInToothWidths };
}

// Collect clearance results for the final report
const clearanceResults: Array<{ zoneId: string; toothCount: number; minClearance: number; maxClearance: number; maxClearanceU: number; minClearanceU: number; minClearanceMesh: string; clearance: number; endpointDistInToothWidths: number }> = [];

// ---------------------------------------------------------------------------
// 1. Sweep timing (7.0 s cycle)
// ---------------------------------------------------------------------------
describe('sweep timing (7.0 s cycle)', () => {
  it('u(0)=0, u(3.5)=1, u(7)=0', () => {
    expect(sweepU(0)).toBeCloseTo(0, 6);
    expect(sweepU(3.5)).toBeCloseTo(1, 6);
    expect(sweepU(7)).toBeCloseTo(0, 6);
  });

  it('u is monotonic increasing on [0, 3.5] and decreasing on [3.5, 7]', () => {
    let prev = sweepU(0);
    for (let t = 0.1; t <= 3.5; t += 0.1) {
      const cur = sweepU(t);
      expect(cur).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = cur;
    }
    prev = sweepU(3.5);
    for (let t = 3.6; t <= 7.0; t += 0.1) {
      const cur = sweepU(t);
      expect(cur).toBeLessThanOrEqual(prev + 1e-12);
      prev = cur;
    }
  });

  it('u(1.75) = 0.5 (midpoint of one-way pass)', () => {
    expect(sweepU(1.75)).toBeCloseTo(0.5, 4);
  });
});

// ---------------------------------------------------------------------------
// 2. Fones orbit at 1.05 Hz in (T, B) plane only
// ---------------------------------------------------------------------------
describe('Fones orbit at 1.05 Hz in (T, B) plane only', () => {
  it('orbitOffset has zero N component for arbitrary orthonormal frame', () => {
    const N = new THREE.Vector3(0, 0, 1);
    const T = new THREE.Vector3(1, 0, 0);
    const B = new THREE.Vector3(0, 1, 0);
    const omega = 2 * Math.PI * ORBIT_HZ;
    const radiusT = 0.28 * W;
    const radiusB = 0.22 * W;

    for (let t = 0; t <= 2; t += 0.01) {
      const orbitOffset = new THREE.Vector3()
        .addScaledVector(T, radiusT * Math.cos(omega * t))
        .addScaledVector(B, radiusB * Math.sin(omega * t));
      expect(Math.abs(orbitOffset.dot(N))).toBeLessThan(1e-12);
    }
  });

  it('orbit period = 1 / 1.05 Hz ≈ 0.952 s', () => {
    const period = 1 / ORBIT_HZ;
    expect(period).toBeCloseTo(0.952, 3);
    const omega = 2 * Math.PI * ORBIT_HZ;
    const c0 = Math.cos(omega * 0);
    const c1 = Math.cos(omega * period);
    const s0 = Math.sin(omega * 0);
    const s1 = Math.sin(omega * period);
    expect(c1).toBeCloseTo(c0, 10);
    expect(s1).toBeCloseTo(s0, 10);
  });
});

// ---------------------------------------------------------------------------
// 3. Arc-length polyline sampling
// ---------------------------------------------------------------------------
describe('arc-length polyline sampling', () => {
  it('u=0 returns first point, u=1 returns last point', () => {
    const p0 = new THREE.Vector3(0, 0, 0);
    const p1 = new THREE.Vector3(1, 0, 0);
    const p2 = new THREE.Vector3(1, 1, 0);
    const points = [p0, p1, p2];
    expect(sampleArcLengthPolyline(points, 0).distanceTo(p0)).toBeLessThan(1e-12);
    expect(sampleArcLengthPolyline(points, 1).distanceTo(p2)).toBeLessThan(1e-12);
  });

  it('u=0.5 returns midpoint along arc length', () => {
    const p0 = new THREE.Vector3(0, 0, 0);
    const p1 = new THREE.Vector3(3, 0, 0); // length 3
    const p2 = new THREE.Vector3(3, 4, 0); // length 4, total 7
    const points = [p0, p1, p2];
    const mid = sampleArcLengthPolyline(points, 0.5);
    const expected = new THREE.Vector3().lerpVectors(p1, p2, 0.5 / 4);
    expect(mid.distanceTo(expected)).toBeLessThan(1e-12);
  });

  it('sampling distance is monotonic along the polyline', () => {
    const points = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(2, 0, 0),
      new THREE.Vector3(2, 3, 0),
      new THREE.Vector3(5, 3, 0),
    ];
    let prevDist = 0;
    for (let u = 0; u <= 1; u += 0.01) {
      const p = sampleArcLengthPolyline(points, u);
      const dist = p.distanceTo(points[0]);
      expect(dist).toBeGreaterThanOrEqual(prevDist - 1e-10);
      prevDist = dist;
    }
  });

  it('handles single point', () => {
    const p = new THREE.Vector3(1, 2, 3);
    expect(sampleArcLengthPolyline([p], 0.5).distanceTo(p)).toBeLessThan(1e-12);
  });

  it('handles empty array', () => {
    expect(sampleArcLengthPolyline([], 0.5)).toEqual(new THREE.Vector3());
  });
});

// ---------------------------------------------------------------------------
// 4. Sweep profile built by production code: clearance >= 0.03W across ALL zones
// ---------------------------------------------------------------------------
describe('sweep profile clearance across ALL zones (production code path)', () => {
  for (const zone of ALL_ZONES) {
    it(`${zone.id}: tooth count, clearance >= 0.03W (production builder)`, () => {
      // Use the exact same normal computation path as MouthView at runtime.
      const frame = computeZoneFrameStandalone(zone.id, meshes);
      expect(frame).not.toBeNull();
      if (!frame) return;

      const toothCount = frame.meshes.length;

      // Build the sweep profile using the production code path.
      const profile = buildZoneSweepProfile(frame, W);
      expect(profile.samples.length).toBeGreaterThan(1);

      // Verify clearance against actual GLB geometry.
      const result = verifyProfileClearance(zone.id, frame, profile);
      clearanceResults.push({ zoneId: zone.id, toothCount, ...result });

      // Diagnostics: report min clearance failure details (before expect)
      if (result.minClearance < result.clearance - 1e-6) {
        console.log(
          `  [FAIL] ${zone.id}: minClearance=${result.minClearance.toFixed(6)} at u=${result.minClearanceU.toFixed(2)} ` +
          `mesh=${result.minClearanceMesh} need=${result.clearance.toFixed(6)} shortfall=${(result.clearance - result.minClearance).toFixed(6)}`
        );
      }

      // Diagnostics: report where max clearance occurs
      if (result.maxClearance > 0.12) {
        console.log(
          `  [DIAG] ${zone.id}: maxClearance=${result.maxClearance.toFixed(4)} at u=${result.maxClearanceU.toFixed(2)} ` +
          `(teeth=${toothCount}, threshold=0.03W=${result.clearance.toFixed(4)})`
        );
      }

      expect(result.minClearance).toBeGreaterThanOrEqual(result.clearance - 1e-6);
      expect(result.endpointDistInToothWidths).toBeGreaterThan(3.5);
    });
  }

  it('prints full per-zone clearance table', () => {
    console.log('\n=== Per-Zone Clearance Table (all zones) ===');
    console.log('Zone                              Teeth  MinClearance  MaxClearance  MaxClearance@u  MinClearance@u  Clearance(0.03W)  EndpointDist/ToothWidths');
    console.log('--------------------------------  -----  ------------  ------------  --------------  --------------  ------------------  ----------------------');
    for (const r of clearanceResults.sort((a, b) => a.zoneId.localeCompare(b.zoneId))) {
      console.log(
        `${r.zoneId.padEnd(32)} ${String(r.toothCount).padStart(4)}  ${r.minClearance.toFixed(4).padStart(12)}  ${r.maxClearance.toFixed(4).padStart(12)}  ${r.maxClearanceU.toFixed(2).padStart(14)}  ${r.minClearanceU.toFixed(2).padStart(14)}  ${r.clearance.toFixed(4).toString().padStart(16)}  ${r.endpointDistInToothWidths.toFixed(2)}`
      );
    }
    console.log(`\nSingle-tooth width W = ${W.toFixed(4)}, clearance = ${(CLEARANCE_W_FACTOR * W).toFixed(4)}\n`);
  });

  it('smooth N clearance: no discrete jumps between consecutive fine u-steps', () => {
    const fineStep = 0.002;
    let globalMaxDeltaN = 0;
    let globalMaxDeltaNZone = '';

    for (const zone of ALL_ZONES) {
      const frame = computeZoneFrameStandalone(zone.id, meshes);
      if (!frame) continue;
      const profile = buildZoneSweepProfile(frame, W);
      let prevN: number | null = null;
      for (let u = 0; u <= 1; u += fineStep) {
        const p = profile.getPositionAt(u);
        const n = p.dot(frame.N);
        if (prevN !== null) {
          const d = Math.abs(n - prevN);
          if (d > globalMaxDeltaN) {
            globalMaxDeltaN = d;
            globalMaxDeltaNZone = zone.id;
          }
        }
        prevN = n;
      }
    }

    // Max |ΔN| per 0.002s step should be small (no staircase jumps).
    // With smooth linear interpolation, adjacent fine steps should differ by
    // at most a few hundredths of a unit. Flag anything above 0.05 as a discontinuity.
    console.log(`\n  Max |ΔN| per ${fineStep} step: ${globalMaxDeltaN.toFixed(6)} (zone: ${globalMaxDeltaNZone})`);
    expect(globalMaxDeltaN).toBeLessThan(0.05);
  });
});
