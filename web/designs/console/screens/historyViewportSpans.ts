import type { HistorySpanDemand, HistoryViewportSpan } from "../../../ui-core/src/history-branch-marks";

interface PathProjection {
  readonly keys: readonly string[];
  /** Ordinal of each slot's first saved node. Local overlays have no start. */
  readonly starts: readonly (number | undefined)[];
  readonly lastOrdinal: number;
  readonly firstOrdinal: number;
}

/** Use slot boundaries, not the list of nodes inside a span. No off-cut read or retained index. */
export function visibleHistorySpans(projection: PathProjection, measuredKeys: readonly string[]): HistoryViewportSpan[] {
  const { keys, starts, firstOrdinal, lastOrdinal } = projection;
  const spans: HistoryViewportSpan[] = [];
  for (const rowKey of measuredKeys) {
    const slot = keys.indexOf(rowKey);
    const start = starts[slot];
    if (start === undefined || start < firstOrdinal || start > lastOrdinal) continue;
    // A second rendered part of the same node does not own a second span.
    let previous = slot - 1;
    while (previous >= 0 && starts[previous] === undefined) previous--;
    if (starts[previous] === start) continue;
    let end = lastOrdinal;
    for (let next = slot + 1; next < starts.length; next++) {
      const boundary = starts[next];
      if (boundary === undefined || boundary === start) continue;
      end = boundary - 1;
      break;
    }
    if (end >= start && end <= lastOrdinal) spans.push({ rowKey, firstOrdinal: start, lastOrdinal: end });
  }
  return spans;
}

export function historySpanDemand(revision: number | undefined, projection: PathProjection, measuredKeys: readonly string[]): HistorySpanDemand | undefined {
  if (revision === undefined) return undefined;
  const spans = visibleHistorySpans(projection, measuredKeys);
  return spans.length ? { revision, spans } : undefined;
}
