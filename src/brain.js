// Where an array rests on the brain. Its place in the design stays on the skull: from there it goes straight in until it lies on the brain,
// turned to lie flat on it. Pure, no DOM, all in mm.
import { halves, markFrame } from './marks.js';
import { add, sub, mul, mad, dot, cross, reject, unit } from './vec.js';

const DEEPEST = 25, SULCUS = 0.25, LEAN = 45;          // the brain is never further below the outside of the skull; what is this much lower than the rest of the surface does not carry the array; most it turns from the skull, deg

/** Least squares plane h = a + b x + c y through [x, y, h], each with a weight, or null. */
function plane(P, w = P.map(() => 1)) {
  let n = 0, x = 0, y = 0, h = 0; P.forEach((p, i) => { n += w[i]; x += w[i] * p[0]; y += w[i] * p[1]; h += w[i] * p[2]; }); x /= n; y /= n; h /= n;
  let xx = 0, xy = 0, yy = 0, xh = 0, yh = 0; P.forEach((p, i) => { const k = w[i], s = p[0] - x, t = p[1] - y, r = p[2] - h; xx += k * s * s; xy += k * s * t; yy += k * t * t; xh += k * s * r; yh += k * t * r; });
  const D = xx * yy - xy * xy; if (!(D > 1e-9 * n * n)) return null;
  const b = (xh * yy - yh * xy) / D, c = (yh * xx - xh * xy) / D; return [h - b * x - c * y, b, c];
}
const over = (q, [h, b, c]) => q[2] - h - b * q[0] - c * q[1];
/** The plane that lies on top of the points: one above it counts nine times as much as one as far below it, so sulci do not pull it down. Then evened out over those close to it. */
function lid(P) {
  let f = plane(P); for (let k = 0; f && k < 40; k++) { const g = f; f = plane(P, P.map((q) => { const r = over(q, g); return (r > 0 ? 0.9 : 0.1) / Math.max(0.01, Math.abs(r)); })); if (f && Math.hypot(...sub(f, g)) < 1e-5) break; }
  if (!f) return null;
  const on = P.filter((q) => over(q, f) > -SULCUS); return on.length < P.length / 5 ? f : plane(on) ?? f;
}
/**
 * The array as it lies on the brain: { point: middle of the underside of its base, n, u, v, half: [along u, along v] }, or null if there is no brain under it.
 * Sulci under it are bridged. cast: of the brain.
 */
export function onBrain(cast, a) {
  const { n: down0, u: u0 } = markFrame(a), half = halves(a), top = mad(a.point, down0, 2), first = cast(top, mul(down0, -1), DEEPEST + 2); if (first === null) return null;
  const rows = half.map((r) => Math.max(6, Math.min(20, Math.ceil(2 * r / 0.3)))), at = [];
  for (let i = 0; i <= rows[0]; i++) for (let j = 0; j <= rows[1]; j++) at.push([-half[0] + 2 * half[0] * i / rows[0], -half[1] + 2 * half[1] * j / rows[1]]);
  let p = mad(top, down0, -first), n = down0, u, v;
  const look = () => {
    u = unit(reject(u0, n)); v = cross(n, u);
    return at.flatMap(([x, y]) => { const d = cast(add(mad(p, n, 4), add(mul(u, x), mul(v, y))), mul(n, -1), 10); return d === null ? [] : [[x, y, 4 - d]]; });
  };
  for (let pass = 0; pass < 4; pass++) {
    const all = look(); if (all.length < at.length / 2) return null;
    const f = lid(all); if (!f) break;
    const to = unit(sub(n, add(mul(u, f[1]), mul(v, f[2])))), lean = dot(to, down0);
    if (lean < Math.cos(LEAN * Math.PI / 180)) break;
    p = mad(p, down0, f[0] * dot(n, to) / lean); n = to;              // stays on the line straight in from its place on the skull
  }
  const high = look().map((q) => q[2]).sort((x, y) => x - y); if (high.length < at.length / 2) return null;
  return { point: mad(p, n, high[Math.floor(0.95 * (high.length - 1))]), n, u, v, half };       // on the highest of it, but for the odd bump
}
/** How far below its place on the skull an array lies, mm. */
export const depthOf = (a, s) => dot(sub(a.point, s.point), unit(a.normal));
/** The edge of the underside of an array on the brain. */
export const edgeOf = ({ point, u, v, half: [a, b] }) => [-1, -0.5, 0, 0.5].flatMap((t) => [[a * t, -b], [a, b * t], [-a * t, b], [-a, -b * t]]).map(([x, y]) => add(point, add(mul(u, x), mul(v, y))));
/** Are two arrays clear of each other, each { point, u, v, half }? Seen from above, along the sides of either one. gap: mm between them. */
export function apart(a, b, gap = 0.1) {
  const d = sub(b.point, a.point), reach = (k, x) => k.half[0] * Math.abs(dot(k.u, x)) + k.half[1] * Math.abs(dot(k.v, x));
  return [a.u, a.v, b.u, b.v].some((x) => Math.abs(dot(d, x)) > reach(a, x) + reach(b, x) + gap);
}
