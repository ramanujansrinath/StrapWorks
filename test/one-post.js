// A headpost first, then whatever else: the layout most tests start from.
import { conform } from '../src/conform.js';

export const fitPost = (cast, { point, axis, turn = 0 }, feet, options = {}, others = []) => conform(cast, [{ type: 'post', point, axis, turn, feet }, ...others], options);
