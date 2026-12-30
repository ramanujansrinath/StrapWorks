// The pedestal that is shown on a pedestal base: its size, and that it fits the base.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SPECS, screwAxes } from '../src/components.js';
import { fitInputs } from '../src/design.js';
import { Skull } from '../src/skull.js';

const { body, face, pads } = JSON.parse(fs.readFileSync(new URL('../src/array-pedestal.json', import.meta.url)));
test('it is as high and wide as published, and no wider than its base', () => {
  const max = [0, 1, 2].map((k) => Math.max(...body.positions.filter((_, i) => i % 3 === k)));
  assert.ok(Math.abs(max[2] - 16.5) < 0.01 && Math.abs(max[0] - 9.5) < 0.02); assert.ok(max[0] < SPECS.pedestal.radius);
  assert.ok(face.index.length && pads.index.length / 6 > 95);
});
test('its holes are over those of the base, and it is solid between them', () => {
  const s = new Skull(new Float32Array(body.index.flatMap((i) => body.positions.slice(3 * i, 3 * i + 3)))), h = SPECS.pedestal.height;
  const at = (first) => screwAxes({ screws: { ...SPECS.pedestal.screws, first }, base: [0, 0, 0], axis: [0, 0, 1], xref: [1, 0, 0] });
  const clear = (q) => s.cast([q.point[0] + q.dir[0] * (h - 0.5) / q.dir[2], q.point[1] + q.dir[1] * (h - 0.5) / q.dir[2], -0.5], q.dir, 6) === null;
  assert.equal(at(22.5).filter(clear).length, 8); assert.equal(at(0).filter(clear).length, 0);
});
test('it never reaches the fit or the exports', () => {
  const c = { type: 'pedestal', point: [0, 0, 40], normal: [0, 0, 1], tilt: [0, 0], turn: 0, feet: [] };
  assert.deepEqual(fitInputs({ components: [{ ...c, pedestal: true }], params: {} }), fitInputs({ components: [c], params: {} }));
});
