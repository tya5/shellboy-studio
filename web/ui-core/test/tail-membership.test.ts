import { expect, it } from 'vitest';
import { orderTailEntries, planReplyRows } from '../src/viewport-planner';

it.each([0, 1])('orders the exact attempt without making rows for %i reserved predecessors', gap => {
  const permit = { reply_id: 'reply', position: { ordinal: 1 + gap, revision: 4 } };
  const cut = { rows: [{ node_id: 'input' }], range: { first: 0, last: 0 }, total: 1, revision: 4 };
  const slots = planReplyRows(cut, undefined, permit);
  expect(orderTailEntries(['input'], slots.map(slot => ({ entry: slot.nodeId, ordinal: slot.ordinal })), () => 0)).toEqual(['input', 'reply']);
  const rows = [...cut.rows, ...(gap ? [{ node_id: 'notice' }] : []), { node_id: 'reply' }];
  expect(planReplyRows({ ...cut, rows, total: rows.length, range: { first: 0, last: rows.length - 1 } }, undefined, permit)).toEqual([]);
  expect(planReplyRows({ ...cut, revision: 5 }, undefined, permit)).toEqual([]);
});
