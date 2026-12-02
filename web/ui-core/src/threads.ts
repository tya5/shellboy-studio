// Grouping of the saved Thread list. No visual assumptions (row counts, colours).
import type { ThreadSummary } from "../../data/src";
import { statusOfActivity, STATUS_KEYS, type StatusKey } from "./status";

export interface ThreadRow {
  summary: ThreadSummary;
  status: StatusKey | undefined;
  depth: number;
  childCount: number;
  parentTitle: string | undefined;
  pending: number;
  /** False when the owner says `pending` is a lower bound (`awaiting_named_count_exact: false`). */
  pendingExact: boolean;
}

const statusOf = (s: ThreadSummary, pending: number): StatusKey | undefined =>
  pending > 0 ? "awaiting" : statusOfActivity(s.activity);

/** Depth-first by parent, keeping the owner's order among siblings. A child whose parent isn't listed is a root. */
export function threadTree(items: ThreadSummary[], pending: ReadonlyMap<string, number> = new Map()): ThreadRow[] {
  const known = new Map(items.map(row => [row.thread_id, row]));
  const children = new Map<string, ThreadSummary[]>();
  const roots: ThreadSummary[] = [];
  for (const row of items) {
    const parent = row.parent_thread_id;
    if (parent === undefined || !known.has(parent)) { roots.push(row); continue; }
    const siblings = children.get(parent);
    if (siblings) siblings.push(row); else children.set(parent, [row]);
  }
  const out: ThreadRow[] = [];
  const seen = new Set<string>();
  const walk = (s: ThreadSummary, depth: number): void => {
    if (seen.has(s.thread_id)) return;
    seen.add(s.thread_id);
    const kids = children.get(s.thread_id) ?? [];
    const count = s.awaiting_named_count ?? pending.get(s.thread_id) ?? 0;
    out.push({
      summary: s,
      status: statusOf(s, count),
      depth,
      childCount: kids.length,
      parentTitle: s.parent_thread_id !== undefined ? known.get(s.parent_thread_id)?.title : undefined,
      pending: count,
      pendingExact: s.awaiting_named_count_exact === true,
    });
    for (const k of kids) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // A parent cycle can't come from the owner, but must not hide a Thread.
  for (const row of items) walk(row, 0);
  return out;
}

export type StatusCounts = Partial<Record<StatusKey, number>>;

export function countByStatus(rows: ThreadRow[]): StatusCounts {
  const counts: StatusCounts = {};
  for (const r of rows) if (r.status) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return counts;
}
