import test from 'node:test';
import assert from 'node:assert/strict';
import { upgrade, pack, unpack, fitInputs } from '../src/design.js';
import { names, read, fit, summary } from './designs.js';
import { len, sub } from '../src/vec.js';

const old = () => read('parts').design, copy = (x) => JSON.parse(JSON.stringify(x));

test('a version 1 design becomes a list of components, headpost first', () => {
  const j = old(), d = upgrade(j);
  assert.equal(d.version, 2); assert.equal(d.app, 'strapworks'); assert.deepEqual(d.straps, []);
  assert.deepEqual(d.components.map((c) => c.type), ['post', 'pedestal', 'chamber']);
  const [post] = d.components;
  assert.deepEqual([post.point, post.normal, post.tilt, post.turn, post.lock, post.feet], [j.point, j.normal, j.tilt, j.postTurn, j.lock, j.feet]);
  for (const k of ['point', 'axis', 'postTurn', 'parts', 'normal', 'lock']) assert.ok(!(k in d), k);
});

test('early version 1 files: no turn, parts, keep-outs or part feet, and sizes of the old rod', () => {
  const j = old(); delete j.postTurn; delete j.keepouts; delete j.margin; delete j.parts[0].feet; j.params = { postDiameter: 10, postHeight: 40, gap: 0.1 };
  const d = upgrade(j);
  assert.deepEqual([d.components[0].turn, d.keepouts, d.margin, d.components[1].feet, d.params], [0, [], 0, [], { gap: 0.1 }]);
  delete j.parts; assert.equal(upgrade(j).components.length, 1);
});

test('save and load give back the same design and the same fit', () => {
  for (const name of names) {
    const r = read(name), d = upgrade(r.design), one = d.components.filter((c) => c.type === 'post').length === 1 && d.components[0].type === 'post';
    const again = upgrade(copy(one ? pack(unpack(d), d.skull) : d));      // the app itself still needs one post, listed first
    assert.deepEqual(copy(again), copy(d), name);
    assert.deepEqual(fitInputs(again), fitInputs(d), name);
  }
  const r = read('midline');
  assert.deepEqual(summary(fit({ ...r, design: copy(upgrade(r.design)) })), summary(fit(r)));
});

test('a post direction that no tilt can give is kept all the same', () => {
  const j = old(); j.normal = [1, 0, 0]; j.axis = [-0.1, 0, Math.sqrt(0.99)]; j.tilt = [60, 0];
  assert.ok(len(sub(fitInputs(upgrade(j)).components[0].axis, j.axis)) < 1e-9);
});

test('files that cannot be used are refused in plain words', () => {
  const v2 = upgrade(old()), no = (j, why) => assert.throws(() => unpack(upgrade(j)), why);
  no({}, /not a saved design/); no(null, /not a saved design/);
  no({ ...v2, version: 3 }, /newer version/);
  no({ ...old(), point: null }, /no position/);
  no({ ...v2, components: null }, /list is missing/);
  no({ ...v2, components: [...v2.components, { type: 'robot' }] }, /unknown component, "robot"/);
  no({ ...v2, components: v2.components.slice(1) }, /no posts/);
  no({ ...v2, components: [v2.components[0], ...v2.components] }, /2 posts/);
  no({ ...v2, straps: [{}] }, /straps/);
});
