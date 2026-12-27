// The design format: what the app saves as NAME.design.json. Pure.
//
//   { app: 'strapworks', version: 3, skull: { name, scale },
//     components: [{ type: 'post' | 'chamber' | 'pedestal', point, normal, tilt: [a, b], turn, feet: [...], lock? }],
//     straps: [{ point, normal, angle, holes, interHoleGap? }], craniotomies: [...], arrays: [...], params }
//
// point: on the skull. normal: of the skull there. tilt: degrees away from it. turn: degrees about the component's own axis.
// feet (the component's own straps, in the app): { angle, holes, firstGap?, interHoleGap?, lastGap? }. lock: keep the direction while moving.
// straps: free-standing, straight, belonging to no component. point: their middle. angle: degrees about the normal. interHoleGap: mm.
// craniotomies, arrays: markings on the skull, see marks.js. params: only values that differ from DEFAULTS in conform.js.
// Version 1 had the headpost's fields at the top level and everything else in `parts`; version 2 had one list of `keepouts`.
// All of them could have a `margin` around the markings, now ignored.
import { tilted, tiltOf } from './components.js';
import { len, sub, unit } from './vec.js';

export const VERSION = 3, TYPES = ['post', 'chamber', 'pedestal'];

const triple = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
/** Skull normal and tilt that give exactly this axis. Where the tilt cannot (beyond 60 degrees), the axis is kept instead. */
export const facing = (normal, axis, tilt = tiltOf(axis, normal)) => (len(sub(tilted(normal, tilt), unit(axis))) < 1e-6 ? { normal, tilt } : { normal: unit(axis), tilt: [0, 0] });

function fromVersion1(j) {
  const { postDiameter, postHeight, ...params } = j.params ?? {};      // sizes of the rod that stood in for the real headpost
  const post = { type: 'post', point: j.point, ...facing(j.normal, j.axis, j.tilt ?? [0, 0]), turn: j.postTurn ?? 0, feet: j.feet, lock: j.lock ?? false };
  return { skull: j.skull, components: [post, ...(j.parts ?? []).map((c) => ({ ...c, feet: c.feet ?? [] }))], keepouts: j.keepouts, params };
}

/** Any saved design -> the current format. Throws, in plain words, if it is not one. */
export function upgrade(j) {
  if (!['strapworks', 'headpost-designer'].includes(j?.app)) throw new Error('not a saved design');
  if (!(j.version >= 1)) throw new Error('the file is damaged: it has no version');
  if (j.version > VERSION) throw new Error('it was made with a newer version of StrapWorks');
  if (j.version === 1 && !(triple(j.point) && triple(j.normal) && triple(j.axis))) throw new Error('the file is damaged: the headpost has no position');
  const { keepouts = [], margin, ...d } = j.version === 1 ? fromVersion1(j) : j;
  const out = { straps: [], craniotomies: keepouts, arrays: [], params: {}, ...d, app: 'strapworks', version: VERSION };
  if (['components', 'straps', 'craniotomies', 'arrays'].some((k) => !Array.isArray(out[k]))) throw new Error('the file is damaged: a list is missing');
  for (const s of out.straps) if (!triple(s?.point) || !triple(s.normal) || !Number.isFinite(s.angle) || !(s.holes >= 1)) throw new Error('the file is damaged: a strap is incomplete');
  for (const c of out.components) {
    if (!TYPES.includes(c.type)) throw new Error(`it contains an unknown component, "${c.type}"`);
    if (!triple(c.point) || !triple(c.normal) || !Array.isArray(c.feet)) throw new Error(`the file is damaged: a ${c.type} is incomplete`);
  }
  for (const k of [...out.craniotomies, ...out.arrays]) if (!triple(k.point) || !triple(k.normal) || !(k.size > 0)) throw new Error('the file is damaged: a marking is incomplete');
  return { ...out, components: out.components.map((c) => ({ tilt: [0, 0], turn: 0, ...c })) };
}

/** A design in the current format -> what conform() takes. */
export const fitInputs = ({ components, params, straps = [] }) => ({
  components: components.map((c) => ({ type: c.type, point: c.point, axis: tilted(c.normal, c.tilt), turn: c.turn, feet: c.feet })), params,
  straps: straps.map(({ normal, ...s }) => ({ ...s, axis: normal })),
});
