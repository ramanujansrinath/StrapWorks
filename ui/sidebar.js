// The list of components on the right, and the options menu that a right click opens on the canvas.
import { P, $, NAMES, actions, capital, checks, isMark, isStrap, isWire, labelOf, legOf, legs, state, view, wrap } from './state.js';
import { LIMITS, SIDES, describe, within } from '../src/array.js';
import { TOPS, turns } from '../src/headstages.js';
import { tally } from '../src/checks.js';
import { MAX_HOLES } from '../src/handle.js';
import { DEFAULTS } from '../src/conform.js';
import { CAP_NEEDS, DOVETAIL, MOST_TILT, MOUNTS, SPECS, isDovetail, limitsOf } from '../src/components.js';
import { COLORS, WIDTHS, lengthOf } from '../src/wire.js';
import { MAX_CHAMBERS, MAX_MARKS, onBrainAt, pathOf } from './scene.js';

export const SECTIONS = [
  { key: 'post', title: 'Headposts' }, { key: 'craniotomies', title: 'Craniotomies' }, { key: 'chamber', title: 'Chambers' }, { key: 'pedestal', title: 'Pedestal bases' },
  { key: 'arrays', title: 'Arrays' }, { key: 'straps', title: 'Straps' }, { key: 'wires', title: 'Wires' },
];
const MAX_STRAPS = 8, MAX_FREE = 12, MAX_WIRES = 40, folded = new Set(), opened = new Set();
export const forget = () => opened.clear();
const itemsOf = (key) => state[key] ?? state.components.filter((c) => c.type === key);
export const sectionOf = (o) => (state.craniotomies.includes(o) ? 'craniotomies' : state.arrays.includes(o) ? 'arrays' : isStrap(o) ? 'straps' : isWire(o) ? 'wires' : o.type);

// ---------- small building blocks ----------
export function make(tag, props = {}, ...children) { const o = Object.assign(document.createElement(tag), props); o.append(...children); return o; }
const ICONS = { fold: 'M6 4l4 4-4 4', plus: 'M8 3v10M3 8h10', x: 'M4 4l8 8M12 4l-8 8' };
const icon = (name) => { const s = document.createElement('span'); s.className = `icon ${name}`; s.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`; return s; };
const iconButton = (name, label, onclick) => { const b = make('button', { className: 'flat', onclick, title: label }, icon(name)); b.setAttribute('aria-label', label); return b; };
/** Anything on the page with a sync() shows a value of the design; this brings all of them up to date. */
export const syncAll = () => document.querySelectorAll('[data-sync]').forEach((o) => o.sync());
const live = (o, sync) => { o.dataset.sync = ''; o.sync = sync; sync(); return o; };
const round = (x) => (x == null ? '' : Math.round(x * 100) / 100);

/** A number field. live: applies while typing. blank: may be empty, set(undefined). */
function number(name, get, set, { step = 1, min, max, blank = false, live: now = false, off, hint } = {}) {
  const i = make('input', { type: 'number', step }); i.setAttribute('aria-label', name); if (min !== undefined) i.min = min; if (max !== undefined) i.max = max;
  const show = () => { i.value = round(get()); };
  live(i, () => { if (i !== document.activeElement) show(); i.disabled = !!off?.(); i.placeholder = round(hint?.()); });
  const read = () => {
    if (i.value === '' && !blank) return;
    const v = i.value === '' ? undefined : Number(i.value);
    if (v === undefined || Number.isFinite(v)) { set(v); syncAll(); }
  };
  // An empty field shows its default in grey: the arrows start from that, not from 0.
  const fill = () => { if (i.value === '' && hint?.() != null) i.value = round(hint()); };
  i.onpointerdown = (e) => { if (e.clientX > i.getBoundingClientRect().right - 22) fill(); };
  i.onkeydown = (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') fill(); };
  i.onblur = show;
  if (now) { i.oninput = () => { if (i.value !== '') read(); }; i.onchange = show; } else i.onchange = () => { read(); show(); };
  return i;
}
/** Red and yellow circles with the number of serious and other warnings. */
export function badges(count) {
  const box = make('span', { className: 'badges' });
  return live(box, () => {
    const { bad, warn } = count();
    box.replaceChildren(...[['bad', bad, 'serious problem'], ['warn', warn, 'warning']].filter(([, n]) => n).map(([c, n, t]) => {
      const b = make('span', { className: `badge ${c}`, textContent: n, title: `${n} ${t}${n > 1 ? 's' : ''}` }); b.setAttribute('aria-label', b.title); return b;
    }));
  });
}
const field = (text, ...inputs) => make('label', { className: 'field' }, make('span', { textContent: text }), ...inputs);
const button = (text, onclick, disabled = false) => make('button', { textContent: text, onclick, disabled });

// ---------- what can be set on each thing ----------
const tiltField = (c, i) => number(`${labelOf(c)} tilt ${i + 1}, degrees`, () => Math.round(c.tilt[i] * 10) / 10, (v) => { c.tilt[i] = within(v, [-MOST_TILT, MOST_TILT]); actions.update(true); }, { live: true, min: -MOST_TILT, max: MOST_TILT });
const direction = (c) => [
  field('Tilt°', tiltField(c, 0), tiltField(c, 1)),
  ...(c.type === 'chamber' ? [] : [field('Turn°', number(`${labelOf(c)} turn, degrees`, () => c.turn, (v) => { c.turn = wrap(v); actions.update(true); }, { step: 5, live: true }))]),
];
function lockBox(c) {
  const i = make('input', { type: 'checkbox', onchange: () => { c.lock = i.checked; syncAll(); } }); live(i, () => { i.checked = !!c.lock; });
  return make('label', { className: 'check' }, i, 'Keep direction while moving');
}
/** Height of a chamber, a pedestal base or the round base of a dovetail headpost, each its own; or of that of the other headposts, which all share it: the same setting as under Dimensions. */
function heightField(c) {
  const post = c.type === 'post', low = isDovetail(c), shared = post && !low, [usual, o, k] = shared ? [DEFAULTS.hubHeight, state.params, 'hubHeight'] : [low ? DOVETAIL.height : SPECS[c.type].height, c, 'height'], limits = limitsOf(c) ?? [0.1, Infinity];
  const set = (v) => { if (!(v > 0)) return; v = within(v, limits); if (v === usual) delete o[k]; else o[k] = v; actions.update(); };
  const f = field(post ? 'Base height, mm' : 'Height, mm', number(`${labelOf(c)} ${post ? 'base ' : ''}height, mm`, () => o[k] ?? usual, set, { step: shared ? 0.1 : 0.5, min: limits[0], ...(shared ? {} : { max: limits[1] }) }));
  f.title = shared ? 'The same for all taper headposts, also under Dimensions' : `${limits[0]} to ${limits[1]} mm`;
  return make('div', { className: 'fields' }, f);
}
/** Which of the two headposts it is, and what is shown on the one with a dovetail. */
function postFields(c) {
  if (c.type !== 'post') return [];
  const redo = () => { closeMenu(); render(); actions.update(); }, pick = (name, options, get, set) => {
    const s = make('select', { onchange: () => { set(s.value); redo(); } }, ...options.map(([v, t]) => new Option(t, v))); s.setAttribute('aria-label', `${labelOf(c)}: ${name}`); return live(s, () => { s.value = get(); });
  };
  const kind = field('Type', pick('type', [['', 'Taper'], ['dovetail', 'Dovetail']], () => c.head ?? '', (v) => { for (const k of ['head', 'height', 'mount', 'mountUp']) delete c[k]; if (v) c.head = v; }));
  if (!isDovetail(c)) return [make('div', { className: 'fields' }, kind)];
  const on = field('Show on it', pick('what is shown on it', [['', 'Nothing'], ...Object.entries(MOUNTS)], () => c.mount ?? '', (v) => { delete c.mount; delete c.mountUp; if (v) c.mount = v; }));
  const note = make('span', { className: 'note' }); live(note, () => { note.textContent = c.mount === 'cap' && (c.height ?? DOVETAIL.height) < CAP_NEEDS ? `The cap needs a base of ${CAP_NEEDS} mm to clear the straps` : ''; note.hidden = !note.textContent; });
  return [make('div', { className: 'fields' }, kind, on, note)];
}
/** The pedestal of the arrays on a pedestal base, and what is on top of that: only shown, never exported. */
function pedestalFields(c) {
  if (c.type === 'chamber') return [box('Show cap', () => !!c.cap, (on) => { if (on) c.cap = true; else { delete c.cap; delete c.capUp; } }, () => actions.update())];
  if (c.type !== 'pedestal') return [];
  const redo = () => { actions.update(); render(); }, flag = (k) => [() => !!c[k], (on) => { if (on) c[k] = true; else delete c[k]; }];
  const top = make('select', { onchange: () => { if (top.value) c.top = top.value; else { delete c.top; delete c.topUp; } redo(); } }, new Option('Nothing', ''), ...Object.entries(TOPS).map(([k, t]) => new Option(t.name, k)));
  top.setAttribute('aria-label', `${labelOf(c)}: on top of the pedestal`); live(top, () => { top.value = c.top ?? ''; });
  const show = (on) => { if (on) Object.assign(c, { pedestal: true, top: c.top ?? 'cap' }); else for (const k of ['pedestal', 'pedestalUp', 'topUp']) delete c[k]; };
  return [box('Show pedestal', () => !!c.pedestal, show, redo), ...(c.pedestal ? [make('div', { className: 'fields' }, field('On top', top), ...(turns(c.top) ? [box('Quarter turn', ...flag('topTurned'), () => actions.update())] : []))] : [])];
}
function height(c) {
  const o = make('span', { className: 'note' });
  return live(o, () => { const h = actions.fitted(c)?.centreHeight; o.textContent = h == null ? '' : `Height at centre ${h.toFixed(1)} mm`; });
}
const markFields = (k) => (state.arrays.includes(k) ? arrayFields(k) : [
  field('Shape', shapeBox(k)),
  field(k.shape === 'circle' ? 'Radius, mm' : 'Side, mm', number(`${labelOf(k)} size, mm`, () => k.size, (v) => { if (v > 0 && v <= 80) { k.size = v; actions.repaint(); } }, { step: 0.5, min: 0.5, live: true })),
  ...(k.shape === 'square' ? [field('Turn°', number(`${labelOf(k)} turn, degrees`, () => k.angle ?? 0, (v) => { k.angle = wrap(v); actions.repaint(); }, { step: 5, live: true }))] : []),
  cutBox(k),
]);
const box = (text, get, set, then = () => actions.repaint()) => { const i = make('input', { type: 'checkbox', onchange: () => { set(i.checked); syncAll(); then(); } }); live(i, () => { i.checked = get(); }); return make('label', { className: 'check' }, i, text); };
const cutBox = (k) => box('Cut through the skull', () => !!k.cut, (on) => { if (on) k.cut = true; else delete k.cut; });
function arrayFields(a) {
  const put = (k, by, limits, whole) => (v) => { a[k] = within(whole ? Math.round(v) : v / by, limits); actions.repaint(); };
  const value = (name, k, limits, { by = 1, ...more }) => number(`${labelOf(a)} ${name}`, () => a[k] * by, put(k, by, limits, by === 1 && limits === LIMITS.n), { min: limits[0] * by, ...more });
  const side = make('select', { onchange: () => { a.wires = side.value; } }, ...SIDES.map((s) => new Option(s.replace('-', '−').toUpperCase(), s))); side.setAttribute('aria-label', `${labelOf(a)} side the wires leave from`); live(side, () => { side.value = a.wires; });
  const about = make('span', { className: 'note' }); live(about, () => { const d = onBrainAt(a); about.textContent = `${describe(a)}${d === null ? '' : `. On the brain, ${d.toFixed(1)} mm below the outside of the skull`}`; });
  return [
    field('Electrodes X', value('electrodes along X', 'nx', LIMITS.n, {})), field('Y', value('electrodes along Y', 'ny', LIMITS.n, {})),
    field('Spacing, µm', value('spacing, micrometres', 'spacing', LIMITS.spacing, { by: 1000, step: 50 })), field('Length, mm', value('electrode length, mm', 'length', LIMITS.length, { step: 0.1 })),
    field('Turn°', number(`${labelOf(a)} turn, degrees`, () => a.angle ?? 0, (v) => { a.angle = wrap(v); actions.repaint(); }, { step: 5, live: true })), field('Wire side', side),
    box('Omit corners', () => !!a.omitCorners, (on) => { a.omitCorners = on; }), about,
  ];
}
function wireFields(w) {
  const paint = (c) => { w.color = c; syncAll(); actions.repaint(); };
  const swatch = ([name, c]) => { const b = make('button', { className: 'swatch', title: name, onclick: () => paint(c) }); b.style.background = c; b.setAttribute('aria-label', `${labelOf(w)}: ${name.toLowerCase()}`); return live(b, () => b.setAttribute('aria-pressed', w.color.toLowerCase() === c)); };
  const any = make('input', { type: 'color', title: 'Any other colour', oninput: () => paint(any.value) }); any.setAttribute('aria-label', `${labelOf(w)}: any colour`); live(any, () => { any.value = w.color; });
  const about = make('span', { className: 'note' }); live(about, () => { const l = lengthOf(pathOf(w)); about.textContent = l ? `${l.toFixed(0)} mm long, ${w.points.length} points` : ''; });
  return [make('div', { className: 'swatches' }, ...COLORS.map(swatch), any),
    field('Thickness, mm', number(`${labelOf(w)} thickness, mm`, () => w.width, (v) => { w.width = within(v, WIDTHS); actions.repaint(); }, { step: 0.1, min: WIDTHS[0], max: WIDTHS[1] })), about];
}
function shapeBox(k) {
  const s = make('select', { onchange: () => { k.size = s.value === 'square' ? k.size * 2 : k.size / 2; k.shape = s.value; closeMenu(); actions.repaint(); render(); } }, new Option('Circle', 'circle'), new Option('Square', 'square'));   // same width
  s.setAttribute('aria-label', `${labelOf(k)} shape`); s.value = k.shape; return s;
}
/** Settings of a strap that stands on its own. */
const freeFields = (q) => [
  field('Angle°', number(`${labelOf(q)} angle, degrees`, () => Math.round(q.angle), (v) => { q.angle = Math.round(wrap(v) * 10) / 10; actions.update(true); }, { step: 5, live: true })),
  field('Holes', number(`${labelOf(q)} holes`, () => q.holes, (v) => { q.holes = Math.min(MAX_HOLES, Math.max(1, Math.round(v))); actions.update(); }, { min: 1 })),
  field('Between, mm', number(`${labelOf(q)} spacing, mm`, () => q.interHoleGap, (v) => { if (v > 0) q.interHoleGap = Math.min(40, v); else delete q.interHoleGap; actions.update(); }, { step: 0.5, min: 0.5, blank: true, hint: () => P().strapGap, off: () => q.holes < 2 })),
];

const strapSet = {
  angle: (f, v) => { f.angle = Math.round(wrap(v ?? 0) * 10) / 10; },
  holes: (f, v) => { f.holes = Math.min(8, Math.max(1, Math.round(v ?? 1))); },
};
const gap = (k) => (f, v) => { if (v === undefined || !(v > 0)) delete f[k]; else f[k] = Math.min(40, v); };
const STRAP_FIELDS = [
  ['angle', 'Angle°', 5, 'Direction of the strap'], ['holes', 'Holes', 1, 'Number of screws'], ['firstGap', 'First', 0.5, 'Edge of the component to centre of first hole, mm'],
  ['interHoleGap', 'Between', 0.5, 'Centre to centre, mm'], ['lastGap', 'Last', 0.5, 'Second-last to last hole, mm. Blank = same as Between'],
];
function strapField(c, f, k, step) {
  const hint = { firstGap: () => P().firstGap, interHoleGap: () => P().interHoleGap, lastGap: () => f.interHoleGap ?? P().lastGap ?? P().interHoleGap }[k];
  const off = () => (k === 'interHoleGap' && f.holes < 3 && f.lastGap != null) || (/interHoleGap|lastGap/.test(k) && f.holes < 2);
  return number(`${labelOf(c)} strap ${c.feet.indexOf(f) + 1} ${k}`, () => f[k], (v) => { (strapSet[k] ?? gap(k))(f, v); actions.update(); }, { step, blank: true, hint, off });
}
const removeStrap = (c, f) => { c.feet.splice(c.feet.indexOf(f), 1); view.hotLeg = null; closeMenu(); render(); actions.update(); };
function addStrap(c) {
  const a = c.feet.map((f) => (f.angle + 360) % 360).sort((x, y) => x - y);         // into the widest gap
  const g = a.map((x, i) => [((a[(i + 1) % a.length] - x) + 360) % 360 || 360, x]).sort((x, y) => y[0] - x[0])[0] ?? [0, 90];
  c.feet.push({ angle: Math.round(wrap(g[1] + g[0] / 2)), holes: 2 }); opened.add(c); closeMenu(); render(); actions.update();
}
function spaceEvenly(c) {
  const a0 = c.feet[0].angle, o = c.feet.map((f) => [(f.angle - a0 + 360) % 360, f]).sort((x, y) => x[0] - y[0]);
  o.forEach(([, f], k) => { f.angle = Math.round(wrap(a0 + k * 360 / o.length) * 10) / 10; });
  closeMenu(); syncAll(); actions.update();
}
function strapTable(c) {
  const head = make('tr', {}, make('th'), ...STRAP_FIELDS.map(([, t, , title]) => make('th', { textContent: t, title })), make('th'));
  return make('table', { className: 'straps' }, make('thead', {}, head), make('tbody', {}, ...c.feet.map((f, i) => {
    const tr = make('tr', {}, make('td', { textContent: i + 1 }), ...STRAP_FIELDS.map(([k, , step]) => make('td', {}, strapField(c, f, k, step))),
      make('td', {}, iconButton('x', `Remove strap ${i + 1} of ${labelOf(c)}`, () => removeStrap(c, f))));
    tr.onmouseenter = () => { view.hotLeg = legOf(c, i); actions.hover(); }; tr.onmouseleave = () => { view.hotLeg = null; actions.hover(); };
    return live(tr, () => tr.classList.toggle('active', view.hotLeg !== null && view.hotLeg === legOf(c, i)));
  })));
}

// ---------- the list ----------
function item(o) {
  const label = labelOf(o), body = make('div', { className: 'body' }), box = make('div', { className: 'item' });
  const head = make('button', { className: 'name', onclick: () => { opened.has(o) ? opened.delete(o) : opened.add(o); actions.select(o, false); render(); } }, icon('fold'), make('span', { textContent: capital(label) }));
  head.setAttribute('aria-expanded', opened.has(o));
  const row = make('div', { className: 'line' }, head, badges(() => tally(checks.warnings, label)), iconButton('x', `Remove ${label}`, () => actions.remove(o)));
  box.append(row);
  if (opened.has(o)) {
    if (isMark(o)) body.append(make('div', { className: 'fields' }, ...markFields(o)));
    else if (isStrap(o)) body.append(make('div', { className: 'fields' }, ...freeFields(o)));
    else if (isWire(o)) body.append(make('div', { className: 'fields' }, ...wireFields(o)));
    else {
      body.append(make('div', { className: 'fields' }, ...direction(o)), lockBox(o), ...postFields(o), heightField(o), ...pedestalFields(o), ...(o.type === 'post' ? [] : [height(o)]));
      if (o.feet.length) body.append(strapTable(o));
      body.append(make('div', { className: 'row' }, button('Add strap', () => addStrap(o), o.feet.length >= MAX_STRAPS), ...(o.feet.length > 1 ? [button('Space evenly', () => spaceEvenly(o))] : [])));
    }
    box.append(body);
  }
  row.onmouseenter = () => { view.hot = o; actions.hover(); }; row.onmouseleave = () => { view.hot = null; actions.hover(); };
  return live(box, () => box.classList.toggle('selected', view.selected === o));
}
const full = (key) => (key === 'craniotomies' || key === 'arrays' ? state.craniotomies.length + state.arrays.length >= MAX_MARKS : key === 'chamber' && itemsOf(key).length >= MAX_CHAMBERS || key === 'straps' && state.straps.length >= MAX_FREE || key === 'wires' && state.wires.length >= MAX_WIRES);
export function render() {
  $('sections').replaceChildren(...SECTIONS.map(({ key, title }) => {
    const list = itemsOf(key), open = !folded.has(key), one = NAMES[key] ?? { craniotomies: 'craniotomy', arrays: 'array', straps: 'strap', wires: 'wire' }[key];
    const name = make('button', { className: 'name', disabled: !list.length, onclick: () => { open ? folded.add(key) : folded.delete(key); render(); } }, icon('fold'), make('h2', { textContent: title }), make('span', { className: 'note', textContent: list.length || '' }));
    name.setAttribute('aria-expanded', open && !!list.length);
    const plus = iconButton('plus', `Add ${one}`, () => actions.add(key)); plus.disabled = full(key);
    const head = make('div', { className: 'head' }, name, ...(open ? [] : [badges(() => list.map((o) => tally(checks.warnings, labelOf(o))).reduce((a, b) => ({ bad: a.bad + b.bad, warn: a.warn + b.warn }), { bad: 0, warn: 0 }))]), plus);
    return make('section', {}, head, ...(open ? list.map(item) : []));
  }));
}
/** Opens the entry of a component or marking and brings it into view. */
export function reveal(o) {
  folded.delete(sectionOf(o)); opened.add(o); render();
  $('sections').querySelector('.item.selected')?.scrollIntoView({ block: 'nearest' });
}

// ---------- options menu ----------
export const closeMenu = () => { $('menu').hidden = true; };
function openMenu(e, title, ...nodes) {
  const m = $('menu'), b = $('view').getBoundingClientRect(); m.replaceChildren(make('h3', { textContent: title }), ...nodes); m.hidden = false;
  m.style.left = `${Math.max(8, Math.min(b.width - m.offsetWidth - 8, e.clientX - b.left + 4))}px`;
  m.style.top = `${Math.max(8, Math.min(b.height - m.offsetHeight - 8, e.clientY - b.top + 4))}px`;
}
const entry = (text, act, disabled = false) => make('button', { className: 'entry', textContent: text, disabled, onclick: () => { closeMenu(); act(); } });
export function screwMenu(e, label, there, set) { openMenu(e, capital(label), entry(there ? 'Remove screw' : 'Put the screw back', () => set(!there))); }
export function objectMenu(e, o, dot = null) {
  if (isWire(o)) {
    openMenu(e, capital(labelOf(o)), make('div', { className: 'fields' }, ...wireFields(o)), ...(dot === null ? [] : [entry('Remove this point', () => { o.points.splice(dot, 1); view.hotDot = null; syncAll(); actions.repaint(); }, o.points.length < 3)]), entry('Remove', () => actions.remove(o)));
    return;
  }
  const more = isMark(o) ? [make('div', { className: 'fields' }, ...markFields(o))] : isStrap(o) ? [make('div', { className: 'fields' }, ...freeFields(o))] : [
    make('div', { className: 'fields' }, ...direction(o)), lockBox(o), ...postFields(o), heightField(o), ...pedestalFields(o), entry('Set straight on the skull', () => { o.tilt = [0, 0]; syncAll(); actions.update(); }),
    entry('Add strap', () => addStrap(o), o.feet.length >= MAX_STRAPS), entry('Space straps evenly', () => spaceEvenly(o), o.feet.length < 2), entry('Look along it', () => actions.along(o)),
  ];
  openMenu(e, capital(labelOf(o)), ...more, entry('Duplicate', () => actions.duplicate(o), full(sectionOf(o))), entry('Remove', () => actions.remove(o)));
}
export function strapMenu(e, n) {
  const { c, f, i } = legs()[n];
  openMenu(e, `${capital(labelOf(c))} strap ${i + 1}`, make('div', { className: 'fields' }, ...STRAP_FIELDS.slice(0, 2).map(([k, t, step]) => field(t, strapField(c, f, k, step)))), entry('Remove strap', () => removeStrap(c, f)));
}
export function skullMenu(e) {
  openMenu(e, 'Skull', entry(view.skull ? 'Hide' : 'Show', () => actions.skull(!view.skull, view.clear)), ...(view.skull ? [entry(view.clear ? 'Make solid' : 'Make translucent', () => actions.skull(true, !view.clear))] : []),
    ...(view.hasBrain ? [entry(view.brain ? 'Hide brain' : 'Show brain', () => actions.brain(!view.brain))] : []));
}
