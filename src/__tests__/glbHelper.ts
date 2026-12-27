import fs from 'fs';
import path from 'path';
import * as THREE from 'three';

export function loadGlbMeshes(filePath: string): Record<string, THREE.Mesh> {
  const buf = fs.readFileSync(filePath);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546C67) throw new Error('not glb');
  const chunk0Length = dv.getUint32(12, true);
  const chunk0Type = dv.getUint32(16, true);
  if (chunk0Type !== 0x4E4F534A) throw new Error('no json');
  const json = JSON.parse(buf.subarray(20, 20 + chunk0Length).toString('utf8'));
  const binStart = 20 + chunk0Length + 8;
  const binLength = dv.getUint32(20 + chunk0Length, true);
  const binBuf = buf.subarray(binStart, binStart + binLength);

  const meshes: Record<string, THREE.Mesh> = {};
  // compose node transforms
  function nodeMatrix(node: any): THREE.Matrix4 {
    const m = new THREE.Matrix4();
    if (node.matrix) m.fromArray(node.matrix);
    else {
      const t = node.translation ? new THREE.Vector3(...node.translation) : new THREE.Vector3();
      const r = node.rotation ? new THREE.Quaternion(...node.rotation) : new THREE.Quaternion();
      const s = node.scale ? new THREE.Vector3(...node.scale) : new THREE.Vector3(1,1,1);
      m.compose(t, r, s);
    }
    return m;
  }

  // flatten nodes
  const nodes = json.nodes || [];
  function traverse(nodeIdx: number, parentMatrix: THREE.Matrix4) {
    const node = nodes[nodeIdx];
    const m = nodeMatrix(node).clone().premultiply(parentMatrix);
    if (node.mesh !== undefined) {
      const meshDef = json.meshes[node.mesh];
      const prim = meshDef.primitives[0];
      // positions
      const posAcc = json.accessors[prim.attributes.POSITION];
      const posBv = json.bufferViews[posAcc.bufferView];
      const posOffset = (posBv.byteOffset || 0) + (posAcc.byteOffset || 0);
      const posArr = new Float32Array(binBuf.buffer, binBuf.byteOffset + posOffset, posAcc.count * 3);
      // indices
      let idxArr: any = null;
      if (prim.indices !== undefined) {
        const idxAcc = json.accessors[prim.indices];
        const idxBv = json.bufferViews[idxAcc.bufferView];
        const idxOffset = (idxBv.byteOffset || 0) + (idxAcc.byteOffset || 0);
        if (idxAcc.componentType === 5125) idxArr = new Uint32Array(binBuf.buffer, binBuf.byteOffset + idxOffset, idxAcc.count);
        else idxArr = new Uint16Array(binBuf.buffer, binBuf.byteOffset + idxOffset, idxAcc.count);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
      if (idxArr) geometry.setIndex(new THREE.BufferAttribute(idxArr, 1));
      geometry.applyMatrix4(m);
      const mesh = new THREE.Mesh(geometry);
      mesh.name = node.name || meshDef.name || `mesh_${nodeIdx}`;
      meshes[mesh.name] = mesh;
    }
    if (node.children) node.children.forEach((c: number) => traverse(c, m));
  }
  const scene = json.scenes[json.scene || 0];
  scene.nodes.forEach((n: number) => traverse(n, new THREE.Matrix4()));
  return meshes;
}