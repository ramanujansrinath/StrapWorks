// The real skulls the tests use, if they are there: scans are not published. After renaming one, change it only here.
import fs from 'node:fs';
import { parseBinarySTL, Skull } from '../src/skull.js';

// up: where the top of the head points in the file, and upIs: its name in the app. above: how far from the middle of the file, that way, the braincase starts, mm.
export const SKULLS = {
  1: { file: 'example skull 1.stl', scale: 1 / 25.4, up: [0, 0, 1], upIs: '+z', above: -Infinity },
  2: { file: 'example skull 2.stl', scale: 1, up: [0, 1, 0], upIs: '+y', above: 20 },         // a whole head, lying with its face to +z
};
export const pathOf = (k) => new URL(`../input/skull/${SKULLS[k].file}`, import.meta.url);
export const present = (k) => fs.existsSync(pathOf(k));
export const read = (path, scale) => { const b = fs.readFileSync(path); return new Skull(parseBinarySTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), scale)); };
export const load = (k) => read(pathOf(k), SKULLS[k].scale);
