// What is on a craniotomy, on whole bone and on a scan that already has a hole.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { conform, localFrame } from '../src/conform.js';
import { arrayWarnings, covered, craniotomyWarnings, cutDepth, cutWall, placeInside, recess, sheet, withCraniotomies } from '../src/craniotomy.js';
import { halves, markFrame, onMark } from '../src/marks.js';
import { NEW_ARRAY, asArray, describe, electrodes, seat, soundArray } from '../src/array.js';
import { severe, tally } from '../src/checks.js';
import { dot, len, mad, mul, sub } from '../src/vec.js';

const radii = [40, 48, 40], whole = new Skull(syntheticSkull({ radii })), up = (x, y) => 40 * Math.sqrt(1 - (x / 40) ** 2 - (y / 48) ** 2);
const spot = (x, y) => localFrame(whole.cast, [x, y, up(x, y)], [x / 1600, y / 2304, up(x, y) / 1600]);
const at = (type, x, y, angles = [], holes = 2) => { const q = spot(x, y); return { type, point: q.point, axis: q.normal, feet: angles.map((angle) => ({ angle, holes })) }; };
const mark = (x, y, size, shape = 'circle', angle = 0) => { const q = spot(x, y); return { shape, size, angle, point: q.point, normal: q.normal }; };
const say = (s, components, marks, straps = []) => craniotomyWarnings(s.cast, conform(s.cast, components, { grid: 1 }, straps), marks);

test('a chamber may have a craniotomy in its opening, but only all of it', () => {
  const c = [at('chamber', 5, 5, [90, -30, -150])];
  assert.deepEqual(say(whole, c, [mark(5, 5, 9)]), []);
  assert.deepEqual(say(whole, c, [mark(5, 5, 13, 'square', 20)]), []);
  for (const k of [mark(5, 5, 11), mark(9, 5, 7), mark(5, 5, 16, 'square')]) assert.ok(say(whole, c, [k]).includes('chamber 1: craniotomy 1 is not fully inside its opening'));
  assert.deepEqual(say(whole, [at('chamber', 5, 5)], [mark(-20, -15, 4)]), []);
});
test('headposts and pedestal bases always get a warning, wherever on them it is', () => {
  for (const [type, who] of [['post', 'headpost 1'], ['pedestal', 'pedestal base 1']]) {
    for (const k of [mark(0, 0, 3), mark(0, 9, 5), mark(0, 0, 20)]) assert.ok(say(whole, [at(type, 0, 0)], [k]).includes(`${who}: is on craniotomy 1`), type);
    assert.deepEqual(say(whole, [at(type, 0, 0)], [mark(0, 25, 5)]), []);
  }
});
test('a strap crosses it, a screw is on it: one warning each, the screw by its number', () => {
  const q = spot(0, 0), strap = [{ point: q.point, axis: q.normal, angle: 0, holes: 4, interHoleGap: 10 }];      // screws at -15, -5, 5, 15
  assert.deepEqual(say(whole, [], [mark(0, 0, 2)], strap), ['strap 1: crosses craniotomy 1']);
  assert.deepEqual(say(whole, [], [mark(0, 0, 8)], strap), [2, 3].map((n) => `strap 1 hole ${n}: is on craniotomy 1, no bone to hold the screw`));
  assert.deepEqual(say(whole, [], [mark(0, 12, 5), mark(0, 7, 5)], strap), ['strap 1: crosses craniotomy 2']);
  assert.deepEqual(say(whole, [], [mark(0, 12, 5), mark(0, 7, 3)], strap), []);
  const own = say(whole, [at('post', 0, 0, [90])], [mark(0, 0, 3)]); assert.deepEqual(own, ['headpost 1: is on craniotomy 1']);        // not its strap as well
});
test('none of them is serious, and the fit does not repeat them', () => {
  const more = ['chamber 1: craniotomy 1 is not fully inside its opening', 'headpost 1: is on craniotomy 1', 'strap 1: crosses craniotomy 1', 'strap 1 hole 2: is on craniotomy 1, no bone to hold the screw'];
  assert.ok(!more.some(severe)); assert.equal(tally(more, 'strap 1').warn, 2);
  const fit = ['strap 1 hole 2: no bone under part of the screw', 'strap 1 hole 2: 3.00 mm gap under the screw', 'strap 1 hole 1: only 1.2 mm of bone under the screw'];
  assert.deepEqual(withCraniotomies(fit, more), [fit[2], ...more]);
});

// a hole of 8 mm radius, already in the scan
const holed = new Skull(syntheticSkull({ radii, hole: { x: 0, y: 0, r: 8 }, step: 0.5 }));
test('drawn over a hole that is already in the scan it works the same', () => {
  const k = mark(0, 0, 8), flat = covered(holed.cast, k), full = covered(whole.cast, k);
  flat.forEach((p, i) => assert.ok(len(sub(p, full[i])) < 0.4, `${p} ${full[i]}`));
  covered(holed.cast, { ...k, point: mad(k.point, k.normal, 1.5) }).forEach((p, i) => assert.ok(len(sub(p, full[i])) < 0.4));        // held a little too high
  assert.equal(holed.cast([0, 0, 50], [0, 0, -1]) ?? 99, 99);
  assert.ok(onMark(k, [0, 0, 80], [0, 0, -1]) > 30 && onMark(k, [12, 0, 80], [0, 0, -1]) === null && onMark(k, [0, 0, -80], [0, 0, 1]) === null);
});
test('a chamber, a pedestal base and a headpost can stand around or over a hole in the scan', () => {
  for (const r of [5, 8, 9.5]) {
    const s = new Skull(syntheticSkull({ radii, hole: { x: 0, y: 0, r }, step: 0.5 })), k = mark(0, 0, r - 0.2);
    for (const type of ['chamber', 'pedestal', 'post']) {
      const list = [at(type, 0, 0, [90, -30, -150])], d = conform(s.cast, list, { grid: 1 }), same = conform(whole.cast, list, { grid: 1 });
      d.feet.forEach((f, i) => f.holes.forEach((h, j) => assert.ok(len(sub(h.point, same.feet[i].holes[j].point)) < 0.5, `${type} ${r}: ${f.label} hole ${j + 1}`)));
      assert.ok(len(sub(d.components[0].base, same.components[0].base)) < 1, `${type} over ${r}`);
      assert.deepEqual(d.warnings.filter((w) => /cuts|cannot|not joined/.test(w)), []);
      const said = craniotomyWarnings(s.cast, d, [k]);                  // a large hole reaches the straps as well
      if (type === 'chamber') assert.deepEqual(said, []); else assert.ok(said[0] === `${d.components[0].label}: is on craniotomy 1` && said.length === (r > d.components[0].radius ? 4 : 1), `${type} ${r}: ${said}`);
    }
    assert.ok(craniotomyWarnings(s.cast, conform(s.cast, [at('chamber', 8, 0)], { grid: 1 }), [mark(0, 0, r)]).length === 1);
  }
});
test('the hole is cut from the outer to the inner surface, and no deeper', () => {
  for (const k of [mark(0, 0, 8), mark(20, 10, 14, 'square', 30), mark(-15, 20, 3)]) {
    const w = cutWall(whole.cast, k); assert.ok(w.length > 9 * 60 && w.every(Number.isFinite));
    for (let i = 0; i < w.length; i += 18) {
      const [outer, inner] = [[...w.slice(i, i + 3)], [...w.slice(i + 3, i + 6)]], t = len(sub(outer, inner));
      assert.ok(t > 2.7 && t < 5, `${t} mm thick`);
      assert.ok(-dot(sub(inner, k.point), k.normal) < cutDepth(k));
      const hit = whole.cast(mad(outer, k.normal, 5), mul(k.normal, -1)); assert.ok(Math.abs(hit - 5) < 0.05);
    }
    assert.ok(cutDepth(k) < 31);
  }
  assert.equal(cutWall(holed.cast, mark(0, 0, 5)).length, 0);          // nothing left to cut
});

test('an array belongs in a craniotomy, all of it', () => {
  const say = (arrays, marks, s = whole) => arrayWarnings(s.cast, arrays, marks), a = (x, y, size = 4, angle = 0) => mark(x, y, size, 'square', angle);
  assert.deepEqual(say([a(0, 0)], []), ['array 1: is not in a craniotomy']);
  assert.deepEqual(say([a(0, 0), a(20, 10)], [mark(0, 0, 5)]), ['array 2: is not in a craniotomy']);
  assert.deepEqual(say([a(4, 0)], [mark(20, 20, 3), mark(0, 0, 5)]), ['array 1: is not fully inside craniotomy 2']);
  assert.deepEqual(say([a(0, 0, 20)], [mark(0, 0, 3)]), ['array 1: is not fully inside craniotomy 1']);        // larger than it
  assert.deepEqual(say([a(0, 0, 10, 30)], [mark(0, 0, 10, 'square', 30)]), []);                                 // exactly as large
  assert.deepEqual(say([a(0, 0)], [mark(-3, 0, 5), mark(3, 0, 5)]), []);                                        // two that make one opening
  assert.deepEqual(say([a(2, 0)], [mark(0, 0, 8)], holed), []);
  assert.ok(!['array 1: is not in a craniotomy', 'array 1: is not fully inside craniotomy 2'].some(severe));
});
test('new arrays go into the craniotomy until it is full, without touching each other', () => {
  for (const s of [whole, holed]) {
    const k = mark(0, 0, 8), list = [];
    for (let f; (f = placeInside(s.cast, k, { shape: 'square', size: 4, angle: 0 }, list)) && list.length < 50;) list.push({ shape: 'square', size: 4, angle: 0, ...f });
    assert.ok(list.length >= 4 && list.length < 12, `${list.length}`); assert.deepEqual(arrayWarnings(s.cast, list, [k]), []);
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => assert.ok(len(sub(a.point, b.point)) > 4)));
    assert.equal(placeInside(s.cast, mark(0, 0, 2), { shape: 'square', size: 4, angle: 0 }, []), null);
  }
});
const grid = (x, y, more = {}) => { const q = spot(x, y); return { ...NEW_ARRAY, point: q.point, normal: q.normal, ...more }; };
test('an array has its electrodes on an even grid, and its size follows from them', () => {
  assert.equal(electrodes(NEW_ARRAY).length, 96); assert.equal(describe(NEW_ARRAY), '96 electrodes, 4 × 4 × 1 mm');
  assert.equal(describe({ ...NEW_ARRAY, nx: 12, ny: 8, omitCorners: false }), '96 electrodes, 4.8 × 3.2 × 1 mm');
  assert.equal(electrodes({ ...NEW_ARRAY, omitCorners: false }).length, 100); assert.equal(electrodes({ ...NEW_ARRAY, nx: 2, ny: 2 }).length, 4);
  const e = electrodes({ ...NEW_ARRAY, nx: 12, ny: 8, omitCorners: false }), near = e.map((p) => Math.min(...e.filter((q) => q !== p).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
  assert.ok(near.every((x) => Math.abs(x - 0.4) < 1e-9) && e.every(([x, y]) => Math.abs(x) < 2.3 && Math.abs(y) < 1.5));
});
test('a 12 x 8 array is a rectangle for the warnings and for finding room', () => {
  const k = { ...mark(0, 0, 4.4, 'square'), size: 4.4 }, a = grid(0, 0, { nx: 12, ny: 8 });
  assert.deepEqual(arrayWarnings(whole.cast, [a], [k]), ['array 1: is not fully inside craniotomy 1']);
  assert.deepEqual(arrayWarnings(whole.cast, [{ ...a, nx: 8, ny: 10 }], [k]), []);
  assert.deepEqual(arrayWarnings(whole.cast, [a], [mark(0, 0, 3)]), []);                          // its corners are 2.9 mm out
  const list = [], room = mark(0, 0, 10, 'square'); for (let f; (f = placeInside(whole.cast, room, a, list)) && list.length < 20;) list.push({ ...a, ...f });
  assert.ok(list.length >= 3, `${list.length}`);
});
test('the top of the base is 0.5 mm under the bone, and there is no model on whole bone', () => {
  for (const s of [whole, holed]) {
    const a = grid(0, 0), low = seat(s.cast, a, [{ ...mark(0, 0, 8), cut: true }]), top = dot(sub(low.point, a.point), a.normal) + 1;
    assert.ok(top < -3.3 && top > -4.4, `${top}`);
    assert.equal(seat(s.cast, a, []), null); assert.equal(seat(s.cast, a, [mark(0, 0, 8)]), null); assert.equal(seat(s.cast, grid(7, 0), [{ ...mark(0, 0, 8), cut: true }]), null);
  }
  const inner = whole.cast([0, 0, 38.5], [0, 0, -1]), low = seat(whole.cast, grid(0, 0), [{ ...mark(0, 0, 8), cut: true }]);
  assert.ok(Math.abs(38.5 - inner - (low.point[2] + 1) - 0.5) < 0.15, `${38.5 - inner - low.point[2] - 1}`);
});
test('the outline of an array lies on the skull and has its width and length', () => {
  for (const s of [whole, holed]) for (const a of [grid(0, 0), grid(5, 0, { nx: 12, ny: 8, angle: 20 })]) {
    const g = sheet(s.cast, a, 0.35), { u, v } = markFrame(a), most = [0, 0]; assert.ok(g.edge > 0 && g.edge < g.index.length && Math.max(...g.index) === g.positions.length / 3 - 1);
    for (let i = 0; i < g.positions.length; i += 3) {
      const p = [...g.positions.slice(i, i + 3)], d = sub(p, a.point); most[0] = Math.max(most[0], Math.abs(dot(d, u))); most[1] = Math.max(most[1], Math.abs(dot(d, v)));
      const off = whole.cast(mad(p, a.normal, 5), mul(a.normal, -1)) - 5; assert.ok(off > (s === holed ? -0.8 : -0.1) && off < 0.5, `${off} mm above the bone`);
    }
    halves(a).forEach((h, i) => assert.ok(Math.abs(most[i] - h) < 1e-3));
  }
});
test('squares of older designs become arrays of the same size', () => {
  const a = asArray({ shape: 'square', size: 4, angle: 15, point: [0, 0, 40], normal: [0, 0, 1] });
  assert.ok(soundArray(a) && a.nx === 10 && a.angle === 15 && a.size === undefined); assert.deepEqual(asArray(a), a);
  assert.ok(!soundArray({ ...a, nx: 0 }) && !soundArray({ ...a, ny: 2.5 }) && !soundArray({ ...a, spacing: undefined }) && !soundArray({ ...a, wires: 'up' }));
});
test('an array goes under the bone only when all of it is in a craniotomy that is cut', () => {
  const a = mark(1, 0, 4, 'square'), k = { ...mark(0, 0, 8), cut: true };
  for (const s of [whole, holed]) {
    const down = recess(s.cast, a, [k]); assert.ok(down > 3.3 && down < 5, `${down}`);                // 3 mm of bone or a little more, and 0.5 mm
    assert.equal(recess(s.cast, a, [{ ...k, cut: undefined }]), 0);
    assert.equal(recess(s.cast, mark(7, 0, 4, 'square'), [k]), 0);                                        // over the edge
    assert.equal(recess(s.cast, mark(20, 10, 4, 'square'), [k]), 0);
  }
  const halves = [{ ...mark(-3, 0, 5), cut: true }, mark(3, 0, 5)];
  assert.equal(recess(whole.cast, mark(0, 0, 4, 'square'), halves), 0); halves[1].cut = true; assert.ok(recess(whole.cast, mark(0, 0, 4, 'square'), halves) > 3);
});
