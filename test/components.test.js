import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { DEFAULTS, localFrame } from '../src/conform.js';
import { fitPost as conform } from './one-post.js';
import { HEIGHTS, SPECS, placeHoles, offAxis, screwAxes, sized } from '../src/components.js';
import { footMesh } from '../src/preview.js';
import { sub, dot, len } from '../src/vec.js';

const near = (a, b, t = 1e-3) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < t), `${a} vs ${b}`);
test('placeHoles: least movement, in order, never too close', () => {
  near(placeHoles([10, 16], [], 5.8, 8), [10, 16]);
  near(placeHoles([10, 16], [[15, 40]], 5.8, 8), [9.2, 15]);           // tuck both in: 0.8 + 1
  near(placeHoles([10, 16], [[9, 30]], 5.8, 8), [9, 30]);
  near(placeHoles([10, 16, 22], [[14, 24]], 5.8, 8), [10, 24, 29.8].map((x, i) => [8.2, 14, 24][i])); // 1.8 + 2 + 2
  near(placeHoles([10], [[5, 12]], 5.8, 8), [12]);                       // inward would hit the hub
  const r = placeHoles([10, 16, 22, 28], [[12, 36], [40, 60]], 5.8, 8);
  assert.ok(r.every((x, i) => (!i || x - r[i - 1] >= 5.8 - 1e-6) && !(x > 12.001 && x < 35.999) && !(x > 40.001 && x < 59.999)), `${r}`);
});

const s = new Skull(syntheticSkull({ radii: [40, 48, 40], bump: 0.2 }));
const f = localFrame(s.cast, [0, 0, 45], [0, 0, 1]);
const at = (type, x, y, more) => { const q = localFrame(s.cast, [x, y, 40], [x / 40, y / 48, 0.8]); return { type, point: q.point, axis: q.normal, ...more }; };
const feet = [90, -30, -150].map((angle) => ({ angle, holes: 2 }));
const run = (parts, o) => conform(s.cast, { point: f.point, axis: f.normal }, feet, o, parts);

test('a chamber on a foot: screws clear it and the foot carries on past it', () => {
  const d = run([at('chamber', 0, 21)]), c = d.components[1], foot = d.feet[0];
  assert.equal(c.attached, true);
  for (const x of d.feet) for (const h of x.holes) assert.ok(offAxis(c, h.point) >= 12 + 3.3 - 0.05, `${offAxis(c, h.point)}`);
  assert.ok(foot.endArc > 30, `${foot.endArc}`);
  assert.ok(d.notes.some((t) => t.startsWith('headpost 1 strap 1: moved hole')));
  near(d.feet[1].holes.map((h) => h.arc), [11.031, 17]);               // other feet untouched
  assert.ok(footMesh(d, 0).positions.every(Number.isFinite));
  // wall stands on the skull: nothing under z = 0 except where the bone falls away
  assert.ok(c.drop > 0.5 && c.drop < 4, `${c.drop}`);
});

test('a foot that stops beside a pedestal base is run into it', () => {
  const d = run([at('pedestal', 0, 27)]), foot = d.feet[0];
  assert.equal(d.components[1].attached, true);
  assert.ok(foot.endArc >= foot.holes[1].arc);
  assert.equal(d.components[1].screwAxes.length, 8);
  for (const a of d.components[1].screwAxes) assert.ok(Math.abs(Math.acos(dot(a.dir, d.components[1].axis)) * 180 / Math.PI - 15) < 1e-6);
});

test('another height: groove and screw holes stay in place as seen from the top, and nothing else of the fit changes', () => {
  assert.equal(sized('chamber'), SPECS.chamber); assert.equal(sized('pedestal', 4.775), SPECS.pedestal);
  const top = (c) => c.wall.map(([r, z]) => [r, c.height - z]).flat(), frame = { base: [0, 0, 0], axis: [0, 0, 1], xref: [1, 0, 0] };
  const exits = (c) => screwAxes({ ...c, ...frame }).flatMap(({ point: p, dir: u }) => [0, 1].map((k) => p[k] + u[k] * c.height / u[2]));
  for (const h of HEIGHTS.chamber) { near(top(sized('chamber', h)), top(SPECS.chamber)); assert.ok(Math.min(...sized('chamber', h).wall.map((w) => w[1])) > DEFAULTS.footThickness + DEFAULTS.filletRadius); }
  for (const h of HEIGHTS.pedestal) {
    const c = sized('pedestal', h); near(exits(c), exits(SPECS.pedestal));
    assert.ok(2 * c.screws.radius * Math.sin(Math.PI / 8) > c.screws.diameter + 1, 'metal between the holes at the bottom');
  }
  const parts = (a, b) => [at('chamber', 0, 21, a), at('pedestal', 0, -24, b)], was = run(parts()), d = run(parts({ height: 25 }, { height: 9 }));
  assert.deepEqual(d.components.map((c) => c.height), [4.775, 25, 9]); near(d.components[1].base, was.components[1].base);
  assert.deepEqual(d.feet.map((x) => x.holes.map((q) => q.point)), was.feet.map((x) => x.holes.map((q) => q.point)));
  assert.ok(Math.abs(d.components[2].centreHeight - was.components[2].centreHeight - 9 + 4.775) < 0.01);
});

test('a part no foot reaches is reported; with none, nothing changes', () => {
  assert.ok(run([at('chamber', 26, 22)]).warnings.some((w) => /chamber 1: not joined/.test(w)));
  const a = run([]), b = conform(s.cast, { point: f.point, axis: f.normal }, feet);
  assert.ok(len(sub(a.feet[0].endCentre, b.feet[0].endCentre)) < 1e-12 && a.notes.length === 0);
});

test('moving a chamber along a foot never leaves a screw under it', () => {
  for (let y = 16; y <= 36; y += 2) {
    const d = run([at('chamber', 2, y)], { grid: 1 }), c = d.components[1];
    for (const x of d.feet) x.holes.forEach((h, i) => {
      assert.ok(offAxis(c, h.point) > 15.2, `y ${y}: ${offAxis(c, h.point)}`);
      if (i) assert.ok(h.arc - x.holes[i - 1].arc > DEFAULTS.csinkDiameter + 0.29);
    });
  }
});

test('preview: a part on its own', async () => {
  const { partMesh } = await import('../src/preview.js');
  const d = run([at('chamber', 0, 21)]);
  const m = partMesh(d, 1);
  assert.ok(m.positions.every(Number.isFinite) && Math.max(...m.index) < m.positions.length / 3);
});

test('a chamber right beside the post is reported', () => {
  assert.ok(run([at('chamber', 0, 13)]).warnings.some((w) => /chamber 1: headpost 1 is in the way/.test(w)));
  assert.ok(!run([at('chamber', 0, 24)]).warnings.some((w) => /in the way/.test(w)));
});

test('screws with no room are dropped and reported; the foot still joins the part', () => {
  near(placeHoles([10, 16, 22], [[17, Infinity]], 5.8, 8), [10, 16]);
  near(placeHoles([10, 16], [[5, Infinity]], 5.8, 8), []);
  const parts = [at('chamber', 0, 20), at('chamber', 2, 43)];              // nowhere to go but far down the side
  const d = conform(s.cast, { point: f.point, axis: f.normal }, [{ angle: 90, holes: 6 }, { angle: -90, holes: 2 }], {}, parts);
  assert.ok(d.feet[0].holes.length < 6);
  assert.ok(d.warnings.some((w) => /^headpost 1 strap 1: no room for \d of its 6 screws/.test(w)), `${d.warnings}`);
  assert.equal(d.components[1].attached, true);
  assert.ok(footMesh(d, 0).positions.every(Number.isFinite));
});

test('a foot pushed far out is fitted to the bone all the way to its tip', () => {
  for (const y of [18, 22, 26]) for (const x of [-6, 5]) {
    const d = conform(s.cast, { point: f.point, axis: f.normal }, [{ angle: 90, holes: 4 }, { angle: 200, holes: 3 }], { grid: 1 }, [at('chamber', x, y), at('pedestal', -20, -8)]);
    d.feet.forEach((k, i) => assert.ok(k.endArc <= d.sampled[i][1], `${k.endArc} > ${d.sampled[i][1]}`));
  }
});

test('centre height is the distance from the bone to the flat top', () => {
  const ball = new Skull(syntheticSkull({ radii: [40, 40, 40], bump: 0 })), q = localFrame(ball.cast, [0, 0, 45], [0, 0, 1]);
  const p = localFrame(ball.cast, [0, 24, 32], [0, 0.6, 0.8]);
  const c = conform(ball.cast, { point: q.point, axis: q.normal }, feet, {}, [{ type: 'chamber', point: p.point, axis: [0, 0.6, 0.8] }]).components[1];
  // the bore's edge (r 10) is the highest skull under the wall: 40 - sqrt(40^2 - 10^2) = 1.27 below the centre
  assert.ok(Math.abs(c.centreHeight - (15 - 1.27 + 0.05)) < 0.1, `${c.centreHeight}`);
});

test('preview parts have a bottom face lying on the shared underside', async () => {
  const { partMesh, hubMesh } = await import('../src/preview.js');
  const d = run([at('chamber', 0, 24), at('pedestal', -20, -12)]);
  const area = (m, axis, base, lo, hi) => {      // seen along the axis, faces on the underside only
    let sum = 0; const P = m.positions, p = (i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    const on = (q) => { const [a, b] = d.surface.param(q); return len(sub(d.surface.S(a, b), q)) < 0.02; };
    for (let i = 0; i < m.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => p(m.index[i + k]));
      if (![a, b, c].every(on)) continue;
      const u = sub(b, a), v = sub(c, a); sum += Math.abs(dot([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], axis)) / 2;
    }
    return sum;
  };
  const [, c, b] = d.components;
  assert.ok(Math.abs(area(partMesh(d, 1), c.axis) / (Math.PI * (144 - 100)) - 1) < 0.01);
  assert.ok(Math.abs(area(partMesh(d, 2), b.axis) / (Math.PI * 100) - 1) < 0.01);
  assert.ok(Math.abs(area(hubMesh(d, 0), d.components[0].axis) / (Math.PI * 6.35 ** 2) - 1) < 0.01);
});

const legs = (d, k) => d.feet.filter((f) => f.part === k);
test('feet of a chamber: gaps are measured from its wall, and it can stand alone', () => {
  const d = run([at('chamber', 26, 22, { feet: [{ angle: 60, holes: 2 }, { angle: -10, holes: 1, firstGap: 6 }] })]);
  const [a, b] = legs(d, 1);
  near(a.holes.map((h) => h.arc), [12 + 4.681, 12 + 4.681 + 5.969]); near(b.holes.map((h) => h.arc), [18]);
  assert.equal(d.components[1].attached, false);
  assert.ok(d.notes.some((t) => /chamber 1: separate from headpost 1/.test(t)) && !d.warnings.some((t) => /not joined/.test(t)));
  near(d.feet[0].holes.map((h) => h.arc), [11.031, 17]);
  assert.ok(footMesh(d, 3).positions.every(Number.isFinite));
  assert.ok(d.feet.every((f, i) => f.endArc <= d.sampled[i][1]));
});

test('crossing feet: every screw keeps its distance, and the two become one piece', () => {
  for (let angle = -170; angle < 180; angle += 14) {
    const c = at('chamber', 26, 14, { feet: [{ angle, holes: 3 }, { angle: angle + 70, holes: 2 }] });
    const d = conform(s.cast, { point: f.point, axis: f.normal }, [{ angle: 90, holes: 4 }, { angle: -20, holes: 3 }, { angle: -150, holes: 2 }], { grid: 1 }, [c]);
    const all = d.feet.flatMap((q, i) => q.holes.map((h) => ({ i, own: q.part, p: h.point })));
    for (const a of all) for (const b of all) if (a.i < b.i && b.own !== 0) assert.ok(len(sub(a.p, b.p)) > DEFAULTS.csinkDiameter + 1.45, `${angle}: ${len(sub(a.p, b.p))}`);
    for (const h of all) assert.ok(offAxis(d.components[1], h.p) > 15.2, `${angle}`);
    assert.ok(!d.warnings.some((w) => /countersinks overlap/.test(w)), `${angle} ${d.warnings}`);
  }
  // straight at the headpost's foot
  const d = run([at('chamber', 24, 14, { feet: [{ angle: 180, holes: 3 }] })]);
  assert.equal(d.components[1].attached, true);
});
