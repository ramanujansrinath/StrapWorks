// The design format: what the app saves as NAME.design.json. Pure.
//
//   { app: 'strapworks', version: 3, skull: { name, scale, up? },
//     components: [{ type: 'post' | 'chamber' | 'pedestal', point, normal, tilt: [a, b], turn, feet: [...], head?, height?, mount?, mountUp?, lock?, pedestal?, top?, topTurned?, pedestalUp?, topUp? }],
//     straps: [{ point, normal, angle, holes, interHoleGap? }], craniotomies: [...], arrays: [...], wires?: [...], params }
//
// skull.up: where the top of the head points in the file, '+z' if missing, see up.js.
// point: on the skull. normal: of the skull there. tilt: degrees away from it. turn: degrees about the component's own axis.
// feet (the component's own straps, in the app): { angle, holes, firstGap?, interHoleGap?, lastGap? }. lock: keep the direction while moving.
// height (chambers and pedestal bases): mm, only if it differs from the usual one, see components.js. That of headposts is params.hubHeight.
// head: 'dovetail' (headposts): the low one, see DOVETAIL there; it does have a height. mount, mountUp: its cap or holder, see MOUNTS there, and how many mm it is off: the cap up, the rod of the holder
// to the front and its fork to the back. Only for looks.
// pedestal (pedestal bases): show the pedestal of the arrays on it, see scripts/array_pedestal.py. Only for looks.
// top: its cap or a headstage on that, see headstages.js. topTurned: by a quarter turn.
// pedestalUp, topUp: mm that they are shown lifted off what they stand on.
// cap?, capUp? (chambers): the same for a chamber's cap, see scripts/chamber_cap.py.
// straps: free-standing, straight, belonging to no component. point: their middle. angle: degrees about the normal. interHoleGap: mm.
// noScrew? (on any strap): numbers, from 0, of the holes that are shown without a screw.
// craniotomies: markings on the skull, see marks.js. arrays: see array.js. wires: only for looks, see wire.js. params: only values that differ from DEFAULTS in conform.js.
import { asArray, soundArray } from './array.js';
import { MOUNTS, limitsOf, tilted, tiltOf } from './components.js';
import { UPS } from './up.js';
import { len, sub, unit } from './vec.js';
import { soundWire } from './wire.js';

export const VERSION = 3, TYPES = ['post', 'chamber', 'pedestal'];

const triple = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
/** Skull normal and tilt that give exactly this axis. Where the tilt cannot (beyond 60 degrees), the axis is kept instead. */
export const facing = (normal, axis, tilt = tiltOf(axis, normal)) => (len(sub(tilted(normal, tilt), unit(axis))) < 1e-6 ? { normal, tilt } : { normal: unit(axis), tilt: [0, 0] });

/** A saved design, if it can be used. Throws, in plain words, if not. Files of other versions are not converted. */
export function checked(j) {
  if (j?.app !== 'strapworks') throw new Error('not a saved design');
  if (j.version !== VERSION) throw new Error('it was made with another version of StrapWorks, whose files this one cannot open');
  if (['components', 'straps', 'craniotomies', 'arrays'].some((k) => !Array.isArray(j[k]))) throw new Error('the file is damaged: a list is missing');
  if (!j.params || typeof j.params !== 'object') throw new Error('the file is damaged: the dimensions are missing');
  if (j.skull?.up !== undefined && !UPS.includes(j.skull.up)) throw new Error('the file is damaged: it has no such direction for the top of the head');
  for (const s of j.straps) if (!triple(s?.point) || !triple(s.normal) || !Number.isFinite(s.angle) || !(s.holes >= 1)) throw new Error('the file is damaged: a strap is incomplete');
  for (const c of j.components) {
    if (!TYPES.includes(c.type)) throw new Error(`it contains an unknown component, "${c.type}"`);
    if (!triple(c.point) || !triple(c.normal) || !Array.isArray(c.tilt) || !Number.isFinite(c.turn) || !Array.isArray(c.feet)) throw new Error(`the file is damaged: a ${c.type} is incomplete`);
    if (c.head !== undefined && !(c.type === 'post' && c.head === 'dovetail')) throw new Error(`it has a ${c.type} of an unknown kind, "${c.head}"`);
    if (c.mount !== undefined && !Object.hasOwn(MOUNTS, c.mount)) throw new Error('the file is damaged: it has an unknown part on a headpost');
    const [low, high] = limitsOf(c) ?? [];
    if (low && c.height !== undefined && !(c.height >= low && c.height <= high)) throw new Error(`it has a ${c.type} that is not ${low} to ${high} mm high`);
  }
  for (const k of [...j.craniotomies, ...j.arrays]) if (!triple(k.point) || !triple(k.normal) || (k.shape !== 'grid' && !(k.size > 0))) throw new Error('the file is damaged: a marking is incomplete');
  j.arrays = j.arrays.map(asArray);
  if (!j.arrays.every(soundArray)) throw new Error('the file is damaged: an array is incomplete');
  j.wires ??= [];                   // files from before there were any
  if (!Array.isArray(j.wires) || !j.wires.every(soundWire)) throw new Error('the file is damaged: a wire is incomplete');
  return j;
}

const bare = ({ noScrew, ...f }) => f;
/** A design in the current format -> what conform() takes. */
export const fitInputs = ({ components, params, straps = [] }) => ({
  components: components.map((c) => ({ type: c.type, point: c.point, axis: tilted(c.normal, c.tilt), turn: c.turn, feet: c.feet.map(bare), ...(c.head ? { head: c.head } : {}), ...(c.height !== undefined && limitsOf(c) ? { height: c.height } : {}) })), params,
  straps: straps.map(({ normal, ...s }) => ({ ...bare(s), axis: normal })),
});
