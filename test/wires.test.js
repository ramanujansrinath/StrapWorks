// Wires on the skull and screws in the straps: both only for looks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checked, fitInputs } from '../src/design.js';
import { DEFAULTS, localFrame } from '../src/conform.js';
import { craniotomyWarnings } from '../src/craniotomy.js';
import { HEAD_R, headTop, isOut, setScrew, withoutScrews } from '../src/screws.js';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { COLORS, lengthOf, partAt, soundWire, wirePath, wireWarnings } from '../src/wire.js';
import { fit, read } from './designs.js';
import { len, mul, sub, unit } from '../src/vec.js';

const R = 40, s = new Skull(syntheticSkull({ radii: [R, R, R], bump: 0 }));
const at = (x, y, z) => { const f = localFrame(s.cast, mul(unit([x, y, z]), R), unit([x, y, z])); return { point: f.point, normal: f.normal }; };
const wire = (points, more) => ({ points, color: '#0072b2', width: 1, ...more });
test('a wire goes through its points and lies on the bone in between, however far apart they are', () => {
  for (const points of [[at(0, 0, 1), at(1, 0, 1)], [at(-1, 0, 0.4), at(1, 0.2, 0.5)], [at(0, 0, 1), at(0.3, 0.3, 1), at(0.3, -0.5, 1), at(1, 0, 0.5)]]) {
    const path = wirePath(s.cast, wire(points)), off = path.map((q) => len(q.point) - R - 0.5);
    assert.ok(Math.max(...off.map(Math.abs)) < 0.12, `${Math.min(...off)} to ${Math.max(...off)}`);
    for (const q of points) assert.ok(Math.min(...path.map((p) => len(sub(p.point, q.point)))) < 0.75);
    assert.ok(path.every((q, i) => !i || len(sub(q.point, path[i - 1].point)) < 1.5), 'no gaps');
  }
});
test('a wire goes straight on over a hole', () => {
  const holed = (o, d, far) => { const t = s.cast(o, d, far); return t !== null && Math.hypot(o[0] + d[0] * t, o[1] + d[1] * t) < 5 ? null : t; };
  const path = wirePath(holed, wire([at(-0.5, 0, 1), at(0.5, 0, 1)])); assert.ok(path.every((q) => Math.abs(len(q.point) - R - 0.5) < 1.5));
});
test('length, and which stretch is nearest', () => {
  const path = wirePath(s.cast, wire([at(0, 0, 1), at(1, 0, 1), at(1, 0, 0)])); assert.ok(Math.abs(lengthOf(path) - (R + 0.5) * Math.PI / 2) < 0.5);
  assert.deepEqual([at(0.4, 0, 1), at(1, 0, 0.4)].map((q) => partAt(path, q.point)), [0, 1]);
});
test('wires and removed screws are saved, refused when damaged, and never reach the fit or the exports', () => {
  const plain = read('parts').design, j = JSON.parse(JSON.stringify(plain)); assert.deepEqual(checked(JSON.parse(JSON.stringify(plain))).wires, []);
  j.wires = [wire([at(0, 0, 1), at(1, 0, 1)])]; j.components[0].feet[0].noScrew = [1]; assert.deepEqual(checked(JSON.parse(JSON.stringify(j))), j);
  assert.deepEqual(fitInputs(j), fitInputs(plain));
  for (const bad of [{ color: 'red' }, { width: 0 }, { points: [at(0, 0, 1)] }, { points: [{}, {}] }]) assert.throws(() => checked({ ...j, wires: [{ ...j.wires[0], ...bad }] }), /wire is incomplete/);
  assert.ok(COLORS.every(([, color]) => soundWire({ ...j.wires[0], color })));
});
test('a wire under a strap or a headpost gets a warning, one beside them does not', () => {
  const d = fit(read('midline')), f = d.feet[0], P = d.params, line = (x) => [-8, 0, 8].map((k) => ({ point: f.profile[Math.floor(f.profile.length * x)].map((v, i) => v + f.side[i] * k) }));
  assert.deepEqual(wireWarnings([line(0.8)], { ...d, params: P }), [`wire 1: runs under ${f.label}`]);
  assert.deepEqual(wireWarnings([[{ point: [0, 0, -40] }, { point: [5, 0, -40] }]], d), []);
  assert.ok(wireWarnings([[{ point: d.components[0].base }]], d).includes('wire 1: runs under headpost 1'));
});

test('a screw can be taken out and put back', () => {
  const f = {}; setScrew(f, 2, false); setScrew(f, 0, false); setScrew(f, 0, false); assert.deepEqual(f.noScrew, [0, 2]); assert.ok(isOut(f, 2) && !isOut(f, 1));
  setScrew(f, 2, true); setScrew(f, 0, true); assert.deepEqual(f, {}); assert.equal(isOut(undefined, 0), false);
});
test('without a screw there are no warnings about it, those about the hole itself stay', () => {
  const ws = ['headpost 1 strap 1 hole 1: only 1.2 mm of bone under the screw', 'headpost 1 strap 1 hole 1: skull curves sharply here, countersink is 0.40 mm short on one side', 'headpost 1 strap 1 hole 2: 6 mm driver hits a chamber'];
  assert.deepEqual(withoutScrews(ws, new Set(['headpost 1 strap 1 hole 1'])), ws.slice(1));
  const d = fit(read('midline')), h = d.feet[0].holes[1], k = { shape: 'circle', size: 2, point: h.point, normal: h.normal }, sk = new Skull(syntheticSkull(read('midline').skull));
  assert.match(craniotomyWarnings(sk.cast, d, [k]).join(), /strap 1 hole 2: is on craniotomy 1/); h.out = true;
  assert.deepEqual(craniotomyWarnings(sk.cast, d, [k]), ['headpost 1 strap 1: crosses craniotomy 1']);
});
test('the model screw has the size of the real one, and its head rests in the countersink', () => {
  const { positions: p } = JSON.parse(fs.readFileSync(new URL('../src/screw.json', import.meta.url))), z = p.filter((_, i) => i % 3 === 2), r = z.map((v, i) => [Math.hypot(p[3 * i], p[3 * i + 1]), v]);
  assert.ok(Math.max(...z) === 0 && Math.min(...z) === -7); assert.ok(Math.abs(Math.max(...r.map((q) => q[0])) - HEAD_R) < 0.01);
  assert.ok(Math.abs(Math.max(...r.filter((q) => q[1] < -2).map((q) => q[0])) - 1.35) < 0.01);
  const P = DEFAULTS, k = Math.tan(P.csinkAngle / 360 * Math.PI), wide = (h) => Math.max(P.holeDiameter / 2, P.csinkDiameter / 2 - (P.footThickness - h) * k), top = headTop(P);
  assert.ok(r.every(([x, v]) => x <= wide(top + v) + 1e-3), 'it nowhere cuts into the strap'); assert.ok(top < P.footThickness && top > P.footThickness - 0.4);
});
