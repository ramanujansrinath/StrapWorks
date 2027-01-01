// The safe area: the top of the skull, that components, their straps, craniotomies and arrays stay on. Everywhere else the bone is too steep for them, or ends. Pure, mm.
// It is a map of the skull seen from above, in the head's own axes (up.js), with for every `STEP` mm the height of the bone and `edge`: how far
// that place is inside the area, negative outside. `lean`: how much the bone rises there per mm along either axis.
import { SPECS, tilted } from './components.js';
import { angleZero, holeArcs, strapArcs } from './conform.js';
import { moved } from './handle.js';
import { halves, markFrame } from './marks.js';
import { skullSized } from './place.js';
import { fromHead, toHead } from './up.js';
import { add, cross, dot, mad, mul, sub, unit } from './vec.js';

/** The limits. STEEPEST: slope of the bone, degrees, over SMOOTH mm around; on both example skulls, whatever has all of itself and its straps within it fits well.
 * CLEAR: kept from where the bone drops away. NARROW: what is attached by a bridge thinner than twice this does not belong to it. */
export const STEEPEST = 72, SMOOTH = 8, CLEAR = 3, NARROW = 8;
const STEP = 1, CLIFF = 6, LEVEL = 8, REACH = 12;            // CLIFF: a drop from one place on the map to the next. LEVEL: as near to the mapped height as a point must be to be on the top, not under it

/** The area of a skull, or null if it has none: then there are no limits. */
export function safeArea(skull, up = '+z', { steepest = STEEPEST, clear = CLEAR, narrow = NARROW } = {}) {
  if (!skullSized(skull)) return null;
  const a = toHead(up, skull.min), b = toHead(up, skull.max), lo = a.map((x, i) => Math.min(x, b[i])), top = Math.max(a[2], b[2]) + 5, down = mul(fromHead(up, [0, 0, 1]), -1);
  const x0 = lo[0] - 2, y0 = lo[1] - 2, nx = Math.ceil(Math.abs(b[0] - a[0]) / STEP) + 5, ny = Math.ceil(Math.abs(b[1] - a[1]) / STEP) + 5, n = nx * ny;
  const height = new Float32Array(n).fill(NaN);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const d = skull.cast(fromHead(up, [x0 + i * STEP, y0 + j * STEP, top]), down); if (d !== null) height[j * nx + i] = top - d; }
  const border = (k) => k % nx === 0 || k % nx === nx - 1 || k < nx || k >= n - nx;
  const next = (k) => [...(k % nx ? [k - 1] : []), ...(k % nx < nx - 1 ? [k + 1] : []), ...(k >= nx ? [k - nx] : []), ...(k < n - nx ? [k + nx] : [])], around = (k) => (border(k) ? [] : [...next(k), k - nx - 1, k - nx + 1, k + nx - 1, k + nx + 1]);
  /** All that hangs together with these places. may: whether a place counts, coming from the one next to it. */
  const flood = (from, may) => { const seen = new Uint8Array(n), todo = from.filter((k) => may(k, k)); for (const k of todo) seen[k] = 1; while (todo.length) { const k = todo.pop(); for (const q of next(k)) if (!seen[q] && may(q, k)) { seen[q] = 1; todo.push(q); } } return seen; };
  const largest = (m, along = () => true) => { let best = new Uint8Array(n), most = 0; const done = new Uint8Array(n); for (let k = 0; k < n; k++) if (m[k] && !done[k]) { const f = flood([k], (q, from = q) => m[q] && along(q, from)); let size = 0; f.forEach((v, q) => { if (v) { done[q] = 1; size++; } }); if (size > most) { most = size; best = f; } } return best; };
  const edges = Array.from({ length: n }, (_, k) => k).filter(border);

  let m = new Uint8Array(n); const lean = [0, 1].map(() => new Float32Array(n).fill(NaN));
  for (let k = 0; k < n; k++) { const g = border(k) ? null : slope(height, nx, ny, k); if (!g) continue; lean[0][k] = g[0]; lean[1][k] = g[1]; if (Math.atan(Math.hypot(...g)) * 180 / Math.PI < steepest) m[k] = 1; }
  const core = largest(distance(m, nx, ny).map((d) => d > narrow)), near = distance(core.map((v) => !v), nx, ny);
  m = m.map((v, k) => v && near[k] <= narrow + 1);
  const out = flood(edges, (k) => !m[k]), firm = largest(m, (q, k) => Math.abs(height[q] - height[k]) < CLIFF), holes = []; out.forEach((v, k) => { if (!v && !firm[k]) holes.push(k); }); m = out.map((v) => !v);                                                           // holes in it, such as craniotomies in the scan, belong to it
  const far = distance(Uint8Array.from(out, (v, k) => !(v && (Number.isNaN(height[k]) || around(k).some((q) => height[q] - height[k] > CLIFF)))), nx, ny);
  m = largest(distance(m.map((v, k) => v && far[k] > clear), nx, ny).map((d) => d > narrow));                             // rounds the corners, too
  if (!m.some(Boolean)) return null;
  const edge = blur(depth(m, nx, ny).map((d) => d + narrow), nx, ny, 3);

  for (const k of holes) height[k] = NaN;                                          // whatever one sees through them
  for (let pass = 0, todo = [...height.keys()].filter((k) => Number.isNaN(height[k]) && edge[k] > -3); todo.length && pass < 99; pass++) {        // bridge them
    const now = todo.map((k) => { const h = around(k).map((q) => height[q]).filter((x) => !Number.isNaN(x)); return h.length ? h.reduce((s, x) => s + x, 0) / h.length : NaN; });
    todo.forEach((k, i) => { height[k] = now[i]; }); todo = todo.filter((k) => Number.isNaN(height[k]));
  }
  for (const k of holes) { const g = slope(height, nx, ny, k); if (g) [lean[0][k], lean[1][k]] = g; }
  return { up, x0, y0, nx, ny, step: STEP, height, edge, lean, top };
}

/** How the bone around place k leans, from a plane through it: [rise along x, along y]; null where there is too little bone to tell. */
function slope(height, nx, ny, k) {
  const R = Math.round(SMOOTH / STEP), ci = k % nx, cj = Math.floor(k / nx), q = [];
  for (let j = -R; j <= R; j += 2) for (let i = -R; i <= R; i += 2) {
    const x = ci + i, y = cj + j; if (i * i + j * j > R * R || x < 0 || y < 0 || x >= nx || y >= ny) continue;
    const h = height[y * nx + x]; if (!Number.isNaN(h)) q.push([i * STEP, j * STEP, h]);
  }
  if (q.length < 20) return null;
  const mid = Number.isNaN(height[k]) ? q.map((p) => p[2]).sort((a, b) => a - b)[q.length >> 1] : height[k];
  const use = q.filter((p) => Math.abs(p[2] - mid) < 2 * SMOOTH), c = use.length; if (c < 20) return null;                // not the floor beside the head
  const [mx, my, mz] = [0, 1, 2].map((i) => use.reduce((s, p) => s + p[i], 0) / c); let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
  for (const [x, y, z] of use) { const a = x - mx, b = y - my, e = z - mz; xx += a * a; xy += a * b; yy += b * b; xz += a * e; yz += b * e; }
  const D = xx * yy - xy * xy; return D < 1e-6 ? null : [(xz * yy - yz * xy) / D, (yz * xx - xz * xy) / D];
}
/** For every place that is set, how many steps it is to one that is not; 0 for those. */
function distance(m, nx, ny) {
  const d = Float32Array.from(m, (v) => (v ? 1e6 : 0)), D = Math.SQRT2;
  for (const s of [1, -1]) for (let a = 1; a < ny - 1; a++) for (let b = 1; b < nx - 1; b++) {
    const k = (s > 0 ? a : ny - 1 - a) * nx + (s > 0 ? b : nx - 1 - b);
    d[k] = Math.min(d[k], d[k - s] + 1, d[k - s * nx] + 1, d[k - s * nx - s] + D, d[k - s * nx + s] + D);
  }
  return d;
}
/** The same in mm, negative for places that are not set. */
function depth(m, nx, ny) { const inside = distance(m, nx, ny), outside = distance(m.map((v) => !v), nx, ny); return inside.map((d, k) => (d > 0 ? Math.min(50, d) - 0.5 : 0.5 - Math.min(50, outside[k])) * STEP); }
function blur(f, nx, ny, r) {
  const along = (f, by) => f.map((_, k) => { let s = 0, c = 0; for (let t = -r; t <= r; t++) { const q = k + t * by; if (q >= 0 && q < f.length) { s += f[q]; c++; } } return s / c; });
  return along(along(f, 1), nx);
}

/** A value of the map between its places. */
function at({ x0, y0, nx, ny, step }, f, x, y) {
  const a = (x - x0) / step, b = (y - y0) / step, i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j, k = j * nx + i;
  return i < 0 || j < 0 || i > nx - 2 || j > ny - 2 ? NaN : (f[k] * (1 - s) + f[k + 1] * s) * (1 - t) + (f[k + nx] * (1 - s) + f[k + nx + 1] * s) * t;
}
const within = (area, x, y) => at(area, area.edge, x, y) > 0;
/** Is this point of the skull in the area? Without an area every point is. */
export function inArea(area, p) {
  if (!area) return true;
  const [x, y, z] = toHead(area.up, p); return within(area, x, y) && !(Math.abs(at(area, area.height, x, y) - z) > LEVEL);
}
/** The point of the area nearest to p, on the map's height of the bone. ray: { from, dir }, for when the pointer is beside the head: then the one nearest to that, on the side one sees. */
export function intoArea(area, p, ray = null) {
  const { up, x0, y0, nx, step, height, edge } = area, to = p && toHead(up, p), from = ray && toHead(up, ray.from), dir = ray && toHead(up, ray.dir);
  let best = null, least = Infinity;
  for (let k = 0; k < edge.length; k++) {
    if (!(edge[k] > 0) || (to && edge[k] > 3)) continue;                          // from outside, the nearest is at its edge
    const q = [x0 + (k % nx) * step, y0 + Math.floor(k / nx) * step, height[k]]; let d;
    if (to) d = (q[0] - to[0]) ** 2 + (q[1] - to[1]) ** 2 + (q[2] - to[2]) ** 2;
    else {
      const v = sub(q, from), t = dot(v, dir), n = [height[k - 1] - height[k + 1], height[k - nx] - height[k + nx], 2 * step];
      d = dot(v, v) - t * t + (dot(n, dir) > 0 ? 400 : 0);
    }
    if (d < least) { least = d; best = q; }
  }
  if (!best) return null;
  let [x, y] = best;
  if (to && !within(area, to[0], to[1])) { let s = 0, e = 1; for (let i = 0; i < 12; i++) { const c = (s + e) / 2; if (within(area, x + (to[0] - x) * c, y + (to[1] - y) * c)) s = c; else e = c; } x += (to[0] - x) * s; y += (to[1] - y) * s; }        // on to the very edge, or it would move in steps
  return fromHead(up, [x, y, at(area, height, x, y)]);
}

// ---------- all of a component or strap, not just its middle ----------
/** From q (head's axes) along n, up or down, to the nearest bone of the map within REACH mm, or null if there is none. */
function onBone(area, q, n) {
  const over = (t) => q[2] + t * n[2] - at(area, area.height, q[0] + t * n[0], q[1] + t * n[1]), start = over(0); if (start === 0) return q;
  const last = [0, 0], was = [start, start];
  for (let t = 1; t <= REACH; t++) for (const [i, s] of [1, -1].entries()) {
    const now = over(s * t); if (Number.isNaN(was[i]) || Number.isNaN(now) || now * was[i] > 0) { was[i] = now; last[i] = s * t; continue; }
    let a = last[i], b = s * t, fa = was[i], fb = now;
    for (let k = 0; k < 4; k++) { const c = a + (b - a) * fa / (fa - fb || 1), fc = over(c); if (fc * fa > 0) { a = c; fa = fc; } else { b = c; fb = fc; } }
    return mad(q, n, a + (b - a) * fa / (fa - fb || 1));
  }
  return null;
}
/** Least depth inside the area along a strap that leaves p (head's axes) in direction d, over the bone: its sides at the last screw, and its round tip. -50 where the bone ends. */
function alongStrap(area, p, n, d, last, half) {
  let q = p, dir = d, least = Infinity, gone = 0; const look = (x) => { const e = at(area, area.edge, x[0], x[1]); least = Math.min(least, Number.isNaN(e) ? -50 : e); };
  for (const stop of [...Array.from({ length: Math.floor(last / 4) }, (_, i) => 4 * (i + 1)).filter((x) => x < last - 0.5), last, last + half]) {
    const to = onBone(area, mad(q, dir, stop - gone), n); if (!to) return -50;
    dir = unit(sub(to, q)); q = mad(q, dir, stop - gone); gone = stop; look(q);                  // as long over the bone as on the flat
    if (stop === last) { const side = mul(unit(cross(n, dir)), half); look(add(q, side)); look(sub(q, side)); }
  }
  return least;
}
const radiusOf = (o, P) => (o.type === 'post' ? P.hubDiameter / 2 : SPECS[o.type].radius);
/** Points around the outline of a craniotomy or array, mm along its u and v. */
function around(k) {
  const [a, b] = halves(k); if (k.shape === 'circle') return Array.from({ length: 24 }, (_, i) => [a * Math.cos(i * Math.PI / 12), a * Math.sin(i * Math.PI / 12)]);
  return [-1, -0.5, 0, 0.5].flatMap((t) => [[a * t, -b], [a, b * t], [-a * t, b], [-a, -b * t]]);
}
/**
 * How deep each part of a component, free strap, craniotomy or array is inside the area when it stands at point with the skull's normal there, mm, negative if it reaches out:
 * { body, straps: [...] }. P: all dimensions, see DEFAULTS in conform.js. hurry: straps do not matter once the body is out.
 */
export function depths(area, o, P, { point, normal } = o, hurry = false) {
  const axis = o.type ? tilted(normal, o.tilt) : unit(normal), n = toHead(area.up, axis), p = toHead(area.up, point), x = angleZero(axis), y = cross(axis, x), half = P.footWidth / 2;
  const way = (deg) => { const t = deg * Math.PI / 180; return toHead(area.up, add(mul(x, Math.cos(t)), mul(y, Math.sin(t)))); };
  if (!(Math.abs(at(area, area.height, p[0], p[1]) - p[2]) < LEVEL && dot(toHead(area.up, normal), [0, 0, 1]) > 0)) return { body: -50, straps: (o.feet ?? [0]).map(() => -50) };            // under the skull, or upside down
  const ring = (points) => { const e = Math.min(...points.map((q) => { const b = onBone(area, q, n); return b ? at(area, area.edge, b[0], b[1]) : -50; })); return Number.isNaN(e) ? -50 : e; };
  if (o.shape) { const { u, v } = markFrame({ ...o, normal }), [a, b] = [u, v].map((d) => toHead(area.up, d)); return { body: ring(around(o).map(([s, t]) => mad(mad(p, a, s), b, t))), straps: [] }; }
  if (!o.type) { const last = strapArcs(o, P).at(-1); return { body: at(area, area.edge, p[0], p[1]), straps: [Math.min(...[0, 180].map((a) => alongStrap(area, p, n, way(o.angle + a), Math.max(0.1, last), half)))] }; }
  const r = radiusOf(o, P), body = ring(Array.from({ length: 16 }, (_, i) => mad(p, way(22.5 * i), r)));
  if (hurry && !(body > 0)) return { body, straps: [] };
  return { body, straps: o.feet.map((f) => alongStrap(area, p, n, way(f.angle), holeArcs(f, P, r).at(-1), half)) };
}
const all = (d) => Math.min(d.body, ...d.straps);
/** Is all of it in the area? slack: mm that it may reach out. */
export const fitsIn = (area, o, P, spot = o, slack = 0) => !area || all(depths(area, o, P, spot)) > -slack;
/**
 * Where the middle of this component, strap or marking may be so that all of it is in the area: an area itself, for inArea and intoArea.
 * If its straps are too long for that anywhere, only its body counts. axis: one that it keeps while it is moved.
 */
export function roomFor(area, o, P, axis = null) {
  const { up, x0, y0, nx, ny, step, height, edge, lean } = area, whole = new Float32Array(edge.length).fill(-6), body = whole.slice(), most = (x) => Math.max(-6, Math.min(6, x));
  for (let j = 0; j < ny; j += 2) for (let i = 0; i < nx; i += 2) {                                       // every other place is enough, and four times as fast
    const k = j * nx + i; if (!(edge[k] > 0) || Number.isNaN(lean[0][k])) continue;
    const point = fromHead(up, [x0 + i * step, y0 + j * step, height[k]]), normal = fromHead(up, unit([-lean[0][k], -lean[1][k], 1]));
    const d = depths(area, axis ? { ...o, tilt: [0, 0] } : o.type || o.shape ? o : { ...o, ...moved(o, point, normal) }, P, { point, normal: axis ?? normal }, true); body[k] = most(d.body); whole[k] = most(all(d));
  }
  for (const f of [whole, body]) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = i % 2, b = j % 2, k = j * nx + i; if (a || b) f[k] = (f[k - a - b * nx] + (f[k + a - b * nx] ?? -6) + (f[k - a + b * nx] ?? -6) + (f[k + a + b * nx] ?? -6)) / 4;
  }
  const m = [whole, body].map((f) => Uint8Array.from(f, (v) => v > 0)).find((q) => q.some(Boolean)); if (!m) return area;
  const sharp = depth(m, nx, ny), smooth = blur(sharp, nx, ny, 1); return { ...area, edge: smooth.some((e) => e > 0) ? smooth : sharp };
}
