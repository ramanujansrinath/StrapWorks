// Electrode arrays (Utah arrays): a flat base and electrodes straight down from it, all in mm. Pure, no DOM.
//   { shape: 'grid', point, normal, angle, nx, ny (electrodes along u and v), spacing, length, omitCorners, wires (the side they leave from) }
// A marking like the craniotomies, see marks.js. Half a spacing of base is left around the outer electrodes, so 10 x 10 at 0.4 is 4 x 4 mm.
import { arrayTop } from './craniotomy.js';
import { onBrain } from './brain.js';
import { halves, markFrame } from './marks.js';
import { mad } from './vec.js';

export const BASE = 1, SIDES = ['+x', '-x', '+y', '-y'], LIMITS = { n: [2, 32], spacing: [0.05, 2], length: [0.1, 10] };
export const NEW_ARRAY = { shape: 'grid', angle: 0, nx: 10, ny: 10, spacing: 0.4, length: 1.5, omitCorners: true, wires: '+y' };
export const within = (x, [least, most]) => Math.max(least, Math.min(most, x));

/** Where the electrodes are on the base: [across u, across v]. */
export function electrodes({ nx, ny, spacing, omitCorners }) {
  const out = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    if (omitCorners && nx > 2 && ny > 2 && (i === 0 || i === nx - 1) && (j === 0 || j === ny - 1)) continue;
    out.push([(i - (nx - 1) / 2) * spacing, (j - (ny - 1) / 2) * spacing]);
  }
  return out;
}
/** In words, e.g. "96 electrodes, 4 × 4 × 1 mm". */
export function describe(a) {
  const mm = (x) => String(Math.round(x * 100) / 100), [x, y] = halves(a), n = electrodes(a).length;
  return `${n} electrodes, ${mm(2 * x)} × ${mm(2 * y)} × ${mm(BASE)} mm`;
}
/** Where the model goes: the middle of the underside of its base, and its axes. On the brain if there is one under it, otherwise just under the bone.
 * Null unless it is in a craniotomy that is cut: then it is only outlined on the skull. brain: its cast, or null. */
export function seat(cast, a, craniotomies, brain = null) {
  const { n, u, v } = markFrame(a), top = arrayTop(cast, a, craniotomies);
  if (top === null) return null;
  return (brain && onBrain(brain, a)) ?? { point: mad(a.point, n, top - BASE), n, u, v };
}
/** Arrays used to be plain squares: they become grids of the same size. */
export const asArray = ({ size, shape, ...k }) => (shape === 'grid' ? { ...k, shape } : { ...NEW_ARRAY, ...k, nx: within(Math.round(size / 0.4), LIMITS.n), ny: within(Math.round(size / 0.4), LIMITS.n) });
export const soundArray = (a) => [a.nx, a.ny].every((x) => Number.isInteger(x) && x >= LIMITS.n[0] && x <= LIMITS.n[1]) && ['spacing', 'length'].every((k) => a[k] >= LIMITS[k][0] && a[k] <= LIMITS[k][1]) && SIDES.includes(a.wires);
