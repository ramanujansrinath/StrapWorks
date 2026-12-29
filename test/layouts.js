// Random but repeatable layouts for the stress tests, in the format the app saves.
import { TYPES } from '../src/design.js';
import { outside, soundSite } from '../src/place.js';
import { offAxis } from '../src/components.js';
import { about } from '../src/checks.js';
import { add, dot, len, mad, mul, sub } from '../src/vec.js';

/** Random numbers from 0 to 1 that are the same for the same seed. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// comps, straps: least and most of each. spread: how far from the middle things may be, mm. holes: of free straps. own: share of
// components with straps of their own. steep: how upright the head is there, 1 on top and 0 on the side, at most.
export const KINDS = {
  mixed: { comps: [1, 4], straps: [0, 3], spread: 26, holes: [1, 6], own: 0.7 },
  crowded: { comps: [3, 5], straps: [1, 4], spread: 15, holes: [2, 6], own: 0.7 },
  wide: { comps: [2, 4], straps: [0, 4], spread: 45, holes: [3, 8], own: 0.8 },
  long: { comps: [0, 2], straps: [1, 3], spread: 14, holes: [8, 12], own: 0.4 },
  steep: { comps: [1, 3], straps: [0, 2], spread: 16, holes: [1, 5], own: 0.8, steep: 0.55 },
  many: { comps: [5, 7], straps: [3, 8], spread: 38, holes: [2, 7], own: 0.6 },
  straps: { comps: [0, 0], straps: [1, 6], spread: 24, holes: [1, 12], own: 0 },
};

/**
 * Where things can stand on a skull { cast, min, max }: sound outer bone, away from the rim. Worked out once per skull.
 * up, above: see skulls.js. height: how upright the head is there, 1 on top and 0 on the side.
 */
export function sites(skull, { up = [0, 0, 1], above = -Infinity, step = 4 } = {}) {
  const mid = mul(add(skull.min, skull.max), 0.5), top = mad(mid, up, dot(sub(skull.max, mid), up));
  return outside(skull, top, step).map((q) => soundSite(skull.cast, q.p, q.up, 5)).filter((f) => f && dot(sub(f.point, mid), up) > above).map((f) => ({ ...f, height: dot(f.normal, up) }));
}

/** One layout of a kind. at: sites(skull). */
export function layout(kind, seed, at) {
  const K = KINDS[kind], r = seeded(seed * 7919 + Object.keys(KINDS).indexOf(kind) * 104729);
  const from = (a, b) => a + (b - a) * r(), int = ([a, b]) => Math.floor(from(a, b + 1)), pick = (l) => l[Math.floor(r() * l.length)];
  const mids = at.filter((f) => (K.steep ? f.height < K.steep && f.height > 0 : f.height > 0.6)), mid = pick(mids).point;
  const near = at.filter((f) => len(sub(f.point, mid)) <= K.spread), some = () => { const { point, normal } = pick(near); return { point, normal }; };
  const maybe = (p, o) => (r() < p ? o() : {});
  const own = () => {                                            // straps at least 38 degrees apart
    const n = int([1, 4]), w = Array.from({ length: n }, () => r() ** 2 + 0.05), all = w.reduce((a, b) => a + b); let a = from(-180, 180);
    return w.map((k) => { const f = { angle: Math.round(a), holes: int([1, 4]), ...maybe(0.3, () => ({ interHoleGap: from(5.8, 10) })), ...maybe(0.2, () => ({ firstGap: from(4, 9) })) }; a += 38 + (360 - 38 * n) * k / all; return f; });
  };
  const components = Array.from({ length: int(K.comps) }, () => ({ type: pick(TYPES), ...some(), tilt: r() < 0.5 ? [0, 0] : [from(-10, 10), from(-10, 10)], turn: Math.round(from(0, 90)), feet: r() < K.own ? own() : [] }));
  const straps = Array.from({ length: int(K.straps) }, () => ({ ...some(), angle: Math.round(from(0, 360)), holes: int(K.holes), ...maybe(0.3, () => ({ interHoleGap: from(5.8, 10) })) }));
  return { app: 'strapworks', version: 3, components, straps, craniotomies: [], arrays: [], params: {} };
}
/** Layouts too far around the head to build are refused, and say so. Anything else thrown is a fault. */
export const REFUSED = /too far around the head|does not settle/;

/** Everything about a fitted design that must hold however odd the layout, unless a warning says otherwise. Returns what does not. */
export function faults(d, cast, { components, straps }) {
  const out = [], all = [...d.feet, ...d.straps], asked = [...components.flatMap((c) => c.feet), ...straps];
  const said = (label, what) => d.warnings.some((w) => about(label, w) && what.test(w)), ok = (yes, text) => { if (!yes) out.push(text); };
  const labels = [...d.components, ...all].map((x) => x.label);
  ok(new Set(labels).size === labels.length, 'two things have the same name');
  for (const w of [...d.warnings, ...d.notes]) ok(labels.some((l) => about(l, w)) && !/NaN|undefined|null|Infinity/.test(w), `unclear message: ${w}`);
  ok(![d.patch.bottom, d.patch.top].some((g) => g.some((p) => !p.every(Number.isFinite))), 'the surface has gaps');
  ok(d.pieces >= 1 && d.pieces <= d.components.length + d.straps.length, `${d.pieces} pieces`);
  all.forEach((f, i) => {
    const arcs = f.holes.map((h) => h.arc), pitch = d.params.csinkDiameter;
    ok(arcs.length + f.lost === asked[i].holes, `${f.label}: ${arcs.length} screws and ${f.lost} left out, of ${asked[i].holes}`);
    ok(!f.lost || [...d.warnings, ...d.notes].some((w) => about(f.label, w)), `${f.label}: screws left out without a word`);
    ok([...f.profile, ...f.holes.map((h) => h.point)].every((p) => Math.abs(dot(sub(p, f.origin), f.side)) < 1e-4), `${f.label}: not straight`);
    ok(arcs.every((a) => a <= f.endArc + 1e-6 && a >= (f.startArc ?? 0) - 1e-6), `${f.label}: a screw past the end`);
    const cut = Math.max(...f.profile.filter((_, k) => k % 5 === 0).map((p) => { const n = d.surface.normal(...d.surface.param(p)), t = cast(mad(p, n, 4), mul(n, -1), 9); return t === null ? 0 : 4 - t; }));
    ok(cut < 0.05 || said(f.label, /into bone|overhangs|cuts/) || d.components.some((c) => said(c.label, /into bone|overhangs/)), `${f.label}: ${cut.toFixed(2)} mm into bone, not reported`);
    f.holes.forEach((h, j) => {
      const id = `${f.label} hole ${j + 1}`, t = cast(mad(h.point, h.normal, 4), mul(h.normal, -1), 14);
      ok(t !== null || said(id, /no bone/), `${id}: no bone below it, not reported`);
      d.components.forEach((c) => ok(offAxis(c, h.point) > c.radius + pitch / 2 || said(id, /./), `${id}: under ${c.label}, not reported`));
      all.forEach((g, k) => g.holes.forEach((o, l) => { if (k > i || (k === i && l > j)) { const gap = len(sub(o.point, h.point)); ok(gap >= pitch - 1e-6 || said(id, /countersinks overlap/), `${id} and ${g.label} hole ${l + 1}: ${gap.toFixed(2)} mm apart, not reported`); } }));
    });
  });
  return out;
}
