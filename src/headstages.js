// What goes on top of the array pedestal: its cap or a headstage. Only shown in the app, never fitted or exported. Pure, mm.
// Boxes: Blackrock's published length, width and height (CerePlex E: LB-0545, W: LB-0805), which are without the wheel that screws them on.
// These may include the bump of the LED on top, which is not drawn: to be measured. Widths of the wheels are from the pictures there,
// to about 1 mm. The cap is smooth and twice as wide as the thread that it covers; its height is a guess.
export const PEDESTAL_TOP = 16.5;                         // height of the pedestal, see scripts/array_pedestal.py
const SEAT = 10.5;                                       // just above the collar: screwed all the way down, no thread shows and the pedestal's top is inside the box
export const TOPS = {
  cap: { name: 'Cap', wheel: { radius: 14, from: SEAT, to: SEAT + 10.8, smooth: true } },
  e: { name: 'CerePlex E', box: [24.9, 17.7, 17.9], plate: 2.4, wheel: { radius: 12, from: SEAT, to: SEAT + 2.5 } },
  e256: { name: 'CerePlex E256', box: [35.4, 24.9, 17.9], plate: 2.4, wheel: { radius: 12, from: SEAT, to: SEAT + 2.5 } },
  w: { name: 'CerePlex W', box: [32.5, 32.5, 21], plate: 0.6, wheel: { radius: 16, from: SEAT, to: SEAT + 2.5 } },
};
/** How far the wheel or cap is turned, in degrees, when it is this many mm above its seat: clockwise on the way down, once it has reached the thread.
 * A quarter turn in all, fewer than in reality: more would be too fast to see. */
export const turnedBy = (up) => 90 * Math.min(1, up / (PEDESTAL_TOP - SEAT));
/** Can it stand in two ways that look different? */
export const turns = (top) => !!TOPS[top]?.box && TOPS[top].box[0] !== TOPS[top].box[1];
/** Outline of a wheel with a ribbed edge: [x, y], closed. */
export function wheelOutline(radius, ribs = Math.round(radius * 4)) {
  return Array.from({ length: ribs }, (_, i) => [[0, 0], [0.3, 0], [0.5, 0.35], [0.8, 0.35]].map(([t, d]) => { const a = 2 * Math.PI * (i + t) / ribs; return [(radius - d) * Math.cos(a), (radius - d) * Math.sin(a)]; })).flat();
}
