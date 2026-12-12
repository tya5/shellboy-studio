import { expect, it } from 'vitest';
import { coversSelectedTail, orderTailEntries, planReplyRows } from '../src/viewport-planner';

it.each([0, 1])('orders the exact attempt without making rows for %i reserved predecessors', gap => {
  const permit = { reply_id: 'reply', position: { ordinal: 1 + gap, revision: 4 } };
  const cut = { rows: [{ node_id: 'input' }], range: { first: 0, last: 0 }, total: 1, revision: 4, selectedTail: true };
  const slots = planReplyRows(cut, undefined, permit).rows;
  expect(orderTailEntries(['input'], slots.map(slot => ({ entry: slot.nodeId, ordinal: slot.ordinal })), () => 0)).toEqual(['input', 'reply']);
  const rows = [...cut.rows, ...(gap ? [{ node_id: 'notice' }] : []), { node_id: 'reply' }];
  expect(planReplyRows({ ...cut, rows, total: rows.length, range: { first: 0, last: rows.length - 1 } }, undefined, permit)).toEqual({ rows: [], saved: "reply" });
  expect(planReplyRows({ ...cut, revision: 5 }, undefined, permit)).toEqual({ rows: [], saved: undefined });
});


it.each([
  { pending: true, revision: undefined, total: 0, tail: false },
  { pending: false, revision: undefined, total: 0, tail: false },
  { pending: false, revision: 0, total: 0, tail: true },
  { pending: false, revision: 4, total: 2, range: { last: 0 }, tail: false },
  { pending: false, revision: 4, total: 2, range: { last: 1 }, tail: true },
])('qualifies coverage only from accepted selected History: $tail', ({ tail, ...cut }) => {
  expect(coversSelectedTail(cut)).toBe(tail);
});

it('promotes only exact selected identities, or an exact saved receipt before hydration', () => {
  const cut = { rows: [{ node_id: 'r' }], range: { first: 0, last: 0 }, total: 1, revision: 5, selectedTail: true };
  expect(planReplyRows(cut, undefined, undefined, 'r').saved).toBe('r');
  expect(planReplyRows(cut, undefined, undefined, 'stale').saved).toBeUndefined();
  expect(planReplyRows(cut, undefined, undefined).saved).toBeUndefined(); // reconnect without a qualified permit
  expect(planReplyRows(cut, undefined, { reply_id: 'r', position: { revision: 4, ordinal: 0 } }).saved).toBeUndefined();
  expect(planReplyRows(cut, undefined, undefined, undefined, 'unhydrated').saved).toBe('unhydrated');
});
