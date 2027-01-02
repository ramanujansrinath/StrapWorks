// The safe area: on the top of the skull, and nothing is let out of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { depths, fitsIn, inArea, intoArea, roomFor, safeArea } from '../src/area.js';
import { DEFAULTS, conform, localFrame } from '../src/conform.js';
import { NEW_ARRAY } from '../src/array.js';
import { moved } from '../src/handle.js';
import { halves, markFrame } from '../src/marks.js';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { UPS, fromHead, toHead } from '../src/up.js';
import { dot, len, mad, mul, sub } from '../src/vec.js';
import { SKULLS, load, present } from './skulls.js';

const turned = (s, from, to) => { const p = s.geometry.attributes.position.array, out = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) out.set(fromHead(to, toHead(from, [p[i], p[i + 1], p[i + 2]])), i); return new Skull(out); };
const size = (a) => a.edge.reduce((n, e) => n + (e > 0), 0);
const edgePoints = (a, n) => { const k = [...a.edge.keys()].filter((i) => a.edge[i] > 0 && a.edge[i] < 1), by = Math.ceil(k.length / n); return k.filter((_, i) => i % by === 0).map((i) => fromHead(a.up, [a.x0 + (i % a.nx) * a.step, a.y0 + Math.floor(i / a.nx) * a.step, a.height[i]])); };
const s = new Skull(syntheticSkull({ bump: 0.3 })), a = safeArea(s), down = (x, y) => { const d = s.cast([x, y, 100], [0, 0, -1]); return [x, y, 100 - d]; };

test('the top is in it, the sides and the inside are not; it is the same however the file is turned', () => {
  assert.ok(inArea(a, down(0, 0))); assert.ok(!inArea(a, [s.max[0], 0, s.min[2]])); assert.ok(!inArea(a, mad(down(0, 0), [0, 0, 1], -20)));
  for (const up of UPS) { const n = size(safeArea(turned(s, '+z', up), up)); assert.ok(Math.abs(n / size(a) - 1) < 0.03, `${up}: ${n}`); }
});
test('a point outside comes to the nearest edge, smoothly, and one inside stays', () => {
  let last = null;
  for (let x = 0; x < s.max[0] - 0.5; x += 0.25) {
    const p = down(x, 3), q = inArea(a, p) ? p : intoArea(a, p); assert.ok(inArea(a, mad(q, unitTo(q), 0.05)), `${x}`); assert.ok(Math.abs(q[2] - down(q[0], q[1])[2]) < 0.5);
    if (last) assert.ok(len(sub(q, last)) < 1.2, `${x}: jumps by ${len(sub(q, last))}`); last = q;
  }
  function unitTo(q) { const v = mul([q[0], q[1], 0], -1), l = len(v) || 1; return mul(v, 1 / l); }
});
test('a pointer beside the head gives the edge on the side one sees', () => {
  const q = intoArea(a, null, { from: [200, 0, 60], dir: [0, 1, 0] }); assert.ok(inArea(a, mad(q, [-1, 0, 0], 0.1)) && q[0] > 10);
  const front = intoArea(a, null, { from: [60, -200, s.max[2] + 20], dir: [0, 1, 0] }); assert.ok(front);
});
test('no area for something that is not as big as a skull: no limits then', () => {
  const p = s.geometry.attributes.position.array.map((x) => x * 1000), none = safeArea(new Skull(p)); assert.equal(none, null); assert.ok(inArea(none, [1, 2, 3]));
});
const feet = [90, -30, -150].map((angle) => ({ angle, holes: 2 })), make = (type, f = feet) => ({ type, tilt: [0, 0], turn: 0, feet: f });
test('a strap counts to its tip: longer ones reach out first, and a free one on both sides', () => {
  const f = localFrame(s.cast, down(0, 0), [0, 0, 1], 8), deep = (holes) => depths(a, { ...make('post'), feet: [{ angle: 0, holes }] }, DEFAULTS, f).straps[0]; assert.ok(deep(2) > deep(3) && deep(3) > deep(5));
  const free = { angle: 0, holes: 3, ...f }; assert.ok(fitsIn(a, free, DEFAULTS)); assert.ok(!fitsIn(a, { ...free, holes: 12 }, DEFAULTS));
  assert.ok(fitsIn(a, make('post'), DEFAULTS, f)); assert.ok(fitsIn(null, { ...free, holes: 12 }, DEFAULTS));
});
test('where there is no room for the straps anywhere, the body alone counts', () => {
  const o = make('post', [0, 180].map((angle) => ({ angle, holes: 8, interHoleGap: 12 }))), r = roomFor(a, o, DEFAULTS); assert.ok(size(r) > 100 && size(r) < size(a)); assert.ok(size(roomFor(a, make('post'), DEFAULTS)) < size(r));
});
test('a hole in the scan belongs to it, even with something to see through it, and things may stand over it', () => {
  const p = s.geometry.attributes.position.array, c = down(4, 3), kept = [];
  for (let i = 0; i < p.length; i += 9) if (![0, 3, 6].some((v) => p[i + v + 2] > 0 && Math.hypot(p[i + v] - c[0], p[i + v + 1] - c[1]) < 6)) kept.push(...p.slice(i, i + 9));
  const z = c[2] - 20; kept.push(-20, -20, z, 20, -20, z, 0, 25, z); const h = safeArea(new Skull(new Float32Array(kept)));
  assert.ok(Math.abs(size(h) / size(a) - 1) < 0.02); assert.ok(inArea(h, c)); assert.ok(!inArea(h, [c[0], c[1], z])); assert.ok(fitsIn(h, make('post'), DEFAULTS, { point: c, normal: localFrame(s.cast, c, [0, 0, 1], 8).normal }));
});
test('a free strap moved anywhere in its room has both ends in the area', () => {
  for (const [angle, holes] of [[0, 5], [50, 6], [100, 3], [140, 7]]) {
    const f = localFrame(s.cast, down(0, 0), [0, 0, 1], 6), o = { ...f, angle, holes };
    for (const p of edgePoints(roomFor(a, o, DEFAULTS), 20)) { const g = localFrame(s.cast, p, [0, 0, 1], 6), q = { ...o, ...moved(o, g.point, g.normal) }; assert.ok(fitsIn(a, q, DEFAULTS, q, 1), `${angle} ${holes} ${p}: ${JSON.stringify(depths(a, q, DEFAULTS))}`); }
  }
});
test('craniotomies and arrays stay in it with their whole outline', () => {
  const marks = [{ shape: 'circle', size: 5, angle: 0 }, { shape: 'circle', size: 12, angle: 0 }, { shape: 'square', size: 14, angle: 30 }, { ...NEW_ARRAY }, { ...NEW_ARRAY, nx: 20, ny: 6, angle: 70 }];
  for (const k of marks) {
    const r = roomFor(a, k, DEFAULTS); assert.ok(size(r) > 100 && size(r) < size(a));
    for (const p of edgePoints(r, 20)) {
      const o = { ...k, ...localFrame(s.cast, p, [0, 0, 1], 6) }, { n, u, v } = markFrame(o), [x, y] = halves(o); assert.ok(fitsIn(a, o, DEFAULTS, o, 1), `${k.shape} at ${p}`);
      for (const [i, j] of k.shape === 'circle' ? [[1, 0], [0, 1], [-1, 0], [0, -1]] : [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const q = mad(mad(mad(o.point, u, i * x), v, j * y), n, 10), d = s.cast(q, mul(n, -1), 40); assert.ok(d !== null && edgeAt(a, mad(q, n, -d)) > -1.5, `${k.shape} at ${p}`); }
    }
  }
  assert.ok(size(roomFor(a, marks[1], DEFAULTS)) < size(roomFor(a, marks[0], DEFAULTS))); assert.ok(!fitsIn(a, { shape: 'circle', size: 60, angle: 0 }, DEFAULTS, localFrame(s.cast, down(0, 0), [0, 0, 1], 6)));
});
test('upside down or underneath is never in it', () => {
  const f = localFrame(s.cast, down(0, 0), [0, 0, 1], 8); assert.ok(!fitsIn(a, make('post'), DEFAULTS, { point: f.point, normal: mul(f.normal, -1) })); assert.ok(!fitsIn(a, make('post'), DEFAULTS, { ...f, point: mad(f.point, f.normal, -30) }));
});
for (const k of Object.keys(SKULLS)) test(`skull ${k}: it covers the braincase, and all along its edge everything fits and nothing reaches out`, { skip: !present(k) && `${SKULLS[k].file} is not in input/skull/` }, () => {
  const s = load(k), { upIs } = SKULLS[k], a = safeArea(s, upIs), up = fromHead(upIs, [0, 0, 1]); assert.ok(size(a) > 4000 && size(a) < 5600, `${size(a)} mm²`);
  for (const o of [make('post'), make('chamber'), make('chamber', []), make('pedestal', [])]) for (const p of edgePoints(roomFor(a, o, DEFAULTS), 12)) {
    const f = localFrame(s.cast, p, up, o.type === 'post' ? 8 : 11), who = `${o.type} with ${o.feet.length} straps at ${p}`; assert.ok(fitsIn(a, o, DEFAULTS, f, 1), `${who}: ${JSON.stringify(depths(a, o, DEFAULTS, f))}`);
    const d = conform(s.cast, [{ type: o.type, point: f.point, axis: f.normal, feet: o.feet }], { grid: 1 });
    assert.ok(d.feet.every((x) => x.fit.maxGap < 4), `${who}: a strap ${Math.max(...d.feet.map((x) => x.fit.maxGap))} mm off the bone`);
    assert.ok(d.components[0].drop < 10, `${who}: its wall goes ${d.components[0].drop} mm down`);
    for (const x of d.feet) assert.ok(inArea(a, x.endCentre) || edgeAt(a, x.endCentre) > -1.5, `${who}: a strap really ends ${edgeAt(a, x.endCentre)} mm inside`);
  }
});
function edgeAt(a, p) { const [x, y] = toHead(a.up, p); return a.edge[Math.round((y - a.y0) / a.step) * a.nx + Math.round((x - a.x0) / a.step)]; }
