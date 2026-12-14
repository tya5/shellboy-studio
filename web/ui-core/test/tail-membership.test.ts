import { expect, it } from 'vitest';
import { coversSelectedTail, orderTailEntries, planReplyRows, replyCommitted } from '../src/viewport-planner';

const admitted = new Set(['reply']);
const plan = (cut: Parameters<typeof planReplyRows>[0], facts: Omit<Parameters<typeof planReplyRows>[1], 'hydrated'> & { hydrated?: (node: string) => boolean }) =>
  planReplyRows(cut, { hydrated: () => false, ...facts });

it.each([0, 1])('orders the exact attempt without making rows for %i reserved predecessors', gap => {
  const permit = { reply_id: 'reply', position: { ordinal: 1 + gap, revision: 4 } };
  const cut = { rows: [{ node_id: 'input' }], range: { first: 0, last: 0 }, total: 1, revision: 4, selectedTail: true };
  const slots = plan(cut, { live: permit, admitted }).rows;
  expect(orderTailEntries(['input'], slots.map(slot => ({ entry: slot.nodeId, ordinal: slot.ordinal })), () => 0)).toEqual(['input', 'reply']);
  const rows = [...cut.rows, ...(gap ? [{ node_id: 'notice' }] : []), { node_id: 'reply', items: [{ kind: 'text' }] }];
  expect(plan({ ...cut, rows, range: { first: 0, last: rows.length - 1 } }, { live: permit, admitted }))
    .toEqual({ rows: [], held: [], saved: "reply", bodies: [] });
  expect(plan({ ...cut, revision: 5 }, { live: permit, admitted })).toEqual({ rows: [], held: [], saved: undefined, bodies: [] });
});

it('admits a Writing slot only for published text and removes it only for its committed node', () => {
  const live = { reply_id: 'reply', position: { ordinal: 1, revision: 4 } };
  const cut = { rows: [{ node_id: 'input' }], range: { first: 0, last: 0 }, total: 1, revision: 4, selectedTail: true };
  expect(plan(cut, { live, admitted: new Set() }).rows).toEqual([]);
  const { held } = plan(cut, { live, admitted });
  const slot = { nodeId: 'reply', ordinal: 1, writing: true };
  expect(held).toEqual([slot]);
  // A newer revision, a receipt for the same reply, the next attempt or a range that no longer
  // reaches the tail neither removes nor replaces the slot.
  const tool = { ...cut, rows: [...cut.rows, { node_id: 'other' }], range: { first: 0, last: 1 }, total: 2, revision: 5 };
  const next = { reply_id: 'next', position: { ordinal: 2, revision: 5 } };
  expect(plan(tool, { live: next, saved: live, admitted, held }).rows).toEqual([slot]);
  const older = { ...cut, rows: [{ node_id: 'older' }], range: { first: 0, last: 0 }, total: 40 };
  expect(plan(older, { admitted, held })).toMatchObject({ rows: [slot], held: [slot] });
  const committed = { ...cut, rows: [...cut.rows, { node_id: 'reply', items: [{ kind: 'text' }] }], range: { first: 0, last: 1 }, total: 2 };
  expect(plan(committed, { admitted, held })).toMatchObject({ rows: [], held: [] });
});

it.each([
  { items: null, items_unavailable_reason: 'response_budget' },
  { items: null, items_unavailable_reason: 'legacy' },
  { items: [{ kind: 'unavailable' }] },
])('keeps the Writing slot when its node arrives without a body: %o', body => {
  const slot = { nodeId: 'reply', ordinal: 1, writing: true };
  const cut = { rows: [{ node_id: 'input' }, { node_id: 'reply', ...body }], range: { first: 0, last: 1 }, total: 2, revision: 4 };
  expect(replyCommitted(cut.rows, 'reply', () => false)).toBe(false);
  expect(plan(cut, { admitted, held: [slot] })).toMatchObject({ rows: [slot], held: [slot] });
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
  const cut = { rows: [{ node_id: 'r', items: [{ kind: 'text' }] }], range: { first: 0, last: 0 }, total: 1, revision: 5 };
  const none = new Set<string>();
  expect(plan(cut, { admitted: none, previousNode: 'r' }).saved).toBe('r');
  expect(plan(cut, { admitted: none, previousNode: 'stale' }).saved).toBeUndefined();
  expect(plan(cut, { admitted: none }).saved).toBeUndefined(); // reconnect without a qualified permit
  expect(plan(cut, { admitted: none, live: { reply_id: 'r', position: { revision: 4, ordinal: 0 } } }).saved).toBeUndefined();
  expect(plan(cut, { admitted: none, receiptNode: 'unhydrated' }).saved).toBe('unhydrated');
});

it('replaces a Writing slot by a saved prefix only after the same-ID body hydration is complete', () => {
  const slot = { nodeId: 'reply', ordinal: 1, writing: true };
  const prefix = { node_id: 'reply', items: [{ kind: 'text', text_complete: false }] };
  const cut = { rows: [{ node_id: 'input' }, prefix], range: { first: 0, last: 1 }, total: 2, revision: 4 };
  expect(plan(cut, { admitted, held: [slot] })).toMatchObject({ rows: [slot], held: [slot], bodies: ['reply'] });
  expect(replyCommitted(cut.rows, 'reply', () => false)).toBe(false);
  expect(plan(cut, { admitted, held: [slot], hydrated: node => node === 'reply' })).toMatchObject({ rows: [], held: [], bodies: [] });
  expect(replyCommitted(cut.rows, 'reply', node => node === 'reply')).toBe(true);
});
