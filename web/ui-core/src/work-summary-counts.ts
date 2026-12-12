import { retainedStringBytes, type RetainedBudget } from "../../data/src/retained-budget";
import { Cancel } from "../../data/src/operations";
import type { HistoryWindowArgs, HistoryWindowResult, HistoryItem } from "../../data/src/protocol";
import type { Outcome } from "../../data/src/errors";
import { projectHistoryWindowItems, projectSelectedItems, type WorkGroup, type ProjectedSavedItem } from "./conversation-items";
import type { ConversationDisplayPlan } from "./conversation-display-plan";
import type { WindowAcceptedSnapshot } from "./window";

export function workSummaryCounts(group: Pick<WorkGroup, "memberKeys" | "categoryCounts">, items: readonly Pick<ProjectedSavedItem, "key" | "source">[]) {
  const members = new Set(group.memberKeys);
  const interrupted = items.filter(item => members.has(item.key) && item.source.kind === "interruption").length;
  const { Tools = 0, Reasoning = 0, Notifications = 0, Problems = 0 } = group.categoryCounts ?? {};
  return { tools: Tools, reasoning: Reasoning, notifications: Notifications, interrupted, notShown: Math.max(0, Problems - interrupted) };
}
export type WorkSummaryCounts = ReturnType<typeof workSummaryCounts>;

type Read = (args: Omit<HistoryWindowArgs, "thread_id">, cancel: Cancel) => Promise<Outcome<HistoryWindowResult>>;

export function workSummaryEdges(snapshot: WindowAcceptedSnapshot, plan: ConversationDisplayPlan) {
  const first = plan.workGroups[0], last = plan.workGroups.at(-1);
  return {
    older: first && snapshot.range && snapshot.range.first > 0 && first.continuationBefore !== "closed" ? first : undefined,
    newer: last && snapshot.range && snapshot.range.last < snapshot.total - 1 && last.continuationAfter !== "closed" ? last : undefined,
  };
}

/** Each stretch settles independently; only a group spanning both edges shares a walk. */
export async function readWorkSummaryEdges(snapshot: WindowAcceptedSnapshot, plan: ConversationDisplayPlan, read: Read, budget: RetainedBudget, parent: Cancel, current: () => boolean, publish: (key: string, counts: WorkSummaryCounts | undefined) => void): Promise<void> {
  const { older, newer } = workSummaryEdges(snapshot, plan);
  const { revision, range, total } = snapshot;
  const project = (nodes: readonly HistoryItem[]) => projectHistoryWindowItems({ revision: revision!, keyScope: [plan.scope], nodes }).projection;
  const count = async (group: WorkGroup, before: boolean, after: boolean) => {
    if (revision === undefined || !range || parent.cancelled || !current()) return;
    const cancel = new Cancel();
    const detach = parent.add(() => cancel.cancel());
    const qualified = () => !cancel.cancelled && current();
    const left: HistoryItem[][] = [], right: HistoryItem[][] = [];
    let bytes = 0;
    const reservation = budget.reserve(0, () => cancel.cancel());
    if (!reservation) { detach(); return; }
    // Pin only admitted bytes; unlike a display reservation, this cannot grow past the limit.
    reservation.pin();
    const retire = () => { left.length = right.length = 0; reservation.release(); };
    const stop = cancel.add(retire);
    const walk = async (direction: -1 | 1, anchor: HistoryItem, chunks: HistoryItem[][]) => {
      while (qualified()) {
        const ordinal = anchor.selection?.ordinal;
        if (ordinal === undefined) return;
        if (direction === -1 ? ordinal === 0 : ordinal === total - 1) return chunks;
        const out = await read({ ordinal, expect_node_id: anchor.node_id, before: direction === -1 ? 31 : 0, after: direction === 1 ? 31 : 0, items: true, excerpt_chars: 0 }, cancel);
        if (!qualified() || !out.ok || out.value.revision !== revision || out.value.total !== total) return;
        const rows = out.value.items;
        const edge = direction === -1 ? rows.at(-1) : rows[0];
        if (!edge || edge.node_id !== anchor.node_id || edge.selection?.ordinal !== ordinal) return;
        const fresh = direction === -1 ? rows.slice(0, -1) : rows.slice(1);
        const start = direction === -1 ? ordinal - fresh.length : ordinal + 1;
        if (!fresh.length || fresh.some((row, index) => row.selection?.ordinal !== start + index)) return;
        const boundaryItems = project(fresh).items.filter(item => item.classification?.classification === "conversation");
        const boundary = direction === -1 ? boundaryItems.at(-1) : boundaryItems[0];
        const index = boundary ? fresh.findIndex(row => row.node_id === boundary.source.nodeId) : -1;
        const stretch = index < 0 ? fresh : direction === -1 ? fresh.slice(index) : fresh.slice(0, index + 1);
        if (stretch.some(row => row.items_unavailable_reason === "response_budget")) return;
        bytes += retainedStringBytes(JSON.stringify(stretch));
        if (!reservation.resize(bytes)) return;
        chunks.push(stretch);
        if (index >= 0) return chunks;
        anchor = (direction === -1 ? fresh[0] : fresh.at(-1))!;
      }
    };
    try {
      if (before && !await walk(-1, snapshot.rows[0]!, left)) return;
      if (!qualified() || (after && !await walk(1, snapshot.rows.at(-1)!, right)) || !qualified()) return;
      // Widen only the saved edges. The accepted sequence already owns the exact reply boundary.
      const accepted = new Map(plan.entries.map(({ item }) => [item.source, item]));
      const sources = [...project(left.reverse().flat()).items.map(item => item.source),
        ...accepted.keys(), ...project(right.flat()).items.map(item => item.source)];
      const projection = projectSelectedItems(sources, source => accepted.get(source));
      const members = new Set(group.memberKeys);
      const matches = projection.workGroups?.filter(candidate => candidate.memberKeys.some(key => members.has(key))) ?? [];
      if (matches.length !== 1) return;
      const match = matches[0]!;
      const matched = new Set(match.memberKeys);
      const deferred = new Set(snapshot.rows.filter(row => row.items_unavailable_reason === "response_budget").map(row => row.node_id));
      if (projection.items.some(item => matched.has(item.key) && item.source.nodeId && deferred.has(item.source.nodeId))) return;
      return workSummaryCounts(match, projection.items);
    } finally {
      stop(); detach(); retire();
    }
  };
  const settle = async (group: WorkGroup, before: boolean, after: boolean) => {
    const counts = await count(group, before, after).catch(() => undefined);
    if (!parent.cancelled && current()) publish(group.key, counts);
  };
  if (older && newer?.key === older.key) await settle(older, true, true);
  else await Promise.all([older && settle(older, true, false), newer && settle(newer, false, true)]);
}
