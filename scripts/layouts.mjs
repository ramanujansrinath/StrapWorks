// Random layouts (test/layouts.js) fitted to a skull and written out for scripts/stress.py.
//   node scripts/layouts.mjs --out DIR --kinds mixed,wide --count 4 [--seed 1] [--skull 1 | --skull f.stl --scale 0.03937 --up 0,0,1] [--grid 0.5]
// Writes DIR/KIND-SEED.json for the exporters and DIR/KIND-SEED.design.json, which the app can open. Prints one line of JSON per layout.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { conform } from '../src/conform.js';
import { fitInputs } from '../src/design.js';
import { fileURLToPath } from 'node:url';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { KINDS, REFUSED, faults, layout, sites } from '../test/layouts.js';
import { SKULLS, pathOf, read } from '../test/skulls.js';

const { values: v } = parseArgs({ options: {
  out: { type: 'string' }, kinds: { type: 'string', default: Object.keys(KINDS).join() }, count: { type: 'string', default: '4' }, seed: { type: 'string', default: '1' },
  skull: { type: 'string' }, scale: { type: 'string', default: '1' }, up: { type: 'string', default: '0,0,1' }, grid: { type: 'string', default: '0.5' },
} });
const synthetic = { radii: [38, 47, 36], bump: 0.3, hole: { x: 12, y: 10, r: 6 } };
const known = SKULLS[v.skull], file = known ? fileURLToPath(pathOf(v.skull)) : v.skull, scale = known?.scale ?? Number(v.scale);
const skull = file ? read(file, scale) : new Skull(syntheticSkull(synthetic)), at = sites(skull, known ?? { up: v.up.split(',').map(Number) });
for (const kind of v.kinds.split(',')) for (let i = 0; i < Number(v.count); i++) {
  const seed = Number(v.seed) + i, name = `${kind}-${seed}`, j = layout(kind, seed, at), f = fitInputs(j), t = performance.now();
  try {
    const d = conform(skull.cast, f.components, { grid: Number(v.grid) }, f.straps), seconds = (performance.now() - t) / 1000;
    if (v.out) {
      fs.writeFileSync(`${v.out}/${name}.json`, JSON.stringify({ ...d, skull: file ? { file, scale } : { synthetic } }));
      fs.writeFileSync(`${v.out}/${name}.design.json`, JSON.stringify({ ...j, skull: { name: file?.split('/').pop() ?? 'synthetic', scale } }, null, 1));
    }
    console.log(JSON.stringify({ name, seconds, faults: faults(d, skull.cast, f), warnings: d.warnings, components: d.components.length, straps: d.feet.length + d.straps.length, screws: [...d.feet, ...d.straps].reduce((a, s) => a + s.holes.length, 0) }));
  } catch (e) { console.log(JSON.stringify(REFUSED.test(e.message) ? { name, refused: e.message } : { name, faults: [e.stack] })); }
}
