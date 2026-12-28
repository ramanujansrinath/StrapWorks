// Reference designs in test/designs: a saved design (some in version 1, which proves that old files still load), the synthetic skull it stands on, and what came out of it.
import fs from 'node:fs';
import { Skull } from '../src/skull.js';
import { syntheticSkull } from '../src/synthetic.js';
import { conform } from '../src/conform.js';
import { fitInputs, upgrade } from '../src/design.js';

const dir = new URL('./designs/', import.meta.url);
export const names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
export const path = (name) => new URL(`${name}.json`, dir);
export const read = (name) => JSON.parse(fs.readFileSync(path(name)));

export function fit({ skull, design }) {
  const { components, params, straps } = fitInputs(upgrade(design));
  return conform(new Skull(syntheticSkull(skull)).cast, components, params, straps);
}

const round = (p) => p.map((x) => Math.round(x * 1e4) / 1e4);
/** Real-world positions only, so that it survives changes to how the surface is calculated. */
export const summary = (d) => ({
  feet: d.feet.map((f) => ({
    label: f.label, end: round(f.endCentre), holes: f.holes.map((h) => ({ point: round(h.point), normal: round(h.normal) })),
    underside: f.profile.filter((_, i) => i % 20 === 0).map(round),          // every 4 mm along the foot
  })),
  ...(d.straps.length ? { straps: d.straps.map((f) => ({
    label: f.label, ends: [round(f.startCentre), round(f.endCentre)], joined: f.joined, holes: f.holes.map((h) => ({ point: round(h.point), normal: round(h.normal) })),
    underside: f.profile.filter((_, i) => i % 20 === 0).map(round),
  })) } : {}),
  components: d.components.map((c) => ({ label: c.label, base: round(c.base), axis: round(c.axis), attached: c.attached })),
  pieces: d.pieces, warnings: d.warnings, notes: d.notes,
});
