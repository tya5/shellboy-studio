import { expect, it } from "vitest";
import type { HistoryItem, HistoryWindowResult } from "../../data/src";
import { projectResidentViewport, stageBucketPage, transitionOlderPage } from "../src/window-bucket-page";

const item = (node_id: string, ordinal: number, excerpt: string): HistoryItem => ({ node_id, kind: "user", excerpt, selection: { ordinal } });
const placement = (read_sequence: number): NonNullable<HistoryWindowResult["placement"]> => ({ instance_id: "owner", read_sequence, outstanding_inputs: [] });
const tail = item("latest", 100, "Keep the accepted tail");
const prior = { epoch: 3, rows: [tail], range: { first: 100, last: 100 }, total: 101, revision: 7, pending: false, placement: placement(12) };
const initial = { total: prior.total, bucketAt: () => undefined, tailKnown: undefined };
const held = stageBucketPage(initial, [tail]).buckets;
const accepted = { ...initial, bucketAt: (index: number) => held.get(index), accepted: prior, epoch: prior.epoch, revision: prior.revision };
const page = (read_sequence: number, revision = 7): HistoryWindowResult => ({
  thread_id: "fixture", total: prior.total, revision, placement: placement(read_sequence),
  items: [item("older-message", 99, "Review the release notes")],
});
const visible = (viewport: { rows: readonly HistoryItem[] }) => viewport.rows.map(row => [row.node_id, row.excerpt]);

it("admits a named older message into the accepted viewport without removing the tail", () => {
  const next = transitionOlderPage(accepted, { current: true, page: page(13) });
  if (next.kind !== "accept") throw new Error(`Expected admission, got ${next.kind}`);
  const retained = new Map([...held, ...next.staged.buckets]);
  const viewport = projectResidentViewport(prior.total, 100, retained.keys(), index => retained.get(index));
  expect(visible(viewport)).toEqual([["older-message", "Review the release notes"], ["latest", "Keep the accepted tail"]]);
  expect(viewport.range).toEqual({ first: 99, last: 100 });

  // The lease policy dropped the older bucket before the shell published the page.
  const remaining = new Map(held);
  const afterEviction = projectResidentViewport(prior.total, 100, remaining.keys(), index => remaining.get(index));
  expect(visible(afterEviction)).toEqual([["latest", "Keep the accepted tail"]]);
  expect(afterEviction.range).toEqual({ first: 100, last: 100 });
});

it.each([
  { title: "obsolete placement", current: true, reply: page(11), intent: "obsolete" },
  { title: "retired request", current: false, reply: page(13), intent: "retired" },
  { title: "different path revision", current: true, reply: page(13, 8), intent: "verify" },
])("returns no install or publication intent for $title", ({ current, reply, intent }) => {
  const next = transitionOlderPage(accepted, { current, page: reply });
  expect(next).toEqual({ kind: intent });
});
