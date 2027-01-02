// What is open and chosen, and talking to the server.
export const $ = (id) => document.getElementById(id);
export const S = { step: 'scans', info: null, set: null, at: [0, 0, 0], image: 'ct', brush: null, drawing: false, hand: false, cut: -1, liveLevel: false, names: {} };
// image: what the slices show; brush: { part, add, r } while painting; drawing: the next line drawn is a cut; hand: dragging moves the MRI; cut: the selected one; liveLevel: the slices show the threshold itself, not what the server made; names: where 'keep' and 'remove' are written

export const sub = (a, b) => a.map((v, i) => v - b[i]), add = (a, b) => a.map((v, i) => v + b[i]), mul = (a, k) => a.map((v) => v * k);
export const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), len = (a) => Math.hypot(...a), unit = (a) => mul(a, 1 / (len(a) || 1));
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Cut through two points, straight along a line of sight. The braincase stays. null if the points are too close together. */
export function cutFrom(p, q, sight, middle) {
  const n = cross(sub(q, p), sight); if (len(sub(q, p)) < 3 || len(n) < 1e-6) return null;
  const point = mul(add(p, q), .5), u = unit(n);
  return { point, normal: dot(u, sub(middle, point)) > 0 ? mul(u, -1) : u };
}

export function fail(text) { $('error').hidden = !text; $('error').firstElementChild.textContent = text ?? ''; }
let waiting = 0, timer = 0;
/** Ask the server to do something, showing what it is busy with. -> JSON, or a mesh. */
export async function ask(what, body = {}, mesh = false) {
  waiting++; fail(null);
  timer ||= setInterval(async () => {
    try { const { message } = await (await fetch('/api/progress')).json(); if (waiting && message) { $('busy').textContent = message; $('busy').hidden = false; } } catch { /* the request itself will say so */ }
  }, 350);
  try {
    const r = await fetch(`/api/${what}`, { method: 'POST', body: JSON.stringify(body) }).catch(() => { throw new Error('The scan-prep server does not answer. Is it still running?'); });
    if (!r.ok) throw new Error(capital((await r.json().catch(() => ({}))).error ?? `The server could not do that (${r.status})`));
    return mesh ? unpack(await r.arrayBuffer()) : await r.json();
  } finally { if (!--waiting) { clearInterval(timer); timer = 0; $('busy').hidden = true; } }
}
const capital = (t) => t[0].toUpperCase() + t.slice(1);
export function unpack(b) { const [v, t] = new Uint32Array(b, 0, 2); return { points: new Float32Array(b, 8, 3 * v), triangles: new Uint32Array(b, 8 + 12 * v, 3 * t) }; }
/** Run only the latest of several requests: the one under way is finished, those in between are skipped. */
export function latest(run) {
  let busy = false, next = null;
  return async function go(...a) {
    if (busy) { next = a; return; }
    busy = true;
    try { await run(...a); } catch (e) { fail(e.message); }
    busy = false; if (next) { const n = next; next = null; go(...n); }
  };
}
