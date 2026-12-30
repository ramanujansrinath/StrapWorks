import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { localFrame } from '../src/conform.js';
import { fitPost as conform } from './one-post.js';
import { sub, dot, len, cross } from '../src/vec.js';

const UP = [0, 0, 1];
const three = [90, -30, -150].map((angle) => ({ angle, holes: 2 }));
const run = (skullOpts, feet = three, opts = {}, at = [0, 0, 40], axis = null) => {
  const s = new Skull(syntheticSkull(skullOpts));
  const f = localFrame(s.cast, at, UP);
  return { s, d: conform(s.cast, { point: f.point, axis: axis ?? f.normal }, feet, opts) };
};

test('sphere: underside radius, thickness and arc-length holes are exact', () => {
  const R = 40, { d } = run({ radii: [R, R, R], step: 0.5 });
  const r = d.patch.bottom.map(len);
  assert.ok(Math.max(...r) - R < 0.07 && Math.min(...r) - R > 0.03, `${Math.min(...r)} ${Math.max(...r)}`);
  d.patch.top.forEach((p, i) => assert.ok(Math.abs(len(sub(p, d.patch.bottom[i])) - 1.651) < 1e-9));
  for (const f of d.feet) f.holes.forEach((h, i) => {
    const ang = Math.acos(dot(h.point, d.components[0].base) / (len(h.point) * len(d.components[0].base)));
    assert.ok(Math.abs(ang * len(h.point) - (11.031 + 5.969 * i)) < 0.02);
    assert.ok(Math.abs(dot(h.normal, h.point) / len(h.point) - 1) < 1e-4);
    assert.ok(Math.abs(h.boneThickness - 3) < 0.03);
  });
});

test('holes stay in the foot plane, at the requested angle', () => {
  const { d } = run({ bump: 0.4 }, [0, 77, 200].map((angle, i) => ({ angle, holes: i + 1 })), {}, [6, 10, 40]);
  assert.deepEqual(d.feet.map((f) => f.holes.length), [1, 2, 3]);
  for (const f of d.feet) for (const h of f.holes) {
    const r = sub(h.point, d.components[0].base);
    assert.ok(Math.abs(dot(r, f.side)) < 1e-6);
    const y = cross(d.components[0].axis, d.components[0].xref);
    const a = Math.atan2(dot(r, y), dot(r, d.components[0].xref)) * 180 / Math.PI;
    assert.ok(Math.abs(((a - f.angle + 540) % 360) - 180) < 1e-3);
  }
});

test('bumpy skull: foot bridges bumps and never cuts bone', () => {
  const { d } = run({ bump: 0.6 });
  for (const f of [...d.feet.map((x) => x.fit), d.components[0].fit]) {
    assert.ok(f.penetration < 0.01, `penetration ${f.penetration}`);
    assert.ok(f.maxGap < 1.5, `gap ${f.maxGap}`);
    assert.equal(f.bridgedFraction, 0);
  }
});

test('craniotomy is bridged and only its hole is flagged', () => {
  const plain = run({}).d;
  const { d } = run({ hole: { x: 0, y: 17.5, r: 4 } });
  assert.deepEqual(d.feet[0].holes.map((h) => h.supported), [true, false]);
  for (const f of d.feet.slice(1)) assert.ok(f.holes.every((h) => h.supported));
  assert.ok(d.warnings.some((w) => w.startsWith('headpost 1 strap 1 hole 2')));
  const drift = len(sub(d.feet[0].holes[1].point, plain.feet[0].holes[1].point));
  assert.ok(drift < 0.4, `bridge drift ${drift}`);
});

test('long feet on a steep small skull, and a tilted post', () => {
  const t = 15 * Math.PI / 180;
  const { d } = run({ radii: [28, 36, 28] }, [{ angle: 0, holes: 4 }, { angle: 30, holes: 2 }], {}, [0, 0, 40],
    [Math.sin(t), 0, Math.cos(t)]);
  assert.ok(d.feet[0].fit.penetration < 0.02);
  assert.ok(dot(d.feet[0].holes[3].normal, UP) < 0.75);
});

test('steeper tilt makes the driver hit the post', () => {
  const t = 30 * Math.PI / 180;
  const { d } = run({}, [{ angle: 0, holes: 1 }], {}, [0, 0, 40], [Math.sin(t), 0, Math.cos(t)]);
  assert.ok(d.warnings.some((w) => /no straight driver|driver hits/.test(w)));
});

test('feet too close together: colliding screws are reported', () => {
  const { d } = run({}, [{ angle: 0, holes: 1 }, { angle: 20, holes: 1 }]);
  assert.ok(d.warnings.some((w) => /countersinks overlap/.test(w)));
  assert.ok(!run({}).d.warnings.some((w) => /overlap/.test(w)));
});

test('per-foot gaps set hole positions; others keep the defaults', () => {
  const { d } = run({ bump: 0.3 }, [
    { angle: 10, holes: 4, firstGap: 6, interHoleGap: 7, lastGap: 9 },
    { angle: 95, holes: 2, interHoleGap: 8 }, { angle: 200, holes: 2, lastGap: 10 }, { angle: 290, holes: 2 }]);
  const want = [[12.35, 19.35, 26.35, 35.35], [11.031, 19.031], [11.031, 21.031], [11.031, 17]];
  d.feet.forEach((f, i) => f.holes.forEach((h, j) => assert.ok(Math.abs(h.arc - want[i][j]) < 1e-6)));
  // measured along the finished profile
  const pr = d.feet[0].profile;
  const L = pr.slice(1).reduce((a, p, i) => a + len(sub(p, pr[i])), 0);
  assert.ok(Math.abs(L - 35.35) < 0.05, `${L}`);
  const tight = run({}, [{ angle: 0, holes: 2, lastGap: 4 }]).d;
  assert.ok(tight.warnings.some((w) => /countersinks overlap/.test(w)));
});

test('a foot spans a sharp valley instead of folding into it', () => {
  // flat bone meeting a 45 degree wall at x = 12
  const z = (x) => (x > 12 ? x - 12 : 0), t = [];
  for (let x = -30; x < 40; x += 1) for (let y = -30; y < 30; y += 1) {
    const p = (a, b) => [a, b, z(a)];
    t.push(...p(x, y), ...p(x + 1, y), ...p(x + 1, y + 1), ...p(x, y), ...p(x + 1, y + 1), ...p(x, y + 1));
  }
  const s = new Skull(new Float32Array(t));
  const d = conform(s.cast, { point: [0, 0, 0], axis: UP }, [{ angle: 0, holes: 2 }, { angle: 180, holes: 2 }]);
  assert.ok(d.feet[0].minStretch > 0.6, `${d.feet[0].minStretch}`);
  assert.ok(d.feet[0].fit.penetration < 0.02, `${d.feet[0].fit.penetration}`);
  assert.ok(d.feet[0].fit.maxGap > 0.4 && d.feet[1].fit.maxGap < 0.15);
});

test('thin bone under a screw is reported', () => {
  const thin = (o) => run({ thickness: 1.5 }, three, o).d.warnings.filter((w) => /mm of bone/.test(w)).length;
  assert.equal(thin({}), 6);
  assert.equal(thin({ minBone: 1 }), 0);
});
