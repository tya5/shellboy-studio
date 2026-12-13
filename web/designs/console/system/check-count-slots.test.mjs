import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countSlotProblems } from './check-count-slots.mjs';

test('requires a shared slot for count text, formatted count, badge classes and forged slot markers', () => {
  for (const source of ['<span>{pendingCount}</span>', '<span>{busy ? null : props.pending_count}</span>', '<>{formatCount(summary)}</>', '<small class="count">7</small>', '<span data-stable-value="count">7</span>']) {
    assert.equal(countSlotProblems('screen.tsx', source).length, 1, source);
  }
  assert.deepEqual(countSlotProblems('screen.tsx', '<ListDivider label={label} count={formatCount(summary)} />'), []);
});
