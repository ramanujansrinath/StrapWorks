// Arrays on the brain: flat on its surface, over sulci, and what is said about them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { localFrame } from '../src/conform.js';
import { NEW_ARRAY, seat } from '../src/array.js';
import { apart, depthOf, edgeOf, onBrain } from '../src/brain.js';
import { arrayWarnings, placeInside } from '../src/craniotomy.js';
import { severe } from '../src/checks.js';
import { dot, sub, unit } from '../src/vec.js';

const skull = new Skull(syntheticSkull({ radii: [40, 48, 40] }));
const on = (x, y) => { const z = 40 * Math.sqrt(1 - (x / 40) ** 2 - (y / 48) ** 2), q = localFrame(skull.cast, [x, y, z], unit([x / 1600, y / 2304, z / 1600])); return { point: q.point, normal: q.normal }; };
const grid = (x, y, more = {}) => ({ ...NEW_ARRAY, ...on(x, y), ...more }), hole = (x, y, size) => ({ shape: 'circle', size, angle: 0, ...on(x, y), cut: true });
/** A brain that is the surface z = f(x, y) between -25 and `to`. */
function brain(f, to = 25, step = 0.25) {
  const out = [], p = (x, y) => [x, y, f(x, y)];
  for (let x = -25; x < to; x += step) for (let y = -25; y < 25; y += step) out.push(...p(x, y), ...p(x + step, y), ...p(x + step, y + step), ...p(x, y), ...p(x + step, y + step), ...p(x, y + step));
  return new Skull(new Float32Array(out));
}
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) < e, `${what}: ${a}, not ${b}`);

test('it lies flat on a sloping brain, straight in from its place on the skull', () => {
  const b = brain((x, y) => 34 + 0.3 * x - 0.1 * y), a = grid(0, 0, { angle: 30 }), s = onBrain(b.cast, a), n = unit([-0.3, 0.1, 1]);
  near(dot(s.n, n), 1, 1e-4, 'its direction'); near(dot(sub(s.point, [0, 0, 34]), n), 0, 0.02, 'above the brain'); near(depthOf(a, s), 6, 0.05, 'depth');
  assert.ok(Math.hypot(s.point[0], s.point[1]) < 0.05); near(dot(s.u, s.n), 0, 1e-9, 'square'); near(Math.atan2(s.u[1], s.u[0]) * 180 / Math.PI, 30, 3, 'turn');
  assert.ok(edgeOf(s).every((p) => Math.abs(dot(sub(p, [0, 0, 34]), n)) < 0.03));
});
test('a sulcus under it, in the middle or to the side, neither tilts nor sinks it', () => {
  for (const at of [0, 0.6, 1.3, 1.7]) for (const wide of [0.4, 0.7]) {
    const s = onBrain(brain((x) => 34 - 3 * Math.exp(-(((x - at) / wide) ** 4))).cast, grid(0, 0));
    assert.ok(s.n[2] > Math.cos(2 * Math.PI / 180), `${at} ${wide}: turned ${Math.acos(s.n[2]) * 57.3}`); near(s.point[2], 34, 0.1, `${at} ${wide}: height`);
  }
});
test('on a round brain it touches the highest place', () => {
  const s = onBrain(brain((x, y) => Math.sqrt(Math.max(1, 36 ** 2 - x * x - y * y))).cast, grid(0, 0)); near(s.point[2], 36, 0.03, 'height'); near(s.n[2], 1, 1e-4, 'direction');
});
test('the model goes onto the brain, or under the bone where there is none', () => {
  const a = grid(0, 0), k = hole(0, 0, 8), bare = seat(skull.cast, a, [k]);
  near(seat(skull.cast, a, [k], brain(() => 33).cast).point[2], 33, 0.05, 'height');
  assert.deepEqual(seat(skull.cast, a, [k], brain(() => 33, -10).cast), bare);
  assert.equal(seat(skull.cast, a, [], brain(() => 33).cast), null);                   // not in a craniotomy: outlined on the skull
});
test('warnings about arrays on the brain, none of them serious', () => {
  const b = brain(() => 33).cast, say = (arrays, k, cast = b) => arrayWarnings(skull.cast, arrays, [k], cast), out = [];
  assert.deepEqual(say([grid(0, 0)], hole(0, 0, 5)), []);
  out.push(...say([grid(0, 0)], hole(0, 0, 5), brain(() => 33, -10).cast)); assert.deepEqual(out, ['array 1: has no brain under it']);
  // Side by side on the skull, with 0.1 mm between them, they come too close further in.
  const pair = [grid(-2.06, 0), grid(2.06, 0)]; assert.deepEqual(say(pair, hole(0, 0, 8), null), []);
  const both = say(pair, hole(0, 0, 8)); assert.deepEqual(both, ['array 1: is in the space of array 2 on the brain', 'array 2: is in the space of array 1 on the brain']);
  const askew = { ...grid(0, 0), normal: unit([0.45, 0, 1]) }, beside = say([askew], { ...hole(0, 0, 3.4) }); assert.deepEqual(beside, ['array 1: lies partly under the bone beside craniotomy 1']);
  assert.ok(![...out, ...both, ...beside].some(severe));
});
test('new arrays are also clear of each other on the brain', () => {
  const b = brain((x, y) => Math.sqrt(Math.max(1, 34 ** 2 - x * x - y * y))).cast, k = hole(0, 0, 9), list = [];
  for (let f; list.length < 20 && (f = placeInside(skull.cast, k, NEW_ARRAY, list, b));) list.push({ ...NEW_ARRAY, ...f });
  assert.ok(list.length >= 4, `${list.length}`); assert.deepEqual(arrayWarnings(skull.cast, list, [k], b), []);
  const s = list.map((a) => onBrain(b, a)); s.forEach((p, i) => s.slice(i + 1).forEach((q) => assert.ok(apart(p, q, 0))));
});
