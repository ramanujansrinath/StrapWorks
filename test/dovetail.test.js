// The headpost with a dovetail, and what is shown on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { conform, localFrame, DEFAULTS } from '../src/conform.js';
import { CAP_NEEDS, DOVETAIL, MOUNTS, limitsOf, radiusOf } from '../src/components.js';
import { checked, fitInputs } from '../src/design.js';
import { bodyMesh } from '../src/preview.js';
import { read } from './designs.js';

const shapes = JSON.parse(fs.readFileSync(new URL('../src/dovetail.json', import.meta.url)));
const points = (k) => { const p = shapes[k].positions; return Array.from({ length: p.length / 3 }, (_, i) => p.slice(3 * i, 3 * i + 3)); };
const range = (k, j) => { const v = points(k).map((p) => p[j]); return [Math.min(...v), Math.max(...v)]; };
const near = (a, b, by = 0.02) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const s = new Skull(syntheticSkull({ bump: 0.2 })), at = localFrame(s.cast, [0, 0, 60 - s.cast([0, 0, 60], [0, 0, -1], 120)], [0, 0, 1], 8);
const post = (more) => ({ type: 'post', point: at.point, axis: at.normal, feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })), ...more });

test('the shape in the file is the one the fit counts on', () => {
  near(range('post', 2)[0], -DOVETAIL.edge); near(range('post', 2)[1], DOVETAIL.tall); near(Math.max(...points('post').map((p) => Math.hypot(p[0], p[1]))), DOVETAIL.radius);
  near(range('cap', 2)[0], -DOVETAIL.capDown); assert.ok(CAP_NEEDS >= DOVETAIL.capDown + DEFAULTS.footThickness + DEFAULTS.filletRadius);
});
test('holder, fork and cap are where they belong', () => {
  near(range('rod', 2)[0], 0); assert.ok(range('fork', 2)[0] > 0.1); near(range('fork', 1)[0], 2.35);      // on the shoulders of the wedge
  assert.ok(range('cross', 1)[0] < range('rod', 1)[0] && range('cross', 1)[1] > -4);                        // its head outside, its end in the post
  for (const p of points('fork')) if (p[2] < 14) assert.ok(Math.abs(p[0]) > 2.8);                             // beside the rib
});
test('its base has a height of its own, and always the same diameter', () => {
  const d = conform(s.cast, [post({ head: 'dovetail' })], { hubHeight: 6, hubDiameter: 16 }), [c] = d.components; assert.deepEqual([c.height, c.radius, c.label], [DOVETAIL.height, DOVETAIL.radius, 'headpost 1']); assert.deepEqual(d.warnings, []);
  assert.equal(conform(s.cast, [post({ head: 'dovetail', height: 20 })]).components[0].height, 20); assert.equal(radiusOf({ type: 'post' }, { hubDiameter: 16 }), 8);
  const p = bodyMesh(d, 0).positions; let top = -Infinity; for (let i = 0; i < p.length; i += 3) top = Math.max(top, [0, 1, 2].reduce((a, k) => a + (p[i + k] - c.base[k]) * c.axis[k], 0)); near(top, c.height - DOVETAIL.edge);       // no double edge
});
test('it is saved and opened, and what is shown on it is not fitted', () => {
  const { design } = read('dovetail'), c = design.components[0]; Object.assign(c, { mount: 'holder', mountUp: 12, height: 9 });
  const [f] = fitInputs(checked(structuredClone(design))).components; assert.equal(f.head, 'dovetail'); assert.equal(f.height, 9); assert.ok(!('mount' in f) && !('mountUp' in f));
  for (const bad of [{ head: 'round' }, { mount: 'hat' }, { height: limitsOf(c)[0] - 1 }, { height: limitsOf(c)[1] + 1 }]) assert.throws(() => checked({ ...design, components: [{ ...c, ...bad }] }), /unknown|high/);
  assert.throws(() => checked({ ...design, components: [{ ...c, type: 'chamber' }] }), /unknown kind/); assert.deepEqual(Object.keys(MOUNTS), ['cap', 'holder']);
});
