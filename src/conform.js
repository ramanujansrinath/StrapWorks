// Conforming maths. Pure: no DOM, no three.js. The skull is only seen through
// cast(origin, unitDir, far) -> distance to first surface | null.
//
// One underside surface is shared by every component and foot. It is a radial
// height field over a sphere fitted to the local skull:
//     S(a,b) = C + rho(a,b) * dir(a,b)
// with (a,b) in mm, azimuthal-equidistant about the middle of all components. Feet
// therefore never have nearly coincident undersides, which is what breaks CAD booleans.
// No component is special: posts, chambers and pedestal bases are one list, feet are optional.
// Free straps belong to no component: straight, round at both ends, joined to whatever they overlap.
import { DOVETAIL, inBore, isDovetail, offAxis, placeAnyHoles, placeHoles, screwAxes, sized } from './components.js';
import { add, sub, mul, mad, dot, cross, len, unit, reject } from './vec.js';

export const DEFAULTS = {
  hubDiameter: 12.7, hubHeight: 4.775,
  footThickness: 1.651, footWidth: 7.112,
  // Hole gaps, mm along the underside; any foot can override them.
  firstGap: 4.681,      // hub edge to centre of first hole
  interHoleGap: 5.969,  // centre to centre
  lastGap: null,        // second-last to last hole, centre to centre; null = same as interHoleGap
  strapGap: 7,          // centre to centre on straps that stand on their own
  // Screws: VOI (Movora) TI ST 270.07A and 270.08A: 2.7 mm cortical, self-tapping, cruciform, with the head of a 2.4 mm screw.
  // That head is 4.0 mm wide in VOI's catalogue of 2.4 mm screws; its angle is not given there. 0.2 mm of room for the thread, 0.5 for the head.
  holeDiameter: 2.90, csinkDiameter: 4.50, csinkAngle: 90,
  filletRadius: 1.0,
  // The headpost (backend/post.py): fixed geometry, given here for clearance checks only.
  postDiameter: 12.7, postHeight: 30, postBaseHeight: 3, postShaftDiameter: 11.1252,
  driverDiameter: 6,
  minBone: 2,           // warn when a screw has less bone than this, mm
  gap: 0.05,            // extra clearance between foot and bone
  smooth: 2.0,          // gaussian sigma, mm
  liftRadius: 2.0,      // how widely a bump lifts the foot, mm
  valleyRadius: 6,      // foot spans any valley tighter than this instead of following it, mm
  grid: 0.5,            // sample spacing, mm
  holeDepth: 2.5,       // a hit this much deeper than predicted is a hole in the skull
  maxVoid: 2,           // gaps in bone narrower than this are voids, not the inner table
  partClearance: 0.3,   // screws and screwdriver stay this far from chambers and pedestal bases, mm
  castHeight: 6,        // rays start this far outside the predicted surface
};

/** Arc length from the axis of the post (or part) to each hole of a foot that starts at radius r0. */
export function holeArcs(foot, P, r0 = P.hubDiameter / 2) {
  const inter = foot.interHoleGap ?? P.interHoleGap;
  const last = foot.lastGap ?? foot.interHoleGap ?? P.lastGap ?? inter;
  if (!(Number.isInteger(foot.holes) && foot.holes >= 1)) throw new Error('Each strap needs at least one hole');
  const out = [r0 + (foot.firstGap ?? P.firstGap)];
  for (let i = 1; i < foot.holes; i++) out.push(out[i - 1] + (i === foot.holes - 1 ? last : inter));
  if (out.some((v, i) => !(v > (i ? out[i - 1] : 0)))) throw new Error('Hole gaps must be positive');
  return out;
}

/** The same for a free strap, from its middle: negative on one side, positive on the other. */
export function strapArcs(strap, P) {
  const gap = strap.interHoleGap ?? P.strapGap, n = strap.holes;
  if (!(Number.isInteger(n) && n >= 1 && n <= 12)) throw new Error('A strap needs 1 to 12 holes');
  if (!(gap > 0)) throw new Error('Hole gaps must be positive');
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * gap);
}

/** Mean outward normal and surface point near `point`, looking along -up. */
export function localFrame(cast, point, up, radius = 8) {
  let n = unit(up), p = point;
  for (let pass = 0; pass < 3; pass++) {
    const [e1, e2] = basis(n);
    const q = [];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const x = i * radius / 4, y = j * radius / 4;
      if (Math.hypot(x, y) > radius + 1e-9) continue;
      const o = add(mad(mad(p, e1, x), e2, y), mul(n, 15));
      const d = cast(o, mul(n, -1), 30);
      if (d !== null) q.push([x, y, 15 - d]);
    }
    if (q.length < 10) throw new Error('No skull surface here');
    q.sort((a, b) => a[2] - b[2]);
    const med = q[q.length >> 1][2];
    const [gx, gy] = planeFit(q.filter((r) => Math.abs(r[2] - med) < 4));
    n = unit(add(n, add(mul(e1, -gx), mul(e2, -gy))));
    const d = cast(mad(p, n, 15), mul(n, -1), 40);
    if (d !== null) p = mad(p, n, 15 - d);
  }
  return { point: p, normal: n };
}

function basis(n) {
  const h = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = unit(reject(h, n));
  return [e1, cross(n, e1)];
}

function planeFit(q) {
  const m = q.reduce((a, r) => add(a, r), [0, 0, 0]).map((v) => v / q.length);
  let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
  for (const r of q) {
    const x = r[0] - m[0], y = r[1] - m[1], z = r[2] - m[2];
    xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z;
  }
  const D = xx * yy - xy * xy;
  return [(xz * yy - yz * xy) / D, (yz * xx - xz * xy) / D];
}

/** Radius of a sphere touching p with normal n that best fits the skull around it. */
function fitRadius(cast, p, n) {
  const [e1, e2] = basis(n);
  let num = 0, den = 0;
  for (let r = 6; r <= 15; r += 3) for (let k = 0; k < 12; k++) {
    const t = k * Math.PI / 6;
    const o = add(mad(mad(p, e1, r * Math.cos(t)), e2, r * Math.sin(t)), mul(n, 10));
    const d = cast(o, mul(n, -1), 25);
    if (d === null) continue;
    const drop = d - 10;                      // r^2 + drop^2 = 2 R drop
    num += drop * drop; den += (r * r + drop * drop) * drop / 2;
  }
  const R = num > 0 && den > 0 ? den / num : 60;
  return Math.min(80, Math.max(20, R));
}

class Patch {
  constructor(C, R, ez, ex, half, h) {
    Object.assign(this, { C, R, ez, ex, ey: cross(ez, ex), h });
    this.m = Math.ceil(half / h);
    this.n = 2 * this.m + 1;
    this.rho = new Float64Array(this.n * this.n).fill(R);
  }
  dir(a, b) {
    const r = Math.hypot(a, b), t = r / this.R;
    const k = r < 1e-9 ? 1 / this.R : Math.sin(t) / r;
    return add(add(mul(this.ex, a * k), mul(this.ey, b * k)), mul(this.ez, Math.cos(t)));
  }
  param(q) {
    const d = unit(sub(q, this.C));
    const x = dot(d, this.ex), y = dot(d, this.ey), s = Math.hypot(x, y);
    const k = s < 1e-12 ? this.R : this.R * Math.atan2(s, dot(d, this.ez)) / s;
    return [x * k, y * k];
  }
  /** Catmull-Rom interpolation of rho. */
  rhoAt(a, b) {
    const { n, m, h, rho } = this;
    const x = a / h + m, y = b / h + m;
    if (!(x >= 1 && y >= 1 && x < n - 2 && y < n - 2)) throw new Error('Foot runs off the sampled skull patch');
    const i = Math.floor(x), j = Math.floor(y), wx = cr(x - i), wy = cr(y - j);
    let v = 0;
    for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++)
      v += wx[p] * wy[q] * rho[(i - 1 + p) * n + j - 1 + q];
    return v;
  }
  S(a, b) { return mad(this.C, this.dir(a, b), this.rhoAt(a, b)); }
  normal(a, b, e = 0.25) {
    const u = sub(this.S(a + e, b), this.S(a - e, b)), v = sub(this.S(a, b + e), this.S(a, b - e));
    return unit(cross(u, v));
  }
  /** Where the line p + t*d meets the surface (p close to it). */
  hitLine(p, d) {
    let q = p;
    for (let k = 0; k < 40; k++) {
      const [a, b] = this.param(q), s = this.S(a, b), n = this.normal(a, b);
      const t = dot(sub(s, q), n) / dot(d, n);
      q = mad(q, d, t);
      if (Math.abs(t) < 1e-9) break;
    }
    return q;
  }
}
const cr = (t) => [
  ((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2,
  ((-3 * t + 4) * t + 1) * t / 2, (t - 1) * t * t / 2];

function gaussian(src, n, sigma) {
  const r = Math.ceil(3 * sigma), w = [];
  let sum = 0;
  for (let k = -r; k <= r; k++) sum += (w[k + r] = Math.exp(-k * k / (2 * sigma * sigma)));
  const clamp = (i) => (i < 0 ? 0 : i >= n ? n - 1 : i);
  const tmp = new Float64Array(n * n), out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += w[k + r] * src[i * n + clamp(j + k)];
    tmp[i * n + j] = v / sum;
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += w[k + r] * tmp[clamp(i + k) * n + j];
    out[i * n + j] = v / sum;
  }
  return out;
}

/** Smooth field >= src everywhere: dilate by a disc, then average over the same disc. */
function envelope(src, n, r) {
  const disc = [];
  for (let i = -Math.ceil(r); i <= r; i++) for (let j = -Math.ceil(r); j <= r; j++) {
    const q = Math.hypot(i, j) / r;
    if (q <= 1) disc.push([i, j, (1 - q * q) ** 2]);
  }
  const W = disc.reduce((a, d) => a + d[2], 0);
  const clamp = (i) => (i < 0 ? 0 : i >= n ? n - 1 : i);
  const max = new Float64Array(n * n), out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = src[i * n + j];
    if (v > 0) for (const [p, q] of disc) {
      const k = clamp(i + p) * n + clamp(j + q);
      if (v > max[k]) max[k] = v;
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let v = 0;
    for (const [p, q, w] of disc) v += w * max[clamp(i + p) * n + clamp(j + q)];
    out[i * n + j] = v / W;
  }
  return out;
}

/**
 * Closing with a paraboloid: fills valleys more tightly curved than `tight` (1/mm), leaves the rest alone.
 * Heights are measured along the sphere's radii. On a slope that makes a valley look tighter than it is, so the
 * limit is corrected with the local slope: a 6 mm valley counts as 6 mm anywhere on the head.
 */
function fillValleys(src, n, h, tight, base) {
  const reach = Math.ceil(8 / h), soft = gaussian(src, n, 3 / h), cx = new Float64Array(n * n), cy = new Float64Array(n * n);
  const at = (i, j) => soft[Math.min(n - 1, Math.max(0, i)) * n + Math.min(n - 1, Math.max(0, j))];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const u = (at(i + 1, j) - at(i - 1, j)) / (2 * h), v = (at(i, j + 1) - at(i, j - 1)) / (2 * h), g = Math.sqrt(1 + u * u + v * v);
    cx[i * n + j] = (tight * Math.min(6, g * (1 + u * u)) + base) / 2 * h * h;
    cy[i * n + j] = (tight * Math.min(6, g * (1 + v * v)) + base) / 2 * h * h;
  }
  const pass = (f, along, sign) => {           // sign +1: dilate (max), -1: erode (min)
    const out = new Float64Array(n * n), step = along ? 1 : n, c = along ? cy : cx;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = i * n + j, x = along ? j : i;
      let v = f[k];
      for (let q = -Math.min(reach, x); q <= Math.min(reach, n - 1 - x); q++) {
        const o = k + q * step, u = f[o] - sign * c[sign > 0 ? o : k] * q * q;       // so that the two undo each other
        if (sign > 0 ? u > v : u < v) v = u;
      }
      out[k] = v;
    }
    return out;
  };
  return pass(pass(pass(pass(src, true, 1), false, 1), false, -1), true, -1);
}

/** Fill unknown cells: coarse-to-fine guess, then Laplace relaxation. */
function inpaint(rho, known, n) {
  let val = rho.slice(), ok = known.slice();
  for (let step = 1; ok.includes(0); step++) {      // grow known area ring by ring
    const v2 = val.slice(), o2 = ok.slice();
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (ok[i * n + j]) continue;
      let s = 0, c = 0;
      for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) {
        const a = i + p, b = j + q;
        if (a >= 0 && b >= 0 && a < n && b < n && ok[a * n + b]) { s += val[a * n + b]; c++; }
      }
      if (c) { v2[i * n + j] = s / c; o2[i * n + j] = 1; }
    }
    val = v2; ok = o2;
    if (step > n) throw new Error('No skull under any component');
  }
  for (let it = 0; it < 300; it++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (known[i * n + j]) continue;
    const g = (a, b) => val[Math.min(n - 1, Math.max(0, a)) * n + Math.min(n - 1, Math.max(0, b))];
    const avg = (g(i - 1, j) + g(i + 1, j) + g(i, j - 1) + g(i, j + 1)) / 4;
    val[i * n + j] += 1.7 * (avg - val[i * n + j]);
  }
  return val;
}

// A component's own "feet" are called straps in everything the user reads.
/** Fixed sizes of a component. A post's own shape sits on a plain round base ("hub") that follows the skull. */
const specOf = (c, P) => (c.type !== 'post' ? sized(c.type, c.height) : isDovetail(c) ? dovetail(c.height ?? DOVETAIL.height) : {
  name: 'headpost', radius: P.hubDiameter / 2, bore: 0, height: P.hubHeight, wall: [[P.hubDiameter / 2, P.hubHeight]], screws: null,
  // what a screwdriver has to get past: [top, radius], from the bottom up
  stack: [[P.hubHeight, P.hubDiameter / 2], [P.hubHeight + P.postBaseHeight, P.postDiameter / 2], [P.hubHeight + P.postHeight, P.postShaftDiameter / 2]],
});
const dovetail = (height, r = DOVETAIL.radius) => ({ name: 'headpost', head: 'dovetail', radius: r, bore: 0, height, edge: DOVETAIL.edge, wall: [[r, height]], screws: null, stack: [[height + DOVETAIL.tall, r]] });
/** The direction feet at angle 0 point in, before any turn. */
export const angleZero = (axis) => unit(reject(Math.abs(axis[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], axis));

/** Where the sampled area is centred: the component itself, or the skull in the middle of all of them. */
function anchor(cast, comps) {
  if (comps.length > 1) try {
    const mid = mul(comps.reduce((a, c) => add(a, c.point), [0, 0, 0]), 1 / comps.length), up = unit(comps.reduce((a, c) => add(a, c.axis), [0, 0, 0]));
    const d = cast(mad(mid, up, 80), mul(up, -1), 160);
    if (d !== null) return localFrame(cast, mad(mid, up, 80 - d), up);
  } catch { /* a hole in the middle: use the first component */ }
  // Over a craniotomy that is already in the scan, the bone around it tells.
  for (const radius of [8, 13, 18, 24]) try { return localFrame(cast, comps[0].point, comps[0].axis, radius); } catch (e) { if (radius === 24) throw e; }
}

/**
 * Sphere whose radii meet the skull as squarely as possible under every component and foot. Heights are measured along
 * the radii: where they strike the bone at a slant, valleys look too deep and the underside is lifted off the bone.
 * C, R: first guess. Finds the point closest to all the skull's normal lines.
 */
function facingSphere(cast, C, R, mid, parts, dirs) {
  const at = parts.map((c) => unit(sub(c.point, C)));
  for (const q of dirs) for (const k of q.free ? [-1, -0.6, 0, 0.6, 1] : [0.6, 1]) {        // along each foot, as an arc on the first sphere
    const u = unit(sub(q.o, C)), t = unit(reject(q.d, u)), a = k * (k < 0 ? q.begin : q.end) / R;
    at.push(add(mul(u, Math.cos(a)), mul(t, Math.sin(a))));
  }
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
  let count = 0;
  const line = (p, n, w) => { for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const x = w * ((i === j) - n[i] * n[j]); M[i][j] += x; v[i] += x * p[j]; } };
  for (const u of at) {
    const d = cast(mad(C, u, R + 30), mul(u, -1), 60);
    if (d === null) continue;
    try { const f = localFrame(cast, mad(C, u, R + 30 - d), u); if (dot(f.normal, u) > 0.3) { line(f.point, f.normal, 1); count++; } } catch { /* a hole */ }
  }
  const w = 0.1 * Math.max(1, count);                       // a pull towards the first guess keeps a flat skull well defined
  for (let i = 0; i < 3; i++) { M[i][i] += w; v[i] += w * C[i]; }
  const det = (a, b, c) => dot(a, cross(b, c)), D = det(...M), col = (k) => M.map((r, i) => r.map((x, j) => (j === k ? v[i] : x)));
  const c = [0, 1, 2].map((k) => det(...col(k)) / D), r = len(sub(mid, c));
  return r > 20 && r < 90 ? { C: c, R: r, ez: unit(sub(mid, c)) } : { C, R, ez: unit(sub(mid, C)) };
}

/** Can anything be in the way of a screw? Only a headpost alone needs no looking: its own straps start at its edge. */
const several = (components, straps) => components.length + 2 * straps.length > 1 || components[0]?.type !== 'post';
const TOO_FAR = 'the design reaches too far around the head to share one surface; move things closer together, or shorten the straps';

/**
 * @param cast  skull raycaster
 * @param components  [{ type: 'post' | 'chamber' | 'pedestal', point, axis, turn?, height?, head?, feet? }], in any order and number.
 *   point: on the skull. axis: unit, outward. turn: degrees about the axis.
 *   height: mm, of a chamber or pedestal base, see components.js; a headpost's is options.hubHeight, unless it is one with a dovetail (head: 'dovetail').
 *   feet: [{ angle, holes, firstGap?, interHoleGap?, lastGap? }], angles in degrees about the axis, unaffected by turn.
 *   Where screws compete for room, those of components further down the list give way.
 * @param straps  free straps: [{ point, axis, angle, holes, interHoleGap? }]. point: the middle, on the skull. angle: as for feet.
 *   Their ends stay where they are asked for; their screws make way for components and for all screws before them.
 */
export function conform(cast, components, options = {}, straps = []) {
  if (!components.length && !straps.length) throw new Error('nothing to build: add a post, chamber, pedestal base or strap');
  // The sampled area is sized on a plain sphere. On a real skull a pushed-out foot can end further out,
  // where nothing was fitted to the bone: then fit again with the length it turned out to need.
  const many = several(components, straps);
  let need = [...components.flatMap((c) => c.feet ?? []), ...straps].map(() => [0, 0]), grow = 1;
  for (let k = 0; ; k++) {
    let d;
    try { d = conformOnce(cast, components, options, straps, grow, need); } catch (e) {
      if (!(many && /runs off the sampled/.test(e.message))) throw e;
      if (k > 3) throw new Error('a strap reaches too far around the head; shorten or move it');
      grow *= 1.3; continue;
    }
    const long = [...d.feet, ...d.straps].map((f) => [-(f.startArc ?? 0), f.endArc]);        // from the middle or the component to each end
    if (!many || long.every((l, i) => l.every((x, j) => x <= d.sampled[i][j]))) return d;
    if (k > 5) throw new Error('a strap pushed aside by another component does not settle; move the component a little');
    need = long.map((l, i) => l.map((x, j) => Math.max(need[i][j], x + 1)));
  }
}
function conformOnce(cast, components, options, straps, grow, need) {
  const P = { ...DEFAULTS, ...options }, w2 = P.footWidth / 2, many = several(components, straps);
  const parts = components.map((c) => {
    const axis = unit(c.axis), t = (c.turn ?? 0) * Math.PI / 180, u = angleZero(axis);
    return { type: c.type, ...specOf(c, P), point: c.point, axis, turn: c.turn ?? 0, xref: add(mul(u, Math.cos(t)), mul(cross(axis, u), Math.sin(t))) };
  });
  const isPost = (c) => c.type === 'post', posts = parts.filter(isPost), others = parts.filter((c) => !isPost(c));
  parts.forEach((c, k) => { c.label = `${c.name} ${parts.slice(0, k + 1).filter((x) => x.type === c.type).length}`; });

  // Every foot, in the order of the components. o, axis: where it starts; r0: edge it starts from.
  const dirs = components.flatMap((c, part) => (c.feet ?? []).map((f, i) => {
    const { axis, radius: r0, label } = parts[part], x = angleZero(axis), t = f.angle * Math.PI / 180;
    const d = add(mul(x, Math.cos(t)), mul(cross(axis, x), Math.sin(t))), want = holeArcs(f, P, r0);
    return { f, part, o: c.point, axis, r0, d, s: cross(axis, d), want, end: want[want.length - 1], label: `${label} strap ${i + 1}` };
  }));
  // Free straps come after them: they give way. begin, end: how far they reach on either side of their middle.
  straps.forEach((f, i) => {
    const axis = unit(f.axis), x = angleZero(axis), t = f.angle * Math.PI / 180, d = add(mul(x, Math.cos(t)), mul(cross(axis, x), Math.sin(t))), want = strapArcs(f, P);
    dirs.push({ f, free: true, part: -1, o: f.point, axis, r0: 0, d, s: cross(axis, d), want, begin: -want[0], end: want.at(-1), label: `strap ${i + 1}` });
  });
  const stands = [...parts, ...straps.map((f) => ({ point: f.point, axis: unit(f.axis) }))];        // everything with a place of its own on the skull

  // Base sphere and sampling grid
  const lf = anchor(cast, stands);
  let R = fitRadius(cast, lf.point, lf.normal), C = mad(lf.point, lf.normal, -R), ez = lf.normal;
  if (many) ({ C, R, ez } = facingSphere(cast, C, R, lf.point, parts, dirs));
  const ex0 = unit(reject(angleZero(many ? ez : parts[0].axis), ez));

  /** Walks outward along foot k on a surface; remembers the path. back: the other way, for free straps. */
  const walker = (surf, k, ds, back = false) => {
    // A foot can be pushed a long way; it stops where the head turns 80 degrees from its component.
    const { o, axis } = dirs[k], d = mul(dirs[k].d, back ? -1 : 1), s = mul(dirs[k].s, back ? -1 : 1), path = [surf.hitLine(o, axis)], w = { ds, path, edge: Infinity };
    const step = (q, l) => {
      const [a, b] = surf.param(q);
      let t = unit(cross(s, surf.normal(a, b)));
      if (dot(t, d) < 0) t = mul(t, -1);
      return surf.hitLine(mad(q, t, l), unit(cross(t, s)));
    };
    const to = (arc) => {
      while ((path.length - 1) * ds < arc && (path.length - 1) * ds < w.edge) {
        const q = step(path[path.length - 1], ds);
        if (many && dot(surf.normal(...surf.param(q)), axis) < 0.17) w.edge = (path.length - 1) * ds; else path.push(q);
      }
    };
    const at = (arc) => { to(arc); const i = Math.floor(arc / ds + 1e-9), l = arc - i * ds; return l > 1e-6 ? step(path[i], l) : path[i]; };
    return Object.assign(w, { to, at });
  };
  /** Screw positions clear of every component (a post's own feet start at its hub, so it does not count for them), and where the foot itself ends. */
  const keepOff = Math.max(P.csinkDiameter, P.driverDiameter) / 2 + P.partClearance;
  const pitch = P.csinkDiameter + 0.3, apart = P.csinkDiameter + 1.5;    // on one foot; between crossing feet
  /** What the screws of foot k must keep away from. `taken`: screws already placed on earlier feet, which stay put. */
  const rulesFor = (k, taken) => [
    ...parts.filter((c, j) => j !== dirs[k].part || c.type !== 'post').map((c) => ({ c, label: c.label, r: c.radius + keepOff, off: (p) => offAxis(c, p) })),
    ...taken.map((t) => ({ label: 'other screws', r: apart, off: (p) => len(sub(p, t)) })),
  ];
  /** Stretches of a walked centreline, up to arc length L, that are too close to something. */
  const scan = (w, rules, L) => {
    const runs = [];
    w.to(L);
    rules.forEach((c) => {
      let from = null, mid = 0, low = Infinity;
      for (let q = 0; ; q++) {
        if (q >= w.path.length) {
          if (from === null) break;
          w.to(q * w.ds);
          if (q >= w.path.length) { runs.push({ c, from, to: Infinity, mid, low }); break; }
        }
        const v = c.off(w.path[q]);
        if (v < c.r) { from ??= Math.max(0, (q - 1) * w.ds); if (v < low) { low = v; mid = q * w.ds; } }
        else if (from !== null) { runs.push({ c, from, to: q * w.ds, mid, low }); from = null; low = Infinity; if (q * w.ds > L) break; }
      }
    });
    return runs;
  };
  const layout = (w, k, taken) => {
    const { want, part, r0 } = dirs[k];
    if (!many) return { arcs: want, end: want[want.length - 1], blockedBy: [] };
    const rules = rulesFor(k, taken);
    let got = want, end = want[want.length - 1], runs = [];
    for (let pass = 0; pass < 8; pass++) {
      const L = end + w2 + 2;
      runs = scan(w, rules, L);
      got = placeHoles(want, [...runs.map((x) => [x.from, x.to]), [w.edge, Infinity]], pitch, Math.min(want[0], r0 + P.csinkDiameter / 2 + 0.3));
      // A foot that stops right beside a part is run into it, so the two join over their full width.
      const short = got.length < want.length;
      end = got.length ? got[got.length - 1] : r0;
      for (const x of runs) if (x.c.c && end <= x.from + 1e-6 && (short || end + w2 + 1 > x.from + keepOff) && x.low < x.c.c.radius) end = x.mid;
      if (end + w2 + 2 <= L) break;
    }
    end = Math.min(end, w.edge);
    return { arcs: got, end, blockedBy: [...new Set(runs.filter((x) => x.c.c !== parts[part]).map((x) => x.c.label))] };
  };

  /**
   * The same for a free strap, walked both ways from its middle. The strap itself stays where it was asked for; its screws
   * move within it, or a little past its ends. One that finds no room is left out.
   */
  const layoutFree = (fore, aft, k, taken) => {
    const { want } = dirs[k], rules = rulesFor(k, taken), slack = pitch / 2, first = want[0], last = want.at(-1), far = slack + w2 + 2;
    const flip = (x) => ({ ...x, from: -x.to, to: -x.from, mid: -x.mid }), runs = scan(fore, rules, last + far);
    for (const x of scan(aft, rules, far - first).map(flip)) {        // one stretch across the middle is found from both sides
      const other = x.to === 0 && runs.find((q) => q.c === x.c && q.from === 0);
      if (other) Object.assign(other, { from: x.from }, x.low < other.low ? { low: x.low, mid: x.mid } : {}); else runs.push(x);
    }
    const { arcs, kept } = placeAnyHoles(want, [...runs.map((x) => [x.from, x.to]), [-Infinity, -aft.edge], [Math.min(last + slack, fore.edge), Infinity]], pitch, first - slack);
    let begin = Math.min(first, arcs[0] ?? 0), end = Math.max(last, arcs.at(-1) ?? 0);
    // An end that reaches a part is run into it, so the two join over their full width.
    for (const x of runs) if (x.c.c && x.low < x.c.c.radius) {
      if (x.mid > end && end + w2 + 1 > x.from + keepOff) end = x.mid;
      if (x.mid < begin && begin - w2 - 1 < x.to - keepOff) begin = x.mid;
    }
    const hit = runs.filter((x) => want.some((a) => a > x.from && a < x.to));
    return { arcs, kept, begin: Math.max(begin, -aft.edge), end: Math.min(end, fore.edge), off: first < -aft.edge || last > fore.edge, blockedBy: [...new Set(hit.map((x) => x.c.label))] };
  };

  // First on the plain sphere, to learn how large an area must be sampled.
  const ball = new Patch(C, R, ez, ex0, Math.min(2.6 * R, 130), 4);
  let reach = many ? 0 : parts[0].radius;
  const guess = [];
  try { dirs.forEach((q, k) => {
    if (!many) { reach = Math.max(reach, q.end + w2); return; }
    const w = walker(ball, k, 0.5), aft = q.free ? walker(ball, k, 0.5, true) : null, l = aft ? layoutFree(w, aft, k, guess) : layout(w, k, guess);
    l.arcs.forEach((a) => guess.push(a < 0 ? aft.at(-a) : w.at(a)));
    q.end = Math.max(need[k][1], 1.12 * l.end + 2); w.to(q.end);
    if (aft) { q.begin = Math.max(need[k][0], 2 - 1.12 * l.begin); aft.to(q.begin); }
    for (const p of aft ? [...w.path, ...aft.path] : w.path) reach = Math.max(reach, Math.hypot(...ball.param(p)) + w2 + 1);
  }); } catch (e) { throw /runs off the sampled/.test(e.message) && many ? new Error(TOO_FAR) : e; }        // a larger area would not help: it already spans most of the head
  if (many) for (const c of parts) reach = Math.max(reach, Math.hypot(...ball.param(c.point)) + c.radius + 2);
  if (reach > 2.2 * R) throw new Error(TOO_FAR);
  const patch = new Patch(C, R, ez, ex0, (reach * 1.15 + 7) * grow, P.grid);
  const { n, m, h } = patch;
  const margin = 3 * P.smooth;
  const near = new Uint8Array(n * n), outside = new Float64Array(n * n).fill(Infinity);
  const rhoOf = parts.map((c) => len(sub(c.point, C)));             // distance of each component from the sphere's centre
  const legs = dirs.map((e) => ({ e, from: unit(sub(e.o, C)), rho: len(sub(e.o, C)) }));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const k = i * n + j, u = patch.dir((i - m) * h, (j - m) * h);
    // near: worth sampling. outside: distance beyond the footprint, for calming the surface where nothing lies.
    // Judged on a sphere through the component in question, as the skull is not one sphere.
    parts.forEach((c, q) => {
      const r = offAxis(c, mad(C, u, rhoOf[q])) - c.radius;
      if (r < margin) near[k] = 1;
      outside[k] = Math.min(outside[k], r);
    });
    for (const { e, from, rho } of legs) {
      const v = sub(mad(C, u, rho), e.o), r = rho * Math.acos(Math.max(-1, Math.min(1, dot(u, from))));
      const x = dot(v, e.d), y = Math.abs(dot(v, e.s));
      const long = e.free && x < 0 ? e.begin : e.end;
      if (y < w2 + margin && (e.free || x > 0) && r < long * 1.1 + w2 + margin) near[k] = 1;
      outside[k] = Math.min(outside[k], Math.hypot(Math.max(0, y - w2), Math.max(0, r - long - w2, e.free ? 0 : -x)));
    }
  }

  // Spread outward from where each component stands on the skull; each ray starts just outside the predicted surface.
  const raw = new Float64Array(n * n).fill(R), state = new Uint8Array(n * n); // 1 bone, 2 bridged, 3 waiting
  const order = [], round = [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1];
  const inside = (k) => { const i = Math.floor(k / n), j = k % n; return i > 0 && j > 0 && i < n - 1 && j < n - 1; };
  stands.forEach((c) => {
    const [a, b] = patch.param(c.point), k = (Math.round(a / h) + m) * n + Math.round(b / h) + m;
    if (inside(k) && !state[k]) { state[k] = 3; raw[k] = len(sub(c.point, C)); order.push(k); }
  });
  const seeds = order.length;
  for (let t = 0; t < order.length; t++) {
    const k = order[t], a = (Math.floor(k / n) - m) * h, b = (k % n - m) * h;
    let s = 0, c = 0;
    for (const q of round) if (state[k + q] === 1 || state[k + q] === 2) { s += raw[k + q]; c++; }
    const pred = c && t >= seeds ? s / c : raw[k];
    const dir = patch.dir(a, b), top = pred + P.castHeight;
    const d = cast(mad(C, dir, top), mul(dir, -1), P.castHeight + P.holeDepth);
    raw[k] = d === null ? pred : top - d;
    state[k] = d === null ? 2 : 1;
    for (const q of round) if (near[k + q] && !state[k + q] && inside(k + q)) { state[k + q] = 3; order.push(k + q); }
  }
  const known = new Uint8Array(n * n);
  for (const k of order) known[k] = state[k] === 1 ? 1 : 0;
  // Rays beside a hole may land on its wall: drop bone samples touching a bridged one.
  for (const k of order) if (state[k] === 2) for (const q of round) known[k + q] = 0;
  const filled = inpaint(raw, known, n);

  // Smooth, then lift so the foot bridges bumps instead of cutting into bone.
  const sm = gaussian(fillValleys(filled, n, h, 1 / P.valleyRadius, 1 / R), n, P.smooth / h);
  // Samples beside a hole are not trusted for the shape, but the foot must still clear them.
  const res = filled.map((v, k) => (state[k] === 1 ? raw[k] - sm[k] : 0));
  const lift = envelope(res, n, P.liftRadius / h);
  for (let k = 0; k < n * n; k++) patch.rho[k] = sm[k] + lift[k] + P.gap;
  // Away from the feet the surface is only scaffolding for the CAD step: keep it gentle.
  const calm = gaussian(patch.rho, n, 6 / h);
  for (let k = 0; k < n * n; k++) {
    const t = Math.min(1, Math.max(0, (outside[k] - 1.5) / 4)), w = t * t * (3 - 2 * t);
    patch.rho[k] += w * (calm[k] - patch.rho[k]);
  }

  // Trim one border cell (normals need neighbours) and offset by the thickness.
  const g = n - 6, bottom = new Array(g * g), top = new Array(g * g), nodeN = new Array(g * g);
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
    const a = (i + 3 - m) * h, b = (j + 3 - m) * h;
    const p = patch.S(a, b), nn = patch.normal(a, b, h);
    bottom[i * g + j] = p; nodeN[i * g + j] = nn; top[i * g + j] = mad(p, nn, P.footThickness);
  }

  // Holes: arc length along the underside in the plane (axis, foot direction).
  // A post is measured from the skull on its axis. The others stand on the highest point of the skull under their
  // wall; the rest of the wall reaches down.
  for (const c of parts) {
    const v = cross(c.axis, c.xref), zs = [];
    for (const r of c.bore ? [c.bore, (c.bore + c.radius) / 2, c.radius] : [0.01, c.radius / 2, c.radius]) for (let k = 0; k < 24; k++) {
      const t = k * Math.PI / 12, q = add(mad(c.point, c.xref, r * Math.cos(t)), mul(v, r * Math.sin(t)));
      zs.push(dot(sub(patch.hitLine(q, c.axis), c.point), c.axis));
    }
    const z0 = isPost(c) ? dot(sub(patch.hitLine(c.point, c.axis), c.point), c.axis) : Math.max(...zs);
    c.base = mad(c.point, c.axis, z0);
    c.drop = Math.max(0, z0 - Math.min(...zs));
    c.overhang = !(c.drop < c.radius + 8);     // part of the wall points past the bone
    if (c.overhang) c.drop = c.radius + 8;
    c.screwAxes = screwAxes(c);
    // from the bone itself up to the flat top, along the part's own axis
    c.centreHeight = cast(mad(c.base, c.axis, c.height), mul(c.axis, -1), c.height + c.radius + 8);
  }
  const taken = [];
  const outFeet = dirs.map((q, fi) => {        // the components' feet, then the free straps
    const { f, d, s, label, part, axis, r0, want, free } = q, w = walker(patch, fi, 0.2), aft = free ? walker(patch, fi, 0.2, true) : null;
    const { arcs: got, kept, begin, end, blockedBy, off } = free ? layoutFree(w, aft, fi, taken) : layout(w, fi, taken);
    const normalAt = (q) => patch.normal(...patch.param(q)), spot = (arc) => (arc < 0 ? aft.at(-arc) : w.at(arc));
    const holes = got.map((arc, i) => {
      const q = spot(arc), nn = normalAt(q);
      return { point: q, normal: nn, arc, moved: arc - want[kept ? kept[i] : i], ...holeChecks(q, nn) };
    });
    holes.forEach((o) => taken.push(o.point));
    const lost = want.length - holes.length;
    if (free) {
      const startCentre = spot(begin), endCentre = spot(end), along = (x, long) => x.path.slice(0, Math.floor(Math.max(0, long) / x.ds + 1e-9) + 1);
      const mid = [...along(aft, -begin).slice(1).reverse(), ...along(w, end)];
      return { label, part, point: w.path[0], origin: startCentre, axis, angle: f.angle, dir: d, side: s, startCentre, startAxis: unit(reject(normalAt(startCentre), s)), endCentre, endAxis: unit(reject(normalAt(endCentre), s)),
        startArc: begin, endArc: end, holes, profile: [startCentre, ...mid, endCentre], blockedBy, lost, off };
    }
    const endCentre = w.at(end);
    const endAxis = unit(reject(normalAt(endCentre), s));   // keeps the round end tangent to the sides
    const profile = [...w.path.slice(0, Math.floor(end / w.ds + 1e-9) + 1), endCentre];
    return { label, part, origin: w.path[0], axis, startRadius: r0, angle: f.angle, dir: d, side: s, endCentre, endAxis, endArc: end, holes, profile, blockedBy, lost };
  });

  function holeChecks(q, nn) {
    // bone thickness: outer table to the next surface along the screw
    const o = mad(q, nn, 3), dn = mul(nn, -1);
    const d1 = cast(o, dn, 3 + P.holeDepth + 1);
    // Small voids (diploe, CT speckle) do not end the bone; the depth of the first is reported.
    let bone = null, firstVoid = null;
    if (d1 !== null) {
      let t = d1;
      for (let k = 0; k < 10; k++) {
        const exit = cast(mad(o, dn, t + 1e-3), dn, 40);
        if (exit === null) break;
        t += exit + 1e-3; bone = t - d1;
        const next = cast(mad(o, dn, t + 1e-3), dn, P.maxVoid);
        if (next === null) break;
        firstVoid ??= bone;
        t += next + 1e-3;
      }
    }
    const [a, b] = patch.param(q), rr = P.holeDiameter / 2 + 1;
    let bad = 0, all = 0;
    for (let i = Math.floor((a - rr) / h); i <= (a + rr) / h; i++)
      for (let j = Math.floor((b - rr) / h); j <= (b + rr) / h; j++) {
        if (Math.hypot(i * h - a, j * h - b) > rr) continue;
        all++; if (!known[(i + m) * n + j + m]) bad++;
      }
    // how far the top surface falls below the countersink rim (0 = full seat)
    let seatDrop = 0, seatRise = 0;
    for (let k = 0; k < 16; k++) {
      const t = k * Math.PI / 8, [u, w] = basis(nn), r = P.csinkDiameter / 2;
      const rim = add(mad(q, nn, P.footThickness), add(mul(u, r * Math.cos(t)), mul(w, r * Math.sin(t))));
      const [ra, rb] = patch.param(rim), foot = patch.S(ra, rb), m2 = patch.normal(ra, rb);
      const over = dot(sub(rim, mad(foot, m2, P.footThickness)), m2);
      seatDrop = Math.max(seatDrop, over); seatRise = Math.max(seatRise, -over);
    }
    // driver path along the screw axis, up past the top of every post
    let clear = Infinity, by = null;
    for (const c of posts) {
      const total = c.stack.at(-1)[0];
      for (let t = 0; t < 2 * total; t += 0.25) {
        const p = sub(mad(q, nn, t), c.base), z = dot(p, c.axis);
        if (z > total) break;
        const room = len(reject(p, c.axis)) - c.stack.find(([top]) => z <= top)[1] - P.driverDiameter / 2;
        if (room < clear) { clear = room; by = c.label; }
      }
    }
    // and past the chambers and pedestal bases
    let partClear = Infinity;
    for (const c of others) for (let t = P.footThickness; t < 40; t += 0.5) {
      const p = mad(q, nn, t), z = dot(sub(p, c.base), c.axis);
      if (z < c.height && z > -8) partClear = Math.min(partClear, len(reject(sub(p, c.base), c.axis)) - c.radius - P.driverDiameter / 2);
    }
    return {
      partClearance: others.length ? partClear : null,
      supported: bad === 0 && d1 !== null, unsupportedFraction: bad / all, boneThickness: bone, firstVoid,
      driverClearance: posts.length ? clear : null, blockedByPost: by, seatDrop, seatRise, gap: d1 === null ? null : d1 - 3, csinkClearance: posts.length ? Math.min(...posts.map((c) => len(reject(sub(q, c.base), c.axis)) - c.radius)) - P.csinkDiameter / 2 : null,
    };
  }

  // Fit report over the actual footprint
  const stat = () => ({ n: 0, covered: 0, bridged: 0, maxGap: 0, sumGap: 0, penetration: 0, stretch: 1 });
  const nodeOf = (f, k) => (f.part < 0 ? parts.length + k - outFeet.findIndex((x) => x.part < 0) : f.part), nodes = parts.length + straps.length;       // who is joined to whom: components, then free straps
  const node = outFeet.map(nodeOf), beyond = (p, centre, axis, f, way) => { const ex = cross(f.side, axis); return dot(sub(p, centre), ex) * Math.sign(dot(ex, f.dir)) * way; };       // how far past the middle of a round end
  const perFoot = outFeet.map(stat), perPart = parts.map(stat);
  // which bodies share how much of the skull: decides whether everything is joined up
  const links = new Map(), link = (a, b) => links.set(`${a}|${b}`, (links.get(`${a}|${b}`) ?? 0) + h * h);
  const postCut = parts.map(() => new Set()), partCut = new Set();
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
    const p = bottom[i * g + j], on = [], owners = new Set();
    // The sampled area can reach round to the far side of the head: only count what is near in height too.
    outFeet.forEach((f, k) => {
      const rel = sub(p, f.origin), e = sub(p, f.endCentre), v = dot(rel, f.side), x = beyond(p, f.endCentre, f.endAxis, f, 1);
      const z = dot(e, f.endAxis), z0 = dot(sub(f.origin, f.endCentre), f.endAxis);
      if (z < Math.min(0, z0) - 15 || z > Math.max(0, z0) + 15) return;
      if (f.startCentre) { const y = beyond(p, f.startCentre, f.startAxis, f, -1); if (y > 0 && Math.hypot(y, v) > w2) return; } else if (!(dot(rel, f.dir) > 0)) return;
      if (Math.abs(v) <= w2 && (x <= 0 || Math.hypot(x, v) <= w2)) { on.push(perFoot[k]); owners.add(node[k]); }
    });
    const touching = [], open = [];
    parts.forEach((c, k) => {
      const r = Math.abs(dot(sub(p, c.point), c.axis)) < 20 ? offAxis(c, p) : Infinity;
      if (r < c.radius && r >= c.bore) { on.push(perPart[k]); touching.push(k); owners.add(k); }
      if (r < c.bore) open.push(k);
    });
    if (inBore(parts, p)) for (const k of touching) { if (isPost(parts[k])) open.forEach((q) => postCut[q].add(parts[k].label)); else partCut.add(k); }
    else for (const a of owners) for (const b of owners) if (a < b) link(a, b);
    if (!on.length || inBore(parts, p)) continue;
    const nn = nodeN[i * g + j], d = cast(mad(p, nn, 4), mul(nn, -1), 4 + P.holeDepth + 1);
    const ok = known[(i + 3) * n + j + 3] && d !== null;
    // Is there bone above the underside: overhanging within the plate's thickness, or all around it?
    let under = 0, seen = 0;
    for (let t = 0.02, k = 0; k < 12; k++) {
      const up = cast(mad(p, nn, t), nn, 40);
      if (up === null) break;
      if (!seen++) under = t + up;
      t += up + 1e-3;
    }
    const covered = seen % 2 === 1 || (seen > 0 && under < P.footThickness + 0.3);
    let stretch = 1;
    if (i + 1 < g && j + 1 < g) for (const q of [g, 1]) {
      const k = i * g + j, u = sub(bottom[k + q], bottom[k]);
      stretch = Math.min(stretch, dot(sub(top[k + q], top[k]), u) / dot(u, u));
    }
    for (const s of on) {
      s.n++; if (covered) s.covered++; s.stretch = Math.min(s.stretch, stretch);
      if (d !== null) s.penetration = Math.max(s.penetration, 4 - d);
      if (!ok) { s.bridged++; continue; }
      s.maxGap = Math.max(s.maxGap, d - 4); s.sumGap += d - 4;
    }
  }
  const fin = (s) => ({
    maxGap: s.maxGap, meanGap: s.sumGap / Math.max(1, s.n - s.bridged),
    penetration: s.penetration, overhung: s.covered * h * h, bridgedFraction: s.bridged / s.n,
  });
  outFeet.forEach((f, k) => { f.fit = fin(perFoot[k]); });

  const warnings = [], notes = [];
  parts.forEach((c, k) => { c.fit = fin(perPart[k]); });
  // Components that overlap each other, or each other's feet, are one piece.
  const area = (a, b) => links.get(`${a}|${b}`) ?? links.get(`${b}|${a}`) ?? 0;
  const reachable = (start) => {
    const got = new Set([start]);
    for (let again = true; again;) {
      again = false;
      for (let k = 0; k < nodes; k++) { if (!got.has(k) && [...got].some((j) => area(j, k) > 3)) { got.add(k); again = true; } }
    }
    return got;
  };
  // Which piece the others are described against: the first post's, else the first component's.
  const first = Math.max(0, parts.findIndex(isPost)), joined = reachable(first);
  const pieces = new Set(Array.from({ length: nodes }, (_, k) => Math.min(...reachable(k)))).size;
  const main = parts[first]?.label, screwed = (group) => outFeet.some((f, i) => group.has(node[i]) && f.holes.length);
  parts.forEach((c, k) => {
    c.attached = joined.has(k);
    if (c.overhang) warnings.push(`${c.label}: cannot be built here, its wall runs past the edge of the skull; move or tilt it`);
    const group = reachable(k), held = screwed(group), own = outFeet.some((f) => f.part === k && f.holes.length);
    if (!c.attached) {
      held ? notes.push(`${c.label}: separate from ${main}, held by ${own ? 'its own' : 'other'} straps`)
        : warnings.push(`${c.label}: not joined to ${main}; move it onto a strap, or give it straps of its own`);
    } else if (!held) warnings.push(`${c.label}: no screws hold it; give it straps, or move it onto the strap of another component`);
    for (const t of postCut[k]) warnings.push(`${c.label}: its opening cuts into ${t}`);
    if (!isPost(c)) roomAbove(c, k);
    if (partCut.has(k)) warnings.push(`${c.label}: another chamber's opening cuts into it`);
    if (c.fit.overhung > 1) warnings.push(`${c.label}: runs into bone that overhangs it (${c.fit.overhung.toFixed(0)} mm²)`);
    if (c.fit.penetration > 0.02) warnings.push(`${c.label}: cuts ${c.fit.penetration.toFixed(2)} mm into bone`);
    if (c.fit.bridgedFraction > 0.02) warnings.push(`${c.label}: ${(100 * c.fit.bridgedFraction).toFixed(0)}% has no bone close beneath it`);
    if (c.fit.maxGap > 1) warnings.push(`${c.label}: gap of up to ${c.fit.maxGap.toFixed(1)} mm to the bone`);
  });
  outFeet.forEach((f, i) => { if (f.part < 0) { f.joined = reachable(node[i]).size > 1; if (!screwed(reachable(node[i]))) warnings.push(`${f.label}: no screws hold it`); } });
  function roomAbove(c, k) {
    // room above it for what is mounted later
    const above = (p, r) => { const v = sub(p, c.base), z = dot(v, c.axis); return z > c.height - 0.5 && z < c.height + 15 ? c.radius + r - len(reject(v, c.axis)) : -1; };
    for (const o of posts) {
      let hit = -1;
      for (let t = 0; t <= o.stack.at(-1)[0]; t += 0.5) hit = Math.max(hit, above(mad(o.base, o.axis, t), P.postDiameter / 2));
      if (hit > 0) warnings.push(`${c.label}: ${o.label} is in the way of anything mounted on it (${hit.toFixed(1)} mm)`);
    }
    parts.forEach((o, j) => {
      if (j === k || isPost(o)) return;
      const v = cross(o.axis, o.xref); let worst = -1;
      for (let a = 0; a < 36; a++) for (let z = 0; z <= o.height; z += o.height / 6)
        worst = Math.max(worst, above(add(mad(mad(o.base, o.axis, z), o.xref, o.radius * Math.cos(a / 18 * Math.PI)), mul(v, o.radius * Math.sin(a / 18 * Math.PI))), 0));
      if (worst > 0) warnings.push(`${c.label}: ${o.label} is in the way of anything mounted on it (${worst.toFixed(1)} mm)`);
    });
  }
  outFeet.forEach((f, i) => {
    const all = f.lost + f.holes.length;
    if (f.off) warnings.push(`${f.label}: runs past the edge of the head; move or shorten it`);
    else if (f.lost && f.part < 0) notes.push(`${f.label}: ${f.holes.length} of its ${all} screws fit, the rest would be under or too close to ${f.blockedBy.join(' and ') || 'its neighbours'}`);
    else if (f.lost) warnings.push(`${f.label}: no room for ${f.lost} of its ${all} screws`);
    const m = f.holes.map((o, j) => (Math.abs(o.moved) > 0.05 ? `${j + 1} by ${o.moved > 0 ? '+' : '−'}${Math.abs(o.moved).toFixed(1)}` : null)).filter(Boolean);
    if (m.length) notes.push(`${f.label}: moved hole ${m.join(', ')} mm to clear ${f.blockedBy.join(' and ') || (f.part < 0 ? 'its neighbours' : 'its own wall')}`);
  });
  outFeet.forEach((f, i) => f.holes.forEach((o, j) => {
    const id = `${f.label} hole ${j + 1}`;
    if (!o.supported) warnings.push(`${id}: no bone under part of the screw`);
    if (o.supported && o.boneThickness !== null && o.boneThickness < P.minBone) warnings.push(`${id}: only ${o.boneThickness.toFixed(1)} mm of bone under the screw`);
    if (o.seatDrop > 0.3) warnings.push(`${id}: skull curves sharply here, countersink is ${o.seatDrop.toFixed(2)} mm short on one side`);
    if (o.seatRise > 0.3) warnings.push(`${id}: skull rises beside the screw, strap stands ${o.seatRise.toFixed(2)} mm above the countersink rim`);
    if (o.gap > 1) warnings.push(`${id}: ${o.gap.toFixed(2)} mm gap under the screw`);
    if (o.partClearance !== null && o.partClearance < 0) warnings.push(`${id}: ${P.driverDiameter} mm driver hits a chamber or pedestal base by ${(-o.partClearance).toFixed(2)} mm`);
    if (o.csinkClearance !== null && o.csinkClearance < 0) warnings.push(`${id}: countersink runs into a headpost`);
    if (o.driverClearance !== null && o.driverClearance < 0)
      warnings.push(o.driverClearance < -P.driverDiameter / 2 ? `${id}: ${o.blockedByPost} leans over this screw, no straight driver can reach it`
        : `${id}: ${P.driverDiameter} mm driver hits ${o.blockedByPost} by ${(-o.driverClearance).toFixed(2)} mm`);
  }));

  outFeet.forEach((f, i) => {
    if (f.fit.overhung > 1) warnings.push(`${f.label}: runs into bone that overhangs it (${f.fit.overhung.toFixed(0)} mm²)`);
    if (f.fit.penetration > 0.02) warnings.push(`${f.label}: cuts ${f.fit.penetration.toFixed(2)} mm into bone`);
    if (f.fit.bridgedFraction > 0.02) warnings.push(`${f.label}: ${(100 * f.fit.bridgedFraction).toFixed(0)}% has no bone close beneath it`);
  });
  // Where the skull turns up more tightly than the foot is thick, the top surface folds over.
  outFeet.forEach((f, k) => { f.minStretch = perFoot[k].stretch; });
  outFeet.forEach((f, i) => {
    if (f.minStretch < 0.5) warnings.push(`${f.label}: skull turns up too sharply for this strap thickness; move or shorten it`);
  });
  // Screws too close to each other, on one foot or on neighbouring feet
  const all = outFeet.flatMap((f, i) => f.holes.map((o, j) => ({ i, j, p: o.point })));
  for (const a of all) for (const b of all) if (a.i < b.i || (a.i === b.i && a.j < b.j)) {
    const gap = len(sub(a.p, b.p)) - P.csinkDiameter;
    if (gap < 0) warnings.push(`${outFeet[a.i].label} hole ${a.j + 1} and ${outFeet[b.i].label} hole ${b.j + 1}: countersinks overlap by ${(-gap).toFixed(2)} mm`);
  }

  const design = {
    version: 2, units: 'mm', params: P, patch: { nu: g, nv: g, spacing: h, bottom, top },
    components: parts, feet: outFeet.filter((f) => f.part >= 0), straps: outFeet.filter((f) => f.part < 0).map(({ part, ...f }) => f), pieces, notes, baseRadius: R, warnings,
  };
  Object.defineProperty(design, 'surface', { value: patch });   // for the preview; not saved
  Object.defineProperty(design, 'sampled', { value: dirs.map((q) => [q.begin ?? 0, q.end]) });   // how far each foot was fitted to bone
  return design;
}
