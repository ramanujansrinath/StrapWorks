// The 3D view: skull, brain and cuts.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { S, $, add, mul, sub, dot } from './state.js';

const canvas = $('canvas3d'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }), scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(32, 1, 1, 3000); camera.up.set(0, 0, 1);
export const controls = new OrbitControls(camera, canvas);                              // reads which way is up only now
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.7)); const lamp = new THREE.DirectionalLight(0xffffff, 1.9); camera.add(lamp); lamp.position.set(.5, .8, 1); scene.add(camera);
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .75, side: THREE.DoubleSide, ...o });
const BONE = 0xe9dfc6, KEEP = 0x7fb8a4, REMOVE = 0xf0935a, mats = { skull: mat(BONE), brain: mat(0xdc9c90), whole: mat(BONE), removed: mat(REMOVE) };
const meshes = Object.fromEntries(Object.keys(mats).map((k) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), mats[k]); m.visible = false; scene.add(m); return [k, m]; }));
meshes.brain.renderOrder = -1;
const have = {};
export function setMesh(part, m) {
  const g = new THREE.BufferGeometry(); have[part] = !!m;
  if (m) { g.setAttribute('position', new THREE.BufferAttribute(m.points, 3)); g.setIndex(new THREE.BufferAttribute(m.triangles, 1)); g.computeVertexNormals(); g.computeBoundingSphere(); }
  meshes[part].geometry.dispose(); meshes[part].geometry = g;
  show();
}

// ---------- cuts ----------
const pad = new THREE.Object3D(); scene.add(pad);
export const sheets = new THREE.Group(); scene.add(sheets);
const gizmos = ['translate', 'rotate'].map((mode) => {
  const t = new TransformControls(camera, canvas); t.setMode(mode); t.setSpace('local'); t.setSize(mode === 'rotate' ? .75 : .6); if (mode === 'translate') { t.showX = t.showY = false; } else t.showZ = false;
  t.addEventListener('dragging-changed', (e) => { controls.enabled = !e.value; other(t).enabled = !e.value; moving = e.value; if (!e.value) on.cutMoved(S.cut, S.set.planes[S.cut], true); show(); });
  t.addEventListener('objectChange', () => { const n = new THREE.Vector3(0, 0, 1).applyQuaternion(pad.quaternion); on.cutMoved(S.cut, { point: pad.position.toArray(), normal: n.toArray() }, false); });
  t.addEventListener('change', () => redraw()); scene.add(t.getHelper()); return t;
});
const other = (t) => gizmos[t === gizmos[0] ? 1 : 0];
let moving = false; export const setMoving = (v) => { moving = v; };
export const on = { cutMoved() {}, cut() {} };
export function showCuts() {
  const P = S.set?.planes ?? [], here = S.step === 'cut', mid = S.info?.middle ?? [0, 0, 0];
  while (sheets.children.length > P.length) sheets.remove(sheets.children.at(-1));
  while (sheets.children.length < P.length) sheets.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xff9a3c, transparent: true, side: THREE.DoubleSide, depthWrite: false })));
  P.forEach((p, i) => { const s = sheets.children[i], n = new THREE.Vector3(...p.normal), b = S.info.box; s.scale.setScalar(1.15 * Math.max(...sub(b[1], b[0]).slice(0, 2))); s.position.set(...sub(mid, mul(p.normal, dot(p.normal, sub(mid, p.point))))); s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n); s.material.opacity = i === S.cut ? .3 : .13; });
  const p = here && P[S.cut];
  if (p && !moving) { pad.position.copy(sheets.children[S.cut].position); pad.quaternion.copy(sheets.children[S.cut].quaternion); }
  for (const t of gizmos) if (p && !S.drawing && !S.set.made) { if (t.object !== pad) t.attach(pad); } else t.detach();
  show();
}
export function show() {
  const bone = $('showSkull').checked, made = !!S.set?.made && !!have.skull, halves = made && S.step === 'cut', clear = $('clear').checked;
  meshes.skull.visible = bone && made; meshes.whole.visible = bone && !made; meshes.removed.visible = bone && halves && !!have.removed;
  meshes.brain.visible = $('showBrain').checked && !!have.brain; sheets.visible = S.step === 'cut' && !made; mats.skull.color.set(halves ? KEEP : BONE);
  for (const m of [mats.skull, mats.whole]) { m.transparent = clear; m.opacity = clear ? .3 : 1; m.depthWrite = !clear; m.needsUpdate = true; }
  redraw();
}
/** 'Keep' and 'Remove', written on the two halves. */
const tags = Object.fromEntries([['keep', 'Keep'], ['remove', 'Remove']].map(([k, t]) => { const d = document.createElement('div'); d.className = `half ${k}`; d.textContent = t; d.hidden = true; canvas.parentElement.append(d); return [k, d]; }));
function placeTags(w, h) {
  for (const k in tags) {
    const at = S.names[k], on = at && meshes.skull.visible && S.step === 'cut' && (k === 'keep' || meshes.removed.visible); tags[k].hidden = !on; if (!on) continue;
    const p = new THREE.Vector3(...at).project(camera); tags[k].style.left = `${(p.x + 1) / 2 * w}px`; tags[k].style.top = `${(1 - p.y) / 2 * h}px`;
  }
}

// ---------- looking ----------
let due = 0;
export function redraw() { due ||= requestAnimationFrame(() => { due = 0; const w = canvas.clientWidth, h = canvas.clientHeight; if (w && h) { renderer.render(scene, camera); placeTags(w, h); } }); }
new ResizeObserver(() => { const w = canvas.parentElement.clientWidth, h = canvas.parentElement.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); redraw(); }).observe(canvas.parentElement);
controls.addEventListener('change', redraw);
/** Turn about the middle of what is shown, without changing the direction of view. */
export function centre(part) { const g = meshes[part].geometry; if (!have[part]) return; g.computeBoundingBox(); const d = g.boundingBox.getCenter(new THREE.Vector3()).sub(controls.target); controls.target.add(d); camera.position.add(d); controls.update(); redraw(); }
export function overview() { const [lo, hi] = S.info.box, mid = mul(add(lo, hi), .5), d = 2.1 * Math.max(...sub(hi, lo)); controls.target.set(...mid); camera.position.set(mid[0] + .75 * d, mid[1] - .7 * d, mid[2] + .45 * d); controls.update(); redraw(); }

// drawing a cut: two points on the screen and the eye give a plane
const line = document.createElement('div'); line.style.cssText = 'position:absolute;height:2px;background:#ff9a3c;transform-origin:0 50%;pointer-events:none'; line.hidden = true; canvas.parentElement.append(line);
canvas.addEventListener('pointerdown', (e) => {
  if (!S.drawing || e.button) return;
  e.stopImmediatePropagation(); canvas.setPointerCapture(e.pointerId); const r = canvas.getBoundingClientRect(), a = [e.clientX - r.x, e.clientY - r.y]; let b = a;
  const move = (ev) => { b = [ev.clientX - r.x, ev.clientY - r.y]; const d = [b[0] - a[0], b[1] - a[1]]; line.hidden = false; line.style.left = `${a[0]}px`; line.style.top = `${a[1]}px`; line.style.width = `${Math.hypot(...d)}px`; line.style.transform = `rotate(${Math.atan2(d[1], d[0])}rad)`; };
  const up = () => {
    canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); line.hidden = true;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 15) return;
    const eye = camera.position.toArray(), far = len3(sub(S.info.middle, eye)), at = ([x, y]) => add(eye, mul(new THREE.Vector3(2 * x / r.width - 1, 1 - 2 * y / r.height, .5).unproject(camera).sub(camera.position).normalize().toArray(), far));
    const p = at(a), q = at(b); on.cut(p, q, sub(mul(add(p, q), .5), eye));
  };
  canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
}, true);
const len3 = (v) => Math.hypot(...v);
