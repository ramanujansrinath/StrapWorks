// Skull mesh: STL parsing and first-hit raycasting. No DOM.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/** Parse a binary STL (ArrayBuffer) into a flat Float32Array of triangle vertices. */
export function parseBinarySTL(buffer, scale = 1) {
  if (buffer.byteLength < 84) throw new Error('Not a binary STL');
  const dv = new DataView(buffer);
  const n = dv.getUint32(80, true);
  if (buffer.byteLength < 84 + 50 * n) throw new Error('Not a binary STL, or the file is truncated');
  const out = new Float32Array(n * 9);
  for (let i = 0, o = 84, k = 0; i < n; i++, o += 50)
    for (let j = 0; j < 9; j++) out[k++] = dv.getFloat32(o + 12 + 4 * j, true) * scale;
  return out;
}

export class Skull {
  constructor(positions) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry = g;
    this.bvh = new MeshBVH(g);
    g.computeBoundingBox();
    this.min = g.boundingBox.min.toArray();
    this.max = g.boundingBox.max.toArray();
    this._ray = new THREE.Ray();
    /** cast(origin, unitDir, far) -> distance to the first surface, or null */
    this.cast = (o, d, far = Infinity) => {
      this._ray.origin.fromArray(o);
      this._ray.direction.fromArray(d);
      const h = this.bvh.raycastFirst(this._ray, THREE.DoubleSide, 0, far);
      return h ? h.distance : null;
    };
  }
}
