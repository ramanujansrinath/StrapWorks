// StrapWorks: fitting, mouse, toolbar and files. The 3D view is in scene.js, the component list in sidebar.js.
import * as THREE from 'three';
import { Skull, parseBinarySTL } from '../src/skull.js';
import { DEFAULTS, holeArcs, localFrame, strapArcs } from '../src/conform.js';
import { radiusOf, tilted, inBore } from '../src/components.js';
import { checked, facing, fitInputs, VERSION } from '../src/design.js';
import { halfSize, insideMark, onMark } from '../src/marks.js';
import { NEW_ARRAY } from '../src/array.js';
import { arrayWarnings, craniotomyWarnings, placeInside, withCraniotomies } from '../src/craniotomy.js';
import { findPlace, guessUp, sitsOn, skullSized, startPlace } from '../src/place.js';
import { depths, fitsIn, inArea, intoArea, roomFor, safeArea } from '../src/area.js';
import { about, severe, tally } from '../src/checks.js';
import { UPS, fromHead, topOf } from '../src/up.js';
import { alongAxis, clearAngle, moved, stretch } from '../src/handle.js';
import { isOut, setScrew, withoutScrews } from '../src/screws.js';
import { COLORS, NEW_WIDTH, partAt, wireWarnings } from '../src/wire.js';
import { add, sub, mul, mad, dot, cross, unit, reject, len } from '../src/vec.js';
import { P, $, actions, capital, checks, deg, empty, isMark, isStrap, isWire, labelOf, legs, marks, state, view, wrap } from './state.js';
import { boneMat, camera, controls, draw, look, paint, paintMarks, part, paintArea, redraw, setArea, stand, renderer, resize, setBone, setBrain, setUp, showBone, showBrain, arrayHit, asModels, paintScrews, paintWires, pathOf, screwHit, wireHit, wirePaths } from './scene.js';
import { badges, closeMenu, forget, make, objectMenu, render, reveal, screwMenu, skullMenu, strapMenu, syncAll } from './sidebar.js';

let skull = null, skullInfo = null, skullBytes = null, shown = null, area = null;      // area: where components may be, see area.js
/** A direction in the head's own axes (side, back, up) -> file coordinates. */
const head = (v) => fromHead(skullInfo.up, v);

// ---------- fitting ----------
let worker = null, busy = false, pending = null, seq = 0, settle = 0, designWait = null, token = 0;
function startWorker(positions) {
  worker?.terminate(); busy = true; pending = null; shown = null;
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = onWorker;
  worker.onerror = (e) => message(`Fitting stopped: ${e.message}`);
  worker.postMessage({ type: 'skull', positions, token: ++token }, [positions.buffer]);
}
const fits = () => !!shown && !empty();
let oldest = 0;               // previews of an earlier, since emptied design are ignored
function onWorker({ data: m }) {
  if (m.type === 'design') { designWait?.resolve(m.design); designWait = null; return; }
  if (m.type === 'error' && m.for === 'design') { designWait?.reject(new Error(m.message)); designWait = null; return; }
  busy = false;
  if (m.id !== undefined && m.id < oldest) { /* out of date */ }
  else if (m.type === 'preview') { shown = m; m.fit = m.warnings; checkMarks(); message(null); draw(m); if (!m.quick) setChecks(m.warnings, m.notes); }
  else if (m.type === 'error') { shown = null; setChecks([`Cannot fit here: ${m.message}`]); }
  if (pending) { const p = pending; pending = null; send(p); }
}
function send(p) { if (busy) { pending = p; return; } busy = true; worker.postMessage(p); }
/** The design as it would be saved. */
const saved = () => ({ app: 'strapworks', version: VERSION, skull: { name: skullInfo.name, scale: skullInfo.scale, up: skullInfo.up }, ...state });
/** Refit. While dragging use the coarse grid, then the full one once things settle. */
function update(quick = false) {
  if (!skull) return;
  clearTimeout(settle);
  if (empty()) {
    oldest = seq + 1; pending = null; message(null);
    shown = { params: P(), components: [], feet: [], straps: [], bodies: [], free: [], freeMeshes: [], fit: [], warnings: [], notes: [] }; checkMarks(); draw(shown); setChecks(shown.warnings); return;
  }
  send({ type: 'preview', id: ++seq, quick, ...fitInputs(state) });
  if (quick) settle = setTimeout(() => update(false), 200);
}
/** Adds what is on a craniotomy, and arrays that are not in one, to the warnings of the last fit. These never keep anything from being saved or exported. */
function checkMarks() {
  if (!shown) return;
  const gone = new Set(), all = { ...shown, straps: shown.free };
  for (const [list, own] of [[shown.feet, legs().map((l) => l.f)], [shown.free, state.straps]]) list.forEach((f, i) => f.holes.forEach((h, j) => { h.out = isOut(own[i], j); if (h.out) gone.add(`${f.label} hole ${j + 1}`); }));
  const out = (x) => x < -1, far = ' of the safe area at the top of the skull', outside = !area ? [] : [...state.components, ...state.straps, ...marks()].flatMap((o) => {        // a millimetre is within what the fit itself may move
    const d = depths(area, o, P()), w = labelOf(o); if (!o.type) return out(Math.min(d.body, ...d.straps)) ? [`${w}: reaches out${far}`] : [];
    return [...(out(d.body) ? [`${w}: reaches out${far}`] : []), ...d.straps.flatMap((x, i) => (out(x) ? [`${w} strap ${i + 1}: reaches out${far}`] : []))];
  });
  shown.warnings = [...outside, ...withoutScrews(withCraniotomies(shown.fit, craniotomyWarnings(skull.cast, all, state.craniotomies)), gone), ...arrayWarnings(skull.cast, state.arrays, state.craniotomies, brain?.cast), ...wireWarnings(wirePaths(), all)];
}
let recheck = 0;
/** After any change to the markings. */
function marksChanged() {
  paintMarks();
  recheck ||= setTimeout(() => { recheck = 0; if (!shown) return; checkMarks(); paint(); setChecks(shown.warnings, shown.notes); }, 30);
}
function fullDesign() {
  if (empty()) return Promise.reject(new Error('there is nothing to build yet'));
  return new Promise((resolve, reject) => {
    designWait = { resolve, reject };
    worker.postMessage({ type: 'design', ...fitInputs(state) });
  });
}
/** The fitted form of a free strap, or of a component, if the last fit had it. */
const fittedStrap = (q) => shown?.free[state.straps.indexOf(q)] ?? null;
const fitted = (c) => { const q = shown?.components[state.components.indexOf(c)]; return q?.type === c.type ? q : null; };

// ---------- adding, removing, selecting ----------
const bodyOf = (o) => (o.shape ? halfSize(o) : !o.type ? P().footWidth / 2 : radiusOf(o, P()));
/** How far a component reaches along the skull, its straps included. */
const reachOf = (o) => (!o.type && !o.shape ? strapArcs(o, P()).at(-1) + P().footWidth / 2 : Math.max(bodyOf(o), ...(o.feet ?? []).map((f) => holeArcs(f, P(), bodyOf(o)).at(-1) + P().footWidth / 2)));
/** Distance of a point from a fitted strap, seen as a line from its component, or its other end, to its tip. */
const offStrap = (f, p) => { const v = sub(f.endCentre, f.origin), t = Math.max(0, Math.min(1, dot(sub(p, f.origin), v) / (dot(v, v) || 1))); return len(sub(p, mad(f.origin, v, t))); };
const fittedStraps = () => [...(shown?.feet ?? []), ...(shown?.free ?? [])];
/** Gives a new thing the best free place near the middle of the view, on sound bone. False if there is none. */
function settleIn(o) {
  const mark = !!o.shape, body = bodyOf(o), reach = reachOf(o), eye = camera.position.toArray(), s = new THREE.Vector3();
  camera.updateMatrixWorld(); ray.setFromCamera(ndc.set(0, 0), camera);
  const near = boneHit()?.point ?? controls.target.toArray();
  const beside = (room) => (p) => state.components.every((c) => len(sub(c.point, p)) > room + bodyOf(c) + 3) && fittedStraps().every((f) => offStrap(f, p) > room + P().footWidth / 2 + 2);
  const offMarks = (p) => marks().every((k) => len(sub(k.point, p)) > body + halfSize(k) + 2);
  const inView = (p, n) => { s.set(...p).project(camera); return (!n || dot(n, unit(sub(eye, p))) > 0.1) && Math.abs(s.x) < 0.9 && Math.abs(s.y) < 0.9; };
  const f = findPlace(skull, near, { room: body, reach, wishes: mark ? [(p, n) => inArea(area, p) && offMarks(p) && (!n || fitsIn(area, o, P(), { point: p, normal: n })), inView, beside(body)] : [(p, n) => inArea(area, p) && beside(body)(p) && (!n || fitsIn(area, { ...o, feet: o.type && [] }, P(), { point: p, normal: n })), (p, n) => !n || fitsIn(area, o, P(), { point: p, normal: n }), inView, beside(reach), offMarks] });
  if (!f) { message('There is no free place left on the skull for this'); setTimeout(() => message(null), 2500); return false; }
  Object.assign(o, { point: f.point, normal: f.normal });
  if (!o.shape && !o.type) o.angle = clearAngle(o, P(), (p) => !inArea(area, p) ? -1 : Math.min(...state.components.map((c) => len(sub(c.point, p)) - bodyOf(c)), ...fittedStraps().map((q) => offStrap(q, p) - P().footWidth / 2)), o.angle);
  if (!inView(f.point, f.normal)) look(add(f.normal, head([0, -0.001, 0])), 190, f.point);
  return true;
}
/** Puts a new array into the selected craniotomy, or else the first with room for it. */
function intoCraniotomy(a) {
  for (const k of [...state.craniotomies].sort((x, y) => (y === view.selected) - (x === view.selected))) {
    const f = placeInside(skull.cast, k, a, state.arrays, brain?.cast); if (f) { Object.assign(a, f); return true; }
  }
  return false;
}
const drawnOnly = (o) => isMark(o) || isWire(o);         // nothing has to be fitted again for these
function insert(o, list) { list.push(o); render(); select(o); drawnOnly(o) ? marksChanged() : update(); }

/** Drawing a wire: every click on the skull adds a point, until it is finished or given up. */
function startDrawing() {
  closeMenu(); select(null); document.activeElement?.blur(); if (!view.skull) showSkull(true, view.clear);
  const used = state.wires.map((w) => w.color), [, color] = COLORS.find(([, c]) => !used.includes(c)) ?? COLORS[used.length % COLORS.length];
  view.draft = { points: [], color, width: state.wires.at(-1)?.width ?? NEW_WIDTH }; $('drawing').hidden = false; el.style.cursor = 'crosshair';
}
function endDrawing(keep) {
  const w = view.draft; if (!w) return;
  view.draft = null; $('drawing').hidden = true; el.style.cursor = '';
  if (keep && w.points.length > 1) insert(w, state.wires); else paintWires();
}
function drawTo() {
  const h = boneHit(), last = view.draft.points.at(-1); if (!h || (last && len(sub(h.point, last.point)) < 0.5)) return;
  view.draft.points.push({ point: h.point, normal: skullNormal(h.point) }); paintWires();
}
$('drawn').onclick = () => endDrawing(true); $('undrawn').onclick = () => endDrawing(false);

function addNew(key) {
  if (!skull) return;
  endDrawing(true); if (key === 'wires') { startDrawing(); return; }
  const mark = { craniotomies: { shape: 'circle', size: 5, angle: 0 }, arrays: { ...NEW_ARRAY } }[key];
  const o = mark ?? (key === 'straps' ? { angle: 0, holes: 5 } : null) ?? { type: key, tilt: [0, 0], turn: 0, feet: key === 'post' ? [90, -30, -150].map((angle) => ({ angle, holes: 2 })) : [], lock: false };
  if ((key === 'arrays' && intoCraniotomy(o)) || settleIn(o)) insert(o, state[key] ?? state.components);
}
function duplicate(o) {
  const copy = structuredClone(o);
  if ((state.arrays.includes(o) && intoCraniotomy(copy)) || settleIn(copy)) insert(copy, [state.straps, state.craniotomies, state.arrays].find((l) => l.includes(o)) ?? state.components);
}
function remove(o) {
  const list = [state.components, state.straps, state.craniotomies, state.arrays, state.wires].find((l) => l.includes(o)), mark = drawnOnly(o);
  list.splice(list.indexOf(o), 1); view.selected = view.hot = null; view.hotLeg = null; closeMenu();
  if (!mark) checks.warnings = checks.notes = [];       // their numbers no longer fit
  render(); mark ? marksChanged() : update();
}
function select(o, open = true) { view.selected = o; if (o && open) reveal(o); syncAll(); paintMarks(); }
const hover = () => { paint(); paintMarks(); syncAll(); };
Object.assign(actions, { update, repaint: marksChanged, fitted, add: addNew, duplicate, remove, select, hover, skull: showSkull, brain: brainOn, along: (c) => look(add(tilted(c.normal, c.tilt), head([0, -0.001, 0])), 190, c.point) });
function showSkull(on, clear) { showBone(on, clear); $('showSkull').hidden = on; $('skullClear').checked = clear; }
$('showSkull').onclick = () => showSkull(true, view.clear);

// ---------- mouse: left moves things, right opens their options ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function aim(e) {
  const b = renderer.domElement.getBoundingClientRect();
  ndc.set((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2);
  ray.setFromCamera(ndc, camera);
}
const boneHit = () => {
  const o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray(), t = skull?.cast(o, d);
  return t == null ? null : { t, point: mad(o, d, t) };
};
/** The part of the design under the pointer: { kind: 'strap' | 'body' | 'free', leg, comp, free, point }. */
function partHit() {
  const h = ray.intersectObjects(part.children, false).find((x) => x.object.visible && x.object.userData.kind && !(shown && !shown.components[x.object.userData.comp]?.bore && inBore(shown.components, x.point.toArray())));
  if (!h) return null;
  const b = view.skull ? boneHit() : null, u = h.object.userData;
  return (b && b.t < h.distance - 0.5 && !boneMat.transparent) || !(u.kind === 'free' ? state.straps[u.free] : state.components[u.comp]) || (u.kind === 'strap' && !legs()[u.leg]) ? null : { ...u, point: h.point.toArray() };
}
function markAt(p) {
  if (!p || !view.skull) return null;
  return state.craniotomies.findLast((k) => insideMark(k, p)) ?? null;
}
/** The array under the pointer, if the bone does not hide it: { o, t }. */
function arrayAt() {
  const h = arrayHit(ray), b = h && view.skull && !boneMat.transparent ? boneHit() : null, r = ray.ray;
  if (h && view.brain && brain?.cast && (brain.cast(r.origin.toArray(), r.direction.toArray()) ?? Infinity) < h.t - 0.05) return null;       // behind the brain
  return h && (!b || b.t > h.t - 0.05 || state.craniotomies.some((k) => k.cut && insideMark(k, b.point))) ? h : null;
}
/** The point of the skull under the pointer for something that is dragged. Over a hole in the scan, one level with where it was, not the far side of the head. */
function overHole(k) {
  const h = boneHit(), o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray(), c = dot(d, k.normal);
  if (c > -0.2) return h;
  const t = dot(sub(k.point, o), k.normal) / c, level = mad(o, d, t), away = len(sub(level, k.point));
  return away < 30 && (!h || h.t > t + 6 + away ** 2 / 40) ? { t, point: level } : h;
}
/** The same for what stays in the safe area: where the pointer is outside `room`, the nearest point of that. room: see roomFor() in area.js. */
function onTop(h, room) {
  hold(!!room && !(h && inArea(room, h.point))); if (!view.held) return h;
  const p = intoArea(room, h?.point ?? null, { from: ray.ray.origin.toArray(), dir: ray.ray.direction.toArray() }); if (!p) return null;
  const from = mad(p, head([0, 0, 1]), 5), t = skull.cast(from, head([0, 0, -1]), 10); return { point: t === null ? p : mad(from, head([0, 0, -1]), t) };
}
/** Shows the area while it is in the way of something that is dragged. */
function hold(on) { if (on !== view.held) { view.held = on; paintArea(); } }
/** The pulled end of a free strap, as far towards `to` as the whole strap stays in the area. */
function pulled(c, to) {
  const free = !area || !fitsIn(area, c, P(), c, 1);                          // one that is out already may be moved as one likes
  for (let k = 0; k < 10; k++) {
    const r = stretch(skull.cast, c, drag.fixed, mad(to, sub(drag.fixed, to), k * 0.08), P(), drag); if (r && (free || fitsIn(area, { ...c, ...r }, P(), r, 0.5))) return r;
    hold(true);
  }
  return null;
}
/** Swings a strap towards an angle, and stops where it would leave the area. */
function swung(c, f, to) {
  const ok = (angle) => depths(area, { ...c, feet: [{ ...f, angle }] }, P()).straps[0] > -0.5, way = wrap(to - f.angle), n = Math.ceil(Math.abs(way) / 2);
  if (!area || !ok(f.angle)) return to;
  for (let i = 1; i <= n; i++) if (!ok(f.angle + way * i / n)) { hold(true); return f.angle + way * (i - 1) / n; }
  hold(false); return to;
}
/** A marking over a hole in the scan, where there is no bone to point at. */
function markOverHole() {
  if (!view.skull) return null;
  const h = boneHit(), o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray();
  return state.craniotomies.findLast((k) => { const t = onMark(k, o, d); return t !== null && (!h || h.t > t + 6); }) ?? null;
}
/** Which end of a free strap a point on it belongs to: 0, 1, or null for the middle, by which the strap is moved. */
function endAt(f, p) {
  const [a, b] = [f.startCentre, f.endCentre].map((q) => len(sub(p, q))), long = len(sub(f.endCentre, f.startCentre)) + P().footWidth;
  return Math.min(a, b) < Math.min(6, long / 4) ? (a < b ? 0 : 1) : null;
}
/** The wire under the pointer, or a dot of the selected one, if the bone does not hide it. */
function wireAt() {
  const h = wireHit(ray), b = h && view.skull && !boneMat.transparent ? boneHit() : null;
  return h && (!b || b.t > h.t - 0.5) ? h : null;
}
/** The screw hole under the pointer while the screws are shown, whether there is a screw in it or not: { f: the strap, j: which hole, label }. */
function screwAt() {
  if (!view.screws || !shown) return null;
  const found = (kind, i, j) => ({ f: kind === 'free' ? state.straps[i] : legs()[i].f, j, label: `${(kind === 'free' ? shown.free : shown.feet)[i].label} screw ${j + 1}` });
  const p = partHit(), h = screwHit(ray), b = h && view.skull && !boneMat.transparent ? boneHit() : null;
  if (h && (!b || b.t > h.t - 0.5) && (!p || len(sub(p.point, ray.ray.origin.toArray())) > h.t - 3)) return found(h.kind, h.i, h.j);
  if (p?.kind !== 'strap' && p?.kind !== 'free') return null;
  const i = p.kind === 'free' ? p.free : p.leg, j = (p.kind === 'free' ? shown.free : shown.feet)[i].holes.findIndex((q) => len(reject(sub(p.point, q.point), q.normal)) < P().csinkDiameter / 2);
  return j < 0 ? null : found(p.kind, i, j);
}
/** What the pointer is on: a component (and which strap, or which part that lifts off it), a free strap (and which end), a marking, or null. */
function target() {
  const a = arrayAt(), p = partHit(), h = p && a && len(sub(p.point, ray.ray.origin.toArray())) > a.t ? null : p, w = wireAt();
  if (w && (!h || len(sub(h.point, ray.ray.origin.toArray())) > w.t) && (h || !a || a.t > w.t)) return { o: w.o, leg: null, dot: w.dot, wire: w.point };
  if (h?.kind === 'free') return { o: state.straps[h.free], leg: null, end: endAt(shown.free[h.free], h.point) };
  if (h) return { o: state.components[h.comp], leg: h.kind === 'strap' ? h.leg : null, lift: h.lift, side: h.side, point: h.point };
  const k = a?.o ?? markAt(boneHit()?.point) ?? markOverHole();
  return k ? { o: k, leg: null } : null;
}
/** Angle of the pointer about a component, measured on the skull or, off it, in the plane of its base. */
function pointerAngle(own) {
  const c = own.point, A = tilted(own.normal, own.tilt);
  let p = boneHit()?.point;
  if (!p) {
    const o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray(), k = dot(d, A);
    if (Math.abs(k) < 0.05) return null;
    p = mad(o, d, dot(sub(c, o), A) / k);
  }
  const X = unit(reject(Math.abs(A[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], A)), r = reject(sub(p, c), A);
  return Math.hypot(...r) < 1 ? null : Math.atan2(dot(r, cross(A, X)), dot(r, X)) * deg;
}
/** Direction straight out of the skull at a point; keeps the old one where the bone is too broken to tell. */
function skullNormal(p, old = null, radius = 6) {
  const view = mul(ray.ray.direction.toArray(), -1);
  try { return localFrame(skull.cast, p, old && dot(old, view) > 0.2 ? old : view, radius).normal; } catch { return old ?? view; }
}
/** The same for what stays in the safe area: there, out of the skull is up, from wherever one looks. Otherwise things would turn over when seen from below. */
function topNormal(p, old, radius = 6) {
  if (!area) return skullNormal(p, old, radius);
  try { return localFrame(skull.cast, p, head([0, 0, 1]), radius).normal; } catch { return dot(old, head([0, 0, 1])) > 0 ? old : head([0, 0, 1]); }
}
const frameSize = (type) => (type === 'post' ? 8 : 11);
function onScreen(p) {
  const b = renderer.domElement.getBoundingClientRect(), s = new THREE.Vector3(...p).project(camera);
  return [b.left + (s.x + 1) / 2 * b.width, b.top + (1 - s.y) / 2 * b.height];
}
const LIFT = 60;               // mm, the furthest that a pedestal is lifted off its base, or what is on it off the pedestal
/** How far the pointer is along the way that something comes off, in mm from anywhere. Seen from above, up is up on the screen.
 * way: { from, dir, flat }. flat: that way points at the viewer, or away; 1 or -1, whether it is then up or down on the screen. */
function liftAt(c, e, { from, dir, flat }) {
  if (!flat) return alongAxis(from, dir, ray.ray.origin.toArray(), ray.ray.direction.toArray());
  return -flat * e.clientY * 2 * Math.tan(camera.fov / 2 / deg) * len(sub(camera.position.toArray(), c.base)) / renderer.domElement.clientHeight;
}
let drag = null, press = null, right = null;
const el = renderer.domElement, still = (a, e) => a && Math.hypot(e.clientX - a.x, e.clientY - a.y) < 4;
el.addEventListener('contextmenu', (e) => e.preventDefault());
// If some text was selected before, the browser would drag the picture of the canvas along instead, and never say that the button was let go.
for (const type of ['mousedown', 'dragstart']) el.addEventListener(type, (e) => e.preventDefault());
el.addEventListener('pointerdown', (e) => {
  closeMenu(); document.activeElement?.blur();
  press = right = null;
  const at = { x: e.clientX, y: e.clientY };
  if (e.button === 2 || (e.button === 0 && e.ctrlKey)) { right = at; return; }        // moving on pans the view
  if (e.button !== 0) return;
  aim(e); press = at; if (view.draft) return;                                           // a click adds a point, moving on turns the view
  const t = target();
  if (!t) return;                                                                      // an orbit, or a click on nothing
  e.stopImmediatePropagation(); el.setPointerCapture(e.pointerId); controls.enabled = false;
  if (isWire(t.o)) { drag = { mode: 'wire', o: t.o, dot: t.dot, at: t.wire }; return; }
  if (t.leg !== null) { const { c, f } = legs()[t.leg]; drag = { mode: 'swing', o: c, f, from: pointerAngle(c), start: f.angle }; return; }
  if (t.end != null) {
    const f = fittedStrap(t.o), [x, y] = onScreen(f.ends[t.end]);        // that end is pulled, the other one stays
    drag = { mode: 'end', o: t.o, dx: x - e.clientX, dy: y - e.clientY, fixed: f.ends[1 - t.end], toEnd: t.end === 1, least: Math.min(2, t.o.holes) }; return;
  }
  const on = t.lift && fitted(t.o);
  if (on) {
    const way = { from: t.side ? t.point : on.base, dir: t.side ? mul(cross(on.axis, on.xref), t.side) : on.axis };
    if (liftAt(on, e, way) === null) way.flat = t.side && onScreen(mad(way.from, way.dir, 5))[1] > onScreen(way.from)[1] ? -1 : 1;
    drag = { mode: 'lift', o: t.o, on, part: t.lift, way, side: t.side, from: (t.o[t.lift] ?? 0) - liftAt(on, e, way) }; return;
  }
  const [x, y] = onScreen(t.o.point);                  // things can be grabbed well above the skull: move by the offset on screen
  drag = { mode: isMark(t.o) ? 'mark' : 'move', o: t.o, dx: x - e.clientX, dy: y - e.clientY };
}, { capture: true });
el.addEventListener('pointermove', (e) => {
  if (drag && !e.buttons) { drop(); press = right = null; }                              // let go without us being told
  if (!drag) {
    if (e.buttons) return;
    if (view.draft) { aim(e); const h = view.draft.points.length ? boneHit() : null; paintWires(h && { point: h.point, normal: skullNormal(h.point) }); return; }
    aim(e); const t = target(), leg = t?.leg ?? null, o = leg === null ? t?.o ?? null : null;
    el.style.cursor = t ? (t.end != null ? 'crosshair' : t.lift && !t.side ? 'ns-resize' : 'grab') : '';
    if (leg !== view.hotLeg || o !== view.hot || (t?.dot ?? null) !== view.hotDot) { view.hotLeg = leg; view.hot = o; view.hotDot = t?.dot ?? null; hover(); }
    return;
  }
  if (press && still(press, e)) return;
  press = null; el.style.cursor = drag.mode === 'lift' && !drag.side ? 'ns-resize' : 'grabbing';
  const c = drag.o;
  if (drag.mode === 'swing') {
    aim(e); const a = pointerAngle(c);
    if (a === null || drag.from === null) { drag.from ??= a; return; }
    drag.f.angle = Math.round(wrap(swung(c, drag.f, drag.start + a - drag.from)) * 10) / 10;
    syncAll(); update(true); return;
  }
  if (drag.mode === 'wire') {
    aim(e); const h = boneHit(); if (!h) return;
    if (drag.dot === null) { drag.dot = partAt(pathOf(c), drag.at) + 1; c.points.splice(drag.dot, 0, { point: h.point, normal: skullNormal(h.point) }); view.selected = c; view.hotDot = drag.dot; }      // pulled anywhere else: a new point there
    c.points[drag.dot] = { point: h.point, normal: skullNormal(h.point, c.points[drag.dot].normal) }; syncAll(); marksChanged(); return;
  }
  if (drag.mode === 'lift') {
    aim(e); const at = liftAt(drag.on, e, drag.way); if (at === null) return;
    const up = Math.max(0, Math.min(LIFT, drag.from + at));
    if (up) c[drag.part] = Math.round(up * 100) / 100; else delete c[drag.part];
    stand(); return;
  }
  aim({ clientX: e.clientX + drag.dx, clientY: e.clientY + drag.dy });
  const over = drag.mode === 'end' ? boneHit() : overHole(c), h = onTop(over, drag.mode === 'end' ? area : drag.room ??= area && roomFor(area, c, P(), c.lock && dot(tilted(c.normal, c.tilt), head([0, 0, 1])) > 0 ? tilted(c.normal, c.tilt) : null)); if (!h) return;
  if (drag.mode === 'mark') { c.point = h.point; c.normal = topNormal(h.point, c.normal); marksChanged(); return; }
  if (drag.mode === 'end') {
    const r = pulled(c, h.point); if (!r) return;
    Object.assign(c, r); syncAll(); update(true); return;
  }
  if (isStrap(c)) { Object.assign(c, moved(drag.was ??= { ...c }, h.point, topNormal(h.point, c.normal))); syncAll(); update(true); return; }
  const axis = tilted(c.normal, c.tilt), normal = topNormal(h.point, c.normal, frameSize(c.type));
  Object.assign(c, { point: h.point, normal }, c.lock ? facing(normal, axis) : {});
  syncAll(); update(true);
});
const drop = () => {
  if (!drag) return;
  const refit = !['mark', 'lift', 'wire'].includes(drag.mode) && !press;
  drag = null; controls.enabled = true; el.style.cursor = ''; hold(false);
  if (refit) update(false);
};
el.addEventListener('pointerup', (e) => {
  const o = drag?.o ?? null, click = still(press, e), options = still(right, e);
  if (view.draft) {
    const again = click && view.draft.at && still(view.draft.at, e) && e.timeStamp - view.draft.when < 400; press = right = null;
    if (again || options) endDrawing(true); else if (click) { aim(e); drawTo(); Object.assign(view.draft, { at: { x: e.clientX, y: e.clientY }, when: e.timeStamp }); }
    return;
  }
  drop(); press = right = null;
  if (click) select(o);
  if (options) {
    aim(e); const s = screwAt(); if (s) { screwMenu(e, s.label, !isOut(s.f, s.j), (there) => { setScrew(s.f, s.j, there); paintScrews(); marksChanged(); }); return; }
    const t = target();
    if (t) select(t.o, false);
    if (!t) boneHit() && skull ? skullMenu(e) : 0; else t.leg === null ? objectMenu(e, t.o, t.dot) : strapMenu(e, t.leg);
  }
});
el.addEventListener('pointercancel', () => { press = right = null; drop(); });
el.addEventListener('pointerleave', () => { if (!drag && (view.hot || view.hotLeg !== null)) { view.hot = view.hotLeg = null; hover(); } });
controls.addEventListener('change', closeMenu);
addEventListener('keydown', (e) => {
  if (view.draft && e.target.tagName !== 'INPUT') {
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); endDrawing(e.key === 'Enter'); return; }
    if (e.key === 'Backspace') { e.preventDefault(); view.draft.points.pop(); paintWires(); return; }
  }
  if (e.key === 'Enter' && $('menu').contains(e.target) && e.target.tagName === 'INPUT') closeMenu();
  if (e.key !== 'Escape') return;
  if (!$('menu').hidden) closeMenu(); else openPanel(null);
});

// ---------- toolbar and its panels ----------
let panel = null;
/** Opens one panel on the canvas, or none; its button folds it away again. */
function openPanel(name) {
  panel = name;
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== `panel-${name}`; });
  document.querySelectorAll('#tools [data-panel]').forEach((b) => b.setAttribute('aria-expanded', b.dataset.panel === name));
}
document.querySelectorAll('#tools [data-panel]').forEach((b) => { b.onclick = () => { closeMenu(); openPanel(panel === b.dataset.panel ? null : b.dataset.panel); }; });
document.querySelectorAll('.panel .fold').forEach((b) => { b.onclick = () => { (document.querySelector(`#tools [data-panel="${panel}"]`) ?? $('load')).focus(); openPanel(null); }; });
const VIEWS = { top: [0, -0.001, 1], front: [0, -1, 0.15], side: [1, 0, 0.15] };
const middle = () => { const c = [...state.components, ...state.straps]; return view.selected?.point ?? (c.length ? mul(c.reduce((a, q) => add(a, q.point), [0, 0, 0]), 1 / c.length) : mul(add(skull.min, skull.max), 0.5)); };
/** Is the camera already looking from this direction? */
const lookingFrom = (dir) => dot(unit(camera.position.clone().sub(controls.target).toArray()), unit(dir)) > 0.9999;
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => {
  if (!skull) return;
  const [x, y, z] = VIEWS[b.dataset.view], dir = head([x, y, z]);
  look(b.dataset.view !== 'top' && lookingFrom(dir) ? head([-x, -y, z]) : dir, 190, middle());        // a second click: the back, or the other side
}; });
$('screws').onclick = () => { view.screws = !view.screws; $('screws').setAttribute('aria-pressed', view.screws); closeMenu(); paintScrews(); };
$('area').onclick = () => { view.area = !view.area; $('area').setAttribute('aria-pressed', view.area); closeMenu(); paintArea(); };
$('tool-checks').append(badges(() => tally(checks.warnings)));

function setChecks(warnings, notes = []) {
  Object.assign(checks, { warnings, notes });
  const line = (text, cls) => {
    const o = [...state.components, ...state.straps, ...state.arrays, ...state.wires].find((c) => about(labelOf(c), text)), li = make('li', { className: cls });
    if (!o) { li.textContent = capital(text); return li; }
    li.append(make('button', { textContent: capital(text), title: 'Show it', onclick: () => {        // light up the component, or just the strap
      const n = shown ? shown.feet.findIndex((f) => about(f.label, text)) : -1;
      select(o); view.hot = n < 0 ? o : null; view.hotLeg = n < 0 ? null : n; hover();
      setTimeout(() => { view.hot = view.hotLeg = null; hover(); }, 1500);
    } }));
    return li;
  };
  $('warnings').replaceChildren(...(warnings.length ? warnings.map((w) => line(w, severe(w) ? 'bad' : '')) : [line(!empty() ? 'No problems found' : 'Nothing to check yet', 'good')]), ...notes.map((w) => line(w, 'info')));
  const f1 = (x) => (x == null ? '–' : x.toFixed(1)), feet = fittedStraps();
  $('report').hidden = !feet.length;
  $('report').tBodies[0].replaceChildren(...feet.map((f) => {
    const clear = f.holes.map((h) => h.driverClearance).filter((x) => x != null);
    return make('tr', {}, ...[capital(f.label), f.fit.maxGap.toFixed(2), f.holes.map((h) => f1(h.boneThickness)).join(', ') || '–', clear.length ? f1(Math.min(...clear)) : '–'].map((textContent) => make('td', { textContent })));
  }));
  $('export').disabled = exporting || !fits();
  syncAll();
}
const DIMS = {
  hubDiameter: 'Headpost base diameter', hubHeight: 'Headpost base height',
  footThickness: 'Strap thickness', footWidth: 'Strap width', holeDiameter: 'Screw hole diameter', csinkDiameter: 'Countersink diameter',
  csinkAngle: 'Countersink angle°', filletRadius: 'Fillet where straps meet', driverDiameter: 'Screwdriver diameter',
  firstGap: 'First gap (default)', interHoleGap: 'Between holes (default)', minBone: 'Warn if bone is thinner than', gap: 'Clearance to bone', valleyRadius: 'Span valleys tighter than (radius)',
};
function paramTable() {
  $('params').replaceChildren(...Object.entries(DIMS).map(([k, name]) => {
    const row = document.createElement('div'); row.className = 'row';
    const l = document.createElement('label'), i = document.createElement('input');
    l.textContent = name; l.htmlFor = i.id = `p-${k}`; Object.assign(i, { type: 'number', step: { csinkAngle: 5, gap: 0.05, minBone: 0.5, valleyRadius: 0.5 }[k] ?? 0.1, value: P()[k] });
    i.onchange = () => {
      const v = Number(i.value), zero = ['gap', 'filletRadius', 'minBone'].includes(k);
      const trial = { ...P(), [k]: v };
      const depth = (trial.csinkDiameter - trial.holeDiameter) / 2 / Math.tan(trial.csinkAngle / 2 / deg);
      const why = !(Number.isFinite(v) && (zero ? v >= 0 : v > 0)) || i.value === '' ? 'must be a positive number'
        : trial.csinkDiameter <= trial.holeDiameter ? 'countersink must be wider than the hole'
        : !(trial.csinkAngle >= 40 && trial.csinkAngle <= 140) ? 'countersink angle must be 40 to 140°'
        : depth >= trial.footThickness ? 'countersink would be deeper than the strap is thick'
        : trial.csinkDiameter >= trial.footWidth ? 'strap must be wider than the countersink' : null;
      i.setCustomValidity(why ?? '');
      if (why) { i.reportValidity(); i.value = P()[k]; setTimeout(() => i.setCustomValidity(''), 2500); return; }
      if (v === DEFAULTS[k]) delete state.params[k]; else state.params[k] = v;
      syncAll(); update();
    };
    i.dataset.sync = ''; i.sync = () => { if (i !== document.activeElement) i.value = P()[k]; };        // some can be set in the sidebar too
    row.append(l, i); return row;
  }));
}

function message(t) { $('busy').hidden = !t; $('busy').textContent = t ?? ''; }
function fileNote(t) { $('fileNote').textContent = t ?? ''; if (t) openPanel('load'); }

// ---------- skull ----------
// Which way is up is judged from the bone. A choice made by hand is remembered for that skull file, in this browser and in every saved design.
const upKey = (name) => `top of ${name}`;
function knownUp(name) { try { const u = localStorage.getItem(upKey(name)); return UPS.includes(u) ? u : null; } catch { return null; } }
const findArea = () => { area = safeArea(skull, skullInfo.up); setArea(area); };
function turnTo(up) {
  skullInfo.up = up; setUp(up); $('up').value = up; findArea();
  try { localStorage.setItem(upKey(skullInfo.name), up); } catch { /* only not remembered */ }
}
/** The bone at the top of the head, in the middle, or null. */
function crown() {
  const from = fromHead(skullInfo.up, add(topOf(skull, skullInfo.up), [0, 0, 10])), t = skull.cast(from, head([0, 0, -1]));
  return t === null ? null : mad(from, head([0, 0, 1]), -t);
}
let started = null;           // the design as the app made it, to tell whether anything was done to it since
const untouched = () => JSON.stringify(state) === started;
/** One headpost on top of the head. */
function startDesign() {
  const top = crown(); if (!top) throw new Error('there is no bone at the top, above the middle of the file. Try another "Top of head"');
  const post = { type: 'post', tilt: [0, 0], turn: 0, feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })), lock: false };
  const q = startPlace(skull, topOf(skull, skullInfo.up), post, state.params, skullInfo.up) ?? localFrame(skull.cast, top, head([0, 0, 1]));
  state.components = [{ ...post, point: q.point, normal: q.normal }]; started = JSON.stringify(state);
}
const overview = () => look(head([0.7, -1, 0.9]), 2.6 * Math.max(...skull.max.map((v, i) => v - skull.min[i])), crown() ?? mul(add(skull.min, skull.max), 0.5));
$('up').onchange = (e) => {
  if (!skull) return;
  const fresh = untouched(); closeMenu(); turnTo(e.target.value);
  if (fresh) { try { startDesign(); view.selected = view.hot = view.hotLeg = null; render(); update(); } catch (x) { message(`Could not place a headpost: ${x.message}`); } }
  overview();
};
/** skullInfo.scale is mm per number in the file: the units times the scale shown. Only their product is saved, so otherwise it is shown as plain units if it is one, or as scaled mm. */
function showScale() {
  const unit = skullInfo.unit ??= Number([...$('units').options].find((o) => Math.abs(o.value / skullInfo.scale - 1) < 1e-4)?.value ?? 1);
  $('units').value = unit; $('scale').value = Number((skullInfo.scale / unit).toPrecision(5));
}
const rescale = (unit, by) => useSkull(skullBytes, { ...skullInfo, unit, scale: unit * by });
$('units').onchange = (e) => { if (skull) rescale(Number(e.target.value), skullInfo.scale / skullInfo.unit); };
$('scale').onchange = (e) => {
  if (!skull) return;
  const by = Number(e.target.value); if (by > 0 && Number.isFinite(by)) rescale(skullInfo.unit, by); else showScale();
};
/** fresh: start with one headpost in the middle. Changing only the size scales the design along with the skull, or starts again if nothing was done to it. */
function useSkull(bytes, info, fresh = true) {
  message('Preparing skull…'); fileNote(null);
  return new Promise((done) => setTimeout(() => {
    try {
      const pos = parseBinarySTL(bytes, info.scale), forWorker = pos.slice(), same = skullBytes === bytes, f = same ? info.scale / skullInfo.scale : 1, asMade = same && untouched();
      endDrawing(false); closeMenu(); view.selected = view.hot = view.hotLeg = null;
      if (same) for (const o of [...state.components, ...state.straps, ...marks(), ...state.wires.flatMap((w) => w.points)]) o.point = mul(o.point, f); else { state.components = []; state.straps = []; state.craniotomies = []; state.arrays = []; state.wires = []; forget(); started = JSON.stringify(state); }
      skull = new Skull(pos); skullBytes = bytes; const again = fresh && (!same || asMade);           // the top of the head is judged in mm, so again at the new size
      skullInfo = { ...info, up: (same && asMade ? null : info.up) ?? knownUp(info.name) ?? guessUp(skull) }; setUp(skullInfo.up); $('up').value = skullInfo.up; findArea();
      if (asMade) started = JSON.stringify(state);
      setBone(skull.geometry, skull.cast); startWorker(forWorker);
      if (same) drawBrain(); else brainFor(info.name);
      const s = skull.max.map((v, i) => v - skull.min[i]), odd = !skullSized(skull);
      $('size').textContent = `${s.map((v) => v.toFixed(1)).join(' × ')} mm${odd ? ': that is not skull-sized. Check the file units and the scale.' : ''}`;
      $('size').classList.toggle('alert', odd); if (odd) openPanel('skull');
      showScale();
      if (again) startDesign();
      camera.far = 20 * Math.max(...s); camera.updateProjectionMatrix();
      overview();
      render(); paintMarks(); update(); done(true);
    } catch (e) { message(`Could not use this skull: ${e.message}`); done(false); }
  }, 30));
}
function guessScale(bytes) {
  const p = parseBinarySTL(bytes); let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < p.length; i += 3) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
  return hi - lo > 1000 ? 1 / 25.4 : 1;
}
async function fetchFile(kind, name) {
  const r = await fetch(`/api/${kind}/${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error(`${name} is not in input/${kind}`);
  return r.arrayBuffer();
}
function fetchSkull(name) { message(`Loading ${name}…`); return fetchFile('skull', name); }
const listed = (n, list = 'skulls') => [...$(list).options].some((o) => o.value === n);
function showUploaded(name, list = 'skulls') { if (!listed(name, list)) $(list).add(new Option(name, name)); $(list).value = name; }
/** What is in input/skull and input/brain. Again whenever the window is returned to, as scan-prep may have added some. */
async function relist() {
  for (const list of ['skulls', 'brains']) for (const n of await (await fetch(`/api/${list}`)).json()) if (!listed(n, list)) $(list).add(new Option(n, n));
}
window.addEventListener('focus', () => relist().catch(() => {}));          // without the server the lists just stay as they are

// ---------- brain ----------
let brain = null, brainAsk = 0;            // { bytes, name, cast: once it is drawn }, in the coordinates and units of the skull
/** Draws it at the scale of the skull, and sets the arrays on it. */
function drawBrain() {
  view.hasBrain = false; $('brainNote').textContent = ''; $('brainNote').classList.remove('alert');
  if (!brain) { setBrain(null); marksChanged(); return; }
  try {
    const b = new Skull(parseBinarySTL(brain.bytes, skullInfo.scale)), at = b.min.map((v, i) => (v + b.max[i]) / 2); setBrain(b); brain.cast = b.cast; view.hasBrain = true;
    const out = at.some((v, i) => v < skull.min[i] || v > skull.max[i]);
    $('brainNote').textContent = out ? 'This brain is not inside this skull. Are they from the same scan?' : ''; $('brainNote').classList.toggle('alert', out);
  } catch (e) { setBrain(null); brain = null; $('brains').value = ''; $('brainNote').textContent = `Could not use this brain: ${e.message}`; $('brainNote').classList.add('alert'); }
  marksChanged();
}
/** get: gives the file. Only the last one asked for is used. */
async function useBrain(name, get) {
  const ask = ++brainAsk; brain = null; $('brains').value = name; 
  if (name) {
    $('brainNote').textContent = `Loading ${name}…`; $('brainNote').classList.remove('alert');
    try { const bytes = await get(); if (ask !== brainAsk) return; brain = { bytes, name }; } catch (e) { if (ask === brainAsk) { drawBrain(); $('brains').value = ''; $('brainNote').textContent = e.message; $('brainNote').classList.add('alert'); } return; }
  }
  drawBrain();
}
/** A new skull comes with the brain of the same name, if there is one. */
const brainFor = (name) => useBrain(listed(name, 'brains') ? name : '', () => fetchFile('brain', name));
function brainOn(on) { showBrain(on); $('brainShown').checked = on; }
$('brains').onchange = (e) => { const n = e.target.value; brainOn(true); useBrain(n, () => (opened.get(n) ?? { arrayBuffer: () => fetchFile('brain', n) }).arrayBuffer()); };
$('skullClear').onchange = (e) => showSkull(true, e.target.checked);
$('brainShown').onchange = (e) => brainOn(e.target.checked);
const opened = new Map();                  // brains that are not in input/brain
$('openBrain').onclick = () => $('brainFile').click();
$('brainFile').onchange = (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  opened.set(f.name, f); showUploaded(f.name, 'brains'); brainOn(true); useBrain(f.name, () => f.arrayBuffer());
};
$('skulls').onchange = async (e) => {
  const name = e.target.value;
  try { const b = await fetchSkull(name); await useSkull(b, { name, scale: guessScale(b) }); } catch (x) { message(x.message); }
};
$('openSkull').onclick = () => $('skullFile').click();

// ---------- scan-prep, in a tab of its own so that the design stays open ----------
let scanPort = Number(sessionStorage.getItem('scanPort'));           // also after this page is loaded again
const scanNote = (t, bad = false) => { $('scanNote').textContent = t; $('scanNote').classList.toggle('alert', bad); };
$('scanPrep').onclick = async () => {
  const tab = window.open('', 'scan-prep');                  // at once, or the browser blocks it; finds the tab again if it is still open
  let fresh = true; try { fresh = tab.location.href === 'about:blank'; } catch { fresh = false; }
  $('scanPrep').disabled = true; scanNote('Starting scan prep…');
  try {
    if (!tab) throw new Error('The browser blocked the new tab. Allow pop-ups for this page');
    const r = await (await fetch('/api/scan-prep', { method: 'POST', body: '{}' })).json(); if (!r.ok) throw new Error(`Scan prep could not start: ${r.log}`);
    scanPort = r.port; sessionStorage.setItem('scanPort', scanPort); if (fresh) tab.location.href = `http://${location.hostname}:${r.port}/?from=${location.port}`; tab.focus(); scanNote('Open in another tab. What you save there appears here.');
  } catch (e) { if (fresh) tab?.close(); scanNote(e.message, true); }
  $('scanPrep').disabled = false;
};
/** Opens what scan-prep saved. A design that was worked on is not thrown away unasked. */
async function takeScans(s, b) {
  await relist();
  if (s && listed(s)) {
    const open = async () => { $('skulls').value = s; brainOn(true); scanNote(''); const bytes = await fetchSkull(s); await useSkull(bytes, { name: s, scale: guessScale(bytes) }); };
    if (!skull || untouched()) return open();
    openPanel('skull'); scanNote(`${s} is ready. Opening it starts a new design; save this one first if you want to keep it.`);
    const x = document.createElement('button'); x.className = 'wide main'; x.textContent = `Open ${s}`; x.onclick = () => open().catch((e) => message(e.message)); $('scanNote').append(x); x.focus();
  } else if (b && listed(b, 'brains')) { brainOn(true); scanNote(''); await useBrain(b, () => fetchFile('brain', b)); }
}
window.addEventListener('message', (e) => {
  if (!scanPort || e.origin !== `http://${location.hostname}:${scanPort}` || e.data?.app !== 'scan-prep') return;
  e.source?.postMessage({ app: 'strapworks' }, e.origin); window.focus(); takeScans(e.data.skull, e.data.brain).catch((x) => message(x.message));
});
$('skullFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  message(`Loading ${f.name}…`);
  try {
    const b = await f.arrayBuffer(), scale = guessScale(b);
    const { id } = await (await fetch('/api/skull', { method: 'POST', body: b })).json();
    showUploaded(f.name); await useSkull(b, { name: f.name, id, scale });
  } catch (x) { message(`Could not open ${f.name}: ${x.message}`); }
};

// ---------- save, load, export ----------
$('save').onclick = async () => {
  const body = JSON.parse(JSON.stringify({ name: $('name').value, saved: saved() })), p = document.createElement('p');
  $('save').disabled = true; $('save').textContent = 'Saving…';
  try {
    body.design = await fullDesign().catch(() => null);      // the design itself is saved even if this fails
    const r = await (await fetch('/api/save', { method: 'POST', body: JSON.stringify(body) })).json();
    if (!r.design) throw new Error(r.log);
    p.className = `note${r.stl ? '' : ' alert'}`;
    p.textContent = r.stl ? `Saved ${r.design} and ${r.stl}. ${r.log}` : `Saved ${r.design}, but no STL: ${r.log}`;
  } catch (x) { p.className = 'note alert'; p.textContent = `Not saved: ${x.message}`; }
  $('save').disabled = false; $('save').textContent = 'Save design + STL';
  $('result').replaceChildren(p);
};
$('load').onclick = $('loadAgain').onclick = () => { closeMenu(); $('loadFile').click(); };
// one name for both files
$('name').oninput = () => { $('stepName').value = $('name').value; }; $('stepName').oninput = () => { $('name').value = $('stepName').value; };
$('loadFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const j = checked(JSON.parse(await f.text()));      // refuse a bad file before changing anything
    if (j.skull.name !== skullInfo?.name) {
      if (listed(j.skull.name) && !skullInfo?.id) {
        const b = await fetchSkull(j.skull.name); $('skulls').value = j.skull.name;
        await useSkull(b, { name: j.skull.name, scale: j.skull.scale }, false);
      } else if (!skull || !sitsOn(skull.cast, j)) throw new Error(`it was made on "${j.skull.name}". Open that skull first, whatever it is called now, then load the design`);
    } else if (Math.abs(j.skull.scale / skullInfo.scale - 1) > 1e-6) await useSkull(skullBytes, { ...skullInfo, unit: undefined, scale: j.skull.scale }, false);
    if (j.skull.up && j.skull.up !== skullInfo.up) turnTo(j.skull.up);
    endDrawing(false);
    for (const k of Object.keys(state)) state[k] = j[k];
    view.selected = view.hot = view.hotLeg = null; closeMenu(); forget(); fileNote(null);
    $('name').value = $('stepName').value = f.name.replace(/(\.design)?\.json$/, '');
    render(); paramTable(); paintMarks(); update();
    const first = state.components[0] ?? state.straps[0]; if (first) look(add(tilted(first.normal, first.tilt), head([0.4, -0.8, 0])), 190, middle());
    openPanel(null);
  } catch (x) { fileNote(`Cannot load ${f.name}: ${x.message}`); }
};
let exporting = false;
$('export').onclick = async () => {
  exporting = true; $('export').disabled = true; $('tool-step').classList.add('working');
  const t0 = Date.now(), tick = setInterval(() => { $('export').textContent = `Building and checking… ${Math.round((Date.now() - t0) / 1000)} s`; }, 500);
  $('stepResult').replaceChildren();
  const out = document.createElement('div');
  try {
    const stuck = shown.warnings.filter((w) => /driver/.test(w));
    const design = await fullDesign();
    design.craniotomies = state.craniotomies; design.arrays = state.arrays; design.warnings = [...shown.warnings];
    design.skull = { name: skullInfo.name, id: skullInfo.id, scale: skullInfo.scale };
    const r = await (await fetch('/api/export', { method: 'POST', body: JSON.stringify({ name: $('name').value, design }) })).json();
    const p = document.createElement('p'); p.className = `note${r.ok ? '' : ' alert'}`;
    p.textContent = r.ok ? `Saved ${r.file}, the solid passed its checks. ` : 'Not exported: the part failed its checks.';
    if (r.ok) { const a = document.createElement('a'); a.href = `/api/step/${encodeURIComponent(r.name)}`; a.textContent = 'Download a copy'; p.append(a); }
    if (r.ok && stuck.length) { const n = document.createElement('p'); n.className = 'note alert'; n.textContent = `Exported, but check these screws: ${stuck.join('; ')}.`; out.append(n); }
    const pre = document.createElement('pre'); pre.textContent = r.log.trim(); out.prepend(p); out.append(pre);
  } catch (x) { out.textContent = `Export failed: ${x.message}`; }
  clearInterval(tick); exporting = false; $('export').disabled = !fits(); $('export').textContent = 'Export STEP'; $('tool-step').classList.remove('working');
  $('stepResult').replaceChildren(out);
};

// ---------- start ----------
render(); paramTable(); resize();
window.designer = { state, view, checks, camera, controls, onScreen, asModels, get shown() { return shown; }, get busy() { return busy; } };   // for testing
(async () => {
  try {
    await relist(); const names = [...$('skulls').options].map((o) => o.value);
    if (!names.length) { message('Import a skull STL to begin'); openPanel('skull'); return; }
    const asked = new URLSearchParams(location.search), want = asked.get('skull'), lone = asked.get('brain'); if (location.search) history.replaceState(null, '', location.pathname);     // from scan-prep
    const first = names.includes(want) ? want : names.find((n) => /skull/i.test(n)) ?? names[0];
    $('skulls').value = first; const b = await fetchSkull(first); await useSkull(b, { name: first, scale: guessScale(b) });
    if (lone && !want) await takeScans(null, lone);
  } catch (e) { message(`Could not start: ${e.message}`); }
})();
