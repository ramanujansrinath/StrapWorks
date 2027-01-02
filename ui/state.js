// The design being edited, what is selected, and names for everything in it.
import { DEFAULTS } from '../src/conform.js';

export const $ = (id) => document.getElementById(id);
export const deg = 180 / Math.PI;
export const wrap = (a) => ((a % 360) + 540) % 360 - 180;
export const capital = (s) => s[0].toUpperCase() + s.slice(1);

export const state = {
  components: [],              // { type, point, normal, tilt, turn, feet, lock }, see src/design.js
  straps: [],                  // free-standing: { point, normal, angle, holes, interHoleGap? }
  craniotomies: [], arrays: [],                          // markings only: see src/marks.js
  wires: [],                   // only for looks: see src/wire.js
  params: {},                  // only values that differ from DEFAULTS
};
export const view = { selected: null, hot: null, hotLeg: null, skull: true, clear: false, brain: true, hasBrain: false, screws: false, area: false, held: false, draft: null, hotDot: null };      // screws, area (the safe one): shown? held: something is being dragged against the edge of that area; draft: the wire being drawn; hot: component or marking under the pointer; hotLeg: number of a strap
export const checks = { warnings: [], notes: [] };       // of the last full fit
export const actions = {};     // filled in by app.js: update, refresh, select, remove, ...

export const P = () => ({ ...DEFAULTS, ...state.params });
export const NAMES = { post: 'headpost', chamber: 'chamber', pedestal: 'pedestal base' };
export const isStrap = (o) => state.straps.includes(o);
export const isWire = (o) => state.wires.includes(o);
/** Is there anything to build? */
export const empty = () => !state.components.length && !state.straps.length;
export const isMark = (o) => state.craniotomies.includes(o) || state.arrays.includes(o);
export const marks = () => [...state.craniotomies, ...state.arrays];
/** The name used in warnings, e.g. "chamber 2". */
export function labelOf(o) {
  if (state.craniotomies.includes(o)) return `craniotomy ${state.craniotomies.indexOf(o) + 1}`;
  if (state.arrays.includes(o)) return `array ${state.arrays.indexOf(o) + 1}`;
  if (isWire(o)) return `wire ${state.wires.indexOf(o) + 1}`;
  if (isStrap(o)) return `strap ${state.straps.indexOf(o) + 1}`;
  return `${NAMES[o.type]} ${state.components.filter((c) => c.type === o.type).indexOf(o) + 1}`;
}
/** The straps of every component, numbered as in the fitted design. */
export const legs = () => state.components.flatMap((c) => c.feet.map((f, i) => ({ c, f, i })));
export const legOf = (c, i) => legs().findIndex((l) => l.c === c && l.i === i);
