// Tests on one of the real skulls (skulls.js); left out where the scan is not there. One file each, so that they run side by side.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Skull } from '../src/skull.js';
import { conform } from '../src/conform.js';
import { fitInputs } from '../src/design.js';
import { findPlace, guessUp, sitsOn, startPlace } from '../src/place.js';
import { UPS, fromHead, toHead, topOf } from '../src/up.js';
import { dot, len, sub } from '../src/vec.js';
import { KINDS, REFUSED, faults, layout, sites } from './layouts.js';
import { SKULLS, load, present } from './skulls.js';

export function testOn(k) {
  const skip = !present(k) && `${SKULLS[k].file} is not in input/skull/`, { up, upIs } = SKULLS[k];
  let s, at; const ready = () => { s ??= load(k); at ??= sites(s, SKULLS[k]); };
  test(`skull ${k}: is of the right size, the right way round`, { skip }, () => {
    ready(); const size = s.max.map((x, i) => x - s.min[i]);
    assert.ok(Math.max(...size) > 60 && Math.max(...size) < 200, `${size} mm`);
    assert.ok(at.length > 200 && at.filter((f) => f.height > 0.6).length > 80, `${at.length} places`);
  });
  test(`skull ${k}: the top of the head is found, whichever way the file is turned`, { skip }, () => {
    ready(); assert.equal(guessUp(s), upIs);
    const flat = s.geometry.attributes.position.array, few = new Float32Array(flat.length);
    for (const to of UPS) {
      for (let i = 0; i < flat.length; i += 3) few.set(fromHead(to, toHead(upIs, [flat[i], flat[i + 1], flat[i + 2]])), i);
      assert.equal(guessUp(new Skull(few.slice())), to);
    }
  });
  for (const kind of Object.keys(KINDS)) test(`skull ${k}, random layouts: ${kind}`, { skip }, () => {
    ready(); let built = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const f = fitInputs(layout(kind, seed, at)); let d;
      try { d = conform(s.cast, f.components, f.params, f.straps); } catch (e) { assert.match(e.message, REFUSED, `seed ${seed}`); continue; }
      assert.deepEqual(faults(d, s.cast, f), [], `seed ${seed}`); built++;
    }
    assert.ok(built, 'none could be built');
  });
  test(`skull ${k}: a first headpost and a new one find a place`, { skip }, () => {
    ready(); const post = { type: 'post', tilt: [0, 0], turn: 0, feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })) };
    const q = startPlace(s, topOf(s, upIs), post, {}, upIs); assert.ok(q, 'at the start');
    assert.ok(dot(q.normal, up) > 0.8, `on the side: ${q.normal}`); assert.ok(at.some((f) => len(sub(f.point, q.point)) < 6), 'not on the braincase');
    const first = conform(s.cast, [{ type: 'post', point: q.point, axis: q.normal, feet: post.feet }]); assert.deepEqual(first.warnings, []);
    const top = at.reduce((a, b) => (dot(b.point, up) > dot(a.point, up) ? b : a)).point, f = findPlace(s, top, { room: 9, reach: 22, wishes: [() => true] });
    assert.ok(f, 'beside the top'); const d = conform(s.cast, [{ type: 'post', point: f.point, axis: f.normal, feet: post.feet }]); assert.ok(d.feet.every((x) => x.holes.length === 2));
  });
  test(`skull ${k}: a design is recognised as made on it`, { skip }, () => {
    ready(); const j = layout('mixed', 1, at), off = { ...j, components: j.components.map((c) => ({ ...c, point: c.point.map((x) => x * 1.02) })) };
    assert.ok(sitsOn(s.cast, j)); assert.ok(!sitsOn(s.cast, off));
  });
}
