import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { findPlace, outside, sitsOn, soundSite, startPlace } from '../src/place.js';
import { conform, localFrame } from '../src/conform.js';
import { severe } from '../src/checks.js';
import { add, dot, len, mul, sub } from '../src/vec.js';

const s = new Skull(syntheticSkull({ bump: 0.3 })), any = () => true;
const edge = [s.max[0], 0, s.min[2]];

test('new components land on whole bone, even when asked for at the edge of the skull', () => {
  for (const near of [[0, 0, 40], edge, [0, s.min[1], s.min[2]], [0, 0, s.min[2] - 50]]) {
    const f = findPlace(s, near, { room: 9, reach: 22, wishes: [any] });
    assert.ok(f, `${near}`);
    const d = conform(s.cast, [{ type: 'post', point: f.point, axis: f.normal, feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })) }], { grid: 1 });
    assert.deepEqual(d.warnings.filter(severe), [], `${near}`);
  }
});

test('places too near the edge are refused, and the inside of the head is never offered', () => {
  assert.ok(soundSite(s.cast, [0, 0, s.max[2]], [0, 0, 1], 9, 22));
  assert.equal(soundSite(s.cast, edge, [1, 0, 0], 12), null);
  assert.equal(soundSite(s.cast, [500, 0, 0], [1, 0, 0], 9), null);
  const mid = mul(add(s.min, s.max), 0.5);
  for (const q of outside(s, [0, 0, -100])) assert.ok(dot(q.up, sub(q.p, mid)) > 0);
});

test('wishes are given up from the last; the first never is', () => {
  const near = [0, 0, 40], away = (p) => len(sub(p, near)) > 15, never = () => false;
  assert.ok(away(findPlace(s, near, { room: 6, wishes: [away, never] }).point));
  assert.equal(findPlace(s, near, { room: 6, wishes: [never, any] }), null);
});

test('the first post moves a little to a spot without warnings, and only if it has to', () => {
  const post = { type: 'post', tilt: [0, 0], turn: 0, feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })) };
  const count = (k, f) => conform(k.cast, [{ type: 'post', point: f.point, axis: f.normal, feet: post.feet }], { grid: 1 }).warnings.length;
  const moved = (k, [x, y]) => { const f = startPlace(k, [x, y], post, { grid: 1 }); return [Math.hypot(f.point[0] - x, f.point[1] - y), count(k, f)]; };
  const [still, none] = moved(s, [0, 0]);
  assert.ok(still < 0.1 && none === 0);
  const bumpy = new Skull(syntheticSkull({ bump: 1 })), at = [-12, 5], d = bumpy.cast([...at, bumpy.max[2] + 10], [0, 0, -1]);
  assert.ok(count(bumpy, localFrame(bumpy.cast, [...at, bumpy.max[2] + 10 - d], [0, 0, 1])) > 0);
  const [far, left] = moved(bumpy, at);
  assert.ok(far > 0.5 && far < 7 && left === 0, `${far} ${left}`);
  assert.equal(startPlace(s, [500, 0], post), null);
});

test('a design is recognised by the bone under it, whatever the skull is called', () => {
  const at = outside(s, [0, 0, 40]).slice(0, 5).map((q) => soundSite(s.cast, q.p, q.up, 5)).filter(Boolean), j = { components: at.slice(0, 1), straps: at.slice(1), craniotomies: [], arrays: [] };
  const other = new Skull(syntheticSkull({ bump: 0.3, radii: [34, 45, 31] }));
  assert.ok(sitsOn(s.cast, j)); assert.ok(!sitsOn(other.cast, j)); assert.ok(!sitsOn(s.cast, { components: [], straps: [], craniotomies: [], arrays: [] }));
});
