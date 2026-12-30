// What dragging does to a free strap: { point, normal, angle, holes, interHoleGap? }, see design.js, and to what slides on an axis. Pure, no DOM.
import { angleZero, localFrame, strapArcs } from './conform.js';
import { add, sub, mul, mad, dot, cross, len, unit, reject } from './vec.js';

export const MAX_HOLES = 12;
/** How far along an axis (unit) from `base` a line of sight passes closest to it. Null when looking almost along the axis. */
export function alongAxis(base, axis, eye, dir) {
  const d = unit(dir), k = dot(d, axis), w = sub(eye, base);
  return 1 - k * k < 0.1 ? null : (dot(w, axis) - k * dot(w, d)) / (1 - k * k);
}
/** Direction a strap points in from its middle. */
export function heading({ normal, angle }) {
  const n = unit(normal), x = angleZero(n), t = angle * Math.PI / 180;
  return add(mul(x, Math.cos(t)), mul(cross(n, x), Math.sin(t)));
}
/** The angle that makes a strap on this normal point along dir. */
export function angleOf(normal, dir) {
  const n = unit(normal), x = angleZero(n);
  return Math.atan2(dot(dir, cross(n, x)), dot(dir, x)) * 180 / Math.PI;
}
/** The strap moved to another place, still pointing the same way. */
export const moved = (strap, point, normal) => ({ point, normal, angle: angleOf(normal, reject(heading(strap), unit(normal))) });

/** Where the ends of a fitted strap (design.straps) would be without anything in its way: [start, end]. */
export function restingEnds(f, strap, P, ds = 0.2) {
  const want = strapArcs(strap, P), path = f.profile, last = path.length - 1;
  let mid = 0, low = Infinity; path.forEach((p, i) => { const d = len(sub(p, f.point)); if (d < low) { low = d; mid = i; } });
  return [want[0], want.at(-1)].map((a) => path[Math.max(0, Math.min(last, mid + Math.round(a / ds)))]);
}

/**
 * One end stays at `fixed`, the other is pulled to `to`, both on the skull. The strap turns to point there and gets as many
 * holes as fit in between, `least` or more; its spacing stays. toEnd: is `to` the end the strap points to?
 * Returns the new { point, normal, angle, holes }, or null if there is no bone to put it on.
 */
export function stretch(cast, strap, fixed, to, P, { toEnd = true, least = 1 } = {}) {
  let up = unit(strap.normal), r = null;
  for (let pass = 0; pass < 3; pass++) {        // the strap stands on the bone at its middle, which is only known once it is placed
    const next = place(cast, strap, fixed, to, P, toEnd, least, up); if (!next) return r;
    r = next; up = r.normal;
  }
  return r;
}
function place(cast, strap, fixed, to, P, toEnd, least, up) {
  const gap = strap.interHoleGap ?? P.strapGap, chord = sub(to, fixed), n = 24;
  if (len(chord) < 1) return null;
  // Out of the head halfway between the ends, across the line that joins them.
  let out = reject(up, unit(chord)); if (len(out) < 0.2) return null; out = unit(out);
  const path = [];
  for (let i = 0; i <= n; i++) {
    const o = mad(mad(fixed, chord, i / n), out, 40), d = cast(o, mul(out, -1), 60);
    if (d !== null) path.push(mad(o, out, -d));
  }
  if (path.length < n / 2) return null;
  let long = 0; const arcs = path.map((p, i) => (long += i ? len(sub(p, path[i - 1])) : 0));
  // A little further than halfway to the next hole, so that the number does not flicker.
  const now = strap.holes - 1, holes = Math.abs(long / gap - now) > 0.6 ? Math.round(long / gap) + 1 : strap.holes;
  const count = Math.max(least, Math.min(MAX_HOLES, holes)), half = (count - 1) * gap / 2;
  let at = fixed;
  if (count > 1) {
    const i = Math.min(path.length - 1, Math.max(1, arcs.findIndex((a) => a >= half) < 0 ? path.length - 1 : arcs.findIndex((a) => a >= half)));
    const d = sub(path[i], path[i - 1]), l = len(d);
    at = l > 1e-9 ? mad(path[i - 1], d, (half - arcs[i - 1]) / l) : path[i];
  }
  let f; try { f = localFrame(cast, at, out, 6); } catch { return null; }
  if (dot(f.normal, out) < 0.3) return null;
  return { point: f.point, normal: f.normal, angle: angleOf(f.normal, reject(mul(chord, toEnd ? 1 : -1), f.normal)), holes: count };
}

/** The angle, out of twelve, that keeps a new strap furthest from `others`: a function giving the distance of a point to them. */
export function clearAngle(strap, P, others, prefer = 0) {
  const want = strapArcs(strap, P);
  let best = prefer, most = -Infinity;
  for (let k = 0; k < 12; k++) {
    const angle = prefer + 15 * (k % 2 ? (k + 1) / 2 : -k / 2), d = heading({ ...strap, angle });
    const room = Math.min(12, ...want.map((a) => others(mad(strap.point, d, a))));        // further than 12 mm is as good as any
    if (room > most + 0.5) { most = room; best = angle; }
  }
  return best;
}
