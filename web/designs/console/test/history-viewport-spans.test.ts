import { expect, it } from 'vitest';
import { visibleHistorySpans } from '../screens/historyViewportSpans';

it('represents a long rowless span and its neighbor without including a resident off-cut row', () => {
  const firstOrdinal = 100;
  const path = Array.from({ length: 256 }, (_, offset) => ({
    node_id: `n${firstOrdinal + offset}`,
    selection: { ordinal: firstOrdinal + offset },
  }));
  const projection = {
    keys: ['message', 'local', 'sibling', 'resident'],
    starts: [100, undefined, 354, 355],
    path,
    firstOrdinal,
  };
  expect(visibleHistorySpans(projection, ['message', 'local', 'sibling'])).toEqual([
    { rowKey: 'message', firstNodeId: 'n100', lastNodeId: 'n353' },
    { rowKey: 'sibling', firstNodeId: 'n354', lastNodeId: 'n354' },
  ]);
});
