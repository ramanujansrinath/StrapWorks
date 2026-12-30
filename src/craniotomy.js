// What metal is on a craniotomy, and the sides of the hole when it is cut through the skull. Pure, no DOM.
// Works the same whether it is only drawn, cut in the picture, or drawn around a hole that is already in the scan.
import { offAxis } from './components.js';
import { halfSize, insideMark, markFrame } from './marks.js';
import { add, sub, mul, mad, dot, len } from './vec.js';

const THICKEST = 12, VOID = 2;          // bone is never thicker than this, mm; narrower gaps in it are voids, not its inside
/** Points of the outline, closed, at most `step` mm apart: [across u, across v]. */
export function outline(k, step = 1) {
  const r = halfSize(k);
  if (k.shape === 'circle') { const n = Math.max(48, Math.ceil(2 * Math.PI * r / step)); return Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)]); }
  const n = Math.max(12, Math.ceil(2 * r / step)), side = Array.from({ length: n }, (_, i) => -r + 2 * r * i / n);
  return [...side.map((x) => [x, -r]), ...side.map((x) => [r, x]), ...side.map((x) => [-x, r]), ...side.map((x) => [-r, -x])];
}
/** Points on the skull all over a craniotomy, its edge included. Where the scan already has a hole, on the bone that would close it. */
export function covered(cast, k) {
  const { n, u, v } = markFrame(k), r = halfSize(k), rows = 30, at = outline(k, 1);
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= rows; j++) {
    const x = -r + 2 * r * i / rows, y = -r + 2 * r * j / rows;
    if (k.shape === 'square' || Math.hypot(x, y) < r) at.push([x, y]);
  }
  const deepest = 3 + (r + 4) ** 2 / 40;                             // the bone cannot curve away more than this
  let m = 0, a = 0, b = 0, c = 0, e = 0;                             // depth = height + curve * distance squared, fitted to what bone there is
  const depthAt = ([x, y]) => {
    const d = cast(add(mad(k.point, n, 6), add(mul(u, x), mul(v, y))), mul(n, -1), 6 + deepest), q = x * x + y * y;
    if (d === null) return null;
    m++; a += q; b += q * q; c += d - 6; e += (d - 6) * q; return d - 6;
  };
  const depth = at.map(depthAt);
  for (const more of [2, 4]) outline({ ...k, size: k.size + more * (k.shape === 'circle' ? 1 : 2) }, 2).forEach(depthAt);      // around it: the hole may be just as large
  const D = m * b - a * a, curve = D > 1e-6 ? (m * e - a * c) / D : 0, height = m ? (c - curve * a) / m : 0;
  return at.map(([x, y], i) => add(mad(k.point, n, -(depth[i] ?? height + curve * (x * x + y * y))), add(mul(u, x), mul(v, y))));
}

const over = (line, points, w) => {
  const every = Math.max(1, Math.floor(line.length / Math.max(1, len(sub(line[0], line.at(-1))))));        // about 1 mm
  const at = line.filter((_, i) => i % every === 0 || i === line.length - 1);
  return points.some((p) => at.some((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < w * w));
};
/**
 * Warnings about everything that is on a craniotomy. Only a chamber may be, with all of the craniotomy in its opening.
 * They never stop anything: straps and screws over it are right when they hold the bone that was taken out.
 * @param design  { components, feet, straps, params } as fitted; feet and straps with a `profile` or, shorter, a `line`
 */
export function craniotomyWarnings(cast, { components, feet, straps, params: P }, craniotomies) {
  const out = [];
  craniotomies.forEach((k, i) => {
    const who = `craniotomy ${i + 1}`, all = covered(cast, k), chambers = components.filter((c) => c.bore > 0);
    const open = all.filter((p) => !chambers.some((c) => offAxis(c, p) < c.bore + 0.01));       // everything in a chamber's opening is cut away
    if (!open.length) return;
    for (const c of components) {
      if (c.bore > 0) { if (all.some((p) => offAxis(c, p) < c.radius)) out.push(`${c.label}: ${who} is not fully inside its opening`); }
      else if (open.some((p) => offAxis(c, p) < c.radius)) out.push(`${c.label}: is on ${who}`);
    }
    const wide = { ...k, size: k.size + P.holeDiameter / 2 * (k.shape === 'circle' ? 1 : 2) }, w = P.footWidth / 2;
    for (const f of [...feet, ...straps]) {
      const screws = f.holes.map((h, j) => (insideMark(wide, h.point) ? j + 1 : 0)).filter(Boolean);
      screws.forEach((j) => out.push(`${f.label} hole ${j}: is on ${who}, no bone to hold the screw`));
      if (screws.length) continue;
      const own = components[f.part], bare = own ? open.filter((p) => offAxis(own, p) > own.radius) : open;      // under its own component is that one's business
      if (over(f.line ?? f.profile, bare, w)) out.push(`${f.label}: crosses ${who}`);
    }
  });
  return out;
}
/** The warnings of the fit with those about craniotomies. What the fit says about the bone under a screw that is on one is left out: it is the same thing twice. */
export function withCraniotomies(warnings, more) {
  const screws = new Set(more.filter((w) => / hole \d+: is on /.test(w)).map((w) => w.split(':')[0]));
  return [...warnings.filter((w) => !(screws.has(w.split(':')[0]) && /bone under|gap under/.test(w))), ...more];
}

/** How deep to cut, below the point of the marking: through the bone, wherever it curves to, and never to the far side of the head. */
export const cutDepth = (k) => Math.min(30, THICKEST + 3 + halfSize(k) ** 2 / 40);
/** The sides of the hole, from the outer to the inner surface of the bone: flat array of triangle corners. */
export function cutWall(cast, k) {
  const { n, u, v } = markFrame(k), down = mul(n, -1), deep = cutDepth(k), at = outline(k, 0.5), out = [];
  const ends = at.map(([x, y]) => {
    const o = add(mad(k.point, n, 6), add(mul(u, x), mul(v, y))), first = cast(o, down, 6 + deep);
    if (first === null) return null;
    let t = first;
    for (let i = 0; i < 6; i++) {
      const bone = cast(mad(o, down, t + 1e-3), down, THICKEST); if (bone === null) break;
      t += bone + 1e-3;
      const gap = cast(mad(o, down, t + 1e-3), down, VOID); if (gap === null) break;
      t += gap + 1e-3;
    }
    return t - first < 0.05 ? null : [mad(o, down, first), mad(o, down, Math.min(t, 6 + deep))];
  });
  ends.forEach((a, i) => { const b = ends[(i + 1) % ends.length]; if (a && b) out.push(...a[0], ...a[1], ...b[1], ...a[0], ...b[1], ...b[0]); });
  return new Float32Array(out);
}
