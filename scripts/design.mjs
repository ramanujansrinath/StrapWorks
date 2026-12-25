// STL + placement -> design JSON for backend/export_step.py
// --feet angle:holes[:firstGap[:interHoleGap[:lastGap]]],...  (blank = default)
// node scripts/design.mjs --skull f.stl --scale 0.03937 --at x,y --feet 90:2,-30:2,-150:2 --out d.json
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { parseBinarySTL, Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { add, unit } from '../src/vec.js';
import { localFrame, DEFAULTS } from '../src/conform.js';
import { conformHeadpost as conform } from '../src/headpost.js';

const { values: v } = parseArgs({ options: {
  skull: { type: 'string' }, scale: { type: 'string', default: '1' }, at: { type: 'string' },
  feet: { type: 'string', default: '90:2,-30:2,-150:2' }, out: { type: 'string' },
  tilt: { type: 'string', default: '0,0' },   // degrees about x and y, from the skull normal
  part: { type: 'string', multiple: true, default: [] },   // --part chamber@x,y[:turn[/feet]], feet as in --feet but joined by +
  synthetic: { type: 'string' },              // JSON options for a synthetic skull instead of --skull
  set: { type: 'string', multiple: true, default: [] },   // --set gap=0.1
} });
const t0 = performance.now();
const scale = Number(v.scale);
const load = () => {
  const b = fs.readFileSync(v.skull);
  return parseBinarySTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), scale);
};
const skull = new Skull(v.synthetic ? syntheticSkull(JSON.parse(v.synthetic)) : load());
const t1 = performance.now();
const [x, y] = v.at.split(',').map(Number);
const opts = Object.fromEntries(v.set.map((s) => s.split('=')).map(([k, n]) => {
  if (!(k in DEFAULTS)) throw new Error(`Unknown parameter ${k}`);
  return [k, Number(n)];
}));
const spot = (x, y) => {
  const z = skull.max[2] + 10, d = skull.cast([x, y, z], [0, 0, -1]);
  if (d === null) throw new Error(`No skull under ${x},${y}`);
  return localFrame(skull.cast, [x, y, z - d], [0, 0, 1]);
};
const f = spot(x, y);
const readFoot = (s) => {
  const [angle, holes, ...g] = s.split(':');
  const gap = (t) => (t ? Number(t) : undefined);
  return { angle: Number(angle), holes: Number(holes), firstGap: gap(g[0]), interHoleGap: gap(g[1]), lastGap: gap(g[2]) };
};
const parts = v.part.map((s) => {
  const [main, own] = s.split('/'), [type, at] = main.split('@'), [xy, turn] = at.split(':'), q = spot(...xy.split(',').map(Number));
  return { type, point: q.point, axis: localFrame(skull.cast, q.point, q.normal, 11).normal, turn: Number(turn ?? 0), feet: own ? own.split('+').map(readFoot) : [] };
});
const feet = v.feet.split(',').map(readFoot);
const [tx, ty] = v.tilt.split(',').map((t) => Math.tan(Number(t) * Math.PI / 180));
const pose = { point: f.point, axis: unit(add(f.normal, [ty, -tx, 0])) };
const design = conform(skull.cast, pose, feet, opts, parts);
const t2 = performance.now();
conform(skull.cast, pose, feet, opts, parts);
const t3 = performance.now();
design.skull = v.synthetic ? { synthetic: JSON.parse(v.synthetic) } : { file: v.skull, scale };
fs.writeFileSync(v.out, JSON.stringify(design));
const r = (n, k = 2) => (n === null ? 'n/a' : n.toFixed(k));
console.log(`skull load ${r((t1 - t0) / 1000)} s; conform ${r(t2 - t1, 0)} ms first, ${r(t3 - t2, 0)} ms warm; base radius ${r(design.baseRadius, 1)} mm`);
console.log(`centre ${design.pose.centre.map((n) => r(n))}  axis ${design.pose.axis.map((n) => r(n, 3))}`);
console.log(`hub: max gap ${r(design.hubFit.maxGap)}, penetration ${r(design.hubFit.penetration, 3)}`);
for (const f of design.feet) {
  console.log(`${f.label}, ${f.angle} deg: gap max ${r(f.fit.maxGap)} mean ${r(f.fit.meanGap)}, penetration ${r(f.fit.penetration, 3)}, bridged ${r(100 * f.fit.bridgedFraction, 0)}%`);
  for (const h of f.holes) console.log(`   hole at ${h.arc.toFixed(3)}: bone ${r(h.boneThickness)} mm${h.firstVoid === null ? '' : ` (void at ${r(h.firstVoid)})`}, driver clearance ${r(h.driverClearance)}, supported ${h.supported}`);
}
design.notes.forEach((w) => console.log('note', w));
design.warnings.forEach((w) => console.log('WARNING', w));
