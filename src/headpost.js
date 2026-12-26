// TEMPORARY (until the exporters and the app take any mix of components): shows a fitted design with exactly one post
// in the older shape, with the headpost in `pose` and everything else in `components`.
import { angleZero, conform } from './conform.js';
import { mad } from './vec.js';

export function asHeadpost(d) {
  const at = d.components.findIndex((c) => c.type === 'post'), post = d.components[at];
  if (d.components.filter((c) => c.type === 'post').length !== 1) throw new Error('this version needs exactly one post');
  const index = (k) => (k === at ? null : k > at ? k - 1 : k), feet = d.feet.map((f) => ({ ...f, part: index(f.part) }));
  const out = {
    version: 1, units: d.units, params: d.params,
    pose: { centre: post.base, axis: post.axis, xref: angleZero(post.axis), hubTop: mad(post.base, post.axis, post.height), postTurn: post.turn },
    patch: d.patch, components: d.components.filter((_, k) => k !== at), feet: [...feet.filter((f) => f.part === null), ...feet.filter((f) => f.part !== null)],
    pieces: d.pieces, notes: d.notes, hubFit: post.fit, baseRadius: d.baseRadius, warnings: d.warnings,
  };
  const order = [...feet.keys()].sort((a, b) => (feet[a].part !== null) - (feet[b].part !== null) || a - b);
  Object.defineProperty(out, 'surface', { value: d.surface });       // for the preview; not saved
  Object.defineProperty(out, 'sampled', { value: order.map((i) => d.sampled[i]) });
  return out;
}

export const conformHeadpost = (cast, { point, axis, postTurn = 0 }, feet, options = {}, parts = []) =>
  asHeadpost(conform(cast, [{ type: 'post', point, axis, turn: postTurn, feet }, ...parts], options));
