import test from 'node:test';
import assert from 'node:assert/strict';
import { checked } from '../src/design.js';
import { guessUp, outside, startPlace } from '../src/place.js';
import { Skull } from '../src/skull.js';
import { UPS, axesOf, fromHead, toHead, topOf } from '../src/up.js';
import { syntheticSkull } from '../src/synthetic.js';
import { cross, len, sub } from '../src/vec.js';

const near = (a, b, tol = 1e-9) => assert.ok(len(sub(a, b)) < tol, `${a} is not ${b}`);
test('every direction gives right-handed axes, and there and back is where it started', () => {
  assert.deepEqual(axesOf('+z').flat().map((x) => x + 0), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  for (const up of UPS) { const [x, y, z] = axesOf(up); near(cross(x, y), z); near(toHead(up, fromHead(up, [1, 2, 3])), [1, 2, 3]); }
});
test('a face-up head: front is +z, top is +y', () => { near(fromHead('+y', [0, -1, 0]), [0, 0, 1]); near(fromHead('+y', [0, 0, 1]), [0, 1, 0]); });
test('a design keeps the direction; one without it still opens; a wrong one is refused', () => {
  const j = { app: 'strapworks', version: 3, skull: { name: 'a', scale: 1, up: '+y' }, components: [], straps: [], craniotomies: [], arrays: [], params: {} };
  assert.equal(checked(j).skull.up, '+y'); assert.equal(checked({ ...j, skull: { name: 'a', scale: 1 } }).skull.up, undefined);
  assert.throws(() => checked({ ...j, skull: { ...j.skull, up: 'up' } }), /damaged/);
});
test('the first headpost goes to the same spot of the head, whichever way the file is turned', () => {
  const flat = syntheticSkull({ bump: 0.3, step: 1.2 }), post = { type: 'post', tilt: [0, 0], turn: 0, feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })) };
  const plain = startPlace(new Skull(flat.slice()), [3, 5], post, { grid: 1 });
  for (const up of UPS) {
    const turned = new Float32Array(flat.length);
    for (let i = 0; i < flat.length; i += 3) turned.set(fromHead(up, flat.slice(i, i + 3)), i);
    const s = new Skull(turned), f = startPlace(s, [3, 5], post, { grid: 1 }, up);
    near(toHead(up, f.point), plain.point, 0.7); near(toHead(up, f.normal), plain.normal, 0.05); assert.ok(Math.abs(topOf(s, up)[2] - 30.3) < 0.5);
  }
});
test('a file read in the wrong units does not hang the app', () => {
  const huge = new Skull(syntheticSkull({ step: 3 }).map((x) => x * 645)), t = Date.now();
  assert.ok(outside(huge, [0, 0, 0]).length <= 10000); assert.ok(UPS.includes(guessUp(huge))); assert.ok(Date.now() - t < 5000);
});
