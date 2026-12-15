/** A measured slot represents an inclusive span of the accepted selected path. */
export interface HistoryViewportSpan {
  readonly rowKey: string;
  readonly firstNodeId: string;
  readonly lastNodeId: string;
}

interface PathProjection {
  readonly keys: readonly string[];
  /** Ordinal of each slot's first saved node. Local overlays have no start. */
  readonly starts: readonly (number | undefined)[];
  readonly path: readonly { readonly node_id?: string; readonly selection?: { readonly ordinal?: number } }[];
  readonly firstOrdinal: number;
}

/** Use slot boundaries, not the list of nodes inside a span. No off-cut read or retained index. */
export function visibleHistorySpans(projection: PathProjection, measuredKeys: readonly string[]): HistoryViewportSpan[] {
  const { keys, starts, path, firstOrdinal } = projection;
  const nodeAt = (ordinal: number) => {
    const row = path[ordinal - firstOrdinal];
    return row?.selection?.ordinal === ordinal ? row.node_id : undefined;
  };
  const spans: HistoryViewportSpan[] = [];
  for (const rowKey of measuredKeys) {
    const slot = keys.indexOf(rowKey);
    const start = starts[slot];
    if (start === undefined) continue;
    // A second rendered part of the same node does not own a second span.
    let previous = slot - 1;
    while (previous >= 0 && starts[previous] === undefined) previous--;
    if (starts[previous] === start) continue;
    let end = firstOrdinal + path.length - 1;
    for (let next = slot + 1; next < starts.length; next++) {
      const boundary = starts[next];
      if (boundary === undefined || boundary === start) continue;
      end = boundary - 1;
      break;
    }
    const firstNodeId = nodeAt(start);
    const lastNodeId = end >= start ? nodeAt(end) : undefined;
    if (firstNodeId && lastNodeId) spans.push({ rowKey, firstNodeId, lastNodeId });
  }
  return spans;
}
