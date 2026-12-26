import fs from 'fs';

const file = '/workspace/app/public/mouth.glb';
const buf = fs.readFileSync(file);
const length = buf.readUInt32LE(8);
let offset = 12;
const chunks = [];
while (offset < length) {
  const clen = buf.readUInt32LE(offset);
  const ctype = buf.readUInt32LE(offset + 4);
  chunks.push({ ctype, cdata: buf.subarray(offset + 8, offset + 8 + clen) });
  offset += 8 + clen;
}
const json = JSON.parse(chunks.find(c => c.ctype === 0x4E4F534A).cdata.toString('utf8'));
const bin = chunks.find(c => c.ctype === 0x004E4942)?.cdata;

function accessorView(i) {
  const a = json.accessors[i];
  const start = (a.byteOffset || 0) + (a.bufferView ? json.bufferViews[a.bufferView].byteOffset : 0);
  const n = a.count * (a.type === 'SCALAR' ? 1 : Number(a.type.slice(3)));
  return { a, arr: new Float32Array(bin.buffer, bin.byteOffset + start, n) };
}
function mat4(m) {
  return [[m[0],m[1],m[2],m[3]],[m[4],m[5],m[6],m[7]],[m[8],m[9],m[10],m[11]],[m[12],m[13],m[14],m[15]]];
}
function mul(a, b) {
  const o = Array.from({length:4}, () => new Array(4).fill(0));
  for (let i=0;i<4;i++) for (let j=0;j<4;j++) for (let k=0;k<4;k++) o[i][j] += a[i][k]*b[k][j];
  return o;
}
function apply(m, v) {
  return [m[0][0]*v[0]+m[0][1]*v[1]+m[0][2]*v[2]+m[0][3], m[1][0]*v[0]+m[1][1]*v[1]+m[1][2]*v[2]+m[1][3], m[2][0]*v[0]+m[2][1]*v[1]+m[2][2]*v[2]+m[2][3]];
}
function applyNormal(m, n) {
  // inverse transpose of upper 3x3
  const a = m, det = a[0][0]*(a[1][1]*a[2][2]-a[1][2]*a[2][1]) - a[0][1]*(a[1][0]*a[2][2]-a[1][2]*a[2][0]) + a[0][2]*(a[1][0]*a[2][1]-a[1][1]*a[2][0]);
  const inv = [
    [(a[1][1]*a[2][2]-a[1][2]*a[2][1])/det, (a[0][2]*a[2][1]-a[0][1]*a[2][2])/det, (a[0][1]*a[1][2]-a[0][2]*a[1][1])/det],
    [(a[2][1]*a[0][2]-a[2][2]*a[0][1])/det, (a[0][0]*a[2][2]-a[0][2]*a[2][0])/det, (a[0][2]*a[1][0]-a[0][0]*a[1][2])/det],
    [(a[1][0]*a[2][1]-a[1][1]*a[2][0])/det, (a[0][1]*a[2][0]-a[0][0]*a[2][1])/det, (a[0][0]*a[1][1]-a[0][1]*a[1][0])/det],
  ];
  return [
    inv[0][0]*n[0]+inv[0][1]*n[1]+inv[0][2]*n[2],
    inv[1][0]*n[0]+inv[1][1]*n[1]+inv[1][2]*n[2],
    inv[2][0]*n[0]+inv[2][1]*n[1]+inv[2][2]*n[2],
  ];
}
function normalize(v) { const l = Math.hypot(...v) || 1; return v.map(x => x/l); }
function identity() { return [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]; }

const nodes = json.nodes || [];
const scene = json.scenes[json.scene || 0];
const worldMats = new Map();
function visit(nodeIndex, parent) {
  const n = nodes[nodeIndex];
  let local;
  if (n.matrix) local = mat4(n.matrix);
  else {
    const t = n.translation || [0,0,0], q = n.rotation || [0,0,0,1], s = n.scale || [1,1,1];
    const [x,y,z,w] = q;
    const x2=x+x,y2=y+y,z2=z+z;
    const xx=x*x2,yy=y*y2,zz=z*z2,xy=x*y2,xz=x*z2,yz=y*z2,wx=w*x2,wy=w*y2,wz=w*z2;
    const r00=1-2*(yy+zz),r01=2*(xy-wz),r02=2*(xz+wy);
    const r10=2*(xy+wz),r11=1-2*(xx+zz),r12=2*(yz-wx);
    const r20=2*(xz-wy),r21=2*(yz+wx),r22=1-2*(xx+yy);
    local = [[r00*s[0],r01*s[0],r02*s[0],t[0]],[r10*s[1],r11*s[1],r12*s[1],t[1]],[r20*s[2],r21*s[2],r22*s[2],t[2]],[0,0,0,1]];
  }
  const world = parent ? mul(parent, local) : local;
  worldMats.set(nodeIndex, world);
  for (const c of n.children || []) visit(c, world);
}
(scene.nodes || []).forEach(r => visit(r, null));

const meshes = json.meshes || [];
const nodesByMesh = new Map();
nodes.forEach((n,i) => { if (n.mesh !== undefined) { if (!nodesByMesh.has(n.mesh)) nodesByMesh.set(n.mesh, []); nodesByMesh.get(n.mesh).push(i); } });

const toothData = [];
for (const mesh of meshes) {
  for (const prim of mesh.primitives) {
    if (prim.mode !== undefined && prim.mode !== 4) continue;
    const pos = accessorView(prim.attributes.POSITION); if (mesh.name === "ur_ci_outer") console.log("DBG", prim.attributes, pos.a, pos.arr.length);
    const nor = prim.attributes.NORMAL !== undefined ? accessorView(prim.attributes.NORMAL) : null;
    const nodeIdx = nodesByMesh.get(mesh.index)?.[0];
    const wm = nodeIdx !== undefined ? worldMats.get(nodeIdx) : identity();
    const verts = [], norms = [];
    for (let i = 0; i < pos.arr.length; i += 3) {
      verts.push(apply(wm, [pos.arr[i], pos.arr[i+1], pos.arr[i+2]]));
      if (nor) norms.push(normalize(applyNormal(wm, [nor.arr[i], nor.arr[i+1], nor.arr[i+2]])));
      else norms.push([0,1,0]);
    }
    // bbox
    const wmin = [0,0,0].map((_,k) => Math.min(...verts.map(v => v[k])));
    const wmax = [0,0,0].map((_,k) => Math.max(...verts.map(v => v[k])));
    const center = wmin.map((v,k) => (v+wmax[k])/2);
    // average normal
    let avg = [0,0,0];
    norms.forEach(n => { avg[0]+=n[0]; avg[1]+=n[1]; avg[2]+=n[2]; });
    avg = normalize(avg);
    // support along average normal
    let best = null, bestDot = -Infinity;
    verts.forEach((v,i) => { const d = v[0]*avg[0]+v[1]*avg[1]+v[2]*avg[2]; if (d > bestDot) { bestDot = d; best = v; } });
    // arch angle (side-aware ellipse param)
    const ARCH_A = 4.8, ARCH_B = 5.6;
    const t = center[0] >= 0
      ? Math.atan2(center[0]/ARCH_A, (center[2]+ARCH_B)/ARCH_B)
      : -Math.atan2(-center[0]/ARCH_A, (center[2]+ARCH_B)/ARCH_B);
    if (!best) console.error("NO BEST", mesh.name, "verts", verts.length, "avg", avg);
    toothData.push({ name: mesh.name, center, size: wmax.map((v,k)=>v-wmin[k]), avgNormal: avg, support: best, t, tDeg: t*180/Math.PI });
  }
}
toothData.sort((a,b) => a.name.localeCompare(b.name));
console.log('TOOTH DATA');
for (const d of toothData) {
  console.log(`${d.name.padEnd(24)} t=${d.tDeg.toFixed(2).padStart(7)} center=(${d.center.map(v=>v.toFixed(3)).join(',')}) N=(${d.avgNormal.map(v=>v.toFixed(2)).join(',')}) P=(${d.support.map(v=>v.toFixed(3)).join(',')})`);
}

// Zones
const zones = {
  upper_right_outer: ['ur_m2_outer','ur_m1_outer','ur_pm2_outer','ur_pm1_outer'],
  upper_front_outer: ['ur_c_outer','ur_li_outer','ur_ci_outer','ul_ci_outer','ul_li_outer','ul_c_outer'],
  upper_left_outer: ['ul_pm1_outer','ul_pm2_outer','ul_m1_outer','ul_m2_outer'],
  lower_right_outer: ['lr_m2_outer','lr_m1_outer','lr_pm2_outer','lr_pm1_outer'],
  lower_front_outer: ['lr_c_outer','lr_li_outer','lr_ci_outer','ll_ci_outer','ll_li_outer','ll_c_outer'],
  lower_left_outer: ['ll_pm1_outer','ll_pm2_outer','ll_m1_outer','ll_m2_outer'],
  upper_right_inner: ['ur_m2_inner','ur_m1_inner','ur_pm2_inner','ur_pm1_inner'],
  upper_front_inner: ['ur_c_inner','ur_li_inner','ur_ci_inner','ul_ci_inner','ul_li_inner','ul_c_inner'],
  upper_left_inner: ['ul_pm1_inner','ul_pm2_inner','ul_m1_inner','ul_m2_inner'],
  lower_right_inner: ['lr_m2_inner','lr_m1_inner','lr_pm2_inner','lr_pm1_inner'],
  lower_front_inner: ['lr_c_inner','lr_li_inner','lr_ci_inner','ll_ci_inner','ll_li_inner','ll_c_inner'],
  lower_left_inner: ['ll_pm1_inner','ll_pm2_inner','ll_m1_inner','ll_m2_inner'],
  q_upper_right_outer: ['ur_m2_outer','ur_m1_outer','ur_pm2_outer','ur_pm1_outer','ur_c_outer','ur_li_outer','ur_ci_outer'],
  q_upper_left_outer: ['ul_m2_outer','ul_m1_outer','ul_pm2_outer','ul_pm1_outer','ul_c_outer','ul_li_outer','ul_ci_outer'],
  q_lower_right_outer: ['lr_m2_outer','lr_m1_outer','lr_pm2_outer','lr_pm1_outer','lr_c_outer','lr_li_outer','lr_ci_outer'],
  q_lower_left_outer: ['ll_m2_outer','ll_m1_outer','ll_pm2_outer','ll_pm1_outer','ll_c_outer','ll_li_outer','ll_ci_outer'],
  q_upper_right_inner: ['ur_m2_inner','ur_m1_inner','ur_pm2_inner','ur_pm1_inner','ur_c_inner','ur_li_inner','ur_ci_inner'],
  q_upper_left_inner: ['ul_m2_inner','ul_m1_inner','ul_pm2_inner','ul_pm1_inner','ul_c_inner','ul_li_inner','ul_ci_inner'],
  q_lower_right_inner: ['lr_m2_inner','lr_m1_inner','lr_pm2_inner','lr_pm1_inner','lr_c_inner','lr_li_inner','lr_ci_inner'],
  q_lower_left_inner: ['ll_m2_inner','ll_m1_inner','ll_pm2_inner','ll_pm1_inner','ll_c_inner','ll_li_inner','ll_ci_inner'],
  upper_right_chewing: ['ur_m1_chewing','ur_m2_chewing','ur_pm1_chewing','ur_pm2_chewing'],
  upper_left_chewing: ['ul_m1_chewing','ul_m2_chewing','ul_pm1_chewing','ul_pm2_chewing'],
  lower_left_chewing: ['ll_m1_chewing','ll_m2_chewing','ll_pm1_chewing','ll_pm2_chewing'],
  lower_right_chewing: ['lr_m1_chewing','lr_m2_chewing','lr_pm1_chewing','lr_pm2_chewing'],
};
console.log('\nZONE ENDPOINTS (tooth centers, arch-angle sorted)');
for (const [zone, names] of Object.entries(zones)) {
  const ds = names.map(n => toothData.find(d => d.name === n)).filter(Boolean);
  ds.sort((a,b) => a.t - b.t);
  const span = ds.length > 1 ? Math.hypot(...ds[ds.length-1].center.map((v,i)=>v-ds[0].center[i])) : 0;
  console.log(`${zone.padEnd(28)} n=${ds.length} first=${ds[0].name.padEnd(22)} t=${ds[0].tDeg.toFixed(2).padStart(7)}  last=${ds[ds.length-1].name.padEnd(22)} t=${ds[ds.length-1].tDeg.toFixed(2).padStart(7)}  centerDist=${span.toFixed(3)}`);
}
