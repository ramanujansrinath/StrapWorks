// Finds a sound place on the skull for something new. Pure, no DOM.
import { conform, localFrame } from './conform.js';
import { fitInputs } from './design.js';
import { UPS, fromHead, topOf } from './up.js';
import { add, sub, mul, mad, dot, cross, len, unit, reject } from './vec.js';

const TURNS = Array.from({ length: 12 }, (_, i) => i * Math.PI / 6);
/**
 * The skull's frame { point, normal } at p if something of radius `room` can stand there: smooth outer bone under all
 * of it, and bone under whatever reaches further out, up to `reach`. Otherwise null.
 */
export function soundSite(cast, p, up, room, reach = room) {
  let f; try { f = localFrame(cast, p, up, Math.max(4, room)); } catch { return null; }
  const n = f.normal, u = unit(reject(Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], n)), v = cross(n, u);
  if (dot(n, unit(up)) < 0.5 || len(sub(f.point, p)) > 4) return null;
  const free = cast(mad(f.point, n, 80), mul(n, -1), 85);
  if (free === null || free < 78) return null;                        // something hangs over it, or it is inside the head
  const ring = (r, low, high) => TURNS.every((a) => {
    const d = cast(add(mad(f.point, n, 25), add(mul(u, r * Math.cos(a)), mul(v, r * Math.sin(a)))), mul(n, -1), 25 + low);
    return d !== null && 25 - d < high;
  });
  return ring(room / 2, 1.5 + room / 8, 1.5) && ring(room, 2 + room / 4, 2) && (reach <= room || ring((room + reach) / 2, reach / 2, 3) && ring(reach, 0.7 * reach, 3)) ? f : null;
}

/** Was this design made on this skull? Everything built then stands on the bone: for skulls whose file has a new name. */
export function sitsOn(cast, { components, straps, craniotomies, arrays, wires = [] }) {
  const all = components.length + straps.length ? [...components, ...straps] : [...craniotomies, ...arrays, ...wires.flatMap((w) => w.points)];        // a marking may be over a hole
  return all.length > 0 && all.every(({ point, normal }) => { const d = cast(mad(point, unit(normal), 5), mul(unit(normal), -1), 10); return d !== null && Math.abs(d - 5) < 0.3; });
}

const MOST = 10000;           // a file read in the wrong units can be metres across
/** Points all over the outside of the skull, about `step` mm apart, nearest to `near` first. */
export function outside({ cast, min, max }, near, step = 3) {
  const mid = mul(add(min, max), 0.5), far = len(sub(max, min)), n = Math.min(MOST, Math.round(4 * Math.PI * (far / 3.5) ** 2 / step ** 2)), out = [];
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * i + 1) / n, a = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(1 - z * z), up = [r * Math.cos(a), r * Math.sin(a), z];
    const d = cast(mad(mid, up, far), mul(up, -1), far);
    if (d !== null) { const p = mad(mid, up, far - d); out.push({ p, up, d: len(sub(p, near)) }); }
  }
  return out.sort((a, b) => a.d - b.d);
}

/** Is it as big as a skull? If not, the units of the file are wrong. */
export function skullSized({ min, max }) { const most = Math.max(...sub(max, min)); return most >= 30 && most <= 400; }

/**
 * Which way the top of the head points in the file, judged by the bone: the braincase is where most of the smooth bone with
 * room for a headpost and its straps is, and it faces up. '+z' if no direction stands out or the size is wrong.
 */
export function guessUp(skull) {
  if (!skullSized(skull)) return '+z';
  const found = outside(skull, [0, 0, 0], 6).map((q) => soundSite(skull.cast, q.p, q.up, 9, 22)).filter(Boolean);
  const [a, b] = UPS.map((up) => ({ up, n: found.filter((f) => dot(f.normal, fromHead(up, [0, 0, 1])) > 0.8).length })).sort((p, q) => q.n - p.n);
  return a.n >= 8 && a.n >= 1.5 * b.n ? a.up : '+z';
}

/**
 * The best place for something new, as near to `near` as possible. wishes: tests of a point and the
 * skull's normal there (null while not yet known), all of them wanted, given up
 * one by one from the last if no place meets them; the first is never given up. Returns { point, normal } or null.
 */
export function findPlace(skull, near, { room, reach = room, wishes }) {
  const at = outside(skull, near), known = new Map();
  const sound = (q) => { if (!known.has(q)) known.set(q, soundSite(skull.cast, q.p, q.up, room, reach)); return known.get(q); };
  for (let k = wishes.length; k > 0; k--) for (const q of at) {
    if (!wishes.slice(0, k).every((w) => w(q.p, null))) continue;
    const f = sound(q); if (f && wishes.slice(0, k).every((w) => w(f.point, f.normal))) return f;
  }
  return null;
}

/**
 * Where to start the first component: the top of the skull at x, y (in the head's axes, see up.js), or the nearest spot within a few mm, along the
 * midline (y) before across it, that fits without warnings. If none does, the one with the fewest. Null if there is no bone at x, y.
 */
export function startPlace(skull, [x, y], component, params = {}, up = '+z') {
  const { cast } = skull, high = topOf(skull, up)[2] + 10, u = fromHead(up, [0, 0, 1]);
  let best = null, least = Infinity;
  for (const [dx, dy] of [[0, 0], ...[1, 2, 4, 6].flatMap((r) => [[0, r], [0, -r], [r, 0], [-r, 0]])]) {
    const from = fromHead(up, [x + dx, y + dy, high]), t = cast(from, mul(u, -1));
    if (t === null) { if (!best) return null; continue; }
    try {
      const f = localFrame(cast, mad(from, u, -t), u);
      best ??= f;                                                       // even if nothing can be fitted anywhere
      const fit = fitInputs({ components: [{ ...component, ...f }], params }), n = conform(cast, fit.components, fit.params).warnings.length;
      if (n < least) { least = n; best = f; }
      if (n === 0) break;
    } catch { /* cannot be fitted here */ }
  }
  return best;
}
