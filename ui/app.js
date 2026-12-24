import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Skull, parseBinarySTL } from '../src/skull.js';
import { DEFAULTS, localFrame } from '../src/conform.js';
import { tilted, inBore } from '../src/components.js';
import { keepFrame, halfSize, insideKeepout, keepoutWarnings } from '../src/keepout.js';
import postMesh from '../src/post-mesh.json';
import { add, sub, mul, mad, dot, cross, unit, reject } from '../src/vec.js';

const $ = (id) => document.getElementById(id);
const deg = 180 / Math.PI;

// ---------- design state ----------
const state = {
  point: null,                 // on the skull
  axis: [0, 0, 1],             // post direction
  tilt: [0, 0],                // degrees from the skull normal
  lock: false,
  postTurn: 0,                 // degrees about its own axis; the post has a flat front
  feet: [90, -30, -150].map((angle) => ({ angle, holes: 2 })),
  keepouts: [],                // markings only: see src/keepout.js
  parts: [],                   // chambers and pedestal bases built in: { type, point, normal, tilt, turn, feet }
  margin: 0,                   // extra distance kept from every marking, mm
  params: {},                  // only values that differ from DEFAULTS
};
/** The feet of the headpost and of every part, numbered as in the fitted design. */
const legs = () => [...state.feet.map((f, i) => ({ list: state.feet, i, part: null })), ...state.parts.flatMap((c, k) => c.feet.map((f, i) => ({ list: c.feet, i, part: k })))];
const P = () => ({ ...DEFAULTS, ...state.params });
let skull = null, skullInfo = null, skullBytes = null, normal = [0, 0, 1], shown = null;

// ---------- scene ----------
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const renderer = new THREE.WebGLRenderer({ canvas: $('canvas'), antialias: true });
const scene = new THREE.Scene(); scene.background = new THREE.Color('#eef1f4');
const camera = new THREE.PerspectiveCamera(30, 1, 1, 3000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;
scene.add(new THREE.HemisphereLight('#ffffff', '#9a9a92', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 2.0); scene.add(sun);
let dirty = true;
const redraw = () => { dirty = true; };
controls.addEventListener('change', redraw);

const boneMat = new THREE.MeshStandardMaterial({ color: '#e6dcc3', roughness: 0.85, side: THREE.DoubleSide });
let boneMesh = null;

// Keep-outs are painted onto the skull in its shader, so they follow the bone exactly.
const MAX_KEEP = 24;
const vecs = (T) => ({ value: Array.from({ length: MAX_KEEP }, () => new T()) });
const keepUniforms = { kP: vecs(THREE.Vector4), kN: vecs(THREE.Vector3), kU: vecs(THREE.Vector3), kS: vecs(THREE.Vector3), kCount: { value: 0 }, kMargin: { value: 0 } };
boneMat.onBeforeCompile = (s) => {
  Object.assign(s.uniforms, keepUniforms);
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
    varying vec3 vW; uniform vec4 kP[${MAX_KEEP}]; uniform vec3 kN[${MAX_KEEP}]; uniform vec3 kU[${MAX_KEEP}]; uniform vec3 kS[${MAX_KEEP}];
    uniform int kCount; uniform float kMargin;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
    for (int i = 0; i < ${MAX_KEEP}; i++) { if (i >= kCount) break;
      vec3 d = vW - kP[i].xyz; float r = kP[i].w; if (abs(dot(d, kN[i])) > r + 8.0) continue;
      vec2 q = vec2(dot(d, kU[i]), dot(d, cross(kN[i], kU[i])));
      float e = (kS[i].x < 0.5 ? length(q) : max(abs(q.x), abs(q.y))) - r;          // <0 inside
      vec3 c = kS[i].y > 0.5 ? vec3(0.78, 0.07, 0.05) : vec3(0.22, 0.12, 0.62);
      float w = kS[i].z > 0.5 ? 0.7 : 0.35, on = e < -w ? 0.4 : e < 0.0 ? 1.0 : e < kMargin ? 0.2 : 0.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, c, on); if (on > 0.0) diffuseColor.a = max(diffuseColor.a, 0.75); }`);
};
let selected = null, hits = [];
function paintKeepouts() {
  state.keepouts.forEach((k, i) => {
    const { n, u } = keepFrame(k);
    keepUniforms.kP.value[i].set(...k.point, halfSize(k)); keepUniforms.kN.value[i].set(...n); keepUniforms.kU.value[i].set(...u);
    keepUniforms.kS.value[i].set(k.shape === 'circle' ? 0 : 1, hits[i] ? 1 : 0, i === selected ? 1 : 0);
  });
  keepUniforms.kCount.value = state.keepouts.length; keepUniforms.kMargin.value = state.margin; redraw();
}
/** Work out what touches a marking; the design itself is not changed. */
function checkKeepouts() {
  if (shown) {
    const r = keepoutWarnings(state.keepouts, shown.meshes, shown.hub, state.margin, shown.components.map((c, i) => ({ label: c.label, mesh: shown.partMeshes[i] })), shown.feet.map((f) => f.label));
    hits = r.hit; shown.warnings = [...r.warnings, ...shown.fitWarnings]; paint();
    if (!shown.quick) list(shown.warnings, 'No problems found', shown.notes);
  }
  paintKeepouts();
}

// Holes and chamber openings are cut in the shader: skip pixels inside a drill, countersink or opening.
const MAX_HOLES = 160, MAX_PARTS = 4;
const holeUniforms = {
  holeP: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) },             // w: where it starts
  holeS: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) },             // radius, cone start, cone slope, end
  boreP: { value: Array.from({ length: MAX_PARTS }, () => new THREE.Vector4()) },             // w: radius
  boreN: { value: Array.from({ length: MAX_PARTS }, () => new THREE.Vector3(0, 0, 1)) },
  holeN: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector3(0, 0, 1)) },
  holeCount: { value: 0 }, boreCount: { value: 0 },
};
function metal(color) {
  const m = new THREE.MeshStandardMaterial({ color, metalness: 0.25, roughness: 0.45, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, holeUniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW; uniform vec4 holeP[${MAX_HOLES}]; uniform vec3 holeN[${MAX_HOLES}]; uniform vec4 holeS[${MAX_HOLES}]; uniform int holeCount;
      uniform vec4 boreP[${MAX_PARTS}]; uniform vec3 boreN[${MAX_PARTS}]; uniform int boreCount;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      for (int i = 0; i < ${MAX_HOLES}; i++) { if (i >= holeCount) break;
        vec3 d = vW - holeP[i].xyz; float h = dot(d, holeN[i]); float r = length(d - h * holeN[i]);
        if (h > holeP[i].w && h < holeS[i].w && r < holeS[i].x + max(0.0, h - holeS[i].y) * holeS[i].z) discard; }
      for (int i = 0; i < ${MAX_PARTS}; i++) { if (i >= boreCount) break;
        vec3 d = vW - boreP[i].xyz; float h = dot(d, boreN[i]);
        if (h > -18.0 && h < 16.0 && length(d - h * boreN[i]) < boreP[i].w) discard; }`);
  };
  return m;
}
const plainMat = metal('#8fa6c0'), warnMat = metal('#e0a35c'), badMat = metal('#d9695f'), hotMat = metal('#5f93d6');
const postMat = plainMat, badPostMat = badMat;
// Where a part's foot crosses another foot the two surfaces coincide: draw the part's foot in front, so they do not flicker.
const inFront = new Map([plainMat, warnMat, badMat, hotMat].map((m) => { const f = metal(m.color); f.polygonOffset = true; f.polygonOffsetFactor = -1; f.polygonOffsetUnits = -4; return [m, f]; }));
const holeMat = new THREE.MeshStandardMaterial({ color: '#6f859d', metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide });
const part = new THREE.Group(); scene.add(part);
let hover = null, hotPart = null;

function drawPart(m) {
  part.traverse((o) => o.geometry?.dispose()); part.clear();
  const p = m.params, A = new THREE.Vector3(...m.pose.axis), Z = new THREE.Vector3(0, 0, 1);
  const mesh = (g, mat, tag) => {
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.BufferAttribute(g.positions, 3)); b.setIndex(new THREE.BufferAttribute(g.index, 1));
    b.computeVertexNormals();
    const o = new THREE.Mesh(b, mat); Object.assign(o.userData, tag); part.add(o);
  };
  m.meshes.forEach((g, i) => mesh(g, plainMat, { kind: 'foot', foot: i }));
  mesh(m.hub, postMat, { kind: 'post' });
  m.partMeshes.forEach((g, i) => mesh(g, plainMat, { kind: 'part', part: i }));
  const pb = new THREE.BufferGeometry();
  pb.setAttribute('position', new THREE.Float32BufferAttribute(postMesh.positions, 3)); pb.setIndex(postMesh.index);
  // The shader works in skull coordinates, so the points themselves are moved. Turn 0: flat front away from 90 degrees.
  const ax = m.pose.axis, X = m.pose.xref, Y = cross(ax, X), t = (m.pose.postTurn ?? 0) / deg;
  const x = add(mul(X, Math.cos(t)), mul(Y, Math.sin(t)));
  pb.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...cross(ax, x)), A).setPosition(...m.pose.hubTop));
  pb.computeVertexNormals();
  const post = new THREE.Mesh(pb, postMat); post.userData.kind = 'post'; part.add(post);

  const r = p.holeDiameter / 2, R = p.csinkDiameter / 2, k = Math.tan(p.csinkAngle / 2 / deg), z0 = p.footThickness - (R - r) / k;
  const lathe = new THREE.LatheGeometry([[r, 0], [r, z0], [R, p.footThickness]].map(([x, y]) => new THREE.Vector2(x, y)), 40).rotateX(Math.PI / 2);
  const holes = m.feet.flatMap((f) => f.holes);
  for (const h of holes) {
    const o = new THREE.Mesh(lathe, holeMat);
    o.quaternion.setFromUnitVectors(Z, new THREE.Vector3(...h.normal)); o.position.set(...h.point); part.add(o);
  }
  const cuts = holes.map((h) => [h.point, h.normal, -1.5, r, z0, k, p.footThickness + 0.8]);
  for (const c of m.components) for (const q of c.screwAxes) {      // angled holes of a pedestal base
    const s = c.screws.diameter / 2, long = c.height / dot(q.dir, c.axis);
    cuts.push([q.point, q.dir, -c.drop - 5, s, 1e6, 0, long + 1]);
    const o = new THREE.Mesh(new THREE.CylinderGeometry(s, s, long + c.drop - 0.25, 20, 1, true).rotateX(Math.PI / 2), holeMat);
    o.quaternion.setFromUnitVectors(Z, new THREE.Vector3(...q.dir)); o.position.set(...mad(q.point, q.dir, (long - c.drop - 0.25) / 2)); part.add(o);
  }
  holeUniforms.holeCount.value = Math.min(MAX_HOLES, cuts.length);
  cuts.slice(0, MAX_HOLES).forEach(([q, n, from, ...size], i) => { holeUniforms.holeP.value[i].set(...q, from); holeUniforms.holeN.value[i].set(...n); holeUniforms.holeS.value[i].set(...size); });
  const open = m.components.filter((c) => c.bore);
  holeUniforms.boreCount.value = open.length;
  open.forEach((c, i) => { holeUniforms.boreP.value[i].set(...c.base, c.bore - 0.03); holeUniforms.boreN.value[i].set(...c.axis); });
  part.updateMatrixWorld(true);        // so it can be grabbed before the next frame is drawn
  paint(); redraw();
}
const severe = (w) => /cuts|too sharply|overlap|runs into|not joined|cannot be built|no room|in the way|no straight driver/.test(w);
function paint() {
  if (!shown) return;
  const plain = !skullShown;           // with the skull hidden, show the bare part without warning colours
  const blocked = !plain && shown.warnings.some((t) => t.startsWith('post:'));
  for (const o of part.children) if (o.userData.kind === 'post') o.material = blocked ? badPostMat : postMat; else if (o.userData.kind === 'foot') {
    const w = shown.warnings.filter((t) => new RegExp(`(^|and )${shown.feet[o.userData.foot]?.label}\\b`).test(t));
    const mat = hover === o.userData.foot ? hotMat : plain ? plainMat : w.some(severe) ? badMat : w.length ? warnMat : plainMat;
    o.material = shown.feet[o.userData.foot]?.part == null ? mat : inFront.get(mat);
  } else if (o.userData.kind === 'part') {
    const c = shown.components[o.userData.part], w = shown.warnings.filter((t) => c && t.startsWith(`${c.label}:`));
    o.material = hotPart === o.userData.part ? hotMat : plain ? plainMat : w.some(severe) ? badMat : w.length ? warnMat : plainMat;
  }
}

function resize() {
  const { clientWidth: w, clientHeight: h } = $('view');
  renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix(); redraw();
}
new ResizeObserver(resize).observe($('view'));
(function loop() {
  requestAnimationFrame(loop);
  if (!dirty) return;
  dirty = false;
  sun.position.copy(camera.position).add(new THREE.Vector3(40, -30, 90)); sun.target.position.copy(controls.target); sun.target.updateMatrixWorld();
  renderer.render(scene, camera);
})();

function look(dir, dist = 190, target = state.point) {
  if (!target) return;
  controls.target.set(...target); camera.position.set(...mad(target, unit(dir), dist)); controls.update(); redraw();
}
const VIEWS = { top: () => [0, -0.001, 1], front: () => [0, -1, 0.15], side: () => [1, 0, 0.15], post: () => add(state.axis, [0, -0.001, 0]) };
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => look(VIEWS[b.dataset.view]()); });
let skullShown = true;
$('skullToggle').onclick = () => {
  skullShown = !skullShown; if (boneMesh) boneMesh.visible = skullShown;
  $('skullToggle').textContent = skullShown ? 'Hide skull' : 'Show skull'; $('ghost').disabled = !skullShown; closePop(); paint(); redraw();
};
$('ghost').onchange = (e) => { boneMat.transparent = e.target.checked; boneMat.opacity = e.target.checked ? 0.35 : 1; boneMat.depthWrite = !e.target.checked; boneMat.needsUpdate = true; redraw(); };

// ---------- fitting ----------
let worker = null, busy = false, pending = null, seq = 0, settle = 0, designWait = null, token = 0;
function startWorker(positions) {
  worker?.terminate(); busy = true; pending = null; shown = null;
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = onWorker;
  worker.onerror = (e) => message(`Fitting stopped: ${e.message}`);
  worker.postMessage({ type: 'skull', positions, token: ++token }, [positions.buffer]);
}
function onWorker({ data: m }) {
  if (m.type === 'design') { designWait?.resolve(m.design); designWait = null; return; }
  if (m.type === 'error' && m.for === 'design') { designWait?.reject(new Error(m.message)); designWait = null; return; }
  busy = false;
  if (m.type === 'preview') { shown = m; m.fitWarnings = m.warnings; message(null); drawPart(m); report(m); showHeights(); checkKeepouts(); }
  if (m.type === 'error') { shown = null; showHeights(); list([`Cannot fit here: ${m.message}`]); $('export').disabled = true; }
  if (pending) { const p = pending; pending = null; send(p); }
}
function send(p) { if (busy) { pending = p; return; } busy = true; worker.postMessage(p); }
const buildParts = () => state.parts.map((c) => ({ type: c.type, point: c.point, axis: tilted(c.normal, c.tilt), turn: c.turn, feet: c.feet }));
const pose = () => ({ point: state.point, axis: state.axis, postTurn: state.postTurn });
/** Refit. While dragging use the coarse grid, then the full one once things settle. */
function update(quick = false) {
  if (!skull || !state.point) return;
  send({ type: 'preview', id: ++seq, quick, pose: pose(), feet: state.feet, params: state.params, parts: buildParts() });
  clearTimeout(settle);
  if (quick) settle = setTimeout(() => update(false), 200);
}
function fullDesign() {
  return new Promise((resolve, reject) => {
    designWait = { resolve, reject };
    worker.postMessage({ type: 'design', pose: pose(), feet: state.feet, params: state.params, parts: buildParts() });
  });
}

// ---------- post position and direction ----------
function tangents(n) { const u = unit(reject(Math.abs(n[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0], n)); return [u, cross(n, u)]; }
function axisFromTilt() { state.axis = tilted(normal, state.tilt); }
function tiltOf(axis, n) {
  const [u, v] = tangents(n), c = Math.max(0.2, dot(axis, n));
  return [dot(axis, u), dot(axis, v)].map((x) => Math.atan(x / c) * deg);
}
function tiltFromAxis() { state.tilt = tiltOf(state.axis, normal); }
function place(point, up) {
  let f;
  try { f = localFrame(skull.cast, point, up); } catch { return false; }
  // stay on the skull under the pointer; the frame only supplies the direction
  state.point = f.point; normal = f.normal;
  state.lock ? tiltFromAxis() : axisFromTilt();
  showTilt();
  return true;
}
function showTilt() { ['tiltA', 'tiltB'].forEach((id, i) => { if (document.activeElement !== $(id)) $(id).value = Math.round(state.tilt[i] * 10) / 10; }); }

// ---------- mouse ----------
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
function partHit() {
  const h = ray.intersectObjects(part.children, false).find((x) => x.object.userData.kind && !(shown && x.object.userData.kind !== 'part' && inBore(shown.components, x.point.toArray())));
  if (!h) return null;
  const b = skullShown ? boneHit() : null;
  return b && b.t < h.distance - 0.5 && !boneMat.transparent ? null : h.object.userData;
}
/** Angle of the pointer about the post or a part, measured on the skull or, off it, in the plane of its base. */
function pointerAngle(part = null) {
  const own = part === null ? null : state.parts[part];
  const c = own ? own.point : shown?.pose.centre ?? state.point, A = own ? tilted(own.normal, own.tilt) : state.axis;
  let p = boneHit()?.point;
  if (!p) {
    const o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray(), k = dot(d, A);
    if (Math.abs(k) < 0.05) return null;
    p = mad(o, d, dot(sub(c, o), A) / k);
  }
  const X = own ? tangents(A)[0] : unit(reject([1, 0, 0], A)), r = reject(sub(p, c), A);
  return Math.hypot(...r) < 1 ? null : Math.atan2(dot(r, cross(A, X)), dot(r, X)) * deg;
}
const wrap = (a) => ((a % 360) + 540) % 360 - 180;
let drag = null, press = null;
/** An axis turned by the pointer's movement since the last event. */
function turned(axis, e) {
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const a = new THREE.Vector3(...axis).applyAxisAngle(up, (e.clientX - drag.x) * 0.004).applyAxisAngle(right, (e.clientY - drag.y) * 0.004).toArray();
  drag.x = e.clientX; drag.y = e.clientY;
  return unit(a);
}
function onScreen(p) {
  const b = renderer.domElement.getBoundingClientRect(), s = new THREE.Vector3(...p).project(camera);
  return [b.left + (s.x + 1) / 2 * b.width, b.top + (1 - s.y) / 2 * b.height];
}
const screenOffset = (p, e) => { const [x, y] = onScreen(p); return { dx: x - e.clientX, dy: y - e.clientY }; };
const el = renderer.domElement;
el.addEventListener('pointerdown', (e) => {
  closePop();
  press = null;
  if (e.button !== 0) return;
  aim(e);
  const h = partHit();
  if (!h) {
    press = { x: e.clientX, y: e.clientY };        // a click if the pointer hardly moves, otherwise an orbit
    if (!skullShown) press = null;                 // nothing to mark on a hidden skull
    const k = skullShown ? keepoutAt(boneHit()?.point) : null;
    if (k === null) return;
    e.stopImmediatePropagation(); el.setPointerCapture(e.pointerId); controls.enabled = false;
    drag = { mode: 'keep', k, ...screenOffset(state.keepouts[k].point, e) }; select(k);
    return;
  }
  e.stopImmediatePropagation(); el.setPointerCapture(e.pointerId); controls.enabled = false;
  if (h.kind === 'part' && state.parts[h.part]) {
    const c = state.parts[h.part];
    press = { x: e.clientX, y: e.clientY };          // a click opens its settings
    drag = { ...h, mode: e.shiftKey ? 'tiltPart' : 'part', x: e.clientX, y: e.clientY, ...screenOffset(c.point, e) };
    return;
  }
  drag = { ...h, mode: h.kind === 'post' ? (e.shiftKey ? 'tilt' : 'move') : (e.shiftKey ? 'spin' : 'swing'), x: e.clientX, y: e.clientY };
  if (drag.mode === 'move') {
    // The post is grabbed well above the skull: move by the offset from its foot on screen.
    Object.assign(drag, screenOffset(state.point, e));
  }
  if (drag.mode === 'swing' || drag.mode === 'spin') { drag.leg = legs()[drag.foot]; if (!drag.leg) { drop(); return; } drag.from = pointerAngle(drag.leg.part); drag.start = drag.leg.list.map((f) => f.angle); }
}, { capture: true });
el.addEventListener('pointermove', (e) => {
  if (!drag) {
    if (e.buttons) return;
    aim(e); const h = partHit(), f = h?.kind === 'foot' ? h.foot : null, q = h?.kind === 'part' ? h.part : null;
    el.style.cursor = h || (skullShown && keepoutAt(boneHit()?.point) !== null) ? 'grab' : '';
    if (f !== hover || q !== hotPart) { hover = f; hotPart = q; paint(); redraw(); markRow(); }
    return;
  }
  if (drag.mode === 'keep') {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
    press = null; el.style.cursor = 'grabbing';
    aim({ clientX: e.clientX + drag.dx, clientY: e.clientY + drag.dy });
    const h = boneHit(), k = state.keepouts[drag.k];
    if (h) { k.point = h.point; k.normal = skullNormal(h.point, k.normal); checkKeepouts(); }
    return;
  }
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
  press = null; el.style.cursor = 'grabbing';
  if (drag.mode === 'part') {
    aim({ clientX: e.clientX + drag.dx, clientY: e.clientY + drag.dy });
    const h = boneHit(), c = state.parts[drag.part];
    if (!h) return;
    c.point = h.point; c.normal = skullNormal(h.point, c.normal, 11);
  } else if (drag.mode === 'tiltPart') {
    const c = state.parts[drag.part], a = turned(tilted(c.normal, c.tilt), e);
    if (dot(a, c.normal) < 0.6) return;
    c.tilt = tiltOf(a, c.normal); partValues();
  } else if (drag.mode === 'move') {
    aim({ clientX: e.clientX + drag.dx, clientY: e.clientY + drag.dy });
    const h = boneHit();
    if (!h) return;
    // start from the current normal unless it faces away from the camera
    const view = mul(ray.ray.direction.toArray(), -1);
    if (!place(h.point, dot(normal, view) > 0.2 ? normal : unit(add(normal, view)))) return;
  } else if (drag.mode === 'tilt') {
    const a = turned(state.axis, e);
    if (dot(a, normal) < 0.6) return;
    state.axis = unit(a); tiltFromAxis(); showTilt();
  } else {
    aim(e); const { list, i: mine, part } = drag.leg, a = pointerAngle(part);
    if (a === null || drag.from === null) { drag.from ??= a; return; }
    list.forEach((f, i) => { if (drag.mode === 'spin' || i === mine) f.angle = Math.round(wrap(drag.start[i] + a - drag.from) * 10) / 10; });
    fillAngles();
  }
  update(true);
});
const drop = () => {
  if (!drag) return;
  const refit = drag.mode !== 'keep';
  drag = null; controls.enabled = true; el.style.cursor = '';
  if (refit) update(false);
};
el.addEventListener('pointerup', (e) => {
  const k = drag?.mode === 'keep' ? drag.k : null, q = drag?.kind === 'part' ? drag.part : null, click = press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4;
  press = null; drop();
  if (!click) return;
  if (k !== null) { editPop(k, e); return; }
  if (q !== null) { partPop(q, e); return; }
  aim(e); const h = boneHit();
  if (h) addPop(h.point, e); else select(null);
});
el.addEventListener('pointercancel', drop);

// ---------- keep-outs ----------
/** Direction straight out of the skull at a point; keeps the old one where the bone is too broken to tell. */
function skullNormal(p, old, radius = 6) {
  const view = mul(ray.ray.direction.toArray(), -1);
  try { return localFrame(skull.cast, p, old && dot(old, view) > 0.2 ? old : view, radius).normal; } catch { return old ?? view; }
}
function keepoutAt(p) {
  if (!p) return null;
  for (let i = state.keepouts.length - 1; i >= 0; i--) if (insideKeepout(state.keepouts[i], p)) return i;
  return null;
}
function select(i) {
  selected = i; paintKeepouts();
  [...$('keepouts').tBodies[0].rows].forEach((r, j) => r.classList.toggle('active', j === i));
}
function closePop() { $('pop').hidden = true; }
function openPop(e, ...nodes) {
  const p = $('pop'), b = $('view').getBoundingClientRect(); p.replaceChildren(...nodes); p.hidden = false;
  p.style.left = `${Math.max(8, Math.min(b.width - p.offsetWidth - 8, e.clientX - b.left + 12))}px`;
  p.style.top = `${Math.max(8, Math.min(b.height - p.offsetHeight - 8, e.clientY - b.top + 12))}px`;
}
const button = (text, onclick) => Object.assign(document.createElement('button'), { textContent: text, onclick });
function addPop(point, e) {
  select(null);
  const normal = skullNormal(point), at = { clientX: e.clientX, clientY: e.clientY };
  const make = (shape, size) => () => {
    state.keepouts.push({ shape, point, normal, size, angle: 0 });
    const i = state.keepouts.length - 1; keepTable(); checkKeepouts(); select(i); editPop(i, at);
  };
  const build = (type) => () => {
    state.parts.push({ type, point, normal: skullNormal(point, normal, 11), tilt: [0, 0], turn: 0, feet: [] });
    closePop(); partTable(); update();
  };
  const line = (text, ...b) => { const d = document.createElement('div'), s = document.createElement('span'); d.className = 'line'; s.textContent = text; d.append(s, ...b); return d; };
  const box = document.createElement('div'), a = [button('Chamber', build('chamber')), button('Pedestal base', build('pedestal'))], b = [button('Circle', make('circle', 5)), button('Square', make('square', 10))];
  a.forEach((x) => { x.disabled = state.parts.length >= MAX_PARTS; }); b.forEach((x) => { x.disabled = state.keepouts.length >= MAX_KEEP; });
  box.append(line('Build in', ...a), line('Keep out', ...b)); openPop(e, box);
}
function sizeInput(k, key, name) {
  const i = Object.assign(document.createElement('input'), { type: 'number', step: key === 'angle' ? 5 : 0.5, value: Math.round(k[key] * 100) / 100 });
  i.dataset.k = key; i.setAttribute('aria-label', name);
  if (key === 'size') i.min = 0.5;
  i.oninput = () => {
    const v = Number(i.value);
    if (i.value === '' || !Number.isFinite(v) || (key === 'size' && !(v > 0 && v <= 80))) return;
    k[key] = v; checkKeepouts();
    // the same value is shown in the pop-up and in the panel
    const n = state.keepouts.indexOf(k);
    document.querySelectorAll(`[data-keep="${n}"] [data-k=${key}]`).forEach((o) => { if (o !== i) o.value = i.value; });
  };
  i.onchange = () => { i.value = Math.round(k[key] * 100) / 100; };
  return i;
}
function removeKeep(i) { state.keepouts.splice(i, 1); hits = []; closePop(); keepTable(); select(null); checkKeepouts(); }
function editPop(i, e) {
  const k = state.keepouts[i], box = document.createElement('div'); box.className = 'fields'; box.dataset.keep = i;
  const field = (text, key) => { const l = document.createElement('label'), n = sizeInput(k, key, text); l.append(text, n); box.append(l); return n; };
  const first = field(k.shape === 'circle' ? 'Radius, mm' : 'Side, mm', 'size');
  if (k.shape === 'square') field('Turn, °', 'angle');
  openPop(e, box, button('Remove', () => removeKeep(i)));
  first.select();
}
function keepTable() {
  const body = $('keepouts').tBodies[0]; body.replaceChildren();
  $('keepouts').hidden = !state.keepouts.length;
  state.keepouts.forEach((k, i) => {
    const tr = body.insertRow(); tr.dataset.keep = i; tr.insertCell().textContent = i + 1;
    const s = document.createElement('select'); s.append(new Option('Circle', 'circle'), new Option('Square', 'square')); s.value = k.shape;
    s.setAttribute('aria-label', `Keep-out ${i + 1} shape`);
    s.onchange = () => { k.size = s.value === 'square' ? k.size * 2 : k.size / 2; k.shape = s.value; closePop(); keepTable(); checkKeepouts(); };   // same width
    tr.insertCell().append(s);
    tr.insertCell().append(sizeInput(k, 'size', `Keep-out ${i + 1} ${k.shape === 'circle' ? 'radius' : 'side'}`));
    const a = sizeInput(k, 'angle', `Keep-out ${i + 1} turn`); a.disabled = k.shape === 'circle'; if (a.disabled) a.value = ''; tr.insertCell().append(a);
    const x = button('×', () => removeKeep(i)); x.setAttribute('aria-label', `Remove keep-out ${i + 1}`); tr.insertCell().append(x);
    tr.onmouseenter = () => select(i);
  });
}

// ---------- chambers and pedestal bases ----------
const PART_NAMES = { chamber: 'Chamber', pedestal: 'Pedestal base' };
const heightText = (i) => { const h = shown?.components[i]?.centreHeight; return h == null ? '–' : `${h.toFixed(1)} mm`; };
function showHeights() { document.querySelectorAll('[data-height]').forEach((o) => { o.textContent = heightText(+o.dataset.height); }); }
const PART_FIELDS = [['tilt0', 'Tilt 1, °'], ['tilt1', 'Tilt 2, °'], ['turn', 'Turn holes, °']];
const partGet = (c, key) => Math.round((key === 'turn' ? c.turn : c.tilt[+key[4]]) * 10) / 10;
function partInput(i, key, name) {
  const n = Object.assign(document.createElement('input'), { type: 'number', step: key === 'turn' ? 5 : 1 }), c = state.parts[i];
  n.dataset.k = key; n.dataset.part = i; n.setAttribute('aria-label', name); n.disabled = key === 'turn' && c.type === 'chamber';
  n.value = n.disabled ? '' : partGet(c, key);
  n.oninput = () => {
    const v = Number(n.value);
    if (n.value === '' || !Number.isFinite(v)) return;
    if (key === 'turn') c.turn = wrap(v); else c.tilt[+key[4]] = Math.max(-50, Math.min(50, v));
    partValues(n); update(true);
  };
  n.onchange = () => partValues();
  return n;
}
/** Shows the current values in the panel and the pop-up. */
function partValues(except) {
  document.querySelectorAll('input[data-part]').forEach((o) => { const c = state.parts[o.dataset.part]; if (o !== except && c && !o.disabled) o.value = partGet(c, o.dataset.k); });
}
function removePart(i) { state.parts.splice(i, 1); hotPart = null; closePop(); partTable(); update(); }
function partPop(i, e) {
  const box = document.createElement('div'), c = state.parts[i]; box.className = 'fields';
  for (const [key, name] of PART_FIELDS) {
    if (key === 'turn' && c.type === 'chamber') continue;
    const l = document.createElement('label'); l.append(name, partInput(i, key, name)); box.append(l);
  }
  const l = document.createElement('label'), h = document.createElement('output'); h.dataset.height = i; h.textContent = heightText(i);
  l.append('Height at centre', h); box.append(l);
  openPop(e, box, addFootButton(i, 'Add foot'), button('Remove', () => removePart(i)));
}
const MAX_PART_FEET = 4;
function addFootButton(i, text) {
  const b = button(text, () => {
    // into the widest gap between its other feet and the direction of the post
    const c = state.parts[i], A = tilted(c.normal, c.tilt), X = tangents(A)[0], r = reject(sub(state.point, c.point), A);
    const toPost = Math.atan2(dot(r, cross(A, X)), dot(r, X)) * deg;
    const a = [toPost, ...c.feet.map((f) => f.angle)].map((x) => (x + 720) % 360).sort((x, y) => x - y);
    const g = a.map((x, k) => [((a[(k + 1) % a.length] - x) + 360) % 360 || 360, x]).sort((x, y) => y[0] - x[0])[0];
    c.feet.push({ angle: Math.round(wrap(g[1] + g[0] / 2)), holes: 1 }); closePop(); partTable(); update();
  });
  b.disabled = state.parts[i].feet.length >= MAX_PART_FEET; return b;
}
const partName = (i) => `${PART_NAMES[state.parts[i].type]} ${state.parts.slice(0, i + 1).filter((x) => x.type === state.parts[i].type).length}`;
/** A table of feet for every part, under the list of parts. */
function partFeet() {
  let n = state.feet.length;
  $('partFeet').replaceChildren(...state.parts.map((c, i) => {
    const box = document.createElement('div'), name = partName(i);
    if (c.feet.length) {
      const h = document.createElement('h3'), t = document.createElement('table'); h.textContent = `Feet of ${name.toLowerCase()}`; t.className = 'feet';
      t.append($('feet').tHead.cloneNode(true), document.createElement('tbody')); t.tHead.rows[0].cells[3].title = 'Edge of the part to centre of first hole, mm';
      feetRows(t.tBodies[0], c.feet, n, 0, `${name} foot`); box.append(h, t);
    }
    n += c.feet.length; box.append(addFootButton(i, `Add foot to ${name.toLowerCase()}`)); return box;
  }));
}
function partTable() {
  const body = $('parts').tBodies[0]; body.replaceChildren();
  $('parts').hidden = !state.parts.length;
  state.parts.forEach((c, i) => {
    const tr = body.insertRow(), n = state.parts.slice(0, i + 1).filter((x) => x.type === c.type).length;
    const s = document.createElement('select'); s.append(...Object.entries(PART_NAMES).map(([k, t]) => new Option(t, k))); s.value = c.type;
    s.setAttribute('aria-label', `${PART_NAMES[c.type]} ${n} type`);
    s.onchange = () => { c.type = s.value; closePop(); partTable(); update(); };
    tr.insertCell().textContent = n; tr.insertCell().append(s);
    for (const [key, name] of PART_FIELDS) tr.insertCell().append(partInput(i, key, `${PART_NAMES[c.type]} ${n} ${name}`));
    const h = tr.insertCell(); h.dataset.height = i; h.textContent = '–';
    const x = button('×', () => removePart(i)); x.setAttribute('aria-label', `Remove ${PART_NAMES[c.type]} ${n}`); tr.insertCell().append(x);
    tr.onmouseenter = () => { hotPart = i; paint(); redraw(); }; tr.onmouseleave = () => { hotPart = null; paint(); redraw(); };
  });
  partFeet();
}
$('margin').onchange = (e) => { state.margin = Math.min(20, Math.max(0, Number(e.target.value) || 0)); e.target.value = state.margin; checkKeepouts(); };
addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && $('pop').contains(e.target) && e.target.tagName === 'INPUT')) closePop(); });
controls.addEventListener('change', closePop);

// ---------- panel ----------
const FIELDS = [['angle', 5], ['holes', 1], ['firstGap', 0.5], ['interHoleGap', 0.5], ['lastGap', 0.5]];
function feetTable() { feetRows($('feet').tBodies[0], state.feet, 0, 1, 'Foot'); partFeet(); }
/** `first`: number of the first foot in the whole design; `least`: how many must stay. */
function feetRows(body, feet, first, least, name) {
  body.replaceChildren();
  feet.forEach((f, i) => {
    const tr = body.insertRow(); tr.dataset.leg = first + i; tr.insertCell().textContent = i + 1;
    for (const [k, step] of FIELDS) {
      const inp = document.createElement('input');
      Object.assign(inp, { type: 'number', step, value: f[k] ?? '' }); inp.dataset.k = k;
      inp.setAttribute('aria-label', `${name} ${i + 1} ${k}`);
      if (k === 'holes') { inp.min = 1; inp.max = 8; }
      if (k === 'firstGap') inp.placeholder = P().firstGap;
      if (k === 'interHoleGap') inp.placeholder = P().interHoleGap;
      if (k === 'lastGap') inp.placeholder = f.interHoleGap ?? P().lastGap ?? P().interHoleGap;
      if ((k === 'interHoleGap' && f.holes < 3 && f.lastGap != null) || (/interHoleGap|lastGap/.test(k) && f.holes < 2)) inp.disabled = true;
      inp.onchange = () => {
        const v = inp.value === '' ? undefined : Number(inp.value);
        if (k === 'angle') f.angle = wrap(v ?? 0);
        else if (k === 'holes') f.holes = Math.min(8, Math.max(1, Math.round(v ?? 1)));
        else if (v === undefined || !(v > 0)) delete f[k];
        else f[k] = Math.min(40, v);
        feetTable(); update();
      };
      tr.insertCell().append(inp);
    }
    const x = document.createElement('button'); x.textContent = '×'; x.title = 'Remove foot'; x.setAttribute('aria-label', `Remove ${name.toLowerCase()} ${i + 1}`);
    x.disabled = feet.length <= least;
    x.onclick = () => { feet.splice(i, 1); hover = null; feetTable(); update(); };
    tr.insertCell().append(x);
    tr.onmouseenter = () => { hover = first + i; paint(); redraw(); markRow(); };
    tr.onmouseleave = () => { hover = null; paint(); redraw(); markRow(); };
  });
}
const fillAngles = () => legs().forEach(({ list, i }, n) => { const o = document.querySelector(`[data-leg="${n}"] [data-k=angle]`); if (o) o.value = list[i].angle; });
const markRow = () => document.querySelectorAll('[data-leg]').forEach((r) => r.classList.toggle('active', +r.dataset.leg === hover));
$('addFoot').onclick = () => {
  if (state.feet.length >= 8) return;
  // into the widest gap
  const a = state.feet.map((f) => (f.angle + 360) % 360).sort((x, y) => x - y);
  const g = a.map((x, i) => [((a[(i + 1) % a.length] - x) + 360) % 360 || 360, x]).sort((x, y) => y[0] - x[0])[0];
  state.feet.push({ angle: Math.round(wrap(g[1] + g[0] / 2)), holes: 2 }); feetTable(); update();
};
$('even').onclick = () => {
  const o = state.feet.map((f, i) => [(f.angle - state.feet[0].angle + 360) % 360, i]).sort((x, y) => x[0] - y[0]);
  const a0 = state.feet[0].angle;
  o.forEach(([, i], k) => { state.feet[i].angle = Math.round(wrap(a0 + k * 360 / o.length) * 10) / 10; });
  feetTable(); update();
};
$('lock').onchange = (e) => { state.lock = e.target.checked; };
['tiltA', 'tiltB'].forEach((id, i) => { $(id).onchange = () => { state.tilt[i] = Math.max(-50, Math.min(50, Number($(id).value) || 0)); axisFromTilt(); update(); }; });
$('postTurn').onchange = (e) => { state.postTurn = wrap(Number(e.target.value) || 0); e.target.value = state.postTurn; update(); };
$('noTilt').onclick = () => { state.tilt = [0, 0]; axisFromTilt(); showTilt(); update(); };

const DIMS = {
  hubDiameter: 'Hub diameter', hubHeight: 'Hub height',
  footThickness: 'Foot thickness', footWidth: 'Foot width', holeDiameter: 'Screw hole diameter', csinkDiameter: 'Countersink diameter',
  csinkAngle: 'Countersink angle°', filletRadius: 'Fillet at hub', driverDiameter: 'Screwdriver diameter',
  firstGap: 'First gap (default)', interHoleGap: 'Between holes (default)', minBone: 'Warn if bone is thinner than', gap: 'Clearance to bone', valleyRadius: 'Span valleys tighter than (radius)',
};
function paramTable() {
  $('params').replaceChildren(...Object.entries(DIMS).map(([k, name]) => {
    const row = document.createElement('div'); row.className = 'row';
    const l = document.createElement('label'), i = document.createElement('input');
    l.textContent = name; l.htmlFor = i.id = `p-${k}`; Object.assign(i, { type: 'number', step: 'any', value: P()[k] });
    i.onchange = () => {
      const v = Number(i.value), zero = ['gap', 'filletRadius', 'minBone'].includes(k);
      const trial = { ...P(), [k]: v };
      const depth = (trial.csinkDiameter - trial.holeDiameter) / 2 / Math.tan(trial.csinkAngle / 2 / deg);
      const why = !(Number.isFinite(v) && (zero ? v >= 0 : v > 0)) || i.value === '' ? 'must be a positive number'
        : trial.csinkDiameter <= trial.holeDiameter ? 'countersink must be wider than the hole'
        : !(trial.csinkAngle >= 40 && trial.csinkAngle <= 140) ? 'countersink angle must be 40 to 140°'
        : depth >= trial.footThickness ? 'countersink would be deeper than the foot is thick'
        : trial.csinkDiameter >= trial.footWidth ? 'foot must be wider than the countersink' : null;
      i.setCustomValidity(why ?? '');
      if (why) { i.reportValidity(); i.value = P()[k]; setTimeout(() => i.setCustomValidity(''), 2500); return; }
      if (v === DEFAULTS[k]) delete state.params[k]; else state.params[k] = v;
      feetTable(); update();
    };
    row.append(l, i); return row;
  }));
}

function list(ws, ok, notes = []) {
  $('warnings').replaceChildren(...(ws.length ? ws : [ok]).filter(Boolean).map((w) => {
    const li = document.createElement('li'); li.textContent = w[0].toUpperCase() + w.slice(1);
    li.className = ws.length ? (severe(w) || /^Cannot/.test(w) ? 'bad' : '') : 'good'; return li;
  }), ...notes.map((w) => { const li = document.createElement('li'); li.textContent = w[0].toUpperCase() + w.slice(1); li.className = 'info'; return li; }));
}
function report(m) {
  $('export').disabled = exporting;
  const f1 = (x) => (x == null ? '–' : x.toFixed(1));
  $('report').tBodies[0].replaceChildren(...m.feet.map((f, i) => {
    const tr = document.createElement('tr');
    for (const t of [f.part === null ? i + 1 : f.label[0].toUpperCase() + f.label.slice(1), `${f.fit.maxGap.toFixed(2)} mm`, f.holes.map((h) => f1(h.boneThickness)).join(', ') || '–', f.holes.length ? `${f1(Math.min(...f.holes.map((h) => h.driverClearance)))} mm` : '–'])
      tr.insertCell().textContent = t;
    return tr;
  }));
}
function message(t) { $('busy').hidden = !t; $('busy').textContent = t ?? ''; }

// ---------- skull ----------
function useSkull(bytes, info, keep = false) {
  message('Preparing skull…');
  return new Promise((done) => setTimeout(() => {
    try {
      const pos = parseBinarySTL(bytes, info.scale);
      const forWorker = pos.slice();
      // markings belong to one skull; a change of units moves them with it
      const same = skullBytes === bytes, f = same ? info.scale / skullInfo.scale : 1;
      state.keepouts = same ? state.keepouts.map((k) => ({ ...k, point: mul(k.point, f) })) : [];
      state.parts = same ? state.parts.map((c) => ({ ...c, point: mul(c.point, f) })) : [];
      hits = []; selected = null; closePop(); keepTable(); partTable(); paintKeepouts();
      skull = new Skull(pos); skullBytes = bytes; skullInfo = info;
      if (boneMesh) { scene.remove(boneMesh); boneMesh.geometry.dispose(); }
      skull.geometry.computeVertexNormals();
      boneMesh = new THREE.Mesh(skull.geometry, boneMat); boneMesh.visible = skullShown; scene.add(boneMesh);
      startWorker(forWorker);
      const s = skull.max.map((v, i) => v - skull.min[i]);
      $('size').textContent = `${s.map((v) => v.toFixed(1)).join(' × ')} mm`;
      const odd = Math.max(...s) > 400 || Math.max(...s) < 30;
      if (odd) $('size').textContent += ': that is not skull-sized. Check the file units.';
      $('size').classList.toggle('alert', odd);
      $('scale').value = [...$('scale').options].find((o) => Math.abs(o.value / info.scale - 1) < 1e-4)?.value ?? '1';
      if (!keep) {
        const x = (skull.min[0] + skull.max[0]) / 2, y = (skull.min[1] + skull.max[1]) / 2;
        const t = skull.cast([x, y, skull.max[2] + 10], [0, 0, -1]);
        if (t === null || !place([x, y, skull.max[2] + 10 - t], [0, 0, 1])) throw new Error('No skull surface found under the middle of the file');
        look([0.7, -1, 0.9], 2.6 * Math.max(...s));
      }
      camera.far = 20 * Math.max(...s); camera.updateProjectionMatrix();
      update(); done(true);
    } catch (e) { message(`Could not use this skull: ${e.message}`); done(false); }
  }, 30));
}
function guessScale(bytes) {
  const p = parseBinarySTL(bytes); let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < p.length; i += 3) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
  return hi - lo > 1000 ? 1 / 25.4 : 1;
}
async function fetchSkull(name) {
  message(`Loading ${name}…`);
  const r = await fetch(`/api/skull/${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error(`${name} is not in the reference folder`);
  return r.arrayBuffer();
}
const listed = (n) => [...$('skulls').options].some((o) => o.value === n);
function showUploaded(name) { if (!listed(name)) $('skulls').add(new Option(name, name)); $('skulls').value = name; }
$('skulls').onchange = async (e) => {
  const name = e.target.value;
  try { const b = await fetchSkull(name); await useSkull(b, { name, scale: guessScale(b) }); } catch (x) { message(x.message); }
};
$('openSkull').onclick = () => $('skullFile').click();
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
$('scale').onchange = (e) => useSkull(skullBytes, { ...skullInfo, scale: Number(e.target.value) });

// ---------- save, load, export ----------
$('save').onclick = async () => {
  const { point, axis, tilt, lock, postTurn, feet, keepouts, parts, margin, params } = state;
  const saved = { app: 'headpost-designer', version: 1, skull: { name: skullInfo.name, scale: skullInfo.scale }, normal, point, axis, tilt, lock, postTurn, feet, keepouts, parts, margin, params };
  const body = JSON.parse(JSON.stringify({ name: $('name').value, saved })), p = document.createElement('p');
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
$('load').onclick = () => $('loadFile').click();
$('loadFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.app !== 'headpost-designer') throw new Error('not a saved headpost design');
    if (j.skull.name !== skullInfo?.name) {
      if (!listed(j.skull.name) || skullInfo?.id) throw new Error(`it was made on "${j.skull.name}". Open that skull first, then load the design`);
      const b = await fetchSkull(j.skull.name); $('skulls').value = j.skull.name;
      await useSkull(b, { name: j.skull.name, scale: j.skull.scale }, false);
    } else if (Math.abs(j.skull.scale / skullInfo.scale - 1) > 1e-6) await useSkull(skullBytes, { ...skullInfo, scale: j.skull.scale }, false);
    const { point, axis, tilt, lock, postTurn = 0, feet, keepouts = [], parts = [], margin = 0, params } = j;
    delete params.postDiameter; delete params.postHeight;      // from before the real headpost
    $('postTurn').value = postTurn;
    Object.assign(state, { point, axis, tilt, lock, postTurn, feet, keepouts, parts: parts.map((c) => ({ ...c, feet: c.feet ?? [] })), margin, params }); normal = j.normal; hits = []; selected = null; $('margin').value = margin; closePop(); keepTable(); partTable();
    $('lock').checked = lock; $('name').value = f.name.replace(/(\.design)?\.json$/, '');
    showTilt(); feetTable(); paramTable(); look(add(state.axis, [0.4, -0.8, 0])); update();
  } catch (x) { list([`Cannot load ${f.name}: ${x.message}`]); }
};
let exporting = false;
$('export').onclick = async () => {
  exporting = true; $('export').disabled = true;
  const t0 = Date.now(), tick = setInterval(() => { $('export').textContent = `Building and checking… ${Math.round((Date.now() - t0) / 1000)} s`; }, 500);
  $('result').replaceChildren();
  const out = document.createElement('div');
  try {
    const over = shown.warnings.filter((w) => w.includes('keep-out')), stuck = shown.warnings.filter((w) => /driver/.test(w));
    const design = await fullDesign();
    design.keepouts = state.keepouts; design.warnings = [...shown.warnings];
    design.skull = { name: skullInfo.name, id: skullInfo.id, scale: skullInfo.scale };
    const r = await (await fetch('/api/export', { method: 'POST', body: JSON.stringify({ name: $('name').value, design }) })).json();
    const p = document.createElement('p'); p.className = `note${r.ok ? '' : ' alert'}`;
    p.textContent = r.ok ? `Saved ${r.file}, the solid passed its checks. ` : 'Not exported: the part failed its checks.';
    if (r.ok) { const a = document.createElement('a'); a.href = `/api/step/${encodeURIComponent(r.name)}`; a.textContent = 'Download a copy'; p.append(a); }
    if (r.ok && over.length) { const n = document.createElement('p'); n.className = 'note alert'; n.textContent = `Exported with overlaps: ${over.join('; ')}.`; out.append(n); }
    if (r.ok && stuck.length) { const n = document.createElement('p'); n.className = 'note alert'; n.textContent = `Exported, but check these screws: ${stuck.join('; ')}.`; out.append(n); }
    const pre = document.createElement('pre'); pre.textContent = r.log.trim(); out.prepend(p); out.append(pre);
  } catch (x) { out.textContent = `Export failed: ${x.message}`; }
  clearInterval(tick); exporting = false; $('export').disabled = false; $('export').textContent = 'Export STEP';
  $('result').replaceChildren(out);
};

// ---------- start ----------
feetTable(); keepTable(); partTable(); paramTable(); resize();
window.designer = { state, camera, controls, get shown() { return shown; }, get busy() { return busy; } };   // for testing
(async () => {
  try {
    const names = await (await fetch('/api/skulls')).json();
    names.forEach((n) => $('skulls').add(new Option(n, n)));
    if (!names.length) { message('Open a skull STL to begin'); return; }
    const first = names.find((n) => /skull/i.test(n)) ?? names[0];
    $('skulls').value = first; const b = await fetchSkull(first); await useSkull(b, { name: first, scale: guessScale(b) });
  } catch (e) { message(`Could not start: ${e.message}`); }
})();
