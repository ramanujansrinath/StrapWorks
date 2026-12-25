// Runs the fit off the main thread, so orbiting stays smooth while a foot is being fitted.
import { Skull } from '../src/skull.js';
import { conform } from '../src/conform.js';
import { asHeadpost } from '../src/headpost.js';
import { footMesh, hubMesh, partMesh, withoutOpenings } from '../src/preview.js';

let skull = null;
onmessage = ({ data: m }) => {
  if (m.type === 'skull') { skull = new Skull(m.positions); postMessage({ type: 'ready', token: m.token }); return; }
  try {
    const params = m.quick ? { ...m.params, grid: m.components.length > 1 ? 1.5 : 1 } : m.params;
    const d = asHeadpost(conform(skull.cast, m.components, params));
    if (m.type === 'design') { postMessage({ type: 'design', design: d }); return; }
    const o = m.quick ? { step: 1.2, across: 6, round: 5 } : {};
    const meshes = d.feet.map((_, k) => withoutOpenings(footMesh(d, k, o), d.components)), hub = hubMesh(d);
    const partMeshes = d.components.map((_, k) => partMesh(d, k, m.quick ? 48 : 96));
    const feet = d.feet.map(({ profile, ...f }) => f);
    postMessage({ type: 'preview', id: m.id, quick: m.quick, pose: d.pose, params: d.params, feet, hubFit: d.hubFit, warnings: d.warnings, notes: d.notes, components: d.components, meshes, hub, partMeshes },
      [...meshes, hub, ...partMeshes].flatMap((g) => [g.positions.buffer, g.index.buffer]));
  } catch (e) {
    postMessage({ type: 'error', id: m.id, for: m.type, message: e.message });
  }
};
