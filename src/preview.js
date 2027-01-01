// Preview meshes, cut from the same surface the STEP export uses. Pure: returns typed arrays.
// Fillets are not drawn; screw holes are cut in the UI's shader.
import { inBore } from './components.js';
import { add, sub, mul, mad, dot, cross, unit, reject } from './vec.js';

/** Closed mesh of one foot: { positions, index } in world coordinates. */
export const footMesh = (design, k, options) => strapMesh(design, design.feet[k], options);
/** The same for any entry of design.feet or design.straps; the latter are round at both ends. */
export function strapMesh(design, f, { step = 0.8, across = 10, round = 8 } = {}) {
  const P = design.params, S = design.surface;
  const T = P.footThickness, w = P.footWidth / 2, c = f.origin;
  const n = f.endAxis, s = f.side, e = f.endCentre;
  let X = cross(s, n);
  if (dot(X, f.dir) < 0) X = mul(X, -1);
  const path = f.profile, m = Math.max(4, Math.ceil((path.length - 1) * 0.2 / step)), rows = [], cols = across + 1;

  /** Points across the foot at p, looking along direction n (in the foot's own plane). */
  const row = (p, n, half, guess) => {
    const out = [];
    for (let j = 0; j < cols; j++) {
      const v = (2 * j / across - 1) * half;
      const p0 = add(p, mul(s, v));
      const at = (h, shift) => S.hitLine(add(mad(p0, n, h), shift), n);
      const nrm = (q) => { const [a, b] = S.param(q); return S.normal(a, b); };
      const b = at(guess ? guess[j].h : 0, [0, 0, 0]), h = dot(sub(b, p0), n);
      // top: find the underside point whose offset lands on the same line
      let q = b, nn = nrm(q), shift = [0, 0, 0];
      for (let it = 0; it < 3; it++) {
        const miss = reject(sub(p0, mad(q, nn, T)), n);
        shift = add(shift, miss);
        q = at(h, shift); nn = nrm(q);
      }
      out.push({ h, b, t: mad(q, nn, T) });
    }
    return out;
  };
  /** Rows of a round end, from its widest outwards. */
  const cap = (centre, axis, out, from) => {
    const caps = [];
    for (let i = 1, g = from; i <= round; i++) {
      const a = i / round * Math.PI / 2;
      caps.push(g = row(mad(centre, out, w * Math.sin(a)), axis, Math.max(1e-3, w * Math.cos(a)), g));
    }
    return caps;
  };
  if (f.startCentre) {
    const back = cross(s, f.startAxis), g = row(f.startCentre, f.startAxis, w, null);
    rows.push(...cap(f.startCentre, f.startAxis, dot(back, f.dir) > 0 ? mul(back, -1) : back, g).reverse(), g);
  }
  // a component's strap starts at the component's axis, hidden in its base
  for (let i = f.startCentre ? 1 : 0; i < m; i++) {
    const q = path[Math.round(i / m * (path.length - 1))];
    rows.push(row(q, unit(reject(S.normal(...S.param(q)), s)), w, null));
  }
  const first = row(e, n, w, null);
  rows.push(first, ...cap(e, n, X, first));

  const pos = [], index = [], R = rows.length;
  const quad = (a, b, d, e2) => index.push(a, b, d, a, d, e2);
  for (const key of ['b', 't']) {
    const o = pos.length / 3;
    for (const r of rows) for (const q of r) pos.push(...q[key]);
    for (let i = 0; i + 1 < R; i++) for (let j = 0; j + 1 < cols; j++) {
      const a = o + i * cols + j, b = a + cols;
      key === 't' ? quad(a, b, b + 1, a + 1) : quad(a, a + 1, b + 1, b);
    }
  }
  // side wall around the outline, with its own vertices so its edges stay crisp
  const rim = [];
  for (let i = 0; i < R; i++) rim.push(rows[i][cols - 1]);
  for (let j = cols - 2; j >= 0; j--) rim.push(rows[R - 1][j]);
  for (let i = R - 2; i >= 0; i--) rim.push(rows[i][0]);
  for (let j = 1; j < cols; j++) rim.push(rows[0][j]);
  const o = pos.length / 3;
  for (const q of rim) pos.push(...q.b, ...q.t);
  for (let i = 0; i + 1 < rim.length; i++) quad(o + 2 * i, o + 2 * i + 1, o + 2 * i + 3, o + 2 * i + 2);
  // make triangles face outward
  let vol = 0;
  const at = (i) => sub([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], c);
  for (let i = 0; i < index.length; i += 3) vol += dot(at(index[i]), cross(at(index[i + 1]), at(index[i + 2]))) / 6;
  if (vol < 0) for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  return { positions: new Float32Array(pos), index: new Uint32Array(index), volume: Math.abs(vol) };
}

/** Adds a skull-following bottom face between radii r0 and r1; `at(angle, r)` gives its points. */
function addBottom(pos, index, at, r0, r1, segments) {
  const rings = Math.max(2, Math.ceil((r1 - r0) / 1.5)), o = pos.length / 3, w = segments + 1;
  for (let k = 0; k <= rings; k++) for (let i = 0; i <= segments; i++) pos.push(...at(2 * Math.PI * i / segments, r0 + (r1 - r0) * k / rings));
  for (let k = 0; k < rings; k++) for (let i = 0; i < segments; i++) {
    const a = o + k * w + i, b = a + w;
    index.push(a, a + 1, b + 1, a, b + 1, b);
  }
}

/** Base of a headpost (component k): side wall, its lower rim following the skull, plus the top disc and the bottom. */
export function hubMesh(design, k, segments = 72) {
  const { base: c, axis: A, xref: u, radius: r, height } = design.components[k], S = design.surface, v = cross(A, u), pos = [], index = [], top = height - (design.components[k].edge ?? 0);      // its chamfer belongs to the fixed shape
  for (let i = 0; i <= segments; i++) {
    const a = 2 * Math.PI * i / segments, d = add(mul(u, r * Math.cos(a)), mul(v, r * Math.sin(a)));
    const low = S.hitLine(add(c, d), A), high = add(mad(c, A, top), d);
    pos.push(...low, ...high, ...high);
    if (i < segments) {
      const k = 3 * i;
      index.push(k, k + 3, k + 4, k, k + 4, k + 1);
    }
  }
  const o = pos.length / 3;
  pos.push(...mad(c, A, top));
  for (let i = 0; i < segments; i++) index.push(o, 3 * i + 2, 3 * i + 5);
  addBottom(pos, index, (a, q) => S.hitLine(add(c, add(mul(u, q * Math.cos(a)), mul(v, q * Math.sin(a)))), A), 0, r, segments);
  return { positions: new Float32Array(pos), index: new Uint32Array(index) };
}

/** Outside, top, bottom and opening of a chamber or pedestal base. Angled holes are cut in the shader. */
export function partMesh(design, k, segments = 96) {
  const c = design.components[k], S = design.surface, v = cross(c.axis, c.xref), pos = [], index = [];
  const at = (a, r, z) => add(add(mad(c.base, c.axis, z), mul(c.xref, r * Math.cos(a))), mul(v, r * Math.sin(a)));
  const foot = (p) => { const q = S.hitLine(p, c.axis), z = dot(sub(q, p), c.axis); return z > -c.drop - 1 ? q : mad(p, c.axis, -c.drop); };
  // one strip per straight piece of the outline, so that edges stay crisp
  const strips = [[[c.radius, null], c.wall[0]], ...c.wall.slice(1).map((w, i) => [c.wall[i], w]), [[c.radius, c.height], [c.bore, c.height]]];
  if (c.bore) strips.push([[c.bore, c.height], [c.bore, null]]);
  for (const ends of strips) {
    const o = pos.length / 3;
    for (let i = 0; i <= segments; i++) {
      const a = 2 * Math.PI * i / segments;
      for (const [r, z] of ends) pos.push(...(z === null ? foot(at(a, r, 0)) : at(a, r, z)));
      if (i < segments) { const j = o + 2 * i; index.push(j, j + 2, j + 3, j, j + 3, j + 1); }
    }
  }
  addBottom(pos, index, (a, r) => foot(at(a, r, 0)), c.bore, c.radius, segments);
  return { positions: new Float32Array(pos), index: new Uint32Array(index) };
}

/** The visible body of component k. The headpost's own shape is not in it: that one is fixed, see post-mesh.json and dovetail.json. */
export const bodyMesh = (design, k, coarse = false) => (design.components[k].type === 'post' ? hubMesh(design, k, coarse ? 48 : 72) : partMesh(design, k, coarse ? 48 : 96));

/** Drops the triangles of a mesh that lie in a chamber's opening, where nothing is built. */
export function withoutOpenings(mesh, parts) {
  if (!parts.some((c) => c.bore)) return mesh;
  const P = mesh.positions, I = mesh.index, gone = new Uint8Array(P.length / 3), keep = [];
  for (let i = 0; i < gone.length; i++) gone[i] = inBore(parts, [P[3 * i], P[3 * i + 1], P[3 * i + 2]]) ? 1 : 0;
  for (let i = 0; i < I.length; i += 3) if (!(gone[I[i]] && gone[I[i + 1]] && gone[I[i + 2]])) keep.push(I[i], I[i + 1], I[i + 2]);
  return { ...mesh, index: new Uint32Array(keep) };
}
