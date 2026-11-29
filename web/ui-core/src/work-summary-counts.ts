import type { Cancel } from "../../data/src/operations";
import type { HistoryWindowArgs, HistoryWindowResult, HistoryItem } from "../../data/src/protocol";
import type { Outcome } from "../../data/src/errors";
import { projectHistoryWindowItems, projectSavedItems, type WorkGroup, type ProjectedSavedItem } from "./conversation-items";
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

/** Read only the unfinished edge stretches. All temporary payloads die with the walk. */
export async function readWorkSummaryEdges(snapshot: WindowAcceptedSnapshot, plan: ConversationDisplayPlan, read: Read, cancel: Cancel, current: () => boolean): Promise<ReadonlyMap<string, WorkSummaryCounts> | undefined> {
  const { older, newer } = workSummaryEdges(snapshot, plan);
  const { revision, range, total } = snapshot;
  if (revision === undefined || !range) return;
  const project = (nodes: readonly HistoryItem[]) => projectHistoryWindowItems({ revision, keyScope: [plan.scope], nodes }).projection;
  const qualified = () => !cancel.cancelled && current();
  const walk = async (direction: -1 | 1, anchor: HistoryItem) => {
    const chunks: HistoryItem[][] = [];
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
      chunks.push(stretch);
      if (index >= 0) return chunks;
      anchor = (direction === -1 ? fresh[0] : fresh.at(-1))!;
    }
  };
  const left = older ? await walk(-1, snapshot.rows[0]!) : [];
  if (!left || !qualified()) return;
  const right = newer ? await walk(1, snapshot.rows.at(-1)!) : [];
  if (!right || !qualified()) return;
  if (snapshot.rows.some(row => row.items_unavailable_reason === "response_budget")) return;
  const saved = project([...left.reverse().flat(), ...snapshot.rows, ...right.flat()]);
  const live = plan.entries.flatMap(({ item }) => "domain" in item.source && item.source.domain === "live" ? [item.source] : []);
  const projection = live.length ? projectSavedItems([...saved.items.map(item => item.source), ...live]) : saved;
  const results = new Map<string, WorkSummaryCounts>();
  for (const edge of [older, newer]) if (edge && !results.has(edge.key)) {
    const members = new Set(edge.memberKeys);
    const matches = projection.workGroups?.filter(group => group.memberKeys.some(key => members.has(key))) ?? [];
    if (matches.length !== 1) return;
    results.set(edge.key, workSummaryCounts(matches[0]!, projection.items));
  }
  return results;
}
