// Any mix of components: no post, several posts, no feet at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { DEFAULTS, conform, localFrame } from '../src/conform.js';
import { offAxis } from '../src/components.js';
import { sub, len } from '../src/vec.js';

const s = new Skull(syntheticSkull({ radii: [40, 48, 40], bump: 0.2 }));
const at = (type, x, y, feet = []) => {
  const q = localFrame(s.cast, [x, y, 40 * Math.sqrt(Math.max(0.05, 1 - (x / 40) ** 2 - (y / 48) ** 2))], [x / 1600, y / 2304, Math.sqrt(Math.max(0.05, 1 - (x / 40) ** 2 - (y / 48) ** 2)) / 40]);
  return { type, point: q.point, axis: q.normal, feet };
};
const legs = (...angles) => angles.map((angle) => ({ angle, holes: 2 }));
const go = (list, o = {}) => conform(s.cast, list, { grid: 1, ...o });

/** What must hold for every design. */
function sound(d, what) {
  const all = d.feet.flatMap((f, i) => f.holes.map((h) => ({ i, part: f.part, p: h.point })));
  for (const f of d.feet) for (const h of f.holes) {
    assert.ok(h.point.every(Number.isFinite) && h.normal.every(Number.isFinite), what);
    const hit = s.cast(h.point.map((x, k) => x + 5 * h.normal[k]), h.normal.map((x) => -x));
    assert.ok(hit !== null && hit - 5 > -0.02 && hit - 5 < 0.6, `${what}: ${f.label} stands ${hit === null ? '?' : (hit - 5).toFixed(3)} mm off the bone`);
  }
  for (const a of all) for (const b of all) if (a.i < b.i && a.part !== b.part) assert.ok(len(sub(a.p, b.p)) > DEFAULTS.csinkDiameter + 1.45, `${what}: screws ${len(sub(a.p, b.p))} mm apart`);
  for (const h of all) d.components.forEach((c, j) => { if (c.type !== 'post' && j !== h.part) assert.ok(offAxis(c, h.p) > c.radius + 3.2, `${what}: screw under ${c.label}`); });
}

test('no post: a chamber and a pedestal base with feet', () => {
  const d = go([at('chamber', -14, 8, legs(90, 200)), at('pedestal', 16, -8, legs(0, -90))]);
  sound(d, 'no post');
  assert.deepEqual(d.components.map((c) => c.type), ['chamber', 'pedestal']);
  assert.deepEqual(d.feet.map((f) => f.part), [0, 0, 1, 1]);
  assert.ok(!d.warnings.some((w) => /post|no screws/.test(w)), `${d.warnings}`);
});

test('three posts, each on its own feet', () => {
  const d = go([at('post', 0, 26, legs(20, 160)), at('post', -20, -10, legs(130, 230)), at('post', 20, -10, legs(-50, 50))]);
  sound(d, 'three posts');
  assert.deepEqual(d.components.map((c) => c.label), ['headpost 1', 'headpost 2', 'headpost 3']);
  assert.equal(d.feet.length, 6);
  assert.equal(d.feet[2].label, 'headpost 2 strap 1');
});

test('a component without feet or neighbours: fitted, and reported as not held', () => {
  for (const type of ['post', 'chamber', 'pedestal']) {
    const d = go([at(type, 8, 10)]);
    assert.equal(d.feet.length, 0);
    assert.ok(d.components[0].base.every(Number.isFinite), type);
    assert.ok(d.warnings.some((w) => /no screws/.test(w)), `${type}: ${d.warnings}`);
  }
});

test('the order of the components does not matter to where the screws go', () => {
  const a = at('post', 0, 0, legs(180, -60)), b = at('chamber', 22, 14, legs(40)), c = at('pedestal', -18, -20, legs(220));
  const spots = (list) => { const d = go(list); return new Map(d.feet.map((f) => [`${d.components[f.part].type} ${f.angle}`, f.holes.map((h) => h.point)])); };
  const one = spots([a, b, c]), two = spots([c, b, a]);
  assert.equal(one.size, 4);
  for (const [k, v] of one) v.forEach((p, i) => assert.ok(len(sub(p, two.get(k)[i])) < 0.02, `${k} hole ${i + 1}: ${len(sub(p, two.get(k)[i]))}`));
});

test('wide layouts are fitted to the bone', () => {
  for (const w of [14, 20, 26, 30]) sound(go([at('post', -w, 0, legs(180, 90)), at('post', w, 0, legs(0, 90)), at('chamber', 0, w, legs(90))]), `wide ${w}`);
});

test('the number of separate pieces is counted, joined or not', () => {
  const pieces = (...list) => go(list).pieces;
  assert.equal(pieces(at('post', 0, 0, legs(0)), at('chamber', 0, -28, legs(200))), 2);
  assert.equal(pieces(at('chamber', -20, 0, legs(180)), at('chamber', 20, 0, legs(0)), at('pedestal', 0, -30, legs(-90))), 3);
  assert.equal(pieces(at('post', -10, 0, legs(0, 180)), at('post', 10, 0, legs(180, 0))), 1);
});

test('without a post, nothing is measured against one', () => {
  const d = go([at('chamber', 0, 0, legs(0, 120))]);
  for (const f of d.feet) for (const h of f.holes) assert.deepEqual([h.driverClearance, h.csinkClearance, h.blockedByPost], [null, null, null]);
});
