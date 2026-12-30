// Which way the top of the head points in the skull file. Only views and first placement use it: nothing in the file, the design or the exports is turned.
import { add, mul, mad, dot, cross } from './vec.js';

/** Up -> front of the head: the one it has when the head is only rolled about its left-right axis. Up along x: a guess. */
const FRONT = { '+z': [0, -1, 0], '-z': [0, 1, 0], '+y': [0, 0, 1], '-y': [0, 0, -1], '+x': [0, -1, 0], '-x': [0, -1, 0] };
export const UPS = Object.keys(FRONT);
const axis = (up) => ['x', 'y', 'z'].map((a) => (up[1] === a ? (up[0] === '-' ? -1 : 1) : 0));
/** The head's own axes in file coordinates: [to one side, to the back, up]. For '+z' they are x, y and z. */
export function axesOf(up) { const u = axis(up), back = mul(FRONT[up], -1); return [cross(back, u), back, u]; }
/** A direction or point given in the head's axes -> file coordinates, and back. */
export const fromHead = (up, v) => axesOf(up).reduce((s, a, i) => mad(s, a, v[i]), [0, 0, 0]);
export const toHead = (up, p) => axesOf(up).map((a) => dot(a, p));
/** Middle of the skull's box, seen from the top, and its height there: [x, y, z], in the head's axes. */
export function topOf({ min, max }, up) {
  const mid = toHead(up, mul(add(min, max), 0.5)), a = toHead(up, min), b = toHead(up, max);
  return [mid[0], mid[1], Math.max(a[2], b[2])];
}
