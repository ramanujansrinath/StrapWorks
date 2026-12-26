import test from 'node:test';
import assert from 'node:assert/strict';
import { insideMark } from '../src/marks.js';

test('markings: size means radius for circles and side for squares', () => {
  const mark = (shape, size, angle = 0) => ({ shape, size, angle, point: [1, 2, 40], normal: [0, 0, 1] });
  const at = (x, y, z = 40) => [1 + x, 2 + y, z];
  assert.equal(insideMark(mark('circle', 5), at(3, 3.9)), true);
  assert.equal(insideMark(mark('circle', 5), at(4, 4)), false);
  assert.equal(insideMark(mark('square', 10), at(4.9, 4.9)), true);
  assert.equal(insideMark(mark('square', 10), at(5.1, 0)), false);
  assert.equal(insideMark(mark('square', 10, 45), at(6.9, 0)), true);
  assert.equal(insideMark(mark('square', 10, 45), at(4.9, 4.9)), false);
  assert.equal(insideMark(mark('circle', 5), at(0, 0, 0)), false);      // the far side of the head
});
