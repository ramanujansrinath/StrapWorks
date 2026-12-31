// The cap that is shown on a chamber: that it goes over the wall, and that its holes meet the groove.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SPECS } from '../src/components.js';
import { fitInputs } from '../src/design.js';
import { Skull } from '../src/skull.js';

const cap = JSON.parse(fs.readFileSync(new URL('../src/chamber-cap.json', import.meta.url))), { radius, height, wall } = SPECS.chamber;
const s = new Skull(new Float32Array(cap.index.flatMap((i) => cap.positions.slice(3 * i, 3 * i + 3))));
const outward = (deg, z) => s.cast([0, 0, z], [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0], 40);
test('it goes over the chamber, with a wall and a lid of 2 mm', () => {
  const inner = outward(45, -2); assert.ok(inner > radius && inner < radius + 0.3);
  const max = [0, 2].map((k) => Math.max(...cap.positions.filter((_, i) => i % 3 === k))); assert.ok(Math.abs(max[0] - inner - 2) < 0.02 && Math.abs(max[1] - 2.1) < 1e-3);
  assert.ok(Math.abs(s.cast([0, 0, -20], [0, 0, 1], 40) - 20.1) < 1e-3, 'the lid is just above the top of the chamber: touching, the two flicker');
});
test('four holes, evenly spaced, in the middle of the groove', () => {
  const groove = wall.filter(([r]) => r < radius).map(([, z]) => z - height), z = (groove[0] + groove[1]) / 2;
  assert.deepEqual(Array.from({ length: 72 }, (_, i) => 5 * i).filter((a) => outward(a, z) === null), [0, 90, 180, 270]);
  for (const dz of [-0.9, 0.9]) assert.equal(outward(90, z + dz), null); for (const dz of [-1.1, 1.1]) assert.notEqual(outward(90, z + dz), null);
});
test('it never reaches the fit or the exports', () => {
  const c = { type: 'chamber', point: [0, 0, 40], normal: [0, 0, 1], tilt: [0, 0], turn: 0, feet: [] };
  assert.deepEqual(fitInputs({ components: [{ ...c, cap: true, capUp: 8 }], params: {} }), fitInputs({ components: [c], params: {} }));
});
