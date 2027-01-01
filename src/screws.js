// The screws that are shown: in the holes of the straps, see scripts/screw.py, and those of the array pedestal and of a chamber's cap,
// see scripts/machine_screws.py. Only for looks. Pure, mm.
import { SPECS, screwAxes } from './components.js';
import { mad } from './vec.js';
export const HEAD_R = 2, RIM = 0.12;       // the head: its radius, and how high its edge is before it narrows
/** Height of the top of the head over the underside of the strap: where the head comes to rest in the countersink. */
export const headTop = (P) => P.footThickness - (P.csinkDiameter / 2 - HEAD_R) / Math.tan(P.csinkAngle / 360 * Math.PI) + RIM + 0.03;        // touching exactly, the two flicker
/** Has the screw in hole j of this strap (as in the design) been taken out? */
export const isOut = (f, j) => !!f?.noScrew?.includes(j);
export function setScrew(f, j, there) {
  const out = (f.noScrew ?? []).filter((i) => i !== j); if (!there) out.push(j);
  if (out.length) f.noScrew = out.sort((a, b) => a - b); else delete f.noScrew;
}
/** Warnings that only matter when there is a screw: not for holes without one. gone: "headpost 1 strap 2 hole 1", ... */
export const withoutScrews = (warnings, gone) => warnings.filter((w) => !(gone.has(w.split(':')[0]) && /bone under|bone to hold|gap under|driver/.test(w)));
/** Where the machine screws stand in the array pedestal, whose bottom centre is the origin: { point, dir }. In line with the holes of the base. */
export function pedestalScrews() {
  const { screws, height } = SPECS.pedestal, at = screwAxes({ screws, base: [0, 0, -height], axis: [0, 0, 1], xref: [1, 0, 0] });
  return at.map(({ point, dir }) => ({ point: mad(point, dir, height / dir[2]), dir }));
}
/** How far the set screws are backed out of the groove when the cap is this many mm up: its side slopes by 45 degrees, so just as far, until they clear the wall. */
export const backedOut = (up) => Math.min(0.6, up);
/** How far a screw is turned, radians: looks random, but always the same for the same screw, so that it stays put when the picture is drawn again. */
export function anyTurn(...which) {
  const x = Math.sin(which.reduce((a, n, k) => a + (n + 1) * [12.9898, 78.233, 37.719][k], 0)) * 43758.5453;
  return 2 * Math.PI * (x - Math.floor(x));
}
