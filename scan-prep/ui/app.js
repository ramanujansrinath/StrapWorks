// Scan prep: the steps on the left. Slices are in slices.js, the 3D view in scene.js.
import { S, $, ask, cutFrom, fail, latest, mul, unpack } from './state.js';
import * as slices from './slices.js';
import * as scene from './scene.js';

const STEPS = ['scans', 'skull', 'cut', 'brain', 'save'];
const port = new URLSearchParams(location.search).get('from'), from = `http://${location.hostname}:${port}`, home = /^\d+$/.test(port ?? '');
const open = () => !!S.info?.grid;
async function go(step) {
  if ((step === 'brain' || step === 'save') && open() && !S.set.made) { await makeCut(); if (!S.set.made) return; }
  S.step = step; S.brush = null; S.drawing = false; if (step !== 'brain') S.hand = false;
  for (const s of STEPS) { $(`step-${s}`).hidden = s !== step; const b = document.querySelector(`[data-step=${s}]`); b.disabled = s !== 'scans' && !open(); if (s === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }
  if (!open()) return;
  if (step === 'brain') scene.centre('skull');
  if (step === 'save') saveForm();
  if (step === 'brain' && S.info.aligned) setImage('mr'); else if (step === 'skull' || step === 'cut') setImage('ct');
  sync();
}
for (const b of document.querySelectorAll('[data-step]')) b.onclick = () => go(b.dataset.step);
for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => go(b.dataset.go);
$('error').lastElementChild.onclick = () => fail(null);
const busy = async (button, run) => { button.disabled = true; try { return await run(); } catch (e) { fail(e.message); } finally { button.disabled = false; } };

/** Every control from what is chosen. */
function sync() {
  const s = S.set, put = (id, v) => { if ($(id) !== document.activeElement) $(id).value = v ?? ''; };
  put('level', s.level); $('levelBar').value = s.level; put('fill', s.fill); put('brainLevel', s.brainLevel); $('brainBar').value = s.brainLevel ?? 70; put('trim', s.trim * 2); put('smooth', s.smooth);
  $('noMri').hidden = S.info.hasMri; $('withMri').hidden = !S.info.hasMri; $('aligned').hidden = !S.info.aligned;
  $('align').textContent = S.info.aligned ? 'Line up again from the start' : 'Line up the MRI and find the brain'; $('align').classList.toggle('main', !S.info.aligned);
  $('hand').setAttribute('aria-pressed', S.hand); $('byHand').hidden = !S.hand; $('draw').setAttribute('aria-pressed', S.drawing); $('draw').textContent = S.drawing ? 'Drag a line across the skull…' : 'Draw a cut'; $('draw').classList.toggle('main', !S.drawing);
  for (const t of document.querySelectorAll('.turn')) t.hidden = !S.hand;
  $('image').hidden = !S.info.aligned; for (const b of $('image').children) b.setAttribute('aria-pressed', b.dataset.image === S.image);
  $('jaw').checked = s.jaw; $('hollow').checked = s.hollow; $('makeCut').textContent = s.planes.length ? 'Make cut' : 'Clean up without a cut'; $('makeCut').disabled = s.made; $('toBrain').disabled = !s.made; $('made').hidden = !s.made;
  cutList(); document.querySelectorAll('.brush').forEach(brushPanel); scene.showCuts(); slices.draw();
}
function setImage(w) { if (S.image !== w) { S.image = w; slices.paint(); slices.load(); } }
for (const b of $('image').children) b.onclick = () => { setImage(b.dataset.image); sync(); };
for (const b of document.querySelectorAll('.big')) b.onclick = () => { const v = b.closest('.view'), one = $('views').classList.toggle('one'); document.querySelectorAll('.view').forEach((x) => x.classList.toggle('large', one && x === v)); slices.load(); };
for (const id of ['showSkull', 'clear', 'showBrain']) $(id).onchange = scene.show;
slices.on.move = (p) => { S.at = p.map((v, i) => { const g = S.info.grid; return Math.min(g.origin[i] + g.step[i] * (g.size[i] - 1), Math.max(g.origin[i], v)); }); slices.draw(); slices.load(); };

// ---------- 1. scans ----------
$('choose').onclick = () => busy($('choose'), async () => { const { folder } = await ask('choose'); if (folder) { $('folder').value = folder; await find(); } else if (!navigator.platform.startsWith('Mac')) throw new Error('Type the path of the folder instead'); });
$('openFolder').onclick = () => busy($('openFolder'), find); $('folder').onkeydown = (e) => { if (e.key === 'Enter') $('openFolder').click(); };
async function find() {
  if (!$('folder').value.trim()) throw new Error('Choose a folder first');
  const info = await ask('open', { folder: $('folder').value }); adopt(info); listScans();
}
function listScans() {
  const all = S.info.scans, row = (kind, s, on) => {
    const l = document.createElement('label'), i = document.createElement('input'), t = document.createElement('span'), b = document.createElement('b'), m = document.createElement('small');
    l.className = 'scan'; Object.assign(i, { type: 'radio', name: kind, value: s?.id ?? '', checked: on, disabled: !!s?.problem }); b.textContent = s ? `${s.name}${s.number ? ` (${s.number})` : ''}` : 'None';
    m.textContent = s ? s.problem ? `Cannot be used: ${s.problem}` : `${s.size.join(' × ')}, voxels ${s.voxel.map((v) => +v.toFixed(2)).join(' × ')} mm` : 'Make only the skull'; t.append(b, m); l.append(i, t); return l;
  };
  const ct = all.filter((s) => s.kind === 'CT' || s.kind === 'file'), mr = all.filter((s) => s.kind === 'MR' || s.kind === 'file'), a = S.info.ids.ct ?? ct.find((s) => !s.problem)?.id, b = S.info.ids.ct ? S.info.ids.mr : mr.find((s) => !s.problem && s.kind === 'MR')?.id;
  $('cts').replaceChildren(...ct.map((s) => row('ct', s, s.id === a))); $('mris').replaceChildren(...mr.map((s) => row('mr', s, s.id === b)), row('mr', null, !b));
  if (!ct.length) $('cts').textContent = 'No CT in this folder'; $('found').hidden = false; $('load').disabled = !a;
}
$('load').onclick = () => busy($('load'), async () => {
  const pick = (k) => document.querySelector(`input[name=${k}]:checked`)?.value || null;
  adopt(await ask('load', { ct: pick('ct'), mr: pick('mr') })); await begin(); go('skull'); await wholeNow(); scene.centre('whole');
});
/** What the server has is what counts, also after the page is loaded again. */
function adopt(info) { S.info = info; S.set = info.settings; $('folder').value = info.folder ?? ''; $('empty').hidden = !!info.grid; }
async function begin() { S.at = [...S.info.middle]; S.cut = -1; S.hand = false; S.image = 'ct'; wholeOf = null; S.names = {}; $('name').value = S.info.folder.split(/[\\/]/).filter(Boolean).at(-1); for (const p of ['skull', 'brain', 'whole', 'removed']) scene.setMesh(p, null); for (const v of slices.views) v.data = {}; scene.overview(); slices.load(true); }

// ---------- 2. skull ----------
let wholeOf = null;
const boneKey = () => JSON.stringify([S.set.level, S.set.fill, S.set.skullEdits]);
/** All the bone, before cutting. */
const wholeNow = async () => { const s = S.set, key = boneKey(); if (key !== wholeOf) { scene.setMesh('whole', await ask('whole', { level: s.level, fill: s.fill, skullEdits: s.skullEdits }, true)); wholeOf = key; } if (key === boneKey() && !S.set.made) S.liveLevel = false; scene.show(); slices.load(true); };
const whole = latest(wholeNow), skull = () => (S.set.made ? recut() : whole());
/** Something changed that the cut skull does not have yet. */
function unmake() { if (!S.set.made) return; S.set.made = false; S.liveLevel = true; slices.paint(); }
const setLevel = (v) => { S.set.level = v; unmake(); S.liveLevel = true; $('level').value = $('levelBar').value = v; slices.paint(); };
$('levelBar').oninput = (e) => setLevel(Number(e.target.value)); $('levelBar').onchange = () => skull();
$('level').onchange = (e) => { const v = Number(e.target.value); if (e.target.value === '' || !(v > -500 && v < 4000)) { sync(); e.target.value = S.set.level; return; } setLevel(v); skull(); };
const number = (id, put, run) => { $(id).onchange = (e) => { const v = Number(e.target.value), { min, max } = e.target; if (e.target.value === '' || v < Number(min) || v > Number(max || Infinity)) { e.target.reportValidity(); sync(); e.target.blur(); sync(); return; } put(v); run(); }; };
number('fill', (v) => { S.set.fill = v; }, () => skull());

// ---------- 3. cuts ----------
const part = async (p) => { const r = await fetch(`/api/mesh?part=${p}`); return r.ok ? unpack(await r.arrayBuffer()) : null; };
/** Cuts and clears out, then shows what is kept and what is not. */
async function makeNow() {
  const s = S.set, want = { level: s.level, fill: s.fill, planes: s.planes, skullEdits: s.skullEdits, hollow: s.hollow, jaw: s.jaw }, key = JSON.stringify(want), r = await ask('cut', want);
  if (JSON.stringify({ level: s.level, fill: s.fill, planes: s.planes, skullEdits: s.skullEdits, hollow: s.hollow, jaw: s.jaw }) !== key || s !== S.set) return;      // changed meanwhile
  const [a, b] = await Promise.all([part('skull'), part('removed')]); S.names = { keep: r.keep, remove: r.remove }; s.made = true; S.liveLevel = false; scene.setMesh('skull', a); scene.setMesh('removed', b); slices.load(true); told(r); sync();
}
function told(r) {
  const t = [`Kept: ${r.triangles.toLocaleString('en')} triangles in this preview.`]; let bad = false;
  if (S.set.jaw && !r.jaw) { bad = true; t.push('No clenched teeth were found, so the lower jaw may still be attached. Cut it off, or erase it with the brush in step 2.'); }
  if (S.set.hollow && !r.inside) { bad = true; t.push('No closed braincase was found at this threshold, so the inside was not cleared out.'); }
  $('made').textContent = t.join(' '); $('made').classList.toggle('alert', bad);
}
const recut = latest(makeNow);
const makeCut = async () => { S.drawing = false; await busy($('makeCut'), makeNow); sync(); };
$('makeCut').onclick = makeCut;
for (const id of ['jaw', 'hollow']) $(id).onchange = (e) => { S.set[id] = e.target.checked; cutChanged(); };
function cutChanged() { unmake(); if (boneKey() !== wholeOf) whole(); sync(); }
$('draw').onclick = () => { S.drawing = !S.drawing; if (S.drawing) cutChanged(); sync(); };
function newCut(p, q, sight) {
  const c = cutFrom(p, q, sight, S.info.middle); if (!c) return;
  S.drawing = false; S.set.planes.push(c); S.cut = S.set.planes.length - 1; cutChanged();
}
function cutMoved(i, p) { if (!S.set.planes[i]) return; const other = S.cut !== i; const same = JSON.stringify(S.set.planes[i]) === JSON.stringify(p); S.set.planes[i] = p; S.cut = i; if (!same && S.set.made) cutChanged(); if (other) cutList(); scene.showCuts(); slices.draw(); }
slices.on.cut = scene.on.cut = newCut; slices.on.cutMoved = scene.on.cutMoved = cutMoved;
function cutList() {
  $('cutNote').hidden = !S.set.planes.length;
  $('cuts').replaceChildren(...S.set.planes.map((p, i) => {
    const d = document.createElement('div'); d.className = `cut${i === S.cut ? ' selected' : ''}`;
    const b = (text, label, run, cls = '') => { const x = document.createElement('button'); x.textContent = text; x.title = label; x.setAttribute('aria-label', label); x.className = cls; x.onclick = run; return x; };
    d.append(b(`Cut ${i + 1}`, `Select cut ${i + 1}`, () => { S.cut = i; sync(); }, 'name'), b('Other side', 'Remove the other side instead', () => { S.cut = i; S.set.planes[i] = { ...p, normal: mul(p.normal, -1) }; cutChanged(); }),
      b('×', `Delete cut ${i + 1}`, () => { S.set.planes.splice(i, 1); S.cut = Math.min(S.cut, S.set.planes.length - 1); cutChanged(); }, 'flat'));
    return d;
  }));
}

// ---------- 4. brain ----------
const brainNow = async () => { const s = S.set; scene.setMesh('brain', await ask('brain', { brainLevel: s.brainLevel, trim: s.trim, smooth: s.smooth, brainEdits: s.brainEdits }, true)); const info = await (await fetch('/api/state')).json(); S.info = info; s.brainLevel ??= info.settings.brainLevel; sync(); slices.load(true); };
const brain = latest(brainNow);
const placed = (info) => { S.info = { ...info, settings: S.set }; scene.setMesh('brain', null); setImage('mr'); slices.load(true); sync(); };
$('align').onclick = () => busy($('align'), async () => { S.hand = false; placed(await ask('align')); await brainNow(); });
$('refine').onclick = () => busy($('refine'), async () => { placed(await ask('refine')); await brainNow(); });
$('hand').onclick = () => { S.hand = !S.hand; S.brush = null; if (S.hand) setImage('mr'); else if (!S.info.hasBrain) brain(); sync(); };
slices.on.nudge = async (move, turn) => { try { const info = await ask('nudge', { move, turn }); S.info = { ...info, settings: S.set }; scene.setMesh('brain', null); await Promise.all(slices.views.map((v) => v.load(true))); } catch (e) { fail(e.message); } };
const setBrain = (v) => { S.set.brainLevel = v; $('brainLevel').value = $('brainBar').value = v; };
$('brainBar').oninput = (e) => setBrain(Number(e.target.value)); $('brainBar').onchange = () => brain();
$('brainLevel').onchange = (e) => { const v = Number(e.target.value); if (v > 0 && v < 500) { setBrain(v); brain(); } else e.target.value = S.set.brainLevel; };
number('trim', (v) => { S.set.trim = v / 2; }, () => brain()); number('smooth', (v) => { S.set.smooth = v; }, () => brain());

// ---------- brush ----------
let size = 2;
function brushPanel(el) {
  const part = el.dataset.part, list = S.set[`${part}Edits`], mine = S.brush?.part === part;
  if (!el.firstChild) {
    el.innerHTML = `<h2>Correct by hand</h2><div class="row"><button data-do="add">Add</button><button data-do="erase">Erase</button><button data-do="undo">Undo</button></div><div class="row"><label>Brush size<input type="range" min="0.5" max="10" step="0.5"></label><span class="unit"></span></div><p class="note">Paint in a slice. The brush is a ball, so it reaches into the slices next to it.</p>`;
    for (const b of el.querySelectorAll('button')) b.onclick = () => {
      const d = b.dataset.do;
      if (d === 'undo') { S.set[`${part}Edits`].pop(); (part === 'skull' ? skull : brain)(); } else { const was = S.brush?.part === part && S.brush.add === (d === 'add'); S.brush = was ? null : { part, add: d === 'add', r: size }; S.hand = false; }
      sync();
    };
    el.querySelector('input').oninput = (e) => { size = Number(e.target.value); if (S.brush) S.brush.r = size; el.querySelector('.unit').textContent = size; };
  }
  el.querySelector('[data-do=add]').setAttribute('aria-pressed', !!mine && S.brush.add); el.querySelector('[data-do=erase]').setAttribute('aria-pressed', !!mine && !S.brush.add); el.querySelector('[data-do=undo]').disabled = !list.length;
  el.querySelector('input').value = size; el.querySelector('.unit').textContent = size;
}
slices.on.stroke = (points) => { const { part, add, r } = S.brush; S.set[`${part}Edits`].push({ r, add, points }); (part === 'skull' ? skull : brain)(); sync(); };

// ---------- 5. save ----------
function saveForm() {
  const P = S.set.planes, was = $('stand').value;
  $('stand').replaceChildren(...P.map((_, i) => new Option(`Standing on cut ${i + 1}`, i)), new Option('As in the scanner', '')); if ([...$('stand').options].some((o) => o.value === was) && $('stand').dataset.n === String(P.length)) $('stand').value = was; $('stand').dataset.n = P.length;
  $('saveBrain').disabled = !S.info.hasBrain; $('saveBrain').checked = S.info.hasBrain; standNote();
}
function standNote() { $('standNote').textContent = $('stand').value === '' ? 'Coordinates are the scanner\'s. StrapWorks wants the top of the head along an axis, so a tilted head is better placed standing on a cut.' : 'The cut becomes the flat underside, with the top of the head pointing up (+z). Skull and brain are turned together.'; }
$('stand').onchange = standNote;
$('save').onclick = () => busy($('save'), async () => {
  const parts = ['skull', 'brain'].filter((p) => $(p === 'skull' ? 'saveSkull' : 'saveBrain').checked); $('saved').replaceChildren();
  const r = await ask('save', { name: $('name').value, parts, stand: $('stand').value === '' ? null : Number($('stand').value), skullTriangles: 1000 * $('skullTri').value, brainTriangles: 1000 * $('brainTri').value });
  const p = document.createElement('p'), ul = document.createElement('ul'); p.textContent = `Saved as “${r.name}”. ${home ? '' : 'Pick it in StrapWorks, under the skull button.'}`;
  ul.append(...r.files.map((f) => { const li = document.createElement('li'); li.textContent = `${f.file}: ${f.size.join(' × ')} mm, ${f.triangles.toLocaleString('en')} triangles, ${f.mb} MB`; return li; })); $('saved').append(p, ul);
  if (home) { const has = (k) => (r.files.some((f) => f.part === k) ? `${r.name}.stl` : null); saved = { app: 'scan-prep', skull: has('skull'), brain: has('brain') }; await goHome(); }
});

// ---------- back to StrapWorks, if it opened this ----------
let saved = null;                                       // what StrapWorks has not been given yet
$('home').hidden = !home; $('save').textContent = home ? 'Save and open in StrapWorks' : 'Save for StrapWorks'; $('home').onclick = () => goHome();
/** Back to the StrapWorks tab with what was saved, or to StrapWorks in this tab if that one is gone or does not answer. The scans stay open in the server. */
async function goHome() {
  const what = saved ?? { app: 'scan-prep' }, there = window.opener; saved = null;
  const heard = there && !there.closed && await new Promise((done) => {
    const hear = (e) => { if (e.origin === from && e.data?.app === 'strapworks') end(true); }, end = (v) => { removeEventListener('message', hear); clearTimeout(t); done(v); }, t = setTimeout(() => end(false), 2500);
    addEventListener('message', hear); there.postMessage(what, from);
  });
  if (heard) { close(); await new Promise((r) => setTimeout(r, 400)); if (window.closed) return; }
  const q = new URLSearchParams(); if (!heard) for (const k of ['skull', 'brain']) if (what[k]) q.set(k, what[k]);
  if (!heard) location.href = `${from}/?${q}`;
}

// ---------- start ----------
window.prep = { S, scene, slices };                     // for testing
(async () => {
  try {
    adopt(await (await fetch('/api/state')).json()); if (S.info.scans.length) listScans();
    if (!open()) return go('scans');
    await begin(); await go(S.set.made ? 'cut' : 'skull');
    for (const p of ['whole', 'skull', 'removed', 'brain']) { const m = await part(p); if (m) scene.setMesh(p, m); if (m && p === 'whole') wholeOf = boneKey(); }
    if (S.set.made) $('made').textContent = ''; else await wholeNow();
    scene.centre(S.set.made ? 'skull' : 'whole'); sync();
  } catch (e) { fail(`Could not start: ${e.message}`); }
})();
