import test from 'node:test';
import assert from 'node:assert/strict';
import { names, read, fit, summary } from './designs.js';

/** Same structure and text; numbers within 0.002 mm. */
function same(a, b, at) {
  if (typeof b === 'number') return assert.ok(Math.abs(a - b) < 0.002, `${at}: ${a}, was ${b}`);
  if (b === null || typeof b !== 'object') return assert.equal(a, b, at);
  assert.deepEqual(Object.keys(a), Object.keys(b), at);
  for (const k of Object.keys(b)) same(a[k], b[k], `${at}.${k}`);
}

for (const name of names) test(`reference design ${name} is unchanged`, () => {
  const j = read(name);
  same(summary(fit(j)), j.expected, name);
});
