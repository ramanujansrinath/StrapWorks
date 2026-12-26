import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { findPlace, outside, soundSite } from '../src/place.js';
import { conform } from '../src/conform.js';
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
