// The 3D view: skull, markings and the fitted design. Knows nothing about the mouse or the panels.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { about, severe } from '../src/checks.js';
import { BASE, electrodes, seat } from '../src/array.js';
import { depthOf } from '../src/brain.js';
import { TOPS, turnedBy, wheelOutline } from '../src/headstages.js';
import { cutDepth, cutWall, sheet } from '../src/craniotomy.js';
import { halves, markFrame, halfSize } from '../src/marks.js';
import arrayPedestal from '../src/array-pedestal.json';
import screwMesh from '../src/screw.json';
import machineScrews from '../src/machine-screws.json';
import { anyTurn, backedOut, headTop, isOut, pedestalScrews } from '../src/screws.js';
import { wirePath } from '../src/wire.js';
import chamberCap from '../src/chamber-cap.json';
import postMesh from '../src/post-mesh.json';
import dovetail from '../src/dovetail.json';
import { isDovetail } from '../src/components.js';
import { axesOf, fromHead } from '../src/up.js';
import { mad, mul, dot, cross, unit } from '../src/vec.js';
import { $, deg, legs, state, view } from './state.js';

// ---------- scene ----------
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
export const renderer = new THREE.WebGLRenderer({ canvas: $('canvas'), antialias: true });
const scene = new THREE.Scene(); scene.background = new THREE.Color('#eef1f4');
export const camera = new THREE.PerspectiveCamera(30, 1, 1, 3000);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;
let up = '+z';
/** Turns the camera, not the skull, so that the top of the head is up. */
export function setUp(to) {
  up = to; camera.up.set(...fromHead(up, [0, 0, 1]));
  controls._quat.setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0)); controls._quatInverse.copy(controls._quat).invert();       // OrbitControls reads camera.up only once
  redraw();
}
scene.add(new THREE.HemisphereLight('#ffffff', '#9a9a92', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 2.0); scene.add(sun);
let dirty = true;
export const redraw = () => { dirty = true; };
controls.addEventListener('change', redraw);

export const boneMat = new THREE.MeshStandardMaterial({ color: '#e6dcc3', roughness: 0.85, side: THREE.DoubleSide });
let boneMesh = null, boneCast = null;
const wallMat = new THREE.MeshStandardMaterial({ color: '#d3c39d', roughness: 0.9, side: THREE.DoubleSide }), holes = new THREE.Group(), walls = new Map(); scene.add(holes);
const arrays = new THREE.Group(), models = new Map(); scene.add(arrays);
const [baseMat, baseLit, electrodeMat] = ['#5b9c95', '#22d3be', '#4a5560'].map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
const sheetMats = [[0, 0.36, 0.33], [0.47, 0.58, 0.46]].map((c) => new THREE.MeshStandardMaterial({ color: new THREE.Color(...c), roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));      // border, inside
const needle = new THREE.CylinderGeometry(0.04, 0.008, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5);       // 1 mm long, down from the base
/** cast: of the same skull, for the sides of holes cut through it. */
export function setBone(geometry, cast) {
  boneCast = cast; renew(walls, holes, []); renew(models, arrays, []); renew(tubes, wires, []);
  if (boneMesh) { scene.remove(boneMesh); boneMesh.geometry.dispose(); }
  geometry.computeVertexNormals(); boneMesh = new THREE.Mesh(geometry, boneMat); boneMesh.visible = view.skull; scene.add(boneMesh);
}
/** The brain is never exported: it is looked at, and arrays rest on it. It lies in the skull's coordinates, in the same units. brain: a Skull made from it, or null. */
let brainMesh = null, brainCast = null;
export function setBrain(brain) {
  brainCast = brain?.cast ?? null; renew(models, arrays, []);
  if (brainMesh) { scene.remove(brainMesh); brainMesh.geometry.dispose(); brainMesh.material.dispose(); brainMesh = null; }
  if (brain) {
    const g = brain.geometry; g.computeVertexNormals();
    brainMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#d99a8f', roughness: 0.8, side: THREE.DoubleSide })); brainMesh.visible = view.brain; scene.add(brainMesh);
  }
  redraw();
}
export function showBrain(shown) { view.brain = shown; if (brainMesh) brainMesh.visible = shown; redraw(); }
export function showBone(shown, clear) {
  view.skull = shown; view.clear = clear; if (boneMesh) boneMesh.visible = shown;
  boneMat.transparent = clear; boneMat.opacity = clear ? 0.35 : 1; boneMat.depthWrite = !clear; boneMat.needsUpdate = true; holes.visible = shown; models.forEach((m) => { m.visible = shown || !m.userData.flat; });
  Object.assign(wallMat, { transparent: clear, opacity: boneMat.opacity, depthWrite: !clear, needsUpdate: true }); paint(); redraw();
}

// The safe area is painted on the skull in the same way, from its map: how far inside it each place is, and how high the bone is there.
const areaUniforms = { aMap: { value: null }, aOn: { value: 0 }, aFrom: { value: new THREE.Vector4() }, aX: { value: new THREE.Vector3() }, aY: { value: new THREE.Vector3() }, aZ: { value: new THREE.Vector3() } };
export function setArea(a) {
  areaUniforms.aMap.value?.dispose(); areaUniforms.aMap.value = null;
  if (a) {
    const half = THREE.DataUtils.toHalfFloat, data = new Uint16Array(a.edge.length * 4);
    a.edge.forEach((e, k) => { data[4 * k] = half(e); data[4 * k + 1] = half(Number.isNaN(a.height[k]) ? -900 : a.top - a.height[k]); });
    const t = new THREE.DataTexture(data, a.nx, a.ny, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; areaUniforms.aMap.value = t;
    areaUniforms.aFrom.value.set(a.x0, a.y0, a.step, a.top); axesOf(a.up).forEach((v, i) => areaUniforms[['aX', 'aY', 'aZ'][i]].value.set(...v));
  }
  paintArea();
}
export function paintArea() { areaUniforms.aOn.value = areaUniforms.aMap.value && (view.area || view.held) ? 1 : 0; redraw(); }

// Craniotomies are painted onto the skull in its shader, so they follow the bone exactly. Arrays are outlined by a thin sheet on it; where it is cut away they are models on the brain or, without one, under the bone.
export const MAX_MARKS = 24;
const vecs = (T) => ({ value: Array.from({ length: MAX_MARKS }, () => new T()) });
const markUniforms = { kP: vecs(THREE.Vector4), kN: vecs(THREE.Vector3), kU: vecs(THREE.Vector3), kS: vecs(THREE.Vector3), kCount: { value: 0 } };
boneMat.onBeforeCompile = (s) => {
  Object.assign(s.uniforms, markUniforms, areaUniforms);
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
    varying vec3 vW; uniform vec4 kP[${MAX_MARKS}]; uniform vec3 kN[${MAX_MARKS}]; uniform vec3 kU[${MAX_MARKS}]; uniform vec3 kS[${MAX_MARKS}];
    uniform int kCount; uniform sampler2D aMap; uniform float aOn; uniform vec4 aFrom; uniform vec3 aX; uniform vec3 aY; uniform vec3 aZ;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
    if (aOn > 0.5) {
      vec2 q = (vec2(dot(vW, aX), dot(vW, aY)) - aFrom.xy) / aFrom.z, size = vec2(textureSize(aMap, 0)); vec2 a = texture2D(aMap, (q + 0.5) / size).rg;       // a.g: below the top of the map
      if (all(greaterThan(q, vec2(0.0))) && all(lessThan(q, size - 1.0)) && a.r > 0.0 && abs(aFrom.w - dot(vW, aZ) - a.g) < 2.5) {
        float on = a.r < 0.6 ? 0.9 : 0.3; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.50, 0.22), on); diffuseColor.a = max(diffuseColor.a, 0.6); } }
    for (int i = 0; i < ${MAX_MARKS}; i++) { if (i >= kCount) break;
      vec3 d = vW - kP[i].xyz; float r = kP[i].w, h = dot(d, kN[i]), cut = kS[i].z; if (cut > 0.0 ? h < -cut || h > 6.0 : abs(h) > r + 8.0) continue;
      vec2 q = vec2(dot(d, kU[i]), dot(d, cross(kN[i], kU[i])));
      float e = (kS[i].x < 0.5 ? length(q) : max(abs(q.x), abs(q.y))) - r;          // <0 inside
      if (cut > 0.0) { if (e < 0.0) discard; e -= kS[i].y > 0.5 ? 0.7 : 0.35; if (h < -3.0 - r * r / 40.0) continue; }        // its line then runs around the hole
      vec3 c = vec3(0.22, 0.12, 0.62);
      float w = kS[i].y > 0.5 ? 0.7 : 0.35, on = e < -w ? 0.4 : e < 0.0 ? 1.0 : 0.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, c, on); if (on > 0.0) diffuseColor.a = max(diffuseColor.a, 0.75); }`);
};
/** Meshes by what they are made from (JSON), made again only for those that changed. */
function renew(have, group, wanted, build, drop = () => {}) {
  const now = new Set(wanted.map((k) => JSON.stringify(k)));
  for (const [key, m] of have) if (!now.has(key)) { m.geometry.dispose(); drop(m); m.children.forEach((c) => c.dispose()); group.remove(m); have.delete(key); }
  for (const key of now) if (!have.has(key) && boneCast) { const m = build(JSON.parse(key)); have.set(key, m); group.add(m); }
}
const form = ({ shape, size, angle, point, normal }) => ({ shape, size, angle, point, normal });
/** The sides of the holes. */
const paintWalls = () => renew(walls, holes, state.craniotomies.filter((k) => k.cut).map(form), (k) => {
  const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(cutWall(boneCast, k), 3)); b.computeVertexNormals(); return new THREE.Mesh(b, wallMat);
});
/** What the model of an array is made from. */
const recipe = (a) => ({ ...grid(a), lit: a === view.selected || a === view.hot, cuts: state.craniotomies.filter((k) => k.cut).map((k) => ({ ...form(k), cut: true })) });
const grid = ({ shape, angle, point, normal, nx, ny, spacing, length, omitCorners }) => ({ shape, angle, point, normal, nx, ny, spacing, length, omitCorners });
function arraySheet(a) {
  const g = sheet(boneCast, a, a.lit ? 0.7 : 0.35), b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(g.positions, 3)); b.setIndex(g.index); b.computeVertexNormals();
  b.addGroup(0, g.edge, 0); b.addGroup(g.edge, g.index.length - g.edge, 1); const m = new THREE.Mesh(b, sheetMats); m.userData.flat = true; m.visible = view.skull; return m;
}
function arrayModel(a) {
  const s = seat(boneCast, a, a.cuts, brainCast); if (!s) return arraySheet(a);
  const [x, y] = halves(a), at = electrodes(a), one = new THREE.Matrix4();
  const m = new THREE.Mesh(new THREE.BoxGeometry(2 * x, 2 * y, BASE).translate(0, 0, BASE / 2), a.lit ? baseLit : baseMat), pins = new THREE.InstancedMesh(needle, electrodeMat, at.length);
  at.forEach(([p, q], i) => pins.setMatrixAt(i, one.makeScale(1, 1, a.length).setPosition(p, q, 0))); pins.raycast = () => {};
  m.quaternion.setFromRotationMatrix(one.makeBasis(...[s.u, s.v, s.n].map((v) => new THREE.Vector3(...v)))); m.position.set(...s.point); m.add(pins); m.updateMatrixWorld(true); if (s.half) m.userData.down = depthOf(a, s);
  return m;
}
const modelOf = (a) => models.get(JSON.stringify(recipe(a)));
const paintArrays = () => renew(models, arrays, state.arrays.map(recipe), arrayModel);
/** For each array, whether it is shown as a model and not just outlined. */
export const asModels = () => state.arrays.map((a) => !modelOf(a)?.userData.flat);
/** How far below the outside of the skull an array lies on the brain, mm, or null if it does not. */
export const onBrainAt = (a) => modelOf(a)?.userData.down ?? null;
/** The first array a ray meets: { o, t: its distance }, or null. */
export function arrayHit(ray) { const h = ray.intersectObjects([...models.values()].filter((m) => m.visible), false)[0]; return h ? { o: state.arrays.find((a) => modelOf(a) === h.object), t: h.distance } : null; }
// Wires are tubes on the skull. The one that is selected or being drawn has dots at its points, to take hold of.
const wires = new THREE.Group(), tubes = new Map(), dots = new THREE.Group(), ball = new THREE.SphereGeometry(1, 20, 14); scene.add(wires, dots);
const [dotMat, dotHot] = ['#ffffff', '#ffd23f'].map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.4 }));
const drawnAs = (w) => ({ points: w.points, color: w.color, width: w.width, lit: w === view.hot });
function tube({ lit, ...w }) {
  const path = wirePath(boneCast, w), at = path.map((q) => new THREE.Vector3(...q.point)), r = w.width / 2, ends = [at[0], at.at(-1)].map((p) => new THREE.SphereGeometry(r, 12, 8).translate(p.x, p.y, p.z));
  const line = new THREE.CatmullRomCurve3(at), m = new THREE.Mesh(mergeGeometries([new THREE.TubeGeometry(line, at.length, r, 12), ...ends]), new THREE.MeshStandardMaterial({ color: w.color, roughness: 0.55, emissive: w.color, emissiveIntensity: lit ? 0.35 : 0 }));
  m.userData.path = path; return m;
}
const tubeOf = (w) => tubes.get(JSON.stringify(drawnAs(w)));
/** The middle line of each wire, as shown. */
export const wirePaths = () => state.wires.map((w) => tubeOf(w)?.userData.path ?? []);
export const pathOf = (w) => tubeOf(w)?.userData.path ?? [];
/** ahead: { point, normal } under the pointer while drawing, where the wire would go next. */
export function paintWires(ahead = null) {
  const d = view.draft, draft = d && { ...d, points: ahead ? [...d.points, ahead] : d.points }, all = [...state.wires, ...(draft?.points.length > 1 ? [draft] : [])];
  renew(tubes, wires, all.map(drawnAs), tube, (m) => m.material.dispose());
  const w = d ?? (state.wires.includes(view.selected) ? view.selected : null); dots.clear();
  w?.points.forEach((q, i) => { const o = new THREE.Mesh(ball, view.hotDot === i && !d ? dotHot : dotMat); o.scale.setScalar(w.width / 2 + 0.55); o.position.set(...mad(q.point, q.normal, w.width / 2)); o.userData.dot = i; dots.add(o); });
  dots.updateMatrixWorld(true); redraw();
}
/** The first wire a ray meets, or a dot of the selected one: { o, t: distance, dot: number or null, point }, or null. */
export function wireHit(ray) {
  const d = view.draft ? null : ray.intersectObjects(dots.children, false)[0], h = ray.intersectObjects([...tubes.values()], false)[0];
  if (d && (!h || d.distance < h.distance + 2)) return { o: view.selected, t: d.distance, dot: d.object.userData.dot, point: d.point.toArray() };
  const o = h && state.wires.find((w) => tubeOf(w) === h.object); return o ? { o, t: h.distance, dot: null, point: h.point.toArray() } : null;
}
export function paintMarks() {
  const all = state.craniotomies;
  all.forEach((k, i) => {
    const { n, u } = markFrame(k), lit = k === view.selected || k === view.hot;
    markUniforms.kP.value[i].set(...k.point, halfSize(k)); markUniforms.kN.value[i].set(...n); markUniforms.kU.value[i].set(...u);
    markUniforms.kS.value[i].set(k.shape === 'circle' ? 0 : 1, lit ? 1 : 0, k.cut ? cutDepth(k) : 0);
  });
  paintArrays(); paintWalls(); if (!view.draft) paintWires();
  markUniforms.kCount.value = all.length; redraw();
}

// Holes and chamber openings are cut in the shader: skip pixels inside a drill, countersink or opening.
export const MAX_CHAMBERS = 8;
const MAX_HOLES = 160, MAX_PARTS = MAX_CHAMBERS;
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
// Where straps cross, their surfaces coincide: draw those of later components a little in front, so they do not flicker.
const LAYERS = 4, layered = (color) => Array.from({ length: LAYERS }, (_, i) => Object.assign(metal(color), i ? { polygonOffset: true, polygonOffsetFactor: -i, polygonOffsetUnits: -4 * i } : {}));
const PLAIN = layered('#8fa6c0'), WARN = layered('#e0a35c'), BAD = layered('#d9695f'), HOT = layered('#5f93d6');
const holeMat = new THREE.MeshStandardMaterial({ color: '#6f859d', metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide });
const ready = ({ positions, index }) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); g.setIndex(index); g.computeVertexNormals(); return g; };
/** Darkens what lies in the socket or cross of a screw, or it is hard to make out. inside: (x, y, z) => whether a point does. */
function darken(g, inside) {
  const at = g.attributes.position, shade = Array.from({ length: at.count }, (_, i) => (inside(at.getX(i), at.getY(i), at.getZ(i)) ? 0.12 : 1));
  g.setAttribute('color', new THREE.Float32BufferAttribute(shade.flatMap((x) => [x, x, x]), 3)); return g;
}
// The cap of a chamber, amber plastic that one can see through, and the pedestal of the arrays on a pedestal base: only for looks, they are in no export.
const capGeometry = ready(chamberCap), amber = new THREE.MeshStandardMaterial({ color: '#f59a0c', roughness: 0.25, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
const pedestalParts = [['body', '#a3a7ab', 0.3, 0.42], ['face', '#efe9d6', 0, 0.8], ['pads', '#b08d3c', 0.5, 0.45]].map(([k, color, metalness, roughness]) =>
  [ready(arrayPedestal[k]), new THREE.MeshStandardMaterial({ color, metalness, roughness, side: THREE.DoubleSide })]);
// The screws that hold that pedestal, all eight in one piece, and the four set screws in the cap of a chamber.
const steel = new THREE.MeshStandardMaterial({ color: '#d3d8dc', vertexColors: true, metalness: 0.4, roughness: 0.35, side: THREE.DoubleSide });
const machineScrew = darken(ready(machineScrews.machine), (x, y, z) => z > 0.7 && z < 1.3 && Math.hypot(x, y) < 0.55), setScrew = darken(ready(machineScrews.set), (x, y, z) => x > 13 && x < 14 && Math.hypot(y, z + 4) < 0.55);
pedestalParts.push([mergeGeometries(pedestalScrews().map(({ point, dir }, k) => machineScrew.clone().rotateZ(anyTurn(k)).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir))).translate(...point))), steel]);
const setScrews = [0, 1, 2, 3].map((k) => ({ g: setScrew.clone().translate(0, 0, 4).rotateX(anyTurn(k, 1)).translate(0, 0, -4).rotateZ(k * Math.PI / 2), out: [Math.round(Math.cos(k * Math.PI / 2)), Math.round(Math.sin(k * Math.PI / 2)), 0] }));
// The cap of a dovetail headpost, or its holder with the fork, and their screws: also only for looks, see scripts/dovetail_kit.py.
const [capSteel, rodSteel, forkSteel] = [['#c9cdd1', 0.35], ['#a9aeb4', 0.4], ['#7d848c', 0.4]].map(([color, roughness]) => new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness, side: THREE.DoubleSide }));
const bolt = (k) => darken(ready(dovetail[k]), () => false);
const mounts = { cap: [{ g: ready(dovetail.cap), material: capSteel }, { g: bolt('top'), material: steel, screw: true }],
  holder: [{ g: ready(dovetail.rod), material: rodSteel, side: -1 }, { g: bolt('cross'), material: steel, screw: true, side: -1 }, { g: ready(dovetail.fork), material: forkSteel, side: 1 }, { g: bolt('lock'), material: steel, screw: true, side: 1 }] };       // side: comes off to the front, -1, or the back
const [black, darker, silver] = [['#33363a', 0.55], ['#1d1f22', 0.7], ['#c4c8cc', 0.5]].map(([color, roughness]) => new THREE.MeshStandardMaterial({ color, roughness }));
/** The cap or headstage on it: [geometry, material] of each piece, made once. */
const tops = Object.fromEntries(Object.entries(TOPS).map(([key, { box, plate, wheel: w }]) => {
  const ring = w.smooth ? new THREE.CylinderGeometry(w.radius, w.radius, w.to - w.from, 96).rotateX(Math.PI / 2).translate(0, 0, (w.from + w.to) / 2)
    : new THREE.ExtrudeGeometry(new THREE.Shape(wheelOutline(w.radius).map(([x, y]) => new THREE.Vector2(x, y))), { depth: w.to - w.from, bevelEnabled: false }).translate(0, 0, w.from);
  if (!box) return [key, [[ring, darker]]];
  const [l, b, h] = box, line = key === 'w' ? 2 : 0, inside = line ? 0 : 0.5;           // the W has a light line near its lower edge, the E a light plate
  return [key, [[ring, darker], [new RoundedBoxGeometry(l, b, h - inside, 4, 1.2).translate(0, 0, w.to + (h + inside) / 2), black],        // starts inside the plate: level with it, the two flicker
    [new RoundedBoxGeometry(l + 0.1, b + 0.1, plate, 2, 0.25).translate(0, 0, w.to + line + plate / 2), silver]]];
}));
export const part = new THREE.Group(); scene.add(part);

// The screws in the holes of the straps: shown on demand, only for looks.
const screws = new THREE.Group(), screwGeometry = ready(screwMesh), screwMat = new THREE.MeshStandardMaterial({ color: '#2f6fd0', vertexColors: true, metalness: 0.35, roughness: 0.4, side: THREE.DoubleSide }); scene.add(screws);
darken(screwGeometry, (x, y, z) => z < -0.05 && z > -0.81 && Math.hypot(x, y) < 1.34);
/** The strap of the design that a fitted one was made from. */
const strapOf = (kind, i) => (kind === 'strap' ? legs()[i]?.f : state.straps[i]);
export function paintScrews() {
  screws.children.forEach((o) => o.dispose()); screws.clear(); redraw();
  for (const o of part.children) if (o.userData.screw) o.visible = view.screws;            // those of array pedestals, of caps and of holders
  if (!drawn || !view.screws) return;
  const all = [['strap', drawn.feet], ['free', drawn.free]].flatMap(([kind, list]) => list.flatMap((f, i) => f.holes.map((h, j) => ({ kind, i, j, h })))).filter((q) => !isOut(strapOf(q.kind, q.i), q.j));
  if (!all.length) return;
  const o = new THREE.InstancedMesh(screwGeometry, screwMat, all.length), one = new THREE.Matrix4(), turn = new THREE.Quaternion(), own = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), size = new THREE.Vector3(1, 1, 1), up = headTop(drawn.params);
  all.forEach(({ kind, i, j, h }, k) => o.setMatrixAt(k, one.compose(new THREE.Vector3(...mad(h.point, h.normal, up)), turn.setFromUnitVectors(Z, new THREE.Vector3(...h.normal)).multiply(own.setFromAxisAngle(Z, anyTurn(i, j, kind === 'free' ? 1 : 0))), size)));
  o.userData.all = all; o.computeBoundingSphere(); screws.add(o); o.updateMatrixWorld(true);
}
/** The first screw a ray meets: { kind, i, j: strap and hole, t }, or null. */
export function screwHit(ray) { const h = ray.intersectObjects(screws.children, false)[0]; return h ? { ...h.object.userData.all[h.instanceId], t: h.distance } : null; }

let drawn = null;
/** Shows a fitted design: the worker's preview message. */
export function draw(m) {
  drawn = m;
  part.traverse((o) => o.geometry?.dispose()); part.clear();
  const p = m.params, Z = new THREE.Vector3(0, 0, 1);
  const mesh = (b, tag) => { b.computeVertexNormals(); const o = new THREE.Mesh(b, PLAIN[0]); Object.assign(o.userData, tag); part.add(o); };
  const buffer = (g) => { const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(g.positions, 3)); return b.setIndex(new THREE.BufferAttribute(g.index, 1)); };
  m.straps.forEach((g, i) => mesh(buffer(g), { kind: 'strap', leg: i, comp: m.feet[i].part }));
  m.freeMeshes.forEach((g, i) => mesh(buffer(g), { kind: 'free', free: i }));
  m.bodies.forEach((g, i) => mesh(buffer(g), { kind: 'body', comp: i }));
  m.components.forEach((c, i) => {
    const { pedestal, top } = state.components[i] ?? {}, onTop = tops[top] ?? [];
    if (c.type === 'pedestal' && pedestal) for (const [g, material] of [...pedestalParts, ...onTop]) {
      const o = new THREE.Mesh(g, material), k = onTop.findIndex((t) => t[0] === g);
      Object.assign(o.userData, { kind: 'body', comp: i, looks: true, lift: k < 0 ? 'pedestalUp' : 'topUp', spins: k === 0, screw: material === steel }); part.add(o);      // the wheel is the first piece
    }
    if (c.type === 'chamber' && state.components[i]?.cap) for (const { g, out } of [{ g: capGeometry }, ...setScrews]) {
      const o = new THREE.Mesh(g, out ? steel : amber); Object.assign(o.userData, { kind: 'body', comp: i, looks: true, lift: 'capUp', out, screw: !!out }); part.add(o);
    }
    if (c.type !== 'post') return;
    for (const { g, material, ...more } of isDovetail(c) ? mounts[state.components[i]?.mount] ?? [] : []) {
      const o = new THREE.Mesh(g, material); Object.assign(o.userData, { kind: 'body', comp: i, looks: true, lift: 'mountUp', screw: false, ...more }); part.add(o);
    }
    const shape = isDovetail(c) ? dovetail.post : postMesh;
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(shape.positions, 3)); b.setIndex(shape.index);
    // The shader works in skull coordinates, so the points themselves are moved. Turn 0: flat front away from 90 degrees.
    b.applyMatrix4(new THREE.Matrix4().makeBasis(...[c.xref, cross(c.axis, c.xref), c.axis].map((v) => new THREE.Vector3(...v))).setPosition(...mad(c.base, c.axis, c.height)));
    mesh(b, { kind: 'body', comp: i });
  });

  const r = p.holeDiameter / 2, R = p.csinkDiameter / 2, k = Math.tan(p.csinkAngle / 2 / deg), z0 = p.footThickness - (R - r) / k;
  const lathe = new THREE.LatheGeometry([[r, 0], [r, z0], [R, p.footThickness]].map(([x, y]) => new THREE.Vector2(x, y)), 40).rotateX(Math.PI / 2);
  const drilled = [...m.feet, ...m.free].flatMap((f) => f.holes);
  for (const h of drilled) {
    const o = new THREE.Mesh(lathe, holeMat);
    o.quaternion.setFromUnitVectors(Z, new THREE.Vector3(...h.normal)); o.position.set(...h.point); part.add(o);
  }
  const cuts = drilled.map((h) => [h.point, h.normal, -1.5, r, z0, k, p.footThickness + 0.8]);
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
  stand(); paintScrews();
  paint(); redraw();
}
/** Puts the caps, the holders of headposts, the pedestals and what is on those at the height they are lifted to. */
export function stand() {
  for (const o of part.children) {
    const { comp, lift, spins, out, side } = o.userData, c = drawn?.components[comp], s = state.components[comp];
    if (!lift || !c || !s) continue;
    const top = lift === 'topUp', up = s.topUp ?? 0, a = top ? ((s.topTurned ? 90 : 0) + (spins ? turnedBy(up) : 0)) / deg : 0;
    const x = mad(mul(c.xref, Math.cos(a)), cross(c.axis, c.xref), Math.sin(a));
    o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(...[x, cross(c.axis, x), c.axis].map((v) => new THREE.Vector3(...v))));
    o.position.set(...mad(c.base, c.axis, c.height + (top ? (s.pedestalUp ?? 0) + up : side ? 0 : s[lift] ?? 0)));
    if (side) o.position.add(new THREE.Vector3(0, side * (s[lift] ?? 0), 0).applyQuaternion(o.quaternion));
    if (out) o.position.add(new THREE.Vector3(...out).multiplyScalar(backedOut(s[lift] ?? 0)).applyQuaternion(o.quaternion));
  }
  part.updateMatrixWorld(true); redraw();        // so it can be grabbed before the next frame is drawn
}
/** Colours by warning and by what the pointer is on; plain while the skull is hidden. */
export function paint() {
  if (!drawn) return;
  for (const o of part.children) {
    const { kind, leg, comp, free, looks } = o.userData;
    if (!kind || looks) continue;
    const label = (kind === 'strap' ? drawn.feet[leg] : kind === 'free' ? drawn.free[free] : drawn.components[comp]).label;
    const w = drawn.warnings.filter((t) => (kind !== 'body' ? about(label, t) : t.startsWith(`${label}:`)));
    const hot = (view.hot && view.hot === (kind === 'free' ? state.straps[free] : state.components[comp])) || (kind === 'strap' && view.hotLeg === leg);
    o.material = (hot ? HOT : !view.skull ? PLAIN : w.some(severe) ? BAD : w.length ? WARN : PLAIN)[(kind === 'free' ? drawn.components.length + free : comp) % LAYERS];
  }
  redraw();
}

export function resize() {
  const { clientWidth: w, clientHeight: h } = $('view');
  renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix(); redraw();
}
new ResizeObserver(resize).observe($('view'));
(function loop() {
  requestAnimationFrame(loop);
  if (!dirty) return;
  dirty = false;
  sun.position.copy(camera.position).add(new THREE.Vector3(...fromHead(up, [40, -30, 90]))); sun.target.position.copy(controls.target); sun.target.updateMatrixWorld();
  renderer.render(scene, camera);
})();

/** dir: from the target to the eye, in file coordinates. */
export function look(dir, dist, target) {
  controls.target.set(...target); camera.position.set(...mad(target, unit(dir), dist)); controls.update(); camera.updateMatrixWorld(); redraw();
}
