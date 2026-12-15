import { expect, it } from 'vitest';
import { historySpanDemand } from '../screens/historyViewportSpans';

it('requests one revision-bound demand for a long rowless span and its visible neighbor', () => {
  const projection = {
    keys: ['message', 'local', 'sibling', 'resident'],
    starts: [100, undefined, 354, 355],
    firstOrdinal: 100,
    lastOrdinal: 355,
  };
  const measured = ['message', 'local', 'sibling'];
  expect(historySpanDemand(42, projection, measured)).toEqual({
    revision: 42,
    spans: [
      { rowKey: 'message', firstOrdinal: 100, lastOrdinal: 353 },
      { rowKey: 'sibling', firstOrdinal: 354, lastOrdinal: 354 },
    ],
  });
  expect(historySpanDemand(undefined, projection, measured)).toBeUndefined();
  expect(historySpanDemand(42, projection, ['local'])).toBeUndefined();
});
