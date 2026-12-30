// The pedestal that is shown on a pedestal base: its size, and that it fits the base.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SPECS, screwAxes } from '../src/components.js';
import { fitInputs } from '../src/design.js';
import { alongAxis } from '../src/handle.js';
import { PEDESTAL_TOP, TOPS, turnedBy, turns, wheelOutline } from '../src/headstages.js';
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
  assert.deepEqual(fitInputs({ components: [{ ...c, pedestal: true, top: 'e256', topTurned: true, pedestalUp: 12, topUp: 20 }], params: {} }), fitInputs({ components: [c], params: {} }));
});
test('the cap and the wheels of the headstages hide the thread, and clear the collar', () => {
  const r = (from, to) => Math.max(...body.positions.map((z, i) => (i % 3 === 2 && z > from && z < to ? Math.hypot(body.positions[i - 2], body.positions[i - 1]) : 0)));
  const collar = Math.max(...body.positions.filter((z, i) => i % 3 === 2 && Math.hypot(body.positions[i - 2], body.positions[i - 1]) > 7.2));
  assert.ok(Math.abs(Math.max(...body.positions.filter((_, i) => i % 3 === 2)) - PEDESTAL_TOP) < 0.01);
  for (const [k, { wheel: w, box }] of Object.entries(TOPS)) {
    assert.ok(w.from > collar && w.from < collar + 0.3 && w.to + (box?.[2] ?? 0) > PEDESTAL_TOP && w.radius > r(w.from, PEDESTAL_TOP) + 1, k); if (box) assert.ok(box.every((x) => x > 15 && x < 40), k);
    assert.ok(wheelOutline(w.radius).every((p) => Math.hypot(...p) > w.radius - 0.4 && Math.hypot(...p) < w.radius + 1e-9), k);
  }
  assert.ok(TOPS.cap.wheel.smooth && Math.abs(TOPS.cap.wheel.radius - 2 * r(11, PEDESTAL_TOP)) < 0.05);      // twice as wide as the thread
  assert.deepEqual(Object.keys(TOPS).filter(turns), ['e', 'e256']);
});
test('lifting follows the pointer along the axis, and the wheel turns only on the thread', () => {
  const eye = [30, -80, 40], aim = (h) => [0, 0, 5 + h].map((x, k) => x - eye[k]);
  for (const h of [0, 7, 40]) assert.ok(Math.abs(alongAxis([0, 0, 5], [0, 0, 1], eye, aim(h)) - h) < 1e-9);
  assert.equal(alongAxis([0, 0, 5], [0, 0, 1], [1, 0, 90], [0, 0, -1]), null);
  const reach = PEDESTAL_TOP - TOPS.e.wheel.from;
  assert.equal(turnedBy(0), 0); assert.ok(turnedBy(1) > 0 && turnedBy(2) > turnedBy(1)); assert.equal(turnedBy(reach), turnedBy(reach + 30));
});
