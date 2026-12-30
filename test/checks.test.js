import test from 'node:test';
import assert from 'node:assert/strict';
import { about, severe, tally } from '../src/checks.js';

test('warnings are counted for the component and strap they are about', () => {
  const ws = ['headpost 1 strap 2 hole 1: only 1.2 mm of bone under the screw', 'headpost 10: gap of up to 1.2 mm to the bone',
    'headpost 1 strap 1 hole 2 and chamber 1 strap 1 hole 1: countersinks overlap by 0.20 mm', 'chamber 1: headpost 1 is in the way of anything mounted on it (2.0 mm)', 'chamber 1: cannot be built here'];
  assert.deepEqual(tally(ws), { bad: 3, warn: 2 });
  assert.deepEqual(tally(ws, 'headpost 1'), { bad: 1, warn: 1 });
  assert.deepEqual(tally(ws, 'headpost 1 strap 2'), { bad: 0, warn: 1 });
  assert.deepEqual(tally(ws, 'chamber 1'), { bad: 3, warn: 0 });
  assert.deepEqual(tally(ws, 'headpost 2'), { bad: 0, warn: 0 });
  assert.ok(!about('strap 1', 'headpost 1 strap 1: no room for 1 of its 2 screws') && severe('Cannot fit here: x'));
});
