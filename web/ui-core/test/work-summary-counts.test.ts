import { expect, it } from "vitest";
import { Cancel } from "../../data/src/operations";
import type { HistoryItem } from "../../data/src/protocol";
import { projectHistoryWindowItems } from "../src/conversation-items";
import type { ConversationDisplayPlan } from "../src/conversation-display-plan";
import type { WindowAcceptedSnapshot } from "../src/window";
import { readWorkSummaryEdges } from "../src/work-summary-counts";

const rows: HistoryItem[] = Array.from({ length: 44 }, (_, ordinal) => ({
  node_id: `n${ordinal}`, kind: ordinal === 0 || ordinal === 43 ? "user" : "reasoning_unavailable", selection: { ordinal }, items: [],
}));
const snapshot: WindowAcceptedSnapshot = { generation: 1, epoch: 1, disposed: false, rows: rows.slice(38), range: { first: 38, last: 43 }, pending: false, revision: 2, total: rows.length };
const projection = projectHistoryWindowItems({ revision: 2, keyScope: ["scope"], nodes: snapshot.rows }).projection;
const plan = { scope: "scope", workGroups: projection.workGroups, entries: [] } as unknown as ConversationDisplayPlan;

it("counts the full group over two qualified pages and stops at the bounding message", async () => {
  const calls: number[] = [];
  const result = await readWorkSummaryEdges(snapshot, plan, async args => {
    expect(args).toMatchObject({ before: 31, after: 0, excerpt_chars: 0, items: true, expect_node_id: `n${args.ordinal}` });
    const ordinal = args.ordinal!;
    calls.push(ordinal);
    return { ok: true, value: { thread_id: "lead", revision: 2, total: rows.length, items: rows.slice(Math.max(0, ordinal - 31), ordinal + 1) } };
  }, new Cancel(), () => true);
  expect(calls).toEqual([38, 7]);
  expect([...result!.values()]).toEqual([{ tools: 0, reasoning: 42, notifications: 0, interrupted: 0, notShown: 0 }]);
});

it("does not continue or publish a page after the accepted window moves", async () => {
  const cancel = new Cancel();
  let calls = 0;
  const result = await readWorkSummaryEdges(snapshot, plan, async () => {
    calls++;
    cancel.cancel();
    return { ok: true, value: { thread_id: "lead", revision: 2, total: rows.length, items: rows.slice(7, 39) } };
  }, cancel, () => true);
  expect(calls).toBe(1);
  expect(result).toBeUndefined();
});
