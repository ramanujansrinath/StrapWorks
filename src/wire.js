// Wires, drawn on the skull by hand. Only for looks: they touch neither the fit nor the exports. All in mm. Pure, no DOM.
//   { points: [{ point, normal }, ...] (on the skull, in order), color: '#rrggbb', width }
import { add, sub, mul, mad, dot, len, unit } from './vec.js';
import { offAxis } from './components.js';

/** Okabe and Ito's colours, which stay apart for the colour-blind. In this order for new wires: those that show best on bone first. */
export const COLORS = [['Blue', '#0072b2'], ['Vermilion', '#d55e00'], ['Green', '#009e73'], ['Pink', '#cc79a7'], ['Sky blue', '#56b4e9'], ['Orange', '#e69f00'], ['Black', '#000000'], ['Yellow', '#f0e442']];
export const WIDTHS = [0.2, 5], NEW_WIDTH = 1;
const STEP = 0.5, FAR = 30;

const triple = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
export const soundWire = (w) => Array.isArray(w?.points) && w.points.length > 1 && w.points.every((p) => triple(p?.point) && triple(p.normal)) && /^#[0-9a-f]{6}$/i.test(w.color) && w.width >= WIDTHS[0] && w.width <= WIDTHS[1];

/** A smooth curve through the points, evenly sampled: [{ p, n, part }], part being the number of the stretch between two points. */
function curve(points) {
  const P = points.map((q) => q.point), out = [], last = P.length - 1;
  for (let i = 0; i < last; i++) {
    const [b, c] = [P[i], P[i + 1]], a = P[i - 1] ?? mad(b, sub(c, b), -1), d = P[i + 2] ?? mad(c, sub(c, b), 1);
    const gap = (x, y) => Math.max(1e-3, Math.sqrt(len(sub(x, y)))), t1 = gap(a, b), t2 = t1 + gap(b, c), t3 = t2 + gap(c, d);      // centripetal: no loops where points are close
    const mix = (x, y, s, e, t) => add(mul(x, (e - t) / (e - s)), mul(y, (t - s) / (e - s))), m = Math.max(2, Math.ceil(len(sub(c, b)) / STEP));
    for (let k = i ? 1 : 0; k <= m; k++) {
      const t = t1 + (t2 - t1) * k / m, A = mix(a, b, 0, t1, t), B = mix(b, c, t1, t2, t), C = mix(c, d, t2, t3, t), n = mix(points[i].normal, points[i + 1].normal, t1, t2, t);
      out.push({ p: mix(mix(A, B, 0, t2, t), mix(B, C, t1, t3, t), t1, t2, t), n: len(n) > 0.1 ? unit(n) : points[i].normal, part: i });
    }
  }
  return out;
}
const smooth = (x, reach) => x.map((_, i) => { let s = 0, w = 0; for (let k = -reach; k <= reach; k++) { const v = x[i + k]; if (v !== undefined) { const g = reach + 1 - Math.abs(k); s += g * v; w += g; } } return s / w; });

/**
 * The middle line of a wire that lies on the skull: [{ point, part }], about every half millimetre. Between the points it follows the bone,
 * without its finest bumps; over a hole it goes straight on.
 */
export function wirePath(cast, { points, width }) {
  const line = curve(points), deep = line.map((q) => Math.min(FAR, 4 + len(sub(points[q.part].point, points[q.part + 1].point)) ** 2 / 160));        // a straight line cuts this deep into a head
  const first = heights(cast, line, deep), on = line.map(({ p, n }, i) => mad(p, n, first[i]));
  // Smooth where it lies, then its height over that: smoothing at once would lift it off the bone at every point that was clicked.
  const run = [0, 1, 2].map((k) => smooth(on.map((q) => q[k]), 4)), laid = line.map((q, i) => ({ ...q, p: i && i < line.length - 1 ? run.map((x) => x[i]) : on[i] }));
  const high = heights(cast, laid, laid.map(() => 4)), even = smooth(high, 4), up = smooth(high.map((h, i) => Math.max(h, even[i])), 2);
  return laid.map(({ p, n, part }, i) => ({ point: mad(p, n, up[i] + width / 2), part }));
}
/** Height of the bone over each place of a line, looking down its normals; evened out where there is none. */
function heights(cast, line, reach) {
  const high = line.map(({ p, n }, i) => { const d = cast(mad(p, n, reach[i]), mul(n, -1), reach[i] + 4); return d === null ? null : reach[i] - d; });
  for (let i = 0; i < high.length; i++) if (high[i] === null) {
    const a = i - 1; let b = i; while (b < high.length && high[b] === null) b++;
    const from = high[a] ?? high[b] ?? 0, to = high[b] ?? from; for (let k = i; k < b; k++) high[k] = from + (to - from) * (k - a) / (b - a);
  }
  return high;
}
export const lengthOf = (path) => path.reduce((s, q, i) => s + (i ? len(sub(q.point, path[i - 1].point)) : 0), 0);
/** The stretch of a wire that is nearest to a place: where to put a new point. */
export const partAt = (path, p) => path.reduce((a, q) => { const d = len(sub(q.point, p)); return d < a.d ? { d, part: q.part } : a; }, { d: Infinity, part: 0 }).part;

/** Warnings about wires that run under a strap or a headpost: they would be squeezed. feet and straps as fitted. */
export function wireWarnings(paths, { components, feet, straps, params: P }) {
  return paths.flatMap((path, i) => {
    const near = (line, w) => path.some(({ point: p }) => line.some((q, k) => { if (k + 1 === line.length) return false; const d = sub(line[k + 1], q), t = Math.max(0, Math.min(1, dot(sub(p, q), d) / (dot(d, d) || 1))); return len(sub(p, mad(q, d, t))) < w; }));
    const w = P.footWidth / 2, thin = (line) => line.filter((_, k) => k % 5 === 0 || k === line.length - 1);
    return [...components.filter((c) => c.type === 'post' && path.some((q) => offAxis(c, q.point) < c.radius)), ...[...feet, ...straps].filter((f) => near(thin(f.line ?? f.profile), w))].map((o) => `wire ${i + 1}: runs under ${o.label}`);
  });
}
