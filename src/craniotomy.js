// What metal is on a craniotomy, which arrays are not in one, and the sides of the hole when it is cut through the skull. Pure, no DOM.
// Works the same whether it is only drawn, cut in the picture, or drawn around a hole that is already in the scan.
import { offAxis } from './components.js';
import { apart, edgeOf, onBrain } from './brain.js';
import { grown, halfSize, halves, insideMark, markFrame } from './marks.js';
import { add, sub, mul, mad, dot, len, reject, unit } from './vec.js';

const THICKEST = 12, VOID = 2, USUAL = 3, UNDER = 0.5;          // bone is never thicker than this, mm; narrower gaps in it are voids, not its inside. The top of an array is shown UNDER mm below it; USUAL: thickness where there is no bone to measure
/** Points of the outline, closed, at most `step` mm apart: [across u, across v]. */
export function outline(k, step = 1) {
  const r = halfSize(k);
  if (k.shape === 'circle') { const n = Math.max(48, Math.ceil(2 * Math.PI * r / step)); return Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)]); }
  const [a, b] = halves(k), side = (h) => { const n = Math.max(12, Math.ceil(2 * h / step)); return Array.from({ length: n }, (_, i) => -h + 2 * h * i / n); };
  return [...side(a).map((x) => [x, -b]), ...side(b).map((y) => [a, y]), ...side(a).map((x) => [-x, b]), ...side(b).map((y) => [-a, -y])];
}
/** Points [across u, across v] of a marking, put on the skull. Where the scan already has a hole, on the bone that would close it. */
export function onSkull(cast, k, at) {
  const { n, u, v } = markFrame(k), r = halfSize(k);
  const deepest = 3 + (r + 4) ** 2 / 40;                             // the bone cannot curve away more than this
  let m = 0, a = 0, b = 0, c = 0, e = 0;                             // depth = height + curve * distance squared, fitted to what bone there is
  const depthAt = ([x, y]) => {
    const q = x * x + y * y, d = cast(add(mad(k.point, n, 6), add(mul(u, x), mul(v, y))), mul(n, -1), 6 + Math.max(deepest, 3 + q / 40));
    if (d === null) return null;
    m++; a += q; b += q * q; c += d - 6; e += (d - 6) * q; return d - 6;
  };
  const depth = at.map(depthAt);
  for (const more of [2, 4, 8, 12]) if (more < 5 || m < 40) outline(grown(k, more), 2).forEach(depthAt);      // around it: the hole may be just as large, or larger
  const D = m * b - a * a, curve = D > 1e-6 ? (m * e - a * c) / D : 0, height = m ? (c - curve * a) / m : 0;
  return at.map(([x, y], i) => add(mad(k.point, n, -(depth[i] ?? height + curve * (x * x + y * y))), add(mul(u, x), mul(v, y))));
}
/** Points on the skull all over a marking, its edge included. */
export function covered(cast, k) {
  const r = halfSize(k), rows = 30, at = outline(k, 1);
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= rows; j++) {
    const x = -r + 2 * r * i / rows, y = -r + 2 * r * j / rows;
    if (k.shape === 'square' || Math.hypot(x, y) < r) at.push([x, y]);
  }
  return onSkull(cast, k, at);
}

const over = (line, points, w) => {
  const every = Math.max(1, Math.floor(line.length / Math.max(1, len(sub(line[0], line.at(-1))))));        // about 1 mm
  const at = line.filter((_, i) => i % every === 0 || i === line.length - 1);
  return points.some((p) => at.some((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < w * w));
};
/**
 * Warnings about everything that is on a craniotomy. Only a chamber may be, with all of the craniotomy in its opening.
 * They never stop anything: straps and screws over it are right when they hold the bone that was taken out.
 * @param design  { components, feet, straps, params } as fitted; feet and straps with a `profile` or, shorter, a `line`. holes: `out` if they have no screw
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
    const wide = grown(k, P.holeDiameter / 2), w = P.footWidth / 2;
    for (const f of [...feet, ...straps]) {
      const screws = f.holes.map((h, j) => (!h.out && insideMark(wide, h.point) ? j + 1 : 0)).filter(Boolean);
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

const slack = (list) => list.map((k) => grown(k, 0.05));
/** Is a marking, given by points of its edge, inside these craniotomies with all of it? */
const within = (edge, list) => edge.every((p) => list.some((k) => insideMark(k, p)));
/** Is all of an array on the brain under these craniotomies, looking straight down each? */
const under = (s, list) => edgeOf(s).every((p) => list.some((k) => insideMark(k, add(k.point, reject(sub(p, k.point), unit(k.normal))))));
/** Warnings about arrays that are not in a craniotomy, or not with all of their edge, and, with a brain, about how they lie on it. brain: its cast, or null. */
export function arrayWarnings(cast, arrays, craniotomies, brain = null) {
  const wide = slack(craniotomies), seats = arrays.map(() => null);
  const out = arrays.flatMap((a, i) => {
    const edge = onSkull(cast, a, outline(a, 0.5)), touched = wide.map((k, j) => (edge.some((p) => insideMark(k, p)) || insideMark(a, k.point) ? j + 1 : 0)).filter(Boolean);
    if (!touched.length) return [`array ${i + 1}: is not in a craniotomy`];
    if (!within(edge, wide)) return [`array ${i + 1}: is not fully inside craniotomy ${touched.join(' or ')}`];
    if (!brain) return [];
    seats[i] = onBrain(brain, a); if (!seats[i]) return [`array ${i + 1}: has no brain under it`];
    return under(seats[i], wide) ? [] : [`array ${i + 1}: lies partly under the bone beside craniotomy ${touched.join(' or ')}`];
  });
  seats.forEach((s, i) => seats.forEach((t, j) => { if (i !== j && s && t && !apart(s, t, 0)) out.push(`array ${i + 1}: is in the space of array ${j + 1} on the brain`); }));
  return out;
}
const laid = (a) => ({ point: a.point, ...markFrame(a), half: halves(a) });
/** The free place for an array nearest the middle of a craniotomy: { point, normal }, or null if there is no room. brain: its cast, if there is one: then it is also free there. */
export function placeInside(cast, k, a, others, brain = null) {
  const { u, v } = markFrame(k), r = halfSize(k), n = 12, at = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) at.push([r * i / n, r * j / n]);
  at.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
  const there = brain ? others.map((b) => onBrain(brain, b)).filter(Boolean) : [];
  for (const point of onSkull(cast, k, at)) {
    const put = { ...a, point, normal: k.normal };
    if (!others.every((b) => apart(laid(put), laid(b))) || arrayWarnings(cast, [put], [k], brain).length) continue;
    const s = there.length ? onBrain(brain, put) : null;
    if (!s || there.every((b) => apart(s, b))) return { point, normal: k.normal };
  }
  return null;
}
/** Where a line enters the bone and where it leaves it on the inside, as distances; null if it meets none. */
function through(cast, o, down, far) {
  const first = cast(o, down, far); if (first === null) return null;
  let t = first;
  for (let i = 0; i < 6; i++) {
    const bone = cast(mad(o, down, t + 1e-3), down, THICKEST); if (bone === null) break;
    t += bone + 1e-3;
    const gap = cast(mad(o, down, t + 1e-3), down, VOID); if (gap === null) break;
    t += gap + 1e-3;
  }
  return [first, t];
}
/** How far below the outside of the skull to show the top of an array: just under the bone when all of it is in craniotomies that are cut, else 0. */
export function recess(cast, a, craniotomies) {
  const open = craniotomies.filter((k) => k.cut), edge = open.length ? onSkull(cast, a, outline(a, 0.5)) : [];
  if (!open.length || !within(edge, slack(open))) return 0;
  const thick = (k, points) => points.map((p) => through(cast, mad(p, k.normal, 3), mul(k.normal, -1), 6)).filter((x) => x && x[1] - x[0] > 0.3).map(([p, q]) => q - p).sort((x, y) => x - y);
  let found = thick(a, [a.point, ...edge]);
  if (found.length < edge.length / 2) found = open.filter((k) => insideMark(k, a.point)).flatMap((k) => thick(k, onSkull(cast, k, outline(grown(k, 2), 1)))).sort((x, y) => x - y);      // the scan has a hole here: measure around it
  return (found[found.length >> 1] ?? USUAL) + UNDER;
}
/** Height of the top of an array over its point when it is under the bone, else null. */
export function arrayTop(cast, a, craniotomies) {
  const { n } = markFrame(a), down = recess(cast, a, craniotomies); if (!down) return null;
  const high = onSkull(cast, a, [[0, 0], ...outline(a, 0.5)]).map((p) => dot(sub(p, a.point), n));
  return high.reduce((x, y) => x + y, 0) / high.length - down;
}
/** The outline of an array as a thin sheet on the skull. The first `edge` corners in the index are its border, w mm wide. */
export function sheet(cast, a, w) {
  const { n } = markFrame(a), lines = halves(a).map((r) => {
    const b = Math.min(w, r / 2), m = Math.max(4, Math.min(40, Math.ceil(2 * r / 0.25)));
    return [-r, ...Array.from({ length: m + 1 }, (_, i) => -r + b + 2 * (r - b) * i / m), r];
  });
  const [s, t] = lines.map((l) => l.length), border = [], inside = [], points = onSkull(cast, a, lines[0].flatMap((x) => lines[1].map((y) => [x, y])));
  for (let i = 0; i < s - 1; i++) for (let j = 0; j < t - 1; j++) {
    const q = i * t + j; (i && j && i < s - 2 && j < t - 2 ? inside : border).push(q, q + t, q + t + 1, q, q + t + 1, q + 1);
  }
  return { positions: new Float32Array(points.flatMap((p) => mad(p, n, 0.1))), index: [...border, ...inside], edge: border.length };
}

/** How deep to cut, below the point of the marking: through the bone, wherever it curves to, and never to the far side of the head. */
export const cutDepth = (k) => Math.min(30, THICKEST + 3 + halfSize(k) ** 2 / 40);
/** The sides of the hole, from the outer to the inner surface of the bone: flat array of triangle corners. */
export function cutWall(cast, k) {
  const { n, u, v } = markFrame(k), down = mul(n, -1), deep = cutDepth(k), at = outline(k, 0.5), out = [];
  const ends = at.map(([x, y]) => {
    const o = add(mad(k.point, n, 6), add(mul(u, x), mul(v, y))), hit = through(cast, o, down, 6 + deep);
    if (!hit) return null;
    const [first, t] = hit;
    return t - first < 0.05 ? null : [mad(o, down, first), mad(o, down, Math.min(t, 6 + deep))];
  });
  ends.forEach((a, i) => { const b = ends[(i + 1) % ends.length]; if (a && b) out.push(...a[0], ...a[1], ...b[1], ...a[0], ...b[1], ...b[0]); });
  return new Float32Array(out);
}
