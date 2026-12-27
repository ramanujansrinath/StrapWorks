// Finds a sound place on the skull for something new. Pure, no DOM.
import { conform, localFrame } from './conform.js';
import { fitInputs } from './design.js';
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

/** Points all over the outside of the skull, about `step` mm apart, nearest to `near` first. */
export function outside({ cast, min, max }, near, step = 3) {
  const mid = mul(add(min, max), 0.5), far = len(sub(max, min)), n = Math.round(4 * Math.PI * (far / 3.5) ** 2 / step ** 2), out = [];
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * i + 1) / n, a = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(1 - z * z), up = [r * Math.cos(a), r * Math.sin(a), z];
    const d = cast(mad(mid, up, far), mul(up, -1), far);
    if (d !== null) { const p = mad(mid, up, far - d); out.push({ p, up, d: len(sub(p, near)) }); }
  }
  return out.sort((a, b) => a.d - b.d);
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
 * Where to start the first component: the top of the skull at x, y, or the nearest spot within a few mm, along the
 * midline (y) before across it, that fits without warnings. If none does, the one with the fewest. Null if there is no bone at x, y.
 */
export function startPlace({ cast, max }, [x, y], component, params = {}) {
  let best = null, least = Infinity;
  for (const [dx, dy] of [[0, 0], ...[1, 2, 4, 6].flatMap((r) => [[0, r], [0, -r], [r, 0], [-r, 0]])]) {
    const t = cast([x + dx, y + dy, max[2] + 10], [0, 0, -1]);
    if (t === null) { if (!best) return null; continue; }
    try {
      const f = localFrame(cast, [x + dx, y + dy, max[2] + 10 - t], [0, 0, 1]);
      best ??= f;                                                       // even if nothing can be fitted anywhere
      const fit = fitInputs({ components: [{ ...component, ...f }], params }), n = conform(cast, fit.components, fit.params).warnings.length;
      if (n < least) { least = n; best = f; }
      if (n === 0) break;
    } catch { /* cannot be fitted here */ }
  }
  return best;
}
