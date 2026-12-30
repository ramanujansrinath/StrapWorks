// Reference designs in test/designs.
//   node scripts/designs.mjs --write      record what they give now (only after a change that is meant to alter them)
//   node scripts/designs.mjs --out DIR    write them out for the exporters
import fs from 'node:fs';
import { names, path, read, fit, summary } from '../test/designs.js';

const [mode, dir] = process.argv.slice(2);
if (mode !== '--write' && !(mode === '--out' && dir)) { console.error('use --write or --out DIR'); process.exit(2); }
for (const name of names) {
  const j = read(name), d = fit(j);
  if (mode === '--write') fs.writeFileSync(path(name), `${JSON.stringify({ ...j, expected: summary(d) }, null, 1)}\n`);
  else fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({ ...d, skull: { synthetic: j.skull } }));
  console.log(name, d.warnings.length ? d.warnings : 'no warnings');
}
