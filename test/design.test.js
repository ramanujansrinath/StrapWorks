import test from 'node:test';
import assert from 'node:assert/strict';
import { VERSION, checked, facing, fitInputs } from '../src/design.js';
import { names, read, fit, summary } from './designs.js';
import { tilted } from '../src/components.js';
import { len, sub } from '../src/vec.js';

const parts = () => read('parts').design, copy = (x) => JSON.parse(JSON.stringify(x));

test('save and load give back the same design and the same fit', () => {
  for (const name of names) {
    const d = checked(read(name).design), again = checked(copy(d));
    assert.deepEqual(copy(again), copy(d), name);
    assert.deepEqual(fitInputs(again), fitInputs(d), name);
  }
  const r = read('midline');
  assert.deepEqual(summary(fit({ ...r, design: copy(checked(r.design)) })), summary(fit(r)));
});

test('a direction that no tilt can give is kept all the same', () => {
  const j = parts(), axis = [-0.1, 0, Math.sqrt(0.99)]; Object.assign(j.components[0], facing([1, 0, 0], axis, [60, 0]));
  assert.ok(len(sub(fitInputs(checked(j)).components[0].axis, axis)) < 1e-9);
});

test('facing: a direction is kept exactly when the skull normal below it changes', () => {
  const axis = tilted([0.2, -0.1, 0.97], [12, -7]);
  for (const n of [[0, 0, 1], [0.5, 0.2, 0.8], [-1, 0.1, 0.3]]) { const f = facing(n, axis); assert.ok(len(sub(tilted(f.normal, f.tilt), axis)) < 1e-6); }
});

test('files that cannot be used are refused in plain words', () => {
  const now = parts(), no = (j, why) => assert.throws(() => checked(j), why);
  no({}, /not a saved design/); no(null, /not a saved design/);
  for (const version of [undefined, 1, VERSION - 1, VERSION + 1]) no({ ...now, version }, /another version/);
  no({ ...now, params: undefined }, /dimensions are missing/); no({ ...now, components: [{ ...now.components[0], point: null }] }, /post is incomplete/);
  no({ ...now, components: null }, /list is missing/); no({ ...now, arrays: {} }, /list is missing/);
  no({ ...now, components: [...now.components, { type: 'robot' }] }, /unknown component, "robot"/);
  for (const height of [0, 100, null, 'x']) no({ ...now, components: [{ ...now.components[0], type: 'chamber', height }] }, /chamber that is not 8 to 40 mm high/);
  no({ ...now, arrays: [{ size: 3 }] }, /marking is incomplete/);
  no({ ...now, straps: [{}] }, /strap is incomplete/);
});
