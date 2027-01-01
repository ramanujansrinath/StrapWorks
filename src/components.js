// Parts that are built into the headpost: recording chambers and the pedestal base.
// Dimensions measured from reference/chamber.stl and reference/ped base without feet.stl.
// z = 0 is the bottom; the wall is extended down to the skull when built.
import { add, mul, sub, mad, dot, cross, len, unit, reject } from './vec.js';

export const SPECS = {
  chamber: {
    name: 'chamber', radius: 12, bore: 10, height: 15,
    // outer wall [radius, z], with the 45 degree groove near the top
    wall: [[12, 10.25], [11.5, 10.75], [11.5, 11.25], [12, 11.75], [12, 15]],
    screws: null,
  },
  pedestal: {
    name: 'pedestal base', radius: 10, bore: 0, height: 4.775, wall: [[10, 4.775]],
    // eight holes leaning outward; `radius` is the axis position at z = 0
    screws: { count: 8, first: 22.5, radius: 6.607, tilt: 15, diameter: 1.6 },
  },
};

/** The other headpost, a low one with a dovetail, see backend/dovetail.py: a component of type 'post' with head: 'dovetail'. Its round base has a fixed
 * diameter, which its cap has to fit, and a height of its own. tall: the dovetail on it; edge: its chamfer, which belongs to the fixed shape. */
export const DOVETAIL = { radius: 6.35, height: 11, limits: [4, 40], tall: 14, edge: 0.4, capDown: 5 };
export const isDovetail = (c) => c.type === 'post' && c.head === 'dovetail';
/** [lowest, highest] for a component with a height of its own, otherwise undefined. */
export const limitsOf = (c) => (isDovetail(c) ? DOVETAIL.limits : HEIGHTS[c.type]);
/** Radius of the outside of a component. */
export const radiusOf = (c, P) => (isDovetail(c) ? DOVETAIL.radius : c.type === 'post' ? P.hubDiameter / 2 : SPECS[c.type].radius);
/** What is shown on a dovetail headpost, never exported: its cap, or the rod that holds it with its fork. Both with their screws. */
export const MOUNTS = { cap: 'Cap', holder: 'Holder and fork' };
/** How low its base may be for the cap to clear the straps, mm: it reaches down over the base, and has a flange. */
export const CAP_NEEDS = DOVETAIL.capDown + 3;

/** Lowest and highest that each may be made, mm. Lower: the groove of a chamber would meet the straps; higher: the screw holes of a pedestal base would run into each other. */
export const HEIGHTS = { chamber: [8, 40], pedestal: [3, 12] };
/** The most that can be entered for either tilt, degrees. */
export const MOST_TILT = 45;
/** A part at another height than usual. What is mounted on it still fits: the groove and the screw holes stay where they are from the top. */
export function sized(type, height = SPECS[type].height) {
  const s = SPECS[type], more = height - s.height;
  if (!more) return s;
  return { ...s, height, wall: s.wall.map(([r, z]) => [r, z + more]), screws: s.screws && { ...s.screws, radius: s.screws.radius - more * Math.tan(s.screws.tilt * Math.PI / 180) } };
}

/** Axis of a part from the skull normal and two tilt angles in degrees. */
export function tilted(normal, [a, b] = [0, 0]) {
  const n = unit(normal), u = unit(reject(Math.abs(n[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], n)), v = cross(n, u);
  const t = (x) => Math.tan(Math.max(-60, Math.min(60, x)) * Math.PI / 180);
  return unit(add(n, add(mul(u, t(a)), mul(v, t(b)))));
}

/** The two tilt angles that turn a skull normal into an axis: the inverse of tilted(), up to 60 degrees or so. */
export function tiltOf(axis, normal) {
  const n = unit(normal), u = unit(reject(Math.abs(n[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], n)), v = cross(n, u), c = Math.max(0.2, dot(axis, n));
  return [dot(axis, u), dot(axis, v)].map((x) => Math.atan(x / c) * 180 / Math.PI);
}

/** Distance of p from the axis of a part, or Infinity on the far side of the head. */
export function offAxis(c, p) {
  const d = sub(p, c.base ?? c.point), z = dot(d, c.axis);
  return z < -(c.radius + 8) ? Infinity : len(reject(d, c.axis));
}
/** Is p in the opening of any chamber? Everything there is cut away. */
export const inBore = (parts, p, slack = 0) => parts.some((c) => c.bore > 0 && offAxis(c, p) < c.bore - slack);

/** Screw axes of a pedestal base: points at z = 0 and unit directions. */
export function screwAxes(c) {
  if (!c.screws) return [];
  const { count, first, radius, tilt } = c.screws, v = cross(c.axis, c.xref), k = tilt * Math.PI / 180;
  return Array.from({ length: count }, (_, i) => {
    const a = (first + i * 360 / count) * Math.PI / 180, r = add(mul(c.xref, Math.cos(a)), mul(v, Math.sin(a)));
    return { point: mad(c.base, r, radius), dir: add(mul(c.axis, Math.cos(k)), mul(r, Math.sin(k))) };
  });
}

/**
 * Move screw holes out of blocked stretches of a foot with the least total movement.
 * @param want     wanted arc lengths, increasing
 * @param blocked  [[from, to], ...]
 * @param pitch    smallest allowed spacing between screws
 * @param min      smallest allowed arc length
 * Screws that cannot be fitted at all are dropped from the outer end.
 */
export function placeHoles(want, blocked, pitch, min) {
  for (let n = want.length; n > 0; n--) { const got = arrange(want.slice(0, n), blocked, pitch, min); if (got) return got; }
  return [];
}
/** The same for a strap with two free ends: any screw may be dropped. Returns { arcs, kept }, kept being the numbers of those that stay. */
export function placeAnyHoles(want, blocked, pitch, min) {
  const n = want.length, sets = Array.from({ length: 2 ** n - 1 }, (_, m) => want.map((_, i) => i).filter((i) => (m + 1) >> i & 1));
  for (let size = n; size > 0; size--) {
    let best = null, least = Infinity;
    for (const kept of sets) if (kept.length === size) {
      const arcs = arrange(kept.map((i) => want[i]), blocked, pitch, min), cost = arcs?.reduce((a, x, i) => a + Math.abs(x - want[kept[i]]), 0);
      if (arcs && cost < least - 1e-9) { least = cost; best = { arcs, kept }; }
    }
    if (best) return best;
  }
  return { arcs: [], kept: [] };
}
/** All of these screws, moved as little as possible, or null if they do not fit. */
function arrange(want, blocked, pitch, min) {
  const free = (x) => x >= min - 1e-9 && !blocked.some(([a, b]) => x > a + 1e-9 && x < b - 1e-9);
  if (want.every(free)) return want.slice();
  const n = want.length, spots = new Set([...want, min]);
  for (const [a, b] of [...blocked, [min, min]]) for (let k = 0; k <= n; k++) { spots.add(a - k * pitch); spots.add(b + k * pitch); }
  for (const w of want) for (let k = 1; k < n; k++) { spots.add(w + k * pitch); spots.add(w - k * pitch); }
  const at = [...spots].filter((x) => Number.isFinite(x) && free(x)).sort((x, y) => x - y);
  // Two screws that were wanted closer than the pitch may stay as close as they were wanted.
  const need = (i) => Math.min(pitch, want[i] - want[i - 1]);
  let cost = at.map((x) => Math.abs(x - want[0]) - 1e-6 * x), from = [];
  for (let i = 1; i < n; i++) {
    const next = [], back = []; let best = Infinity, arg = -1, j = 0;
    for (let k = 0; k < at.length; k++) {
      while (j < k && at[j] <= at[k] - need(i) + 1e-9) { if (cost[j] < best) { best = cost[j]; arg = j; } j++; }
      next.push(best + Math.abs(at[k] - want[i]) - 1e-6 * at[k]); back.push(arg);
    }
    cost = next; from.push(back);
  }
  const least = Math.min(...cost);
  if (!Number.isFinite(least)) return null;
  let k = cost.indexOf(least);
  const out = [at[k]];
  for (let i = n - 2; i >= 0; i--) { k = from[i][k]; out.unshift(at[k]); }
  return out;
}
