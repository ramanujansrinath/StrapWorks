import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseBinarySTL, Skull } from '../src/skull.js';
import { fitPost as conform } from './one-post.js';
import { tilted } from '../src/components.js';

// A layout reaching far round the head: the sampled area wraps to the far side, which must not count as "under a foot".
const file = new URL('../reference/example skull ct.stl', import.meta.url);
test('a wide layout with full contact is not reported as bridged', { skip: !fs.existsSync(file) }, () => {
  const b = fs.readFileSync(file), skull = new Skull(parseBinarySTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), 0.0393700787));
  const parts = [
    { type: 'pedestal', point: [12.5227, -0.6664, 45.0589], axis: tilted([0.31386, -0.14928, 0.93766], [0, 5]), turn: 0, feet: [{ angle: -69.6, holes: 1 }] },
    { type: 'chamber', point: [-13.1931, 12.6418, 42.3986], axis: tilted([-0.52188, -0.00744, 0.85298], [15, 0]), turn: 0, feet: [-26.1, -128.9, 40.5].map((angle) => ({ angle, holes: 1 })) },
  ];
  const feet = [[55.2, 2], [-26.5, 1], [-155.5, 1], [157.7, 2], [106.5, 4]].map(([angle, holes]) => ({ angle, holes }));
  const d = conform(skull.cast, { point: [-2.7027, -18.2631, 41.4596], axis: [0.0861056, -0.003255, 0.9962807] }, feet, { grid: 1 }, parts);
  for (const f of d.feet) assert.ok(f.fit.bridgedFraction < 0.02, `${f.label}: ${f.fit.bridgedFraction}`);
  assert.deepEqual(d.warnings, ['headpost 1 strap 1 hole 1: headpost 1 leans over this screw, no straight driver can reach it']);
});
