// Dragging free straps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { DEFAULTS, conform, localFrame } from '../src/conform.js';
import { fitInputs } from '../src/design.js';
import { angleOf, clearAngle, heading, MAX_HOLES, moved, restingEnds, stretch } from '../src/handle.js';
import { dot, len, sub, unit } from '../src/vec.js';

const s = new Skull(syntheticSkull({ radii: [40, 48, 40], bump: 0.2 })), P = DEFAULTS;
const spot = (x, y) => { const z = Math.sqrt(1 - (x / 40) ** 2 - (y / 48) ** 2); return localFrame(s.cast, [x, y, 40 * z], [x / 1600, y / 2304, z / 40]); };
const strap = (x, y, angle, holes, more = {}) => ({ ...spot(x, y), angle, holes, ...more });
const fit = (q) => { const i = fitInputs({ components: [], params: {}, straps: [q] }); return conform(s.cast, i.components, { grid: 1 }, i.straps).straps[0]; };
const ends = (q) => restingEnds(fit(q), q, P);

test('angle and heading undo each other, on every side of the head', () => {
  for (const n of [[0, 0, 1], [1, 0, 0.1], [-1, 0.2, 0], [0.3, -0.8, 0.4]]) for (const a of [-170, -30, 0, 45, 120])
    assert.ok(Math.abs(angleOf(n, heading({ normal: n, angle: a })) - a) < 1e-6);
});

test('a moved strap keeps pointing the same way, also where angles start to be counted from elsewhere', () => {
  let q = { point: [0, 0, 40], normal: [0, 0, 1], angle: 80, holes: 5 };
  for (let t = 0; t <= 1.5; t += 0.05) { const old = heading(q); q = { ...q, ...moved(q, [0, 0, 0], [Math.sin(t), 0, Math.cos(t)]) }; assert.ok(dot(old, heading(q)) > 0.99, `${t}`); }
});

test('pulling an end: the other stays, the strap points there, and holes follow the length', () => {
  for (const toEnd of [true, false]) {
    let q = strap(4, -6, 20, 4); const [a, b] = ends(q), fixed = toEnd ? a : b;
    for (const [x, y] of [[20, 10], [-20, 4], [6, 24], [25, -20]]) {
      const to = spot(x, y).point, r = stretch(s.cast, q, fixed, to, P, { toEnd, least: 2 });
      assert.ok(r, `${x} ${y}`); q = { ...q, ...r };
      const e = ends(q), [still, pulled] = toEnd ? e : [e[1], e[0]];
      assert.ok(len(sub(still, fixed)) < 1, `the other end moved ${len(sub(still, fixed))} mm`);
      assert.ok(len(sub(pulled, to)) < 0.6 * P.strapGap + 1.5, `${len(sub(pulled, to))} mm from the pointer`);
      assert.ok(dot(unit(sub(pulled, fixed)), unit(sub(to, fixed))) > 0.99);
    }
  }
});

test('pulling: spacing is kept, and there is a smallest and a largest number of holes', () => {
  const q = strap(0, -30, 90, 3, { interHoleGap: 6 }), [a] = ends(q);
  assert.equal(stretch(s.cast, q, a, spot(0, 38).point, P).holes > 8, true);
  assert.equal(stretch(s.cast, { ...q, interHoleGap: 3 }, a, spot(0, 38).point, P).holes, MAX_HOLES);
  const close = [a[0] + 1.5, a[1], a[2]];
  assert.equal(stretch(s.cast, q, a, close, P, { least: 2 }).holes, 2);
  assert.equal(stretch(s.cast, q, a, close, P).holes, 1);
  assert.equal(stretch(s.cast, q, a, a, P), null);
});

test('a new strap is turned away from what is there', () => {
  const q = strap(0, 0, 0, 5), wall = (p) => Math.abs(p[1] - 8);        // something along y = 8
  assert.ok(Math.abs(dot(heading({ ...q, angle: clearAngle(q, P, wall, 90) }), [0, 1, 0])) < 0.3);
  assert.equal(clearAngle(q, P, () => 50, 35), 35);
});
