import { expect, it } from "vitest";
import { Cancel } from "../../data/src/operations";
import type { HistoryItem, HistoryWindowArgs } from "../../data/src/protocol";
import { RetainedBudget } from "../../data/src/retained-budget";
import { projectHistoryWindowItems } from "../src/conversation-items";
import type { ConversationDisplayPlan } from "../src/conversation-display-plan";
import type { WindowAcceptedSnapshot } from "../src/window";
import { readWorkSummaryEdges, type WorkSummaryCounts } from "../src/work-summary-counts";

function fixture(kinds: HistoryItem["kind"][], first: number, last: number) {
  const rows = kinds.map((kind, ordinal): HistoryItem => ({ node_id: `n${ordinal}`, kind, selection: { ordinal }, items: [] }));
  const snapshot: WindowAcceptedSnapshot = { generation: 1, epoch: 1, disposed: false, rows: rows.slice(first, last + 1), range: { first, last }, pending: false, revision: 2, total: rows.length };
  const projection = projectHistoryWindowItems({ revision: 2, keyScope: ["scope"], nodes: snapshot.rows }).projection;
  const plan = { scope: "scope", workGroups: projection.workGroups, entries: projection.items.map(item => ({ item })) } as unknown as ConversationDisplayPlan;
  const answer = (args: Omit<HistoryWindowArgs, "thread_id">) => {
    const anchor = args.ordinal!;
    expect(args).toMatchObject({ excerpt_chars: 0, items: true, expect_node_id: rows[anchor]!.node_id });
    // The owner can return a shorter page, independent of the size requested by Studio.
    const items = rows.slice(Math.max(0, anchor - Math.min(3, args.before ?? 0)), anchor + 1 + Math.min(3, args.after ?? 0));
    return { ok: true as const, value: { thread_id: "lead", revision: 2, total: rows.length, items } };
  };
  const results = new Map<string, WorkSummaryCounts | undefined>();
  const publish = (key: string, counts: WorkSummaryCounts | undefined) => { results.set(key, counts); };
  return { snapshot, plan, answer, publish, results };
}
const reason = "reasoning_unavailable";

it("counts the full group over multiple pages without walking past the bounding message", async () => {
  const f = fixture([reason, reason, "user", reason, reason, reason, reason, reason, reason, reason, "user"], 8, 10);
  const anchors: number[] = [];
  const budget = new RetainedBudget();
  await readWorkSummaryEdges(f.snapshot, f.plan, async args => {
    anchors.push(args.ordinal!);
    return f.answer(args);
  }, budget, new Cancel(), () => true, f.publish);
  expect(anchors.length).toBeGreaterThan(1);
  expect(anchors.every(ordinal => ordinal > 2)).toBe(true);
  expect(f.results.size).toBe(1);
  expect([...f.results.values()][0]?.reasoning).toBe(7);
  expect(budget.usage.peek().used).toBe(0);
});

it("retires staged history on cancellation without publishing a count", async () => {
  const f = fixture(["user", reason, reason, reason, reason, reason, reason, reason, reason, "user"], 8, 9);
  const cancel = new Cancel();
  const budget = new RetainedBudget();
  let observedStaging = false;
  let initialCharge = 0;
  await readWorkSummaryEdges(f.snapshot, f.plan, async args => {
    if (args.ordinal !== f.snapshot.range!.first) {
      observedStaging = budget.usage.peek().used > initialCharge;
      cancel.cancel();
      expect(budget.usage.peek().used).toBe(0);
    } else initialCharge = budget.usage.peek().used;
    return f.answer(args);
  }, budget, cancel, () => true, f.publish);
  expect(observedStaging).toBe(true);
  expect(f.results.size).toBe(0);
});

it("settles the newer group even when the older group cannot be read", async () => {
  const f = fixture(["user", reason, reason, "user", reason, reason, reason, "user"], 2, 4);
  await readWorkSummaryEdges(f.snapshot, f.plan, async args => {
    if (args.before) return { ok: false, error: { kind: "invalid_response", message: "Unavailable" } };
    return f.answer(args);
  }, new RetainedBudget(), new Cancel(), () => true, f.publish);
  const [older, newer] = f.plan.workGroups;
  expect(f.results.has(older!.key)).toBe(true);
  expect(f.results.get(older!.key)).toBeUndefined();
  expect(f.results.get(newer!.key)?.reasoning).toBe(3);
});
