// Runs the fit off the main thread, so orbiting stays smooth while a strap is being fitted.
import { Skull } from '../src/skull.js';
import { conform } from '../src/conform.js';
import { bodyMesh, footMesh, withoutOpenings } from '../src/preview.js';

let skull = null;
onmessage = ({ data: m }) => {
  if (m.type === 'skull') { skull = new Skull(m.positions); postMessage({ type: 'ready', token: m.token }); return; }
  try {
    const params = m.quick ? { ...m.params, grid: m.components.length > 1 ? 1.5 : 1 } : m.params, d = conform(skull.cast, m.components, params);
    if (m.type === 'design') { postMessage({ type: 'design', design: d }); return; }
    const o = m.quick ? { step: 1.2, across: 6, round: 5 } : {};
    const straps = d.feet.map((_, k) => withoutOpenings(footMesh(d, k, o), d.components)), bodies = d.components.map((_, k) => bodyMesh(d, k, m.quick));
    postMessage({ type: 'preview', id: m.id, quick: m.quick, params: d.params, components: d.components, feet: d.feet.map(({ profile, ...f }) => f), warnings: d.warnings, notes: d.notes, straps, bodies },
      [...straps, ...bodies].flatMap((g) => [g.positions.buffer, g.index.buffer]));
  } catch (e) {
    postMessage({ type: 'error', id: m.id, for: m.type, message: e.message });
  }
};
