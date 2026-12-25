// Conforming maths. Pure: no DOM, no three.js. The skull is only seen through
// cast(origin, unitDir, far) -> distance to first surface | null.
//
// One underside surface is shared by the hub and every foot. It is a radial
// height field over a sphere fitted to the local skull:
//     S(a,b) = C + rho(a,b) * dir(a,b)
// with (a,b) in mm, azimuthal-equidistant about the post. Feet therefore never
// have nearly coincident undersides, which is what breaks CAD booleans.
import { SPECS, inBore, offAxis, placeHoles, screwAxes } from './components.js';
import { add, sub, mul, mad, dot, cross, len, unit, reject } from './vec.js';

export const DEFAULTS = {
  hubDiameter: 12.7, hubHeight: 4.775,
  footThickness: 1.651, footWidth: 7.112,
  // Hole gaps, mm along the underside; any foot can override them.
  firstGap: 4.681,      // hub edge to centre of first hole
  interHoleGap: 5.969,  // centre to centre
  lastGap: null,        // second-last to last hole, centre to centre; null = same as interHoleGap
  // Screws: Synthes 2.7 mm cortex, self-tapping, 5.0 mm rounded head.
  holeDiameter: 2.90, csinkDiameter: 5.50, csinkAngle: 90,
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
  if (!(Number.isInteger(foot.holes) && foot.holes >= 1)) throw new Error('Each foot needs at least one hole');
  const out = [r0 + (foot.firstGap ?? P.firstGap)];
  for (let i = 1; i < foot.holes; i++) out.push(out[i - 1] + (i === foot.holes - 1 ? last : inter));
  if (out.some((v, i) => !(v > (i ? out[i - 1] : 0)))) throw new Error('Hole gaps must be positive');
  return out;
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
    if (q.length < 10) throw new Error('No skull surface near the post position');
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

/** Closing with a paraboloid: fills valleys whose curvature exceeds 2c, leaves the rest alone. */
function fillValleys(src, n, c, reach) {
  const pass = (f, along, sign) => {           // sign +1: dilate (max), -1: erode (min)
    const out = new Float64Array(n * n), step = along ? 1 : n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = i * n + j, x = along ? j : i;
      let v = f[k];
      for (let q = -Math.min(reach, x); q <= Math.min(reach, n - 1 - x); q++) {
        const u = f[k + q * step] - sign * c * q * q;
        if (sign > 0 ? u > v : u < v) v = u;
      }
      out[k] = v;
    }
    return out;
  };
  return pass(pass(pass(pass(src, true, 1), false, 1), true, -1), false, -1);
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
    if (step > n) throw new Error('No skull under the headpost');
  }
  for (let it = 0; it < 300; it++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (known[i * n + j]) continue;
    const g = (a, b) => val[Math.min(n - 1, Math.max(0, a)) * n + Math.min(n - 1, Math.max(0, b))];
    const avg = (g(i - 1, j) + g(i + 1, j) + g(i, j - 1) + g(i, j + 1)) / 4;
    val[i * n + j] += 1.7 * (avg - val[i * n + j]);
  }
  return val;
}

/**
 * @param cast  skull raycaster
 * @param pose  { point, axis, xref } point on skull, unit post axis (outward), angle-0 direction
 * @param feet  [{ angle (deg), holes, firstGap?, interHoleGap?, lastGap? }]
 * @param components [{ type: 'chamber' | 'pedestal', point, axis, turn? (deg), feet? }] built into the part.
 *   Their own feet are like the headpost's; angles are about the part's axis, unaffected by turn.
 */
export function conform(cast, pose, feet, options = {}, components = []) {
  // The sampled area is sized on a plain sphere. On a real skull a pushed-out foot can end further out,
  // where nothing was fitted to the bone: then fit again with the length it turned out to need.
  let need = [...feet, ...components.flatMap((c) => c.feet ?? [])].map(() => 0), grow = 1;
  for (let k = 0; ; k++) {
    let d;
    try { d = conformOnce(cast, pose, feet, options, components, grow, need); } catch (e) {
      if (!(components.length && /runs off the sampled/.test(e.message)) || k > 3) throw e;
      grow *= 1.3; continue;
    }
    if (!components.length || d.feet.every((f, i) => f.endArc <= d.sampled[i])) return d;
    if (k > 5) throw new Error('a foot pushed aside by a chamber or pedestal base does not settle; move the part a little');
    need = d.feet.map((f, i) => Math.max(need[i], f.endArc + 1));
  }
}
function conformOnce(cast, pose, feet, options, components, grow, need) {
  const P = { ...DEFAULTS, ...options };
  const A = unit(pose.axis);
  const X = unit(reject(pose.xref ?? [1, 0, 0], A));
  const hubR = P.hubDiameter / 2, w2 = P.footWidth / 2;

  // Base sphere and sampling grid
  const lf = localFrame(cast, pose.point, A);
  const R = fitRadius(cast, lf.point, lf.normal);
  const C = mad(lf.point, lf.normal, -R);

  // Only sample near the hub and feet; the rest is filled in.
  const O0 = pose.point, ex0 = unit(reject(X, lf.normal));
  const parts = components.map((c) => {
    const axis = unit(c.axis), t = (c.turn ?? 0) * Math.PI / 180;
    const u = unit(reject(Math.abs(axis[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], axis));
    return { type: c.type, ...SPECS[c.type], point: c.point, axis, xref: add(mul(u, Math.cos(t)), mul(cross(axis, u), Math.sin(t))) };
  });
  parts.forEach((c, k) => { c.label = `${c.name} ${parts.slice(0, k + 1).filter((x) => x.type === c.type).length}`; });

  // Every foot: the headpost's first, then those of the parts. o, axis: where it starts; r0: edge it starts from.
  const leg = (f, i, part, o, axis, x, r0) => {
    const t = f.angle * Math.PI / 180, d = add(mul(x, Math.cos(t)), mul(cross(axis, x), Math.sin(t))), want = holeArcs(f, P, r0);
    return { f, part, o, axis, r0, d, s: cross(axis, d), want, end: want[want.length - 1], label: `${part === null ? '' : `${parts[part].label} `}foot ${i + 1}` };
  };
  const dirs = feet.map((f, i) => leg(f, i, null, O0, A, X, hubR));
  components.forEach((c, k) => (c.feet ?? []).forEach((f, i) => {
    const { axis, radius } = parts[k];
    dirs.push(leg(f, i, k, c.point, axis, unit(reject(Math.abs(axis[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], axis)), radius));
  }));
  const arcs = dirs.map((q) => q.want);

  /** Walks outward along foot k on a surface; remembers the path. */
  const walker = (surf, k, ds) => {
    // With parts a foot can be pushed a long way; it stops where the head turns 80 degrees from the post.
    const { d, s, o, axis } = dirs[k], path = [surf.hitLine(o, axis)], w = { ds, path, edge: Infinity };
    const step = (q, l) => {
      const [a, b] = surf.param(q);
      let t = unit(cross(s, surf.normal(a, b)));
      if (dot(t, d) < 0) t = mul(t, -1);
      return surf.hitLine(mad(q, t, l), unit(cross(t, s)));
    };
    const to = (arc) => {
      while ((path.length - 1) * ds < arc && (path.length - 1) * ds < w.edge) {
        const q = step(path[path.length - 1], ds);
        if (parts.length && dot(surf.normal(...surf.param(q)), axis) < 0.17) w.edge = (path.length - 1) * ds; else path.push(q);
      }
    };
    const at = (arc) => { to(arc); const i = Math.floor(arc / ds + 1e-9), l = arc - i * ds; return l > 1e-6 ? step(path[i], l) : path[i]; };
    return Object.assign(w, { to, at });
  };
  /** Screw positions clear of every part, and where the foot itself ends. */
  const keepOff = Math.max(P.csinkDiameter, P.driverDiameter) / 2 + P.partClearance;
  const pitch = P.csinkDiameter + 0.3, apart = P.csinkDiameter + 1.5;    // on one foot; between crossing feet
  const post = { point: O0, axis: A, radius: hubR, label: 'the post' };
  /** `taken`: screws already placed on other feet. The headpost's feet come first, those of parts give way. */
  const layout = (w, k, taken) => {
    const { want, part, r0 } = dirs[k];
    if (!parts.length) return { arcs: want, end: want[want.length - 1], blockedBy: [] };
    const things = part === null ? parts : [...parts, post];
    const rules = things.map((c) => ({ c, label: c.label, r: c.radius + keepOff, off: (p) => offAxis(c, p) }));
    if (part !== null) for (const t of taken) rules.push({ label: 'other screws', r: apart, off: (p) => len(sub(p, t)) });
    let got = want, end = want[want.length - 1], runs = [];
    for (let pass = 0; pass < 8; pass++) {
      const L = end + w2 + 2;
      w.to(L);
      // stretches of the foot's centreline too close to a part
      runs = [];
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
          else if (from !== null) { runs.push({ c, from, to: q * w.ds, mid, low }); from = null; if (q * w.ds > L) break; }
        }
      });
      got = placeHoles(want, [...runs.map((x) => [x.from, x.to]), [w.edge, Infinity]], pitch, Math.min(want[0], r0 + P.csinkDiameter / 2 + 0.3));
      // A foot that stops right beside a part is run into it, so the two join over their full width.
      const short = got.length < want.length;
      end = got.length ? got[got.length - 1] : r0;
      for (const x of runs) if (x.c.c && end <= x.from + 1e-6 && (short || end + w2 + 1 > x.from + keepOff) && x.low < x.c.c.radius) end = x.mid;
      if (end + w2 + 2 <= L) break;
    }
    end = Math.min(end, w.edge);
    return { arcs: got, end, blockedBy: [...new Set(runs.map((x) => x.c.label))].filter((t) => part === null || t !== parts[part].label) };
  };

  // First on the plain sphere, to learn how large an area must be sampled.
  const ball = new Patch(C, R, lf.normal, ex0, Math.min(2.6 * R, 130), 4);
  let reach = hubR;
  const guess = [];
  dirs.forEach((q, k) => {
    if (parts.length) {
      const w = walker(ball, k, 0.5), l = layout(w, k, guess);
      l.arcs.forEach((a) => guess.push(w.at(a)));
      q.end = Math.max(need[k], 1.12 * l.end + 2); w.to(q.end);
      if (q.part !== null) for (const p of w.path) reach = Math.max(reach, Math.hypot(...ball.param(p)) + w2 + 1);
    }
    if (q.part === null) reach = Math.max(reach, q.end + w2);
  });
  for (const c of parts) reach = Math.max(reach, Math.hypot(...ball.param(c.point)) + c.radius + 2);
  if (reach > 2.2 * R) throw new Error('a chamber, a pedestal base or one of its feet is too far around the head from the post; move it closer');
  const patch = new Patch(C, R, lf.normal, ex0, (reach * 1.15 + 7) * grow, P.grid);
  const { n, m, h } = patch;
  const margin = 3 * P.smooth;
  const order = [], outside = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = (i - m) * h, b = (j - m) * h, r = Math.hypot(a, b);
    const q = sub(mad(C, patch.dir(a, b), R), O0);
    // position relative to where a foot starts, and the distance to there along the head
    const legs = dirs.map((e) => {
      if (e.part === null) return { e, v: q, r };
      const v = sub(q, sub(e.o, O0));
      return { e, v, r: R * Math.acos(Math.max(-1, Math.min(1, dot(patch.dir(a, b), unit(sub(e.o, C)))))) };
    });
    const near = r < hubR + margin || legs.some(({ e, v, r }) =>
      Math.abs(dot(v, e.s)) < w2 + margin && dot(v, e.d) > 0 && r < e.end * 1.1 + w2 + margin)
      || parts.some((c) => offAxis(c, add(q, O0)) < c.radius + margin);
    if (near) order.push([r, i * n + j, a, b]);
    // distance outside the footprint, for calming the surface where no foot lies
    let out = r - hubR;
    for (const { e, v, r } of legs) {
      const x = dot(v, e.d), y = Math.abs(dot(v, e.s));
      out = Math.min(out, Math.hypot(Math.max(0, y - w2), Math.max(0, r - e.end - w2, -x)));
    }
    for (const c of parts) out = Math.min(out, offAxis(c, add(q, O0)) - c.radius);
    outside[i * n + j] = out;
  }
  order.sort((p, q) => p[0] - q[0]);

  // March outward from the centre; each ray starts just outside the predicted surface.
  const raw = new Float64Array(n * n), state = new Uint8Array(n * n); // 1 bone, 2 bridged
  for (const [r, k, a, b] of order) {
    let s = 0, c = 0;
    if (r > h * 0.5) for (const q of [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1])
      if (state[k + q]) { s += raw[k + q]; c++; }
    const pred = c ? s / c : R;
    const dir = patch.dir(a, b), top = pred + P.castHeight;
    const d = cast(mad(C, dir, top), mul(dir, -1), P.castHeight + P.holeDepth);
    raw[k] = d === null ? pred : top - d;
    state[k] = d === null ? 2 : 1;
  }
  const known = new Uint8Array(n * n);
  for (const [, k] of order) known[k] = state[k] === 1 ? 1 : 0;
  // Rays beside a hole may land on its wall: drop bone samples touching a bridged one.
  for (const [, k] of order) if (state[k] === 2)
    for (const q of [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1]) known[k + q] = 0;
  const filled = inpaint(raw, known, n);

  // Smooth, then lift so the foot bridges bumps instead of cutting into bone.
  const bend = (1 / P.valleyRadius + 1 / R) / 2 * h * h;   // the base sphere's own curvature adds
  const sm = gaussian(fillValleys(filled, n, bend, Math.ceil(8 / h)), n, P.smooth / h);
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
  const centre = patch.hitLine(O0, A);
  const hubTop = mad(centre, A, P.hubHeight);
  // Parts stand on the highest point of the skull under their wall; the rest of the wall reaches down.
  for (const c of parts) {
    const v = cross(c.axis, c.xref), zs = [];
    for (const r of c.bore ? [c.bore, (c.bore + c.radius) / 2, c.radius] : [0.01, c.radius / 2, c.radius]) for (let k = 0; k < 24; k++) {
      const t = k * Math.PI / 12, q = add(mad(c.point, c.xref, r * Math.cos(t)), mul(v, r * Math.sin(t)));
      zs.push(dot(sub(patch.hitLine(q, c.axis), c.point), c.axis));
    }
    c.base = mad(c.point, c.axis, Math.max(...zs));
    c.drop = Math.max(...zs) - Math.min(...zs);
    c.overhang = !(c.drop < c.radius + 8);     // part of the wall points past the bone
    if (c.overhang) c.drop = c.radius + 8;
    c.screwAxes = screwAxes(c);
    // from the bone itself up to the flat top, along the part's own axis
    c.centreHeight = cast(mad(c.base, c.axis, c.height), mul(c.axis, -1), c.height + c.radius + 8);
  }
  const taken = [];
  const outFeet = dirs.map((q, fi) => {
    const { f, d, s, label, part, axis, r0 } = q, w = walker(patch, fi, 0.2), { arcs: got, end, blockedBy } = layout(w, fi, taken);
    const normalAt = (q) => patch.normal(...patch.param(q));
    const holes = got.map((arc, i) => {
      const q = w.at(arc), nn = normalAt(q);
      return { point: q, normal: nn, arc, moved: arc - arcs[fi][i], ...holeChecks(q, nn) };
    });
    holes.forEach((o) => taken.push(o.point));
    const endCentre = w.at(end);
    const endAxis = unit(reject(normalAt(endCentre), s));   // keeps the round end tangent to the sides
    const profile = [...w.path.slice(0, Math.floor(end / w.ds + 1e-9) + 1), endCentre];
    return { label, part, origin: w.path[0], axis, startRadius: r0, angle: f.angle, dir: d, side: s, endCentre, endAxis, endArc: end, holes, profile, blockedBy };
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
    // driver path along the screw axis, from the foot up to the top of the post
    let clear = Infinity;
    const total = P.hubHeight + P.postHeight;
    for (let t = 0; t < 2 * total; t += 0.25) {
      const p = sub(mad(q, nn, t), centre), z = dot(p, A);
      if (z > total) break;
      const r = z <= P.hubHeight ? hubR : (z <= P.hubHeight + P.postBaseHeight ? P.postDiameter : P.postShaftDiameter) / 2;
      clear = Math.min(clear, len(reject(p, A)) - r - P.driverDiameter / 2);
    }
    // and past the chambers and pedestal bases
    let partClear = Infinity;
    for (const c of parts) for (let t = P.footThickness; t < 40; t += 0.5) {
      const p = mad(q, nn, t), z = dot(sub(p, c.base), c.axis);
      if (z < c.height && z > -8) partClear = Math.min(partClear, len(reject(sub(p, c.base), c.axis)) - c.radius - P.driverDiameter / 2);
    }
    return {
      partClearance: parts.length ? partClear : null,
      supported: bad === 0, unsupportedFraction: bad / all, boneThickness: bone, firstVoid,
      driverClearance: clear, seatDrop, seatRise, gap: d1 === null ? null : d1 - 3, csinkClearance: len(reject(sub(q, centre), A)) - hubR - P.csinkDiameter / 2,
    };
  }

  // Fit report over the actual footprint
  const stat = () => ({ n: 0, covered: 0, bridged: 0, maxGap: 0, sumGap: 0, penetration: 0, stretch: 1 });
  const perFoot = outFeet.map(stat), hub = stat(), perPart = parts.map(stat);
  // which bodies share how much of the skull: decides whether everything is joined up
  const links = new Map(), link = (a, b) => links.set(`${a}|${b}`, (links.get(`${a}|${b}`) ?? 0) + h * h);
  let postCut = parts.map(() => 0), partCut = new Map();
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
    const p = bottom[i * g + j], on = [], owners = new Set();
    // The sampled area can reach round to the far side of the head: only count what is near in height too.
    if (len(reject(sub(p, centre), A)) <= hubR && Math.abs(dot(sub(p, centre), A)) < 15) { on.push(hub); owners.add('post'); }
    outFeet.forEach((f, k) => {
      const rel = sub(p, f.origin), e = sub(p, f.endCentre), v = dot(rel, f.side), ex = cross(f.side, f.endAxis);
      const x = dot(e, ex) * Math.sign(dot(ex, f.dir));
      const z = dot(e, f.endAxis), z0 = dot(sub(f.origin, f.endCentre), f.endAxis);
      if (z < Math.min(0, z0) - 15 || z > Math.max(0, z0) + 15) return;
      if (Math.abs(v) <= w2 && dot(rel, f.dir) > 0 && (x <= 0 || Math.hypot(x, v) <= w2)) { on.push(perFoot[k]); owners.add(f.part ?? 'post'); }
    });
    const touching = [];
    parts.forEach((c, k) => {
      const r = Math.abs(dot(sub(p, c.point), c.axis)) < 20 ? offAxis(c, p) : Infinity;
      if (r < c.radius && r >= c.bore) { on.push(perPart[k]); touching.push(k); owners.add(k); }
      if (r < c.bore && on.includes(hub)) postCut[k]++;
    });
    if (inBore(parts, p)) for (const k of touching) partCut.set(k, (partCut.get(k) ?? 0) + 1);
    else for (const a of owners) for (const b of owners) if (String(a) < String(b)) link(a, b);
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
  // Everything reachable from the post through real overlap is one piece.
  const area = (a, b) => links.get(`${a}|${b}`) ?? links.get(`${b}|${a}`) ?? 0;
  const reachable = (start) => {
    const got = new Set([start]);
    for (let again = true; again;) {
      again = false;
      parts.forEach((_, k) => { if (!got.has(k) && [...got].some((j) => area(j, k) > 3)) { got.add(k); again = true; } });
    }
    return got;
  };
  const joined = reachable('post');
  parts.forEach((c, k) => {
    c.attached = joined.has(k);
    if (c.overhang) warnings.push(`${c.label}: cannot be built here, its wall runs past the edge of the skull; move or tilt it`);
    if (!c.attached) {
      const group = reachable(k), footed = outFeet.some((f) => f.part !== null && group.has(f.part) && f.holes.length);
      footed ? notes.push(`${c.label}: separate from the headpost, held by its own feet`)
        : warnings.push(`${c.label}: not joined to the headpost; move it onto a foot, or give it feet of its own`);
    }
    if (postCut[k]) warnings.push(`${c.label}: its opening cuts into the post`);
    // room above it for what is mounted later
    const above = (p, r) => { const v = sub(p, c.base), z = dot(v, c.axis); return z > c.height - 0.5 && z < c.height + 15 ? c.radius + r - len(reject(v, c.axis)) : -1; };
    let hit = -1;
    for (let t = 0; t <= P.hubHeight + P.postHeight; t += 0.5) hit = Math.max(hit, above(mad(centre, A, t), P.postDiameter / 2));
    if (hit > 0) warnings.push(`${c.label}: the post is in the way of anything mounted on it (${hit.toFixed(1)} mm)`);
    parts.forEach((o, j) => {
      if (j === k) return;
      const v = cross(o.axis, o.xref); let worst = -1;
      for (let a = 0; a < 36; a++) for (let z = 0; z <= o.height; z += o.height / 6)
        worst = Math.max(worst, above(add(mad(mad(o.base, o.axis, z), o.xref, o.radius * Math.cos(a / 18 * Math.PI)), mul(v, o.radius * Math.sin(a / 18 * Math.PI))), 0));
      if (worst > 0) warnings.push(`${c.label}: ${o.label} is in the way of anything mounted on it (${worst.toFixed(1)} mm)`);
    });
    if (partCut.get(k)) warnings.push(`${c.label}: another chamber's opening cuts into it`);
    if (c.fit.overhung > 1) warnings.push(`${c.label}: runs into bone that overhangs it (${c.fit.overhung.toFixed(0)} mm²)`);
    if (c.fit.penetration > 0.02) warnings.push(`${c.label}: cuts ${c.fit.penetration.toFixed(2)} mm into bone`);
    if (c.fit.bridgedFraction > 0.02) warnings.push(`${c.label}: ${(100 * c.fit.bridgedFraction).toFixed(0)}% has no bone close beneath it`);
    if (c.fit.maxGap > 1) warnings.push(`${c.label}: gap of up to ${c.fit.maxGap.toFixed(1)} mm to the bone`);
  });
  outFeet.forEach((f, i) => {
    const lost = arcs[i].length - f.holes.length;
    if (lost) warnings.push(`${f.label}: no room for ${lost} of its ${arcs[i].length} screws`);
    const m = f.holes.map((o, j) => (Math.abs(o.moved) > 0.05 ? `${j + 1} by ${o.moved > 0 ? '+' : '−'}${Math.abs(o.moved).toFixed(1)}` : null)).filter(Boolean);
    if (m.length) notes.push(`${f.label}: moved hole ${m.join(', ')} mm to clear ${f.blockedBy.join(' and ')}`);
  });
  outFeet.forEach((f, i) => f.holes.forEach((o, j) => {
    const id = `${f.label} hole ${j + 1}`;
    if (!o.supported) warnings.push(`${id}: no bone under part of the screw`);
    if (o.supported && o.boneThickness !== null && o.boneThickness < P.minBone) warnings.push(`${id}: only ${o.boneThickness.toFixed(1)} mm of bone under the screw`);
    if (o.seatDrop > 0.3) warnings.push(`${id}: skull curves sharply here, countersink is ${o.seatDrop.toFixed(2)} mm short on one side`);
    if (o.seatRise > 0.3) warnings.push(`${id}: skull rises beside the screw, foot stands ${o.seatRise.toFixed(2)} mm above the countersink rim`);
    if (o.gap > 1) warnings.push(`${id}: ${o.gap.toFixed(2)} mm gap under the screw`);
    if (o.partClearance !== null && o.partClearance < 0) warnings.push(`${id}: ${P.driverDiameter} mm driver hits a chamber or pedestal base by ${(-o.partClearance).toFixed(2)} mm`);
    if (o.csinkClearance < 0) warnings.push(`${id}: countersink runs into the hub`);
    if (o.driverClearance < 0)
      warnings.push(o.driverClearance < -P.driverDiameter / 2 ? `${id}: the post leans over this screw, no straight driver can reach it`
        : `${id}: ${P.driverDiameter} mm driver hits the hub/post by ${(-o.driverClearance).toFixed(2)} mm`);
  }));

  outFeet.forEach((f, i) => {
    if (f.fit.overhung > 1) warnings.push(`${f.label}: runs into bone that overhangs it (${f.fit.overhung.toFixed(0)} mm²)`);
    if (f.fit.penetration > 0.02) warnings.push(`${f.label}: cuts ${f.fit.penetration.toFixed(2)} mm into bone`);
    if (f.fit.bridgedFraction > 0.02) warnings.push(`${f.label}: ${(100 * f.fit.bridgedFraction).toFixed(0)}% has no bone close beneath it`);
  });
  // Where the skull turns up more tightly than the foot is thick, the top surface folds over.
  outFeet.forEach((f, k) => { f.minStretch = perFoot[k].stretch; });
  outFeet.forEach((f, i) => {
    if (f.minStretch < 0.5) warnings.push(`${f.label}: skull turns up too sharply for this foot thickness; move or shorten it`);
  });
  // Screws too close to each other, on one foot or on neighbouring feet
  const all = outFeet.flatMap((f, i) => f.holes.map((o, j) => ({ i, j, p: o.point })));
  for (const a of all) for (const b of all) if (a.i < b.i || (a.i === b.i && a.j < b.j)) {
    const gap = len(sub(a.p, b.p)) - P.csinkDiameter;
    if (gap < 0) warnings.push(`${outFeet[a.i].label} hole ${a.j + 1} and ${outFeet[b.i].label} hole ${b.j + 1}: countersinks overlap by ${(-gap).toFixed(2)} mm`);
  }

  const design = {
    version: 1, units: 'mm', params: P,
    pose: { centre, axis: A, xref: X, hubTop, postTurn: pose.postTurn ?? 0 },
    patch: { nu: g, nv: g, spacing: h, bottom, top },
    components: parts, feet: outFeet, notes, hubFit: fin(hub), baseRadius: R, warnings,
  };
  Object.defineProperty(design, 'surface', { value: patch });   // for the preview; not saved
  Object.defineProperty(design, 'sampled', { value: dirs.map((q) => q.end) });   // how far each foot was fitted to bone
  return design;
}
