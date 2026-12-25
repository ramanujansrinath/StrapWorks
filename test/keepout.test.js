import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { localFrame } from '../src/conform.js';
import { conformHeadpost as conform } from '../src/headpost.js';
import { footMesh, hubMesh } from '../src/preview.js';
import { keepoutWarnings, meshOverlaps, insideKeepout } from '../src/keepout.js';
import { mad } from '../src/vec.js';

const flat = (...p) => ({ positions: new Float32Array(p.flatMap(([x, y]) => [x, y, 0])), index: new Uint32Array([0, 1, 2]) });
const mark = (shape, size, x = 0, y = 0, angle = 0) => ({ shape, size, angle, point: [x, y, 0], normal: [0, 0, 1] });

test('flat shapes: size means radius for circles and side for squares', () => {
  const t = flat([5, -1], [9, -1], [9, 1]);                       // nearest point is (5, -1)
  assert.equal(meshOverlaps(mark('circle', 5.0), t), false);      // corner at 5.10
  assert.equal(meshOverlaps(mark('circle', 5.12), t), true);
  assert.equal(meshOverlaps(mark('square', 9.8), t), false);
  assert.equal(meshOverlaps(mark('square', 10.1), t), true);
  assert.equal(meshOverlaps(mark('square', 9.8), t, 0.2), true);  // margin
  assert.equal(meshOverlaps(mark('square', 8.6), t), false);
  assert.equal(meshOverlaps(mark('square', 8.6, 0, 0, 45), t), true);   // reaches 6.08 along |x| + |y|; the corner is at 6
  assert.equal(meshOverlaps(mark('square', 8.4, 0, 0, 45), t), false);
  assert.equal(meshOverlaps(mark('circle', 1), flat([-50, -50], [50, -50], [0, 60])), true); // wholly inside a triangle
  assert.equal(meshOverlaps(mark('square', 1), flat([-50, -50], [50, -50], [0, 60])), true);
  // bounding boxes meet, shapes do not
  assert.equal(meshOverlaps(mark('square', 10), flat([4, 9], [9, 4], [9, 9])), false);
});

test('on a skull: only the feet that reach the marking are reported', () => {
  const s = new Skull(syntheticSkull({ bump: 0.3 })), f = localFrame(s.cast, [0, 0, 40], [0, 0, 1]);
  const d = conform(s.cast, { point: f.point, axis: f.normal }, [90, -30, -150].map((angle) => ({ angle, holes: 2 })));
  const feet = d.feet.map((_, i) => footMesh(d, i)), hub = hubMesh(d);
  const at = (h, shape, size, out = 0) => ({ shape, size, normal: h.normal, point: mad(h.point, d.feet[1].dir, out) });
  const h = d.feet[1].holes[1], run = (...k) => keepoutWarnings(k, feet, hub).warnings;
  assert.deepEqual(run(at(h, 'circle', 3)), ['foot 2: overlaps keep-out 1 (circle)']);
  assert.deepEqual(run(at(h, 'circle', 3, 8)), []);
  assert.equal(run(at(h, 'circle', 6, 8)).length, 1);
  assert.equal(run({ shape: 'square', size: 4, point: d.pose.centre, normal: d.pose.axis }).some((w) => w.startsWith('post:')), true);
  // directly below, on the far side of the head
  assert.deepEqual(run({ shape: 'circle', size: 5, point: [0, 0, -30], normal: [0, 0, -1] }), []);
  assert.equal(insideKeepout(at(h, 'circle', 3), h.point), true);
  assert.equal(insideKeepout(at(h, 'circle', 3), d.pose.centre), false);
});
