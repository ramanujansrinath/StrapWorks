// Markings on the skull, circles and squares: craniotomies and arrays. They are only there to be seen: nothing is
// restricted by them or checked against them. Pure, no DOM.
//   { shape: 'circle' | 'square', point, normal, size (radius or side, mm), angle (deg, squares) }
import { add, sub, mul, dot, cross, unit, reject } from './vec.js';

/** Unit axes of a marking: n out of the skull, u and v across it. */
export function markFrame(k) {
  const n = unit(k.normal), u0 = unit(reject(Math.abs(n[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], n));
  const a = (k.angle ?? 0) * Math.PI / 180;
  const u = add(mul(u0, Math.cos(a)), mul(cross(n, u0), Math.sin(a)));
  return { n, u, v: cross(n, u) };
}
export const halfSize = (k) => (k.shape === 'circle' ? k.size : k.size / 2);

/** Is a point on the skull inside the marking, looking straight down its normal? */
export function insideMark(k, p) {
  const { n, u, v } = markFrame(k), d = sub(p, k.point), r = halfSize(k), x = dot(d, u), y = dot(d, v);
  if (Math.abs(dot(d, n)) > r + 8) return false;       // the far side of the head
  return k.shape === 'circle' ? Math.hypot(x, y) <= r : Math.max(Math.abs(x), Math.abs(y)) <= r;
}
