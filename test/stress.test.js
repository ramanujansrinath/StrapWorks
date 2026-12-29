// Random layouts of every kind, checked against what must always hold. The exporters get theirs in scripts/stress.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { offAxis } from '../src/components.js';
import { conform, DEFAULTS, localFrame } from '../src/conform.js';
import { fitInputs, checked } from '../src/design.js';
import { MAX_HOLES, moved, restingEnds, stretch } from '../src/handle.js';
import { len, mad, mul, unit } from '../src/vec.js';
import { KINDS, REFUSED, faults, layout, seeded, sites } from './layouts.js';

const skulls = [{ radii: [40, 48, 40], bump: 0.2, step: 1 }, { radii: [30, 40, 30], bump: 0.4, step: 1, hole: { x: 8, y: 8, r: 6 } }].map((o) => { const s = new Skull(syntheticSkull(o)); return { s, at: sites(s) }; });
const fit = (s, f, grid = 1) => conform(s.cast, f.components, { ...f.params, grid }, f.straps);

for (const kind of Object.keys(KINDS)) test(`random layouts: ${kind}`, () => {
  let built = 0;
  skulls.forEach(({ s, at }, k) => { for (let seed = 1; seed <= 6; seed++) {
    const f = fitInputs(layout(kind, seed, at)), what = `skull ${k}, seed ${seed}`; let d;
    try { d = fit(s, f); } catch (e) { assert.match(e.message, REFUSED, what); continue; }
    assert.deepEqual(faults(d, s.cast, f), [], what); built++;
  } });
  assert.ok(built >= 6, `only ${built} of 12 could be built`);
});

test('the same layout gives the same design, also after saving and loading', () => {
  const [{ s, at }] = skulls, positions = (d) => [...d.feet, ...d.straps].flatMap((f) => [...f.holes.map((h) => h.point), f.endCentre]);
  for (const kind of ['mixed', 'crowded']) {
    const j = layout(kind, 3, at), a = fit(s, fitInputs(j)), b = fit(s, fitInputs(checked(JSON.parse(JSON.stringify(j)))));
    assert.deepEqual(positions(b), positions(a)); assert.deepEqual([b.warnings, b.notes, b.pieces], [a.warnings, a.notes, a.pieces]);
  }
});

test('a lone pedestal base or chamber leaning over its strap: no screw under its wall', () => {
  const [{ s }] = skulls, q = localFrame(s.cast, [0, 0, 40], [0, 0, 1]);
  for (const type of ['pedestal', 'chamber']) for (const lean of [0, 0.4, 0.8]) for (const angle of [0, 90, 180]) {
    const d = conform(s.cast, [{ type, point: q.point, axis: unit([lean, 0, 1]), feet: [{ angle, holes: 2, firstGap: 3.5 }] }], { grid: 1 }), [c] = d.components;
    d.feet[0].holes.forEach((h) => assert.ok(offAxis(c, h.point) > c.radius + d.params.csinkDiameter / 2, `${type} leaning ${lean}, strap at ${angle}: ${offAxis(c, h.point)}`));
  }
});

test('a design all around the head is refused in plain words', () => {
  const [{ s }] = skulls, at = (x, z) => { const q = localFrame(s.cast, [x, 0, z], unit([x, 0, z])); return { point: q.point, axis: q.normal }; };
  assert.throws(() => fit(s, { components: [], params: {}, straps: [{ ...at(39.9, 0), angle: 90, holes: 12, interHoleGap: 10 }, { ...at(-39.9, 0), angle: 90, holes: 12, interHoleGap: 10 }] }), REFUSED);
});

test('dragging a strap about at random never breaks it', () => {
  for (const [k, { s, at }] of skulls.entries()) {
    const r = seeded(k + 5), pick = () => at[Math.floor(r() * at.length)]; let strap = { ...pick(), angle: 20, holes: 4 }, turned = 0;
    for (let i = 0; i < 150; i++) {
      const to = pick();
      if (i % 3 === 0) strap = { ...strap, ...moved(strap, to.point, to.normal) };
      else {
        const d = i % 30 === 1 ? (() => { try { return fit(s, fitInputs({ components: [], params: {}, straps: [strap] })); } catch (e) { assert.match(e.message, REFUSED); return null; } })() : null;
        const fixed = d ? restingEnds(d.straps[0], strap, DEFAULTS)[i % 2] : strap.point, next = stretch(s.cast, strap, fixed, to.point, DEFAULTS, { toEnd: i % 2 === 0 });
        if (next) { strap = { ...strap, ...next }; turned++; }
      }
      assert.ok([...strap.point, ...strap.normal, strap.angle].every(Number.isFinite) && Math.abs(len(strap.normal) - 1) < 1e-9, `step ${i}`);
      assert.ok(Number.isInteger(strap.holes) && strap.holes >= 1 && strap.holes <= MAX_HOLES, `step ${i}: ${strap.holes} holes`);
      const t = s.cast(mad(strap.point, strap.normal, 5), mul(strap.normal, -1));        // its middle may be over the craniotomy
      assert.ok((k === 1 && Math.hypot(strap.point[0] - 8, strap.point[1] - 8) < 7) || (t !== null && Math.abs(t - 5) < 0.5), `step ${i}: off the bone at ${strap.point}`);
    }
    assert.ok(turned > 40, `${turned} pulls worked`);
  }
});
