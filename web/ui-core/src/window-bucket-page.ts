import type { HistoryItem, HistoryWindowResult } from "../../data/src";

/** Positions in one window of the path. */
export const WINDOW_NODES = 100;

export const ordinalOf = (item: HistoryItem): number | undefined => item.selection?.ordinal;

// A response-budget omission is a transport downgrade, not a deletion of a known body.
const mergeHistoryItem = (previous: HistoryItem | undefined, incoming: HistoryItem): HistoryItem => {
  if (previous?.node_id !== undefined && previous.node_id === incoming.node_id
    && previous.selection?.ordinal === incoming.selection?.ordinal
    && incoming.items == null && incoming.items_unavailable_reason === "response_budget"
    && previous.items != null && previous.items.length > 0) {
    const { items_unavailable_reason: _downgrade, ...metadata } = incoming;
    return { ...metadata, items: previous.items };
  }
  return incoming;
};

export class Bucket {
  items: (HistoryItem | undefined)[] = new Array(WINDOW_NODES).fill(undefined);
  filled = 0;
}

export function admitBucketReply(state: { current: boolean; revision: number | undefined }, revision: number | undefined) {
  if (!state.current) return "retired";
  if (revision !== undefined && state.revision !== undefined && revision !== state.revision) return "verify";
  return "admit";
}

type Placement = HistoryWindowResult["placement"];
export function admitsBucketPlacement(epoch: number, prior: { epoch: number; placement?: Placement }, placement: Placement) {
  return !(placement && prior.epoch === epoch && prior.placement?.instance_id === placement.instance_id
    && prior.placement.read_sequence > placement.read_sequence);
}

function bucketPosition(total: number, item: HistoryItem) {
  const ordinal = ordinalOf(item);
  return ordinal === undefined || ordinal >= total ? undefined : { index: Math.floor(ordinal / WINDOW_NODES), slot: ordinal % WINDOW_NODES };
}

export function touchedBuckets(total: number, items: readonly HistoryItem[]) {
  const indices = new Set<number>();
  for (const item of items) {
    const position = bucketPosition(total, item);
    if (position) indices.add(position.index);
  }
  return indices;
}

type BucketPageState = {
  total: number;
  buckets: ReadonlyMap<number, Bucket>;
  tailKnown: { ordinal: number; nodeId: string } | undefined;
};

/** Return only changed buckets; the owner still acquires cache leases and publishes the cut. */
export function stageBucketPage(state: BucketPageState, items: readonly HistoryItem[]) {
  const buckets = new Map<number, Bucket>();
  for (const item of items) {
    const position = bucketPosition(state.total, item);
    if (!position) continue;
    const { index, slot } = position;
    let bucket = buckets.get(index);
    if (!bucket) {
      bucket = new Bucket();
      const prior = state.buckets.get(index);
      if (prior) { bucket.items = [...prior.items]; bucket.filled = prior.filled; }
      buckets.set(index, bucket);
    }
    const previous = bucket.items[slot];
    bucket.items[slot] = mergeHistoryItem(previous, item);
    if (previous === undefined) bucket.filled++;
  }
  let tailKnown = state.tailKnown;
  for (const bucket of buckets.values()) {
    for (const item of bucket.items) {
      if (!item?.node_id) continue;
      const ordinal = ordinalOf(item)!;
      if (!tailKnown || ordinal >= tailKnown.ordinal) tailKnown = { ordinal, nodeId: item.node_id };
    }
  }
  return { buckets, tailKnown };
}
