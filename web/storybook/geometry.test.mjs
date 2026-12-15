import assert from 'node:assert/strict';
import test from 'node:test';
import { compareBoxes } from './geometry.mjs';

const box = { x: 0, y: 0, width: 306, height: 32, visible: true, selector: '.before' };
const compare = (after, dpr = 1) => compareBoxes({ 'root/0': box }, { 'root/0': { ...box, ...after } }, dpr);

test('class renames remain diagnostic, paired by tree position', () => {
  const [change] = compare({ selector: '.after' });
  assert.equal(change.path, 'root/0');
  assert.equal(change.gates, false);
});

test('rendered row width and a one-device-pixel shift both gate', () => {
  assert.equal(compare({ width: 103 })[0].gates, true);
  assert.equal(compare({ x: 0.25 }, 2)[0].gates, false);
  assert.equal(compare({ x: 0.5 }, 2)[0].gates, true);
});

test('hidden-only boxes are diagnostic, but visible boxes cannot disappear silently', () => {
  const hidden = { ...box, visible: false };
  assert.equal(compareBoxes({ 'root/0': hidden }, { 'root/0': { ...hidden, width: 12 } }, 1)[0].gates, false);
  assert.equal(compareBoxes({ 'root/0': hidden }, {}, 1)[0].gates, false);
  assert.equal(compareBoxes({ 'root/0': box }, {}, 1)[0].gates, true);
});
