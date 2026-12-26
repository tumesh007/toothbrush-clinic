import fs from 'fs';

const file = process.argv[2] || '/workspace/app/public/mouth.glb';
const buf = fs.readFileSync(file);
const magic = buf.readUInt32LE(0);
const length = buf.readUInt32LE(8);
if (magic !== 0x46546c67) throw new Error('not glb');
let offset = 12;
const chunks = [];
while (offset < length) {
  const clen = buf.readUInt32LE(offset);
  const ctype = buf.readUInt32LE(offset + 4);
  const cdata = buf.subarray(offset + 8, offset + 8 + clen);
  chunks.push({ ctype, cdata });
  offset += 8 + clen;
}
const json = JSON.parse(chunks.find(c => c.ctype === 0x4E4F534A).cdata.toString('utf8'));
const bin = chunks.find(c => c.ctype === 0x004E4942)?.cdata;

function accessorView(i) {
  const a = json.accessors[i];
  const start = (a.byteOffset || 0) + (a.bufferView ? json.bufferViews[a.bufferView].byteOffset : 0);
  const n = a.count * (a.type.charAt(1) - '0');
  return { a, arr: new Float32Array(bin.buffer, bin.byteOffset + start, n) };
}
function mat4(m) {
  return [
    [m[0], m[1], m[2], m[3]],
    [m[4], m[5], m[6], m[7]],
    [m[8], m[9], m[10], m[11]],
    [m[12], m[13], m[14], m[15]],
  ];
}
function mul(a, b) {
  const o = Array.from({ length: 4 }, () => new Array(4).fill(0));
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[i][j] += a[i][k] * b[k][j];
  return o;
}
function apply(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2] + m[0][3],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2] + m[1][3],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2] + m[2][3],
  ];
}
function identity() { return [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]; }

const nodes = json.nodes || [];
const scene = json.scenes[json.scene || 0];
const worldMats = new Map();
function visit(nodeIndex, parent) {
  const n = nodes[nodeIndex];
  let local;
  if (n.matrix) local = mat4(n.matrix);
  else {
    const t = n.translation || [0, 0, 0];
    const q = n.rotation || [0, 0, 0, 1];
    const s = n.scale || [1, 1, 1];
    const [x, y, z, w] = q;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, yy = y * y2, zz = z * z2;
    const xy = x * y2, xz = x * z2, yz = y * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const r00 = 1 - 2 * (yy + zz), r01 = 2 * (xy - wz), r02 = 2 * (xz + wy);
    const r10 = 2 * (xy + wz), r11 = 1 - 2 * (xx + zz), r12 = 2 * (yz - wx);
    const r20 = 2 * (xz - wy), r21 = 2 * (yz + wx), r22 = 1 - 2 * (xx + yy);
    local = [
      [r00 * s[0], r01 * s[0], r02 * s[0], t[0]],
      [r10 * s[1], r11 * s[1], r12 * s[1], t[1]],
      [r20 * s[2], r21 * s[2], r22 * s[2], t[2]],
      [0, 0, 0, 1],
    ];
  }
  const world = parent ? mul(parent, local) : local;
  worldMats.set(nodeIndex, world);
  for (const c of n.children || []) visit(c, world);
}
(scene.nodes || []).forEach(r => visit(r, null));

const meshes = json.meshes || [];
const nodesByMesh = new Map();
nodes.forEach((n, i) => { if (n.mesh !== undefined) { if (!nodesByMesh.has(n.mesh)) nodesByMesh.set(n.mesh, []); nodesByMesh.get(n.mesh).push(i); } });

const rows = [];
for (const mesh of meshes) {
  for (const prim of mesh.primitives) {
    if (prim.mode !== undefined && prim.mode !== 4) continue;
    const pos = accessorView(prim.attributes.POSITION);
    const all = [];
    for (const x of [pos.a.min[0], pos.a.max[0]])
      for (const y of [pos.a.min[1], pos.a.max[1]])
        for (const z of [pos.a.min[2], pos.a.max[2]]) all.push([x, y, z]);
    const nodeIdx = nodesByMesh.get(mesh.index)?.[0];
    const wm = nodeIdx !== undefined ? worldMats.get(nodeIdx) : identity();
    const wcorners = all.map(p => apply(wm, p));
    const wmin = [0, 0, 0].map((_, k) => Math.min(...wcorners.map(p => p[k])));
    const wmax = [0, 0, 0].map((_, k) => Math.max(...wcorners.map(p => p[k])));
    const center = wmin.map((v, k) => (v + wmax[k]) / 2);
    rows.push({ mesh: mesh.name, material: prim.material, node: nodes[nodeIdx]?.name, center, size: wmax.map((v, k) => v - wmin[k]) });
  }
}
rows.sort((a, b) => a.mesh.localeCompare(b.mesh));
for (const r of rows) {
  console.log(`${r.mesh.padEnd(24)} center=(${r.center.map(v => v.toFixed(3)).join(',')}) size=(${r.size.map(v => v.toFixed(3)).join(',')})`);
}
console.log('count', rows.length);
