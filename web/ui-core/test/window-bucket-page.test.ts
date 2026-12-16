import { expect, it } from "vitest";
import type { HistoryItem, HistoryWindowResult } from "../../data/src";
import { stageBucketPage, transitionOlderPage } from "../src/window-bucket-page";

const item = (node_id: string, ordinal: number, excerpt: string): HistoryItem => ({ node_id, kind: "user", excerpt, selection: { ordinal } });
const placement = (read_sequence: number): NonNullable<HistoryWindowResult["placement"]> => ({ instance_id: "owner", read_sequence, outstanding_inputs: [] });
const tail = item("latest", 100, "Keep the accepted tail");
const prior = { epoch: 3, rows: [tail], range: { first: 100, last: 100 }, total: 101, revision: 7, pending: false, placement: placement(12) };
const initial = { total: prior.total, buckets: new Map(), tailKnown: undefined };
const accepted = { ...initial, ...stageBucketPage(initial, [tail]), accepted: prior, epoch: prior.epoch, revision: prior.revision, anchor: 100 };
const page = (read_sequence: number, revision = 7): HistoryWindowResult => ({
  thread_id: "fixture", total: prior.total, revision, placement: placement(read_sequence),
  items: [item("older-message", 99, "Review the release notes")],
});
const visible = (viewport: { rows: readonly HistoryItem[] }) => viewport.rows.map(row => [row.node_id, row.excerpt]);

it("admits a named older message into the accepted viewport without removing the tail", () => {
  const next = transitionOlderPage(accepted, { current: true, page: page(13) });
  expect(next.kind).toBe("accept");
  expect(visible(next.viewport)).toEqual([["older-message", "Review the release notes"], ["latest", "Keep the accepted tail"]]);
  expect(visible(accepted.accepted)).toEqual([["latest", "Keep the accepted tail"]]);
});

it.each([
  { title: "obsolete placement", current: true, reply: page(11), intent: "obsolete" },
  { title: "retired request", current: false, reply: page(13), intent: "retired" },
  { title: "different path revision", current: true, reply: page(13, 8), intent: "verify" },
])("leaves the accepted viewport unchanged for $title", ({ current, reply, intent }) => {
  const next = transitionOlderPage(accepted, { current, page: reply });
  expect(next.kind).toBe(intent);
  expect(visible(next.viewport)).toEqual([["latest", "Keep the accepted tail"]]);
});
