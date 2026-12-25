// The design format: what the app saves as NAME.design.json. Pure.
//
//   { app: 'strapworks', version: 2, skull: { name, scale },
//     components: [{ type: 'post' | 'chamber' | 'pedestal', point, normal, tilt: [a, b], turn, feet: [...], lock? }],
//     straps: [], keepouts: [...], margin, params }
//
// point: on the skull. normal: of the skull there. tilt: degrees away from it. turn: degrees about the component's own axis.
// feet: { angle, holes, firstGap?, interHoleGap?, lastGap? }. lock (posts): keep the direction while moving.
// params: only values that differ from DEFAULTS in conform.js.
// Version 1 had the headpost's fields at the top level and everything else in `parts`; upgrade() converts it.
import { tilted } from './components.js';
import { len, sub, unit } from './vec.js';

export const VERSION = 2, TYPES = ['post', 'chamber', 'pedestal'];

const triple = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
/** Skull normal and tilt that give exactly this axis. Where the tilt cannot (beyond 60 degrees), the axis is kept instead. */
const facing = (normal, tilt, axis) => (len(sub(tilted(normal, tilt), unit(axis))) < 1e-6 ? { normal, tilt } : { normal: unit(axis), tilt: [0, 0] });

function fromVersion1(j) {
  const { postDiameter, postHeight, ...params } = j.params ?? {};      // sizes of the rod that stood in for the real headpost
  const post = { type: 'post', point: j.point, ...facing(j.normal, j.tilt ?? [0, 0], j.axis), turn: j.postTurn ?? 0, feet: j.feet, lock: j.lock ?? false };
  return {
    app: 'strapworks', version: 2, skull: j.skull, components: [post, ...(j.parts ?? []).map((c) => ({ ...c, feet: c.feet ?? [] }))],
    straps: [], keepouts: j.keepouts ?? [], margin: j.margin ?? 0, params,
  };
}

/** Any saved design -> the current format. Throws, in plain words, if it is not one. */
export function upgrade(j) {
  if (!['strapworks', 'headpost-designer'].includes(j?.app)) throw new Error('not a saved design');
  if (!(j.version >= 1)) throw new Error('the file is damaged: it has no version');
  if (j.version > VERSION) throw new Error('it was made with a newer version of StrapWorks');
  if (j.version === 1 && !(triple(j.point) && triple(j.normal) && triple(j.axis))) throw new Error('the file is damaged: the headpost has no position');
  const d = j.version === 1 ? fromVersion1(j) : { straps: [], keepouts: [], margin: 0, params: {}, ...j };
  if (!Array.isArray(d.components) || !Array.isArray(d.straps)) throw new Error('the file is damaged: a list is missing');
  for (const c of d.components) {
    if (!TYPES.includes(c.type)) throw new Error(`it contains an unknown component, "${c.type}"`);
    if (!triple(c.point) || !triple(c.normal) || !Array.isArray(c.feet)) throw new Error(`the file is damaged: a ${c.type} is incomplete`);
  }
  return { ...d, components: d.components.map((c) => ({ tilt: [0, 0], turn: 0, ...c })) };
}

// ---------- for now the app and the fit still work with exactly one headpost ----------

/** The app's working state -> a design. */
export function pack({ point, normal, tilt, axis, lock, postTurn, feet, parts, keepouts, margin, params }, skull) {
  const post = { type: 'post', point, ...facing(normal, tilt, axis), turn: postTurn, feet, lock };
  return { app: 'strapworks', version: VERSION, skull, components: [post, ...parts], straps: [], keepouts, margin, params };
}

/** A design in the current format -> the app's working state. */
export function unpack({ components, straps, keepouts, margin, params }) {
  const posts = components.filter((c) => c.type === 'post');
  if (posts.length !== 1) throw new Error(`it has ${posts.length || 'no'} posts; this version needs exactly one`);
  if (straps.length) throw new Error('it has straps, which this version cannot show yet');
  const [{ point, normal, tilt, turn, feet, lock = false }] = posts;
  return { point, normal, tilt, axis: tilted(normal, tilt), lock, postTurn: turn, feet, parts: components.filter((c) => c.type !== 'post'), keepouts, margin, params };
}

/** A design in the current format -> what conform() takes. */
export function fitInputs(design) {
  const { point, axis, postTurn, feet, parts, params } = unpack(design);
  return {
    pose: { point, axis, postTurn }, feet, params,
    parts: parts.map((c) => ({ type: c.type, point: c.point, axis: tilted(c.normal, c.tilt), turn: c.turn, feet: c.feet })),
  };
}
