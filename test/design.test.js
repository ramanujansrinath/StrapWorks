import test from 'node:test';
import assert from 'node:assert/strict';
import { VERSION, upgrade, facing, fitInputs } from '../src/design.js';
import { names, read, fit, summary } from './designs.js';
import { tilted } from '../src/components.js';
import { len, sub } from '../src/vec.js';

const old = () => read('parts').design, copy = (x) => JSON.parse(JSON.stringify(x));

test('a version 1 design becomes a list of components, headpost first', () => {
  const j = old(), d = upgrade(j);
  assert.equal(d.version, VERSION); assert.equal(d.app, 'strapworks'); assert.deepEqual(d.straps, []);
  assert.deepEqual(d.components.map((c) => c.type), ['post', 'pedestal', 'chamber']);
  const [post] = d.components;
  assert.deepEqual([post.point, post.normal, post.tilt, post.turn, post.lock, post.feet], [j.point, j.normal, j.tilt, j.postTurn, j.lock, j.feet]);
  for (const k of ['point', 'axis', 'postTurn', 'parts', 'normal', 'lock']) assert.ok(!(k in d), k);
});

test('early version 1 files: no turn, parts, keep-outs or part feet, and sizes of the old rod', () => {
  const j = old(); delete j.postTurn; delete j.keepouts; delete j.margin; delete j.parts[0].feet; j.params = { postDiameter: 10, postHeight: 40, gap: 0.1 };
  const d = upgrade(j);
  assert.deepEqual([d.components[0].turn, d.craniotomies, 'margin' in d, d.components[1].feet, d.params], [0, [], false, [], { gap: 0.1 }]);
  delete j.parts; assert.equal(upgrade(j).components.length, 1);
});

test('keep-outs of older versions become craniotomies', () => {
  const k = { shape: 'square', point: [0, 0, 40], normal: [0, 0, 1], size: 8, angle: 10 }, c = old().parts[0];
  for (const j of [{ ...old(), keepouts: [k] }, { app: 'strapworks', version: 2, components: [{ ...c, type: 'chamber' }], straps: [], keepouts: [k], margin: 2 }]) {
    const d = upgrade(j); assert.deepEqual([d.craniotomies, d.arrays, 'keepouts' in d, 'margin' in d], [[k], [], false, false]);
  }
});

test('save and load give back the same design and the same fit', () => {
  for (const name of names) {
    const d = upgrade(read(name).design), again = upgrade(copy(d));
    assert.deepEqual(copy(again), copy(d), name);
    assert.deepEqual(fitInputs(again), fitInputs(d), name);
  }
  const r = read('midline');
  assert.deepEqual(summary(fit({ ...r, design: copy(upgrade(r.design)) })), summary(fit(r)));
});

test('a direction that no tilt can give is kept all the same', () => {
  const j = old(); j.normal = [1, 0, 0]; j.axis = [-0.1, 0, Math.sqrt(0.99)]; j.tilt = [60, 0];
  assert.ok(len(sub(fitInputs(upgrade(j)).components[0].axis, j.axis)) < 1e-9);
});

test('facing: a direction is kept exactly when the skull normal below it changes', () => {
  const axis = tilted([0.2, -0.1, 0.97], [12, -7]);
  for (const n of [[0, 0, 1], [0.5, 0.2, 0.8], [-1, 0.1, 0.3]]) { const f = facing(n, axis); assert.ok(len(sub(tilted(f.normal, f.tilt), axis)) < 1e-6); }
});

test('files that cannot be used are refused in plain words', () => {
  const now = upgrade(old()), no = (j, why) => assert.throws(() => upgrade(j), why);
  no({}, /not a saved design/); no(null, /not a saved design/);
  no({ ...now, version: VERSION + 1 }, /newer version/);
  no({ ...old(), point: null }, /no position/);
  no({ ...now, components: null }, /list is missing/); no({ ...now, arrays: {} }, /list is missing/);
  no({ ...now, components: [...now.components, { type: 'robot' }] }, /unknown component, "robot"/);
  no({ ...now, arrays: [{ size: 3 }] }, /marking is incomplete/);
  no({ ...now, straps: [{}] }, /strap is incomplete/);
});
