// Keep-out markings: circles and squares on the skull. They restrict nothing; they only
// report what overlaps them. Pure, no DOM.
//   { shape: 'circle' | 'square', point, normal, size (radius or side, mm), angle (deg, squares) }
// An overlap is judged looking straight down the marking's normal.
import { add, sub, mul, dot, cross, unit, reject } from './vec.js';

/** Unit axes of a marking: n out of the skull, u and v across it. */
export function keepFrame(k) {
  const n = unit(k.normal), u0 = unit(reject(Math.abs(n[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], n));
  const a = (k.angle ?? 0) * Math.PI / 180;
  const u = add(mul(u0, Math.cos(a)), mul(cross(n, u0), Math.sin(a)));
  return { n, u, v: cross(n, u) };
}
export const halfSize = (k) => (k.shape === 'circle' ? k.size : k.size / 2);

/** Is a point on the skull inside the marking? */
export function insideKeepout(k, p, margin = 0) {
  const { n, u, v } = keepFrame(k), d = sub(p, k.point), r = halfSize(k) + margin, x = dot(d, u), y = dot(d, v);
  if (Math.abs(dot(d, n)) > r + 8) return false;       // the far side of the head
  return k.shape === 'circle' ? Math.hypot(x, y) <= r : Math.max(Math.abs(x), Math.abs(y)) <= r;
}

/** Does any part of a mesh { positions, index } lie over the marking? */
export function meshOverlaps(k, mesh, margin = 0) {
  const { n, u, v } = keepFrame(k), r = halfSize(k) + margin, P = mesh.positions, I = mesh.index;
  const m = P.length / 3, X = new Float64Array(m), Y = new Float64Array(m), H = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const d = [P[3 * i] - k.point[0], P[3 * i + 1] - k.point[1], P[3 * i + 2] - k.point[2]];
    X[i] = dot(d, u); Y[i] = dot(d, v); H[i] = dot(d, n);
  }
  const hit = k.shape === 'circle' ? triCircle : triSquare;
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i], b = I[i + 1], c = I[i + 2];
    if (Math.max(H[a], H[b], H[c]) < -(r + 8)) continue;
    if (hit(X[a], Y[a], X[b], Y[b], X[c], Y[c], r)) return true;
  }
  return false;
}

function triCircle(ax, ay, bx, by, cx, cy, r) {
  const seg = (px, py, qx, qy) => {
    const dx = qx - px, dy = qy - py, l = dx * dx + dy * dy;
    const t = l ? Math.min(1, Math.max(0, -(px * dx + py * dy) / l)) : 0;
    return Math.hypot(px + t * dx, py + t * dy) <= r;
  };
  if (seg(ax, ay, bx, by) || seg(bx, by, cx, cy) || seg(cx, cy, ax, ay)) return true;
  const s1 = ax * by - ay * bx, s2 = bx * cy - by * cx, s3 = cx * ay - cy * ax;   // centre inside?
  return (s1 > 0 && s2 > 0 && s3 > 0) || (s1 < 0 && s2 < 0 && s3 < 0);
}
function triSquare(ax, ay, bx, by, cx, cy, r) {
  if (Math.min(ax, bx, cx) > r || Math.max(ax, bx, cx) < -r || Math.min(ay, by, cy) > r || Math.max(ay, by, cy) < -r) return false;
  const apart = (px, py, qx, qy, ox, oy) => {          // does this edge separate the two?
    const nx = qy - py, ny = px - qx, e = px * nx + py * ny, o = ox * nx + oy * ny, s = r * (Math.abs(nx) + Math.abs(ny));
    return Math.min(e, o) > s || Math.max(e, o) < -s;
  };
  return !(apart(ax, ay, bx, by, cx, cy) || apart(bx, by, cx, cy, ax, ay) || apart(cx, cy, ax, ay, bx, by));
}

/** Warnings for every foot, the hub and built-in parts [{ label, mesh }], and which markings are hit. */
export function keepoutWarnings(keepouts, footMeshes, hub, margin = 0, parts = [], labels = footMeshes.map((_, i) => `foot ${i + 1}`)) {
  const warnings = [], hit = keepouts.map(() => false);
  keepouts.forEach((k, i) => {
    const name = `keep-out ${i + 1} (${k.shape})`;
    footMeshes.forEach((m, f) => { if (meshOverlaps(k, m, margin)) { warnings.push(`${labels[f]}: overlaps ${name}`); hit[i] = true; } });
    for (const p of parts) if (meshOverlaps(k, p.mesh, margin)) { warnings.push(`${p.label}: overlaps ${name}`); hit[i] = true; }
    if (meshOverlaps(k, hub, margin)) { warnings.push(`post: overlaps ${name}`); hit[i] = true; }
  });
  return { warnings, hit };
}
