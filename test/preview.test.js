import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { localFrame } from '../src/conform.js';
import { conformHeadpost as conform } from '../src/headpost.js';
import { footMesh, hubMesh } from '../src/preview.js';
import { sub, dot, len } from '../src/vec.js';

const s = new Skull(syntheticSkull({ bump: 0.4 }));
const f = localFrame(s.cast, [14, 6, 25], [0.4, 0, 0.9]);
const make = (o) => conform(s.cast, { point: f.point, axis: f.normal },
  [{ angle: 20, holes: 3, lastGap: 9 }, { angle: 160, holes: 1 }, { angle: 250, holes: 2 }], o);

test('preview feet lie on the export surface, with planar sides and the right thickness', () => {
  const d = make();
  d.feet.forEach((foot, k) => {
    const m = footMesh(d, k), n = m.positions.length / 3, w = d.params.footWidth / 2;
    let widest = 0;
    for (let i = 0; i < n; i++) {
      const p = [...m.positions.slice(3 * i, 3 * i + 3)];
      const [a, b] = d.surface.param(p), h = dot(sub(p, d.surface.S(a, b)), d.surface.normal(a, b));
      assert.ok(Math.abs(h) < 0.02 || Math.abs(h - 1.651) < 0.04, `height ${h}`);
      const v = Math.abs(dot(sub(p, d.pose.centre), foot.side));
      assert.ok(v < w + 0.01, `${v}`); widest = Math.max(widest, v);
    }
    assert.ok(widest > w - 0.01);
    // closed mesh: every directed edge has its opposite, by position
    const key = (i) => [...m.positions.slice(3 * i, 3 * i + 3)].map((x) => x.toFixed(3)).join();
    const edges = new Map();
    for (let i = 0; i < m.index.length; i += 3) for (let q = 0; q < 3; q++) {
      const a = key(m.index[i + q]), b = key(m.index[i + (q + 1) % 3]);
      if (a !== b) { edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) ?? 0) + 1); }
    }
    for (const [e, c] of edges) assert.equal(edges.get(e.split('|').reverse().join('|')), c);
  });
});

test('coarse drag grid stays close to the full one', () => {
  const a = make(), b = make({ grid: 1 });
  a.feet.forEach((x, i) => x.holes.forEach((h, j) => assert.ok(len(sub(h.point, b.feet[i].holes[j].point)) < 0.15)));
  assert.ok(hubMesh(b).positions.every(Number.isFinite));
});
