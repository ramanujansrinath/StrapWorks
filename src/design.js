// Saved design (what the app keeps and writes to NAME.design.json) -> what conform() takes.
import { tilted } from './components.js';

export function fitInputs({ point, axis, postTurn = 0, feet, parts = [], params = {} }) {
  return {
    pose: { point, axis, postTurn }, feet, params,
    parts: parts.map((c) => ({ type: c.type, point: c.point, axis: tilted(c.normal, c.tilt), turn: c.turn, feet: c.feet ?? [] })),
  };
}
