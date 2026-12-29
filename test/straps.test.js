// Free straps: straight, round at both ends, belonging to no component.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { DEFAULTS, conform, localFrame } from '../src/conform.js';
import { offAxis, placeAnyHoles } from '../src/components.js';
import { fitInputs, checked } from '../src/design.js';
import { strapMesh } from '../src/preview.js';
import { dot, len, mad, sub } from '../src/vec.js';

const s = new Skull(syntheticSkull({ radii: [40, 48, 40], bump: 0.2 }));
const spot = (x, y) => { const z = Math.sqrt(Math.max(0.05, 1 - (x / 40) ** 2 - (y / 48) ** 2)); return localFrame(s.cast, [x, y, 40 * z], [x / 1600, y / 2304, z / 40]); };
const strap = (x, y, angle, holes, more = {}) => { const q = spot(x, y); return { point: q.point, axis: q.normal, angle, holes, ...more }; };
const at = (type, x, y, feet = []) => { const q = spot(x, y); return { type, point: q.point, axis: q.normal, feet }; };
const go = (parts, straps, o = {}) => conform(s.cast, parts, { grid: 1, ...o }, straps);
const near = (a, b, tol = 1e-6) => { assert.equal(a.length, b.length); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < tol, `${a} is not ${b}`)); };
const arcs = (f) => f.holes.map((h) => h.arc);

/** What must hold for every free strap. */
function sound(d, what) {
  const all = [...d.feet, ...d.straps].flatMap((f, i) => f.holes.map((h) => ({ i, free: !('part' in f), h })));
  for (const f of d.straps) {
    assert.ok(f.profile.every((p) => Math.abs(dot(sub(p, f.point), f.side)) < 1e-6), `${what}: not straight`);
    assert.ok(f.startArc <= (arcs(f)[0] ?? 0) + 1e-9 && f.endArc >= (arcs(f).at(-1) ?? 0) - 1e-9, `${what}: a screw past the end`);
    assert.ok(f.fit.penetration < 0.02, `${what}: ${f.fit.penetration} into bone`);
    for (const h of f.holes) {
      const hit = s.cast(mad(h.point, h.normal, 5), h.normal.map((x) => -x));
      assert.ok(hit !== null && hit - 5 > -0.02 && hit - 5 < 0.6, `${what}: ${hit} off the bone`);
      d.components.forEach((c) => assert.ok(offAxis(c, h.point) > c.radius + 3.2, `${what}: screw under ${c.label}`));
    }
  }
  for (const a of all) for (const b of all) if (a.i < b.i && b.free) assert.ok(len(sub(a.h.point, b.h.point)) > DEFAULTS.csinkDiameter + 1.45, `${what}: screws ${len(sub(a.h.point, b.h.point))} mm apart`);
}

test('on its own: evenly spaced about its middle, as long as the one in the reference folder', () => {
  const d = go([], [strap(0, 0, 30, 5)]), [f] = d.straps;
  sound(d, 'alone'); near(arcs(f), [-14, -7, 0, 7, 14]);
  assert.deepEqual([f.startArc, f.endArc, d.pieces, d.feet, d.components, f.label], [-14, 14, 1, [], [], 'strap 1']);
  assert.ok(Math.abs(f.endArc - f.startArc + d.params.footWidth - 35) < 0.2);
  assert.deepEqual(d.warnings, []); assert.deepEqual(d.notes, []);
  near(arcs(go([], [strap(0, 0, 30, 4, { interHoleGap: 9 })]).straps[0]), [-13.5, -4.5, 4.5, 13.5]);
});

test('turned by half a circle it is the same strap', () => {
  const [a, b] = [20, 200].map((angle) => go([], [strap(10, -8, angle, 4)]).straps[0]);
  a.holes.forEach((h, i) => assert.ok(len(sub(h.point, b.holes[3 - i].point)) < 0.02));
  assert.ok(len(sub(a.startCentre, b.endCentre)) < 0.02);
});

test('the mesh is closed, and as long and thick as it should be', () => {
  const d = go([], [strap(5, 5, 70, 5)], { grid: 0.5 }), [f] = d.straps, m = strapMesh(d, f), P = m.positions, edges = new Map();
  const id = (i) => [0, 1, 2].map((k) => Math.round(P[3 * i + k] * 500)).join();
  for (let i = 0; i < m.index.length; i += 3) {
    const t = [0, 1, 2].map((k) => id(m.index[i + k])); if (new Set(t).size < 3) continue;
    for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) ?? 0) + 1); }
  }
  for (const [e, n] of edges) assert.equal(edges.get(e.split('|').reverse().join('|')) ?? 0, n, 'open edge');
  const w = d.params.footWidth, flat = (28 * w + Math.PI * w * w / 4) * d.params.footThickness;
  assert.ok(m.volume > flat * 0.98 && m.volume < flat * 1.08, `${m.volume} for ${flat}`);
});

test('screws make way for components and for screws already there; the ends stay', () => {
  const parts = [at('post', 0, 0, [{ angle: 90, holes: 3 }]), at('chamber', 24, 10)];
  const bare = go(parts, []);
  for (let angle = 0; angle < 180; angle += 15) for (const [x, y] of [[0, 18], [12, 12], [-10, 4]]) {
    const d = go(parts, [strap(x, y, angle, 4)]), what = `${x},${y} at ${angle}`;
    sound(d, what);
    assert.ok(d.straps[0].startArc <= -10.5 && d.straps[0].endArc >= 10.5, what);
    d.feet[0].holes.forEach((h, i) => assert.ok(len(sub(h.point, bare.feet[0].holes[i].point)) < 0.1, `${what}: moved a component's own screw`));
  }
});

test('straps crossing each other as T, Y and X are one piece, with their screws apart', () => {
  for (const [what, list] of Object.entries({
    T: [strap(0, 0, 0, 5), strap(0, 14, 90, 5)], X: [strap(0, 0, 0, 5), strap(0, 0, 90, 5)],
    Y: [strap(0, 9, 90, 3), strap(8, -5, -30, 3), strap(-8, -5, 210, 3)],
  })) { const d = go([], list); sound(d, what); assert.equal(d.pieces, 1, what); assert.ok(d.straps.every((f) => f.joined && f.holes.length > 1), what); assert.ok(!d.warnings.length, `${what}: ${d.warnings}`); }
  assert.equal(go([], [strap(-12, 0, 90, 3), strap(12, 0, 90, 3)]).pieces, 2);
});

test('a strap joins two components, and is run into them', () => {
  const parts = [at('post', -17, 0, [{ angle: 180, holes: 2 }]), at('chamber', 19, 0)], apart = go(parts, []);
  assert.ok(apart.warnings.some((w) => /chamber 1: not joined/.test(w)) && apart.pieces === 2);
  const d = go(parts, [strap(-2, 0, 0, 3)]), [f] = d.straps;
  sound(d, 'between'); assert.equal(d.pieces, 1); assert.ok(d.components[1].attached && !d.warnings.some((w) => /not joined|no screws/.test(w)), `${d.warnings}`);
  assert.ok(offAxis(d.components[0], f.startCentre) < 1 && offAxis(d.components[1], f.endCentre) < 1, 'ends inside both');
});

test('screws that do not fit are left out and noted; a strap without any is reported', () => {
  const d = go([at('chamber', 0, 0)], [strap(0, 14, 90, 5)]);
  sound(d, 'end under a chamber'); assert.ok(d.straps[0].lost > 0 && d.notes.some((n) => /strap 1: \d of its 5 screws fit.*chamber 1/.test(n)), `${d.notes}`);
  const none = go([at('chamber', 0, 0)], [strap(0, 0, 90, 1)]);
  assert.ok(none.warnings.some((w) => /strap 1: no screws hold it/.test(w)), `${none.warnings}`);
});

test('placeAnyHoles leaves out whichever screw is in the way', () => {
  assert.deepEqual(placeAnyHoles([-7, 0, 7], [[-20, -2], [8, Infinity]], 5.8, -10), { arcs: [0, 7], kept: [1, 2] });
  assert.deepEqual(placeAnyHoles([-7, 0, 7], [], 5.8, -10), { arcs: [-7, 0, 7], kept: [0, 1, 2] });
  assert.deepEqual(placeAnyHoles([0], [[-50, Infinity]], 5.8, -3), { arcs: [], kept: [] });
});

test('impossible straps are refused, and a design keeps its straps when saved', () => {
  for (const bad of [{ holes: 0 }, { holes: 2.5 }, { interHoleGap: -1 }]) assert.throws(() => go([], [{ ...strap(0, 0, 0, 2), ...bad }]), /hole|gap/i);
  assert.throws(() => go([], []), /nothing to build/);
  const j = { app: 'strapworks', version: 3, components: [], straps: [{ point: [0, 0, 40], normal: [0, 0, 1], angle: 12, holes: 3 }], craniotomies: [], arrays: [], params: {} };
  const d = checked(JSON.parse(JSON.stringify(j)));
  assert.deepEqual(d.straps, j.straps); assert.deepEqual(fitInputs(d).straps, [{ point: [0, 0, 40], axis: [0, 0, 1], angle: 12, holes: 3 }]);
});
