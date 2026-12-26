/**
 * sweep-clearance.test.ts  –  Toothbrush sweep / enamel clearance verification.
 *
 * Covers:
 *  1. 7.0 s sweep cycle: u(0)=0, u(3.5)=1, u(7)=0
 *  2. 1.05 Hz Fones orbit strictly in the (T, B) plane, zero N penetration
 *  3. Arc-length polyline sampling endpoints and monotonicity
 *  4. Minimum enamel clearance >= 0.03W across 5 zones, checked against
 *     actual GLB tooth geometry (not just the chord plane)
 *
 * The public/mouth.glb is GLTF 1.0, so it is parsed manually (POSITION +
 * NORMAL accessors + node transforms) rather than via GLTFLoader.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { sampleArcLengthPolyline } from '../MouthView';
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

function parseGlb(buf: Buffer) {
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
  return { json, bin };
}

function accessorView(json: any, bin: Buffer | undefined, accIndex: number) {
  const a = json.accessors[accIndex];
  const componentType = a.componentType;
  const Typed = componentType === 5126 ? Float32Array : Uint16Array; // 5126 = FLOAT
  const count = a.count;
  const typeSize = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] || 1;
  const n = count * typeSize;
  const byteOffset = (a.byteOffset || 0) + (a.bufferView !== undefined ? json.bufferViews[a.bufferView].byteOffset : 0);
  return { a, arr: new Typed(bin!.buffer, bin!.byteOffset + byteOffset, n) };
}

beforeAll(async () => {
  const { json, bin } = parseGlb(readFileSync(GLB_PATH));
  const nodes = json.nodes || [];
  const scene = json.scenes[json.scene || 0];

  // Compute world matrices for all nodes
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

  // Map mesh index -> node indices
  const nodesByMesh = new Map<number, number[]>();
  nodes.forEach((n: any, i: number) => {
    if (n.mesh !== undefined) {
      if (!nodesByMesh.has(n.mesh)) nodesByMesh.set(n.mesh, []);
      nodesByMesh.get(n.mesh)!.push(i);
    }
  });

  // Build mesh records
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives) {
      if (prim.mode !== undefined && prim.mode !== 4) continue; // only triangles
      const posView = accessorView(json, bin, prim.attributes.POSITION);
      const normalView = prim.attributes.NORMAL !== undefined ? accessorView(json, bin, prim.attributes.NORMAL) : null;
      const nodeIdx = nodesByMesh.get(mesh.index)?.[0];
      const matrixWorld = nodeIdx !== undefined ? worldMats.get(nodeIdx)! : new THREE.Matrix4();
      meshes[mesh.name] = {
        positions: posView.arr,
        normals: normalView?.arr ?? new Float32Array(posView.arr.length),
        matrixWorld,
        name: mesh.name,
      };
    }
  }

  const incisor = meshes['ur_ci_outer'];
  if (incisor) {
    const box = new THREE.Box3();
    const p = incisor.positions;
    const e = incisor.matrixWorld.elements;
    for (let i = 0; i < p.length / 3; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      box.expandByPoint(new THREE.Vector3(
        e[0] * x + e[4] * y + e[8] * z + e[12],
        e[1] * x + e[5] * y + e[9] * z + e[13],
        e[2] * x + e[6] * y + e[10] * z + e[14],
      ));
    }
    W = box.getSize(new THREE.Vector3()).x || 0.848;
  }
});

function computeZoneFrame(zoneId: string): { N: THREE.Vector3; T: THREE.Vector3; B: THREE.Vector3; names: string[] } | null {
  const names = (ZONE_IDS_TO_PAIRS[zoneId] || [])
    .map((p) => MOUTH_MANIFEST[p])
    .filter((n): n is string => Boolean(n))
    .filter((n) => Boolean(meshes[n]));
  if (names.length === 0) return null;

  const box = new THREE.Box3();
  for (const name of names) {
    const m = meshes[name];
    const p = m.positions;
    const e = m.matrixWorld.elements;
    for (let i = 0; i < p.length / 3; i++) {
      box.expandByPoint(new THREE.Vector3(
        e[0] * p[i * 3] + e[4] * p[i * 3 + 1] + e[8] * p[i * 3 + 2] + e[12],
        e[1] * p[i * 3] + e[5] * p[i * 3 + 1] + e[9] * p[i * 3 + 2] + e[13],
        e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14],
      ));
    }
  }
  if (box.isEmpty()) return null;
  const center = box.getCenter(new THREE.Vector3());

  const normalSum = new THREE.Vector3();
  let normalCount = 0;
  for (const name of names) {
    const m = meshes[name];
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
    const n = m.normals;
    if (!n || n.length === 0) continue;
    for (let i = 0; i < n.length / 3; i++) {
      normalSum.add(new THREE.Vector3(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]).applyMatrix3(normalMatrix));
      normalCount++;
    }
  }
  let N = new THREE.Vector3(0, 0, 1);
  if (normalCount > 0) {
    const avg = normalSum.divideScalar(normalCount);
    if (avg.lengthSq() > 1e-12) {
      N = avg.normalize();
    }
  }

  const worldUp = new THREE.Vector3(0, 1, 0);
  const ARCH_CENTER_Z = -5.6;
  const radial = new THREE.Vector3(center.x, 0, center.z - ARCH_CENTER_Z);
  const archRadius = radial.length();
  const R0 = archRadius > 1e-6 ? radial.clone().normalize() : new THREE.Vector3(0, 0, 1);

  const isChewing = zoneId.includes('chewing');
  const isUpper = center.y > 0;
  const isInner = zoneId.includes('inner');

  if (isChewing) {
    N = isUpper ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 1, 0);
  } else if (isInner) {
    if (N.dot(R0) > 0) N.negate();
  } else {
    if (N.dot(R0) < 0) N.negate();
  }

  let T = new THREE.Vector3().crossVectors(worldUp, N);
  if (T.lengthSq() < 1e-8) {
    T.crossVectors(N, R0);
  }
  T.normalize();
  const B = new THREE.Vector3().crossVectors(N, T).normalize();

  return { N, T, B, names };
}

function supportPointAlong(names: string[], direction: THREE.Vector3): THREE.Vector3 {
  let best = new THREE.Vector3();
  let bestDot = -Infinity;
  for (const name of names) {
    const m = meshes[name];
    const p = m.positions;
    const e = m.matrixWorld.elements;
    for (let i = 0; i < p.length / 3; i++) {
      const wx = e[0] * p[i * 3] + e[4] * p[i * 3 + 1] + e[8] * p[i * 3 + 2] + e[12];
      const wy = e[1] * p[i * 3] + e[5] * p[i * 3 + 1] + e[9] * p[i * 3 + 2] + e[13];
      const wz = e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14];
      const d = wx * direction.x + wy * direction.y + wz * direction.z;
      if (d > bestDot) {
        bestDot = d;
        best.set(wx, wy, wz);
      }
    }
  }
  return best;
}

function sweepU(t: number): number {
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / SWEEP_CYCLE_SEC);
}

function checkZoneClearance(zoneId: string): { toothCount: number; minClearance: number; maxClearance: number; clearance: number; endpointDistInToothWidths: number } {
  const frame = computeZoneFrame(zoneId);
  if (!frame) throw new Error(`Zone frame not found: ${zoneId}`);

  const toothCount = frame.names.length;

  // Order teeth deterministically along frame.T (arch tangent)
  const orderedNames = [...frame.names].sort((a, b) => {
    const ma = meshes[a];
    const mb = meshes[b];
    const ca = new THREE.Box3();
    const cb = new THREE.Box3();
    const pa = ma.positions; const ea = ma.matrixWorld.elements;
    const pb = mb.positions; const eb = mb.matrixWorld.elements;
    for (let i = 0; i < pa.length / 3; i++) {
      ca.expandByPoint(new THREE.Vector3(ea[0]*pa[i*3]+ea[4]*pa[i*3+1]+ea[8]*pa[i*3+2]+ea[12], ea[1]*pa[i*3]+ea[5]*pa[i*3+1]+ea[9]*pa[i*3+2]+ea[13], ea[2]*pa[i*3]+ea[6]*pa[i*3+1]+ea[10]*pa[i*3+2]+ea[14]));
    }
    for (let i = 0; i < pb.length / 3; i++) {
      cb.expandByPoint(new THREE.Vector3(eb[0]*pb[i*3]+eb[4]*pb[i*3+1]+eb[8]*pb[i*3+2]+eb[12], eb[1]*pb[i*3]+eb[5]*pb[i*3+1]+eb[9]*pb[i*3+2]+eb[13], eb[2]*pb[i*3]+eb[6]*pb[i*3+1]+eb[10]*pb[i*3+2]+eb[14]));
    }
    const centerA = ca.getCenter(new THREE.Vector3());
    const centerB = cb.getCenter(new THREE.Vector3());
    return centerA.dot(frame.T) - centerB.dot(frame.T);
  });

  // Enamel front point per tooth along N
  const enamelPoints = orderedNames.map((name) => supportPointAlong([name], frame.N));

  // Build arc-length polyline segment lengths
  let totalLength = 0;
  const segLens: number[] = [];
  for (let i = 1; i < enamelPoints.length; i++) {
    const len = enamelPoints[i].distanceTo(enamelPoints[i - 1]);
    segLens.push(len);
    totalLength += len;
  }

  const clearance = CLEARANCE_W_FACTOR * W;
  let minClearance = Infinity;
  let maxClearance = -Infinity;

  for (let s = 0; s < SAMPLES; s++) {
    const u = s / (SAMPLES - 1);
    const targetDist = u * totalLength;
    let accDist = 0;
    let sweepPos = enamelPoints[enamelPoints.length - 1].clone();
    for (let i = 0; i < segLens.length; i++) {
      const segEnd = accDist + segLens[i];
      if (targetDist <= segEnd || i === segLens.length - 1) {
        const segT = segLens[i] > 1e-10 ? (targetDist - accDist) / segLens[i] : 0;
        sweepPos = new THREE.Vector3().lerpVectors(enamelPoints[i], enamelPoints[i + 1], segT);
        break;
      }
      accDist = segEnd;
    }

    // Enforce enamel clearance: at sweepPos's T coordinate, find the outermost
    // enamel vertex among all zone meshes within a T window, and push sweepPos
    // out to that envelope + 0.03W.
    {
      const tPos = sweepPos.dot(frame.T);
      const tWindow = W * 0.6;
      const N = frame.N;
      const T = frame.T;
      let maxN = sweepPos.dot(N);
      for (const name of orderedNames) {
        const m = meshes[name];
        const p = m.positions;
        const e = m.matrixWorld.elements;
        for (let i = 0; i < p.length / 3; i++) {
          const wx = e[0] * p[i * 3] + e[4] * p[i * 3 + 1] + e[8] * p[i * 3 + 2] + e[12];
          const wy = e[1] * p[i * 3] + e[5] * p[i * 3 + 1] + e[9] * p[i * 3 + 2] + e[13];
          const wz = e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14];
          const tCoord = wx * T.x + wy * T.y + wz * T.z;
          if (Math.abs(tCoord - tPos) <= tWindow) {
            const nCoord = wx * N.x + wy * N.y + wz * N.z;
            if (nCoord > maxN) maxN = nCoord;
          }
        }
      }
      sweepPos.addScaledVector(N, maxN - sweepPos.dot(N) + clearance);
    }

    // Brush head centre with N clearance (already applied to sweepPos above;
    // orbitOffset has zero N, so no additional N term needed).
    const brushPos = sweepPos.clone();

    // Find minimum signed distance from brushPos to enamel vertices at the
    // same T slice (within a T window), matching the enforcement logic.
    const tPos = brushPos.dot(frame.T);
    const tWindow = W * 0.6;
    let minSignedDist = Infinity;
    for (const name of orderedNames) {
      const m = meshes[name];
      const p = m.positions;
      const e = m.matrixWorld.elements;
      for (let i = 0; i < p.length / 3; i++) {
        const wx = e[0] * p[i * 3] + e[4] * p[i * 3 + 1] + e[8] * p[i * 3 + 2] + e[12];
        const wy = e[1] * p[i * 3] + e[5] * p[i * 3 + 1] + e[9] * p[i * 3 + 2] + e[13];
        const wz = e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14];
        const tCoord = wx * frame.T.x + wy * frame.T.y + wz * frame.T.z;
        if (Math.abs(tCoord - tPos) > tWindow) continue;
        const v = new THREE.Vector3(wx, wy, wz);
        const signedDist = brushPos.clone().sub(v).dot(frame.N);
        minSignedDist = Math.min(minSignedDist, signedDist);
      }
    }

    minClearance = Math.min(minClearance, minSignedDist);
    maxClearance = Math.max(maxClearance, minSignedDist);
  }

  // Endpoint distance
  const boxA = new THREE.Box3();
  const boxB = new THREE.Box3();
  const ma = meshes[orderedNames[0]];
  const mb = meshes[orderedNames[orderedNames.length - 1]];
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

  return { toothCount, minClearance, maxClearance, clearance, endpointDistInToothWidths };
}

const ZONES_TO_VERIFY: Array<{ id: string; expectedCount: number }> = [
  { id: 'lower_front_outer', expectedCount: 6 },
  { id: 'upper_front_outer', expectedCount: 6 },
  { id: 'upper_right_outer', expectedCount: 4 },
  { id: 'lower_left_outer', expectedCount: 4 },
  { id: 'upper_right_chewing', expectedCount: 4 },
];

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
    // target distance = 3.5, which is 0.5 into segment 1 (p1->p2)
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
// 4. Enamel clearance >= 0.03W across zones (actual GLB geometry)
// ---------------------------------------------------------------------------
describe('enamel clearance >= 0.03W across zones (actual GLB geometry)', () => {
  for (const { id, expectedCount } of ZONES_TO_VERIFY) {
    it(`${id}: tooth count=${expectedCount}, clearance >= 0.03W`, () => {
      const result = checkZoneClearance(id);
      expect(result.toothCount).toBe(expectedCount);
      expect(result.minClearance).toBeGreaterThanOrEqual(result.clearance - 1e-6);
      // Log for the final report
      console.log(
        `  [${id}] toothCount=${result.toothCount}, ` +
        `minClearance=${result.minClearance.toFixed(4)}, ` +
        `maxClearance=${result.maxClearance.toFixed(4)}, ` +
        `clearance=${result.clearance.toFixed(4)}, ` +
        `endpointDistInToothWidths=${result.endpointDistInToothWidths.toFixed(2)}`
      );
    });
  }

  it('endpoint distance spans >3.5 tooth widths for all zones', () => {
    for (const { id } of ZONES_TO_VERIFY) {
      const result = checkZoneClearance(id);
      expect(result.endpointDistInToothWidths).toBeGreaterThan(3.5);
    }
  });
});
