import { expect, it } from "vitest";
import type { HistoryItem } from "../../data/src";
import { admitBucketReply, stageBucketPage, WINDOW_NODES } from "../src/window-bucket-page";

const item = (node_id: string, ordinal: number): HistoryItem => ({ node_id, kind: "user", excerpt: node_id, selection: { ordinal } });

it("stages an unloaded older viewport page without overwriting the accepted tail", () => {
  const tail = item("tail", WINDOW_NODES * 2);
  const older = item("older-target", WINDOW_NODES - 2);
  const initial = { total: WINDOW_NODES * 2 + 1, buckets: new Map(), tailKnown: undefined };
  const accepted = stageBucketPage(initial, [tail]);
  const state = { ...initial, ...accepted };
  expect(admitBucketReply({ current: true, revision: 4 }, 4)).toBe("admit");
  const next = stageBucketPage(state, [older]);
  expect([...next.buckets.values()].flatMap(bucket => bucket.items.filter(Boolean))).toEqual([older]);
  expect(state.buckets.get(2)?.items[0]).toBe(tail);
  expect(next.tailKnown).toEqual({ ordinal: tail.selection!.ordinal, nodeId: tail.node_id });
});

it("retires obsolete replies and verifies mismatched revisions instead of admitting a page", () => {
  expect(admitBucketReply({ current: false, revision: 5 }, 5)).toBe("retired");
  expect(admitBucketReply({ current: true, revision: 5 }, 4)).toBe("verify");
  expect(admitBucketReply({ current: true, revision: 5 }, 6)).toBe("verify");
  expect(admitBucketReply({ current: true, revision: 5 }, 5)).toBe("admit");
});
