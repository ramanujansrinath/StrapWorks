// Markings on the skull: craniotomies, circles or squares, and arrays, see array.js. Nothing is moved or shaped by them; what is on a
// craniotomy, and an array that is not in one, gets a warning, see craniotomy.js. Pure, no DOM.
//   { shape: 'circle' | 'square', point, normal, size (radius or side, mm), angle (deg, squares), cut? (shown as a hole) }
import { add, sub, mul, dot, cross, unit, reject } from './vec.js';

/** Unit axes of a marking: n out of the skull, u and v across it. */
export function markFrame(k) {
  const n = unit(k.normal), u0 = unit(reject(Math.abs(n[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], n));
  const a = (k.angle ?? 0) * Math.PI / 180;
  const u = add(mul(u0, Math.cos(a)), mul(cross(n, u0), Math.sin(a)));
  return { n, u, v: cross(n, u) };
}
/** Half its width along u and along v, mm. pad: made this much larger all around. */
export const halves = (k) => (k.shape === 'grid' ? [k.nx * k.spacing / 2, k.ny * k.spacing / 2] : k.shape === 'circle' ? [k.size, k.size] : [k.size / 2, k.size / 2]).map((x) => x + (k.pad ?? 0));
export const halfSize = (k) => Math.max(...halves(k));
export const grown = (k, pad) => ({ ...k, pad: (k.pad ?? 0) + pad });

/** Is a point on the skull inside the marking, looking straight down its normal? */
export function insideMark(k, p) {
  const { n, u, v } = markFrame(k), d = sub(p, k.point), [a, b] = halves(k), r = Math.max(a, b), x = dot(d, u), y = dot(d, v);
  if (Math.abs(dot(d, n)) > r + 8) return false;       // the far side of the head
  return k.shape === 'circle' ? Math.hypot(x, y) <= r : Math.abs(x) <= a && Math.abs(y) <= b;
}
/** Where a line of sight meets the marking itself, as a flat piece on the skull: its distance, or null. For places where there is no bone. */
export function onMark(k, o, d) {
  const n = unit(k.normal), c = dot(d, n); if (c > -0.05) return null;
  const t = dot(sub(k.point, o), n) / c; return t > 0 && insideMark(k, add(o, mul(d, t))) ? t : null;
}
