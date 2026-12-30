// Runs the fit off the main thread, so orbiting stays smooth while a strap is being fitted.
import { Skull } from '../src/skull.js';
import { conform } from '../src/conform.js';
import { bodyMesh, footMesh, strapMesh, withoutOpenings } from '../src/preview.js';
import { restingEnds } from '../src/handle.js';

/** The middle line of a strap, about every mm. */
const thin = (p) => p.filter((_, i) => i % 5 === 0 || i === p.length - 1);

let skull = null;
onmessage = ({ data: m }) => {
  if (m.type === 'skull') { skull = new Skull(m.positions); postMessage({ type: 'ready', token: m.token }); return; }
  try {
    const params = m.quick ? { ...m.params, grid: m.components.length + m.straps.length > 1 ? 1.5 : 1 } : m.params, d = conform(skull.cast, m.components, params, m.straps);
    if (m.type === 'design') { postMessage({ type: 'design', design: d }); return; }
    const o = m.quick ? { step: 1.2, across: 6, round: 5 } : {};
    const straps = d.feet.map((_, k) => withoutOpenings(footMesh(d, k, o), d.components)), bodies = d.components.map((_, k) => bodyMesh(d, k, m.quick));
    const free = d.straps.map((f) => withoutOpenings(strapMesh(d, f, o), d.components));
    postMessage({ type: 'preview', id: m.id, quick: m.quick, params: d.params, components: d.components, feet: d.feet.map(({ profile, ...f }) => ({ ...f, line: thin(profile) })), free: d.straps.map(({ profile, ...f }, k) => ({ ...f, line: thin(profile), ends: restingEnds({ ...f, profile }, m.straps[k], d.params) })), warnings: d.warnings, notes: d.notes, straps, bodies, freeMeshes: free },
      [...straps, ...bodies, ...free].flatMap((g) => [g.positions.buffer, g.index.buffer]));
  } catch (e) {
    postMessage({ type: 'error', id: m.id, for: m.type, message: e.message });
  }
};
