// The three slice views. Patient axes: x to the left, y to the back, z to the top.
import { S, $, add, dot, sub, mul, cross, unit } from './state.js';

const KIND = [
  { axis: 0, u: 1, v: 2, down: -1, sides: ['front', 'back', 'top', 'bottom'], turn: -1, name: 'from the side' },
  { axis: 1, u: 0, v: 2, down: -1, sides: ['right', 'left', 'top', 'bottom'], turn: 1, name: 'from the front' },
  { axis: 2, u: 0, v: 1, down: 1, sides: ['right', 'left', 'front', 'back'], turn: 1, name: 'from above' },
];
export const on = { move() {}, stroke() {}, cut() {}, cutMoved() {}, nudge() {} };       // filled in by app.js
export const views = [];

class View {
  constructor(kind) {
    Object.assign(this, kind, { zoom: 1, pan: [0, 0], data: {}, seq: 0, offset: [0, 0], turned: 0 });
    const el = this.el = document.querySelector(`.view[data-view="${kind.axis}"]`), c = this.canvas = document.createElement('canvas'); c.tabIndex = 0; c.setAttribute('aria-label', `Slice ${kind.name}`);
    this.bar = document.createElement('input'); Object.assign(this.bar, { type: 'range', min: 0, step: 1 }); this.bar.setAttribute('aria-label', `Slice ${kind.name}`);
    const b = document.createElement('div'); b.className = 'bar'; b.innerHTML = '<button class="turn" data-by="-1" title="Turn the MRI 1° left" hidden>↺</button><button class="turn" data-by="1" title="Turn the MRI 1° right" hidden>↻</button><button class="big" title="Larger or smaller">⤢</button>'; b.querySelector('.big').setAttribute('aria-label', `Enlarge the view ${kind.name}`);
    el.append(c, ...kind.sides.map((t, i) => { const s = document.createElement('span'); s.className = `side ${'lrtb'[i]}`; s.textContent = t; return s; }), this.bar, b);
    for (const t of b.querySelectorAll('.turn')) t.onclick = () => { const d = [0, 0, 0]; d[this.axis] = Number(t.dataset.by) * this.turn; on.nudge([0, 0, 0], d); };
    this.pixels = document.createElement('canvas'); this.bar.oninput = () => { const p = [...S.at]; p[this.axis] = this.mmOf(Number(this.bar.value)); on.move(p); };
    c.onpointerdown = (e) => this.down(e); c.onpointermove = (e) => this.hover(e); c.onpointerleave = () => { this.mouse = null; this.draw(); };
    c.ondblclick = () => { this.zoom = 1; this.pan = [0, 0]; this.draw(); };
    c.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); this.step(d); } };
    let left = 0;
    c.addEventListener('wheel', (e) => {
      e.preventDefault(); if (!S.info?.grid) return;
      if (e.ctrlKey) {                                 // pinching
        const k = Math.min(12, Math.max(1, this.zoom * Math.exp(-e.deltaY * .01))) / this.zoom, r = c.getBoundingClientRect(), q = [e.clientX - r.x - r.width / 2, e.clientY - r.y - r.height / 2];
        this.pan = this.pan.map((p, i) => q[i] - (q[i] - p) * k); this.zoom *= k; if (this.zoom === 1) this.pan = [0, 0]; this.draw(); return;
      }
      left += e.deltaY / 12; const n = Math.trunc(left); if (n) { left -= n; this.step(-n); }
    }, { passive: false });
    new ResizeObserver(() => this.draw()).observe(el);
  }
  get g() { return S.info.grid; }
  mmOf(i) { return this.g.origin[this.axis] + this.g.step[this.axis] * i; }
  get index() { return Math.min(this.g.size[this.axis] - 1, Math.max(0, Math.round((S.at[this.axis] - this.g.origin[this.axis]) / this.g.step[this.axis]))); }
  step(n) { const p = [...S.at]; p[this.axis] = this.mmOf(Math.min(this.g.size[this.axis] - 1, Math.max(0, this.index + n))); on.move(p); }

  /** mm -> place on the canvas and back. Fits the bone, with some room. */
  frame() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, [lo, hi] = S.info.box, { u, v } = this, k = this.zoom * Math.min(w / (hi[u] - lo[u] + 24), (h - 40) / (hi[v] - lo[v] + 24));
    return { k, x: w / 2 + this.pan[0] - k * (lo[u] + hi[u]) / 2, y: (h - 16) / 2 + this.pan[1] - k * this.down_ * (lo[v] + hi[v]) / 2 };
  }
  get down_() { return KIND[this.axis].down; }
  to(p) { const f = this.frame(); return [f.x + f.k * p[this.u], f.y + f.k * this.down_ * p[this.v]]; }
  from(x, y) { const f = this.frame(), p = [0, 0, 0]; p[this.u] = (x - f.x) / f.k; p[this.v] = (y - f.y) / f.k / this.down_; p[this.axis] = this.mmOf(this.index); return p; }
  at(e) { const r = this.canvas.getBoundingClientRect(); return this.from(e.clientX - r.x, e.clientY - r.y); }

  async load(fresh = false) {
    if (!S.info?.grid || !this.el.offsetWidth) return;
    this.bar.max = this.g.size[this.axis] - 1; this.bar.value = this.index;
    if (fresh) this.stale = true;
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    do {
      this.again = false; const i = this.index, all = this.stale; this.stale = false;
      const want = ['ct', 'masks', ...(S.image === 'mr' ? ['mr'] : [])].filter((w) => all || this.data[w]?.i !== i);
      await Promise.all(want.map(async (w) => { const r = await fetch(`/api/slice?axis=${this.axis}&i=${i}&what=${w}`).catch(() => null); if (r?.ok) this.data[w] = { i, a: new Int16Array(await r.arrayBuffer()) }; }));
      if (want.length) this.paint();
    } while (this.again);
    this.loading = false; this.draw();
  }
  /** The scan and the outlines, one pixel per voxel. */
  paint() {
    const { ct, masks, mr } = this.data, W = this.g.size[this.u], H = this.g.size[this.v]; if (ct?.a.length !== W * H) return;
    const c = this.pixels; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext('2d'), img = x.createImageData(W, H), d = img.data, isMr = S.image === 'mr' && mr?.a.length === W * H, src = isMr ? mr.a : ct.a, flip = this.down_ < 0, level = S.set.level, live = S.liveLevel || isMr, m = masks?.a.length === W * H ? masks.a : null;
    const shade = isMr ? (v) => v * .255 : (v) => (v + 400) * .116;
    for (let j = 0; j < H; j++) {
      const row = (flip ? H - 1 - j : j) * W;
      for (let i = 0; i < W; i++) {
        const o = j * W + i, k = 4 * (row + i), inner = i > 0 && i < W - 1 && j > 0 && j < H - 1; let r, g, b; r = g = b = shade(src[o]);
        const bone = live ? ct.a[o] > level : m && m[o] & 1, brain = m && m[o] & 2;
        if (live && !isMr && bone) { r = r * .55 + 20; g = g * .55 + 85; b = b * .55 + 105; }
        if (inner) {
          if (bone && !(live && !isMr) && !(live ? ct.a[o - 1] > level && ct.a[o + 1] > level && ct.a[o - W] > level && ct.a[o + W] > level : m[o - 1] & m[o + 1] & m[o - W] & m[o + W] & 1)) { r = 40; g = 185; b = 225; }
          if (brain) { if (!(m[o - 1] & m[o + 1] & m[o - W] & m[o + W] & 2)) { r = 255; g = 95; b = 80; } else if (!isMr) { r += 28; } }
        }
        d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0); this.draw();
  }
  draw() {
    const c = this.canvas, r = devicePixelRatio, w = c.clientWidth, h = c.clientHeight; if (!w || !S.info?.grid) return;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const x = c.getContext('2d'); x.setTransform(r, 0, 0, r, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
    const f = this.frame(), g = this.g, { u, v } = this, su = g.step[u], sv = g.step[v], W = g.size[u], H = g.size[v], top = this.down_ > 0 ? g.origin[v] - sv / 2 : -(g.origin[v] + (H - .5) * sv);
    x.imageSmoothingEnabled = f.k * su < 4; x.drawImage(this.pixels, f.x + f.k * (g.origin[u] - su / 2) + this.offset[0], f.y + f.k * top + this.offset[1], f.k * su * W, f.k * sv * H);
    if (S.step === 'cut') S.set.planes.forEach((p, i) => this.drawCut(x, p, i, w, h));
    if (!S.brush && !S.drawing && !S.hand) { const [a, b] = this.to(S.at); x.strokeStyle = '#ffd24a88'; x.lineWidth = 1; x.beginPath(); x.moveTo(a, 0); x.lineTo(a, h); x.moveTo(0, b); x.lineTo(w, b); x.stroke(); }
    if (this.line) { const [a, b] = this.line.map((p) => this.to(p)); x.strokeStyle = '#ffb02e'; x.lineWidth = 2; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.stroke(); }
    if (this.dots) { x.fillStyle = S.brush?.add ? '#46c36f77' : '#e0463a77'; x.beginPath(); for (const p of this.dots) { const [a, b] = this.to(p); x.moveTo(a + S.brush.r * f.k, b); x.arc(a, b, S.brush.r * f.k, 0, 7); } x.fill(); }
    if (S.brush && this.mouse) { const [a, b] = this.to(this.mouse); x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.beginPath(); x.arc(a, b, S.brush.r * f.k, 0, 7); x.stroke(); }
    c.style.cursor = S.hand ? 'move' : S.brush ? 'none' : 'crosshair';
  }
  /** Where a cut crosses this slice: a point and a direction in it, or null. */
  crossing(p) {
    const e = [0, 0, 0]; e[this.axis] = 1; const along = cross(p.normal, e); if (Math.hypot(...along) < .02) return null;
    const n = [...p.normal]; n[this.axis] = 0; const here = [...p.point]; here[this.axis] = this.mmOf(this.index);
    return { point: sub(here, mul(n, dot(p.normal, sub(here, p.point)) / dot(n, n))), along: unit(along), out: unit(n) };
  }
  drawCut(x, p, i, w, h) {
    const q = this.crossing(p); if (!q) return;
    const far = 400, a = this.to(sub(q.point, mul(q.along, far))), b = this.to(add(q.point, mul(q.along, far))), o = mul(q.out, far), c = this.to(add(add(q.point, mul(q.along, far)), o)), d = this.to(add(sub(q.point, mul(q.along, far)), o));
    x.fillStyle = '#ff8a3030'; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.lineTo(...c); x.lineTo(...d); x.fill();
    x.strokeStyle = '#ff9a3c'; x.lineWidth = i === S.cut ? 2.5 : 1.2; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.stroke();
  }
  hover(e) { if (!S.info?.grid || !S.brush) return; this.mouse = this.at(e); if (!this.dots) this.draw(); }
  down(e) {
    if (!S.info?.grid || e.button) return;
    const c = this.canvas; c.setPointerCapture(e.pointerId); c.focus(); const start = this.at(e), f = this.frame(); let move, done = () => {};
    if (S.brush) {
      this.dots = [start]; this.draw();
      move = (p) => { const last = this.dots.at(-1), d = sub(p, last), n = Math.floor(Math.hypot(...d) / (S.brush.r / 3)); for (let i = 1; i <= n; i++) this.dots.push(add(last, mul(d, i / n))); this.mouse = p; this.draw(); };
      done = () => { const points = this.dots; this.dots = null; on.stroke(points); this.draw(); };
    } else if (S.drawing) {
      move = (p) => { this.line = [start, p]; this.draw(); };
      done = () => { const l = this.line, e = [0, 0, 0]; e[this.axis] = 1; this.line = null; if (l) on.cut(l[0], l[1], e); this.draw(); };
    } else if (S.hand) {
      let d = [0, 0, 0];
      move = (p) => { d = sub(p, start); this.offset = [d[this.u] * f.k, d[this.v] * f.k * this.down_]; this.draw(); };
      done = async () => { if (Math.hypot(...d)) await on.nudge(d, [0, 0, 0]); this.offset = [0, 0]; this.draw(); };
    } else {
      const i = S.step === 'cut' ? S.set.planes.findIndex((p) => { const q = this.crossing(p); return q && Math.abs(dot(q.out, sub(start, q.point))) * f.k < 7; }) : -1;
      if (i >= 0) { const p = S.set.planes[i], from = p.point, { out } = this.crossing(p); move = (q) => { const t = dot(out, sub(q, start)) * dot(out, p.normal); on.cutMoved(i, { ...p, point: add(from, mul(p.normal, t)) }, false); }; done = () => on.cutMoved(i, S.set.planes[i], true); on.cutMoved(i, p, false); }
      else { move = (p) => on.move(p); move(start); }
    }
    c.onpointermove = (ev) => move(this.at(ev));
    c.onpointerup = c.onpointercancel = () => { c.onpointermove = (ev) => this.hover(ev); c.onpointerup = c.onpointercancel = null; done(); };
  }
}
for (const k of [KIND[2], KIND[1], KIND[0]]) { const { down, ...rest } = k; views.push(new View(rest)); }
export const draw = () => views.forEach((v) => v.draw()), load = (fresh) => views.forEach((v) => v.load(fresh)), paint = () => views.forEach((v) => v.data.ct && v.paint());
