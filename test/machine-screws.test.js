// The screws of the array pedestal and of a chamber's cap: that they fit what they are in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HEIGHTS, SPECS } from '../src/components.js';
import { anyTurn, backedOut, pedestalScrews } from '../src/screws.js';
import { Skull } from '../src/skull.js';
import { add, cross, dot, mad, mul, unit } from '../src/vec.js';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../src/${f}.json`, import.meta.url)));
const solid = (m) => new Skull(new Float32Array(m.index.flatMap((i) => m.positions.slice(3 * i, 3 * i + 3)))), points = (m) => Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions.slice(3 * i, 3 * i + 3));
const { machine, set } = read('machine-screws');
test('the machine screws sit in the holes of the pedestal without touching, heads level with it, and stay inside the lowest base', () => {
  const body = solid(read('array-pedestal').body), all = pedestalScrews(), { height, screws } = SPECS.pedestal; assert.equal(all.length, 8);
  for (const { point, dir } of all) {
    assert.ok(Math.abs(point[2]) < 1e-9); const u = unit(cross(dir, [0, 0, 1])), v = cross(dir, u), place = ([x, y, z]) => mad(add(add(point, mul(u, x)), mul(v, y)), dir, z);
    for (const p of points(machine)) {
      const r = Math.hypot(p[0], p[1]), q = place(p); assert.ok(q[2] > -HEIGHTS.pedestal[0]); if (r < 0.3) continue;
      if (q[2] < 0) assert.ok(r < screws.diameter / 2 - 0.02);
      else if (p[2] < 1.25) { const out = unit(add(mul(u, p[0]), mul(v, p[1]))), t = body.cast(mad(point, dir, p[2]), out, 5); assert.ok(t === null || t > r + 0.005, `${r} at ${p[2]}: ${t}`); }
    }
    assert.ok(Math.abs(dot(dir, [0, 0, 1]) - Math.cos(screws.tilt * Math.PI / 180)) < 1e-9);
  }
  assert.ok(height > HEIGHTS.pedestal[0]);
});
test('the set screws are in the holes of the cap and reach into the groove, and clear the chamber all the way as the cap is lifted', () => {
  const { height, wall, radius } = SPECS.chamber, outer = (z) => {                 // radius of the chamber at a height
    if (z > height) return 0; const k = wall.findIndex(([, h]) => h >= z); if (k < 1) return radius;
    const [[r0, z0], [r1, z1]] = [wall[k - 1], wall[k]]; return r0 + (r1 - r0) * (z - z0) / (z1 - z0);
  };
  const p = points(set), near = Math.min(...p.map((q) => q[0])), far = Math.max(...p.map((q) => q[0]));
  assert.ok(near < 11.6 && far < 14.15 && far > 13.9); assert.ok(p.every(([, y, z]) => Math.hypot(y, z + 4) < 0.98));
  for (let up = 0; up < 8; up += 0.05) for (const [x, y, z] of p) assert.ok(Math.hypot(x + backedOut(up), y) > outer(height + z + up), `${up}: ${x} ${y} ${z}`);
});
test('screws are turned every which way, each always the same', () => {
  const all = [0, 1].flatMap((free) => Array.from({ length: 8 }, (_, i) => [0, 1, 2, 3].map((j) => anyTurn(i, j, free)))).flat(), quarter = all.map((a) => a % (Math.PI / 2));      // a cross looks the same after a quarter turn
  assert.equal(anyTurn(2, 1, 0), anyTurn(2, 1, 0)); assert.ok(all.every((a) => a >= 0 && a < 2 * Math.PI));
  for (let k = 0; k < 4; k++) { const n = quarter.filter((a) => Math.floor(a / (Math.PI / 8)) === k).length; assert.ok(n > 6 && n < 28, `${n} of ${all.length}`); }
});
