import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { ZoneDefinition } from '../protocol/zones';

interface GlbNode {
  name?: string; mesh?: number; children?: number[]; matrix?: number[];
  translation?: number[]; rotation?: [number, number, number, number]; scale?: number[];
}
interface GlbDocument {
  nodes: GlbNode[];
  scenes: Array<{ nodes: number[] }>;
  scene: number;
  meshes: Array<{ primitives: Array<{ attributes: { POSITION: number }; indices?: number }> }>;
  accessors: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }>;
  bufferViews: Array<{ byteOffset?: number; byteStride?: number }>;
}
interface RawMesh { vertices: Vector3[]; faces: number[][] }
export interface LingualTriangle { centroid: Vector3; normal: Vector3 }

export function readLingualTriangles(zones: ZoneDefinition[]): Record<string, LingualTriangle[]> {
  const buf = readFileSync(resolve(process.cwd(), 'public/mouth.glb'));
  const chunk0Length = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + chunk0Length).toString('utf8')) as GlbDocument;
  const binOffset = 20 + chunk0Length;
  const binLength = buf.readUInt32LE(binOffset);
  const bin = buf.subarray(binOffset + 8, binOffset + 8 + binLength);
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const meshes = new Map<string, RawMesh>();
  const accessorValues = (index: number): number[] => {
    const accessor = gltf.accessors[index], view = gltf.bufferViews[accessor.bufferView];
    const components = accessor.type === 'VEC3' ? 3 : 1;
    const bytes = accessor.componentType === 5126 || accessor.componentType === 5125 ? 4 :
      accessor.componentType === 5123 ? 2 : 1;
    const stride = view.byteStride ?? bytes * components;
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const get = accessor.componentType === 5126 ? data.getFloat32.bind(data) :
      accessor.componentType === 5125 ? data.getUint32.bind(data) :
      accessor.componentType === 5123 ? data.getUint16.bind(data) : data.getUint8.bind(data);
    return Array.from({ length: accessor.count * components }, (_, i) =>
      get(offset + Math.floor(i / components) * stride + (i % components) * bytes, true),
    );
  };
  const visit = (index: number, parent: Matrix4): void => {
    const node = gltf.nodes[index];
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])),
      new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(node.scale ?? [1, 1, 1])),
    );
    const world = parent.clone().multiply(local);
    if (node.mesh !== undefined && node.name) {
      const vertices: Vector3[] = [], faces: number[][] = [];
      for (const primitive of gltf.meshes[node.mesh].primitives) {
        const values = accessorValues(primitive.attributes.POSITION);
        const base = vertices.length;
        for (let i = 0; i < values.length; i += 3) {
          vertices.push(new Vector3(values[i], values[i + 1], values[i + 2]).applyMatrix4(world));
        }
        const indices = primitive.indices === undefined ? values.map((_, i) => i) : accessorValues(primitive.indices);
        for (let i = 0; i + 2 < indices.length; i += 3) faces.push(indices.slice(i, i + 3).map((v) => v + base));
      }
      meshes.set(node.name, { vertices, faces });
    }
    node.children?.forEach((child) => visit(child, world));
  };
  const sceneRoot = new Matrix4();
  gltf.scenes[gltf.scene].nodes.forEach((root) => visit(root, sceneRoot));

  const toothIds = [...meshes.keys()].filter((name) => name.endsWith('_outer')).map((name) => name.slice(0, -6));
  const centerOf = (id: string): Vector3 => {
    const points = [...meshes.entries()].filter(([name]) => name.startsWith(`${id}_`))
      .flatMap(([, mesh]) => mesh.vertices);
    if (points.length === 0) throw new Error(`Missing GLB meshes for tooth ${id}`);
    return points.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(points.length);
  };
  const archCenters = { upper: new Vector3(), lower: new Vector3() };
  for (const arch of ['upper', 'lower'] as const) {
    const ids = toothIds.filter((id) => id.startsWith(arch === 'upper' ? 'u' : 'l'));
    if (ids.length === 0) throw new Error(`No ${arch} teeth found in mouth.glb`);
    ids.forEach((id) => archCenters[arch].add(centerOf(id)));
    archCenters[arch].divideScalar(ids.length);
  }

  return Object.fromEntries(zones.filter((zone) => zone.id.endsWith('_inner')).map((zone) => {
    const arch = zone.id.includes('upper') ? 'upper' : 'lower';
    const triangles: LingualTriangle[] = [];
    for (const toothId of zone.toothIds) {
      const mesh = meshes.get(`${toothId}_inner`);
      if (!mesh) throw new Error(`Missing GLB inner mesh for tooth ${toothId} in ${zone.id}`);
      const toothCenter = centerOf(toothId);
      for (const face of mesh.faces) {
        const [v0, v1, v2] = face.map((index) => mesh.vertices[index]);
        const centroid = v0.clone().add(v1).add(v2).divideScalar(3);
        const normal = v1.clone().sub(v0).cross(v2.clone().sub(v0)).normalize();
        if (normal.dot(centroid.clone().sub(toothCenter)) < 0) normal.negate();
        const toArchInteriorXZ = new Vector3(
          archCenters[arch].x - centroid.x, 0, archCenters[arch].z - centroid.z,
        ).normalize();
        if (Math.abs(normal.y) < 0.70 &&
          normal.x * toArchInteriorXZ.x + normal.z * toArchInteriorXZ.z > 0.35) {
          triangles.push({ centroid, normal });
        }
      }
    }
    return [zone.id, triangles];
  }));
}
