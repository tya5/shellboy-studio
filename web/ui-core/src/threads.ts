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
export function threadTree(items: ThreadSummary[], pending: ReadonlyMap<string, number> = new Map(), acceptedChildren?: ReadonlyMap<string, readonly ThreadSummary[]>, rootIds: ReadonlySet<string> = new Set()): ThreadRow[] {
  const listed = new Map(items.map(row => [row.thread_id, row]));
  const accepted = acceptedChildren ? [...acceptedChildren.values()].flat().filter(row => !listed.has(row.thread_id)) : [];
  const all = [...items, ...accepted];
  const visibleIds = acceptedChildren ? new Set(all.map(row => row.thread_id)) : undefined;
  const known = new Map(all.map((s) => [s.thread_id, s]));
  const children = new Map<string, ThreadSummary[]>();
  const roots: ThreadSummary[] = [];
  if (acceptedChildren) {
    for (const [parentId, rows] of acceptedChildren) children.set(parentId, [...rows]);
    for (const s of items) if (s.parent_thread_id === undefined || rootIds.has(s.thread_id)) roots.push(s);
  } else {
    for (const s of items) {
      if (s.parent_thread_id !== undefined && known.has(s.parent_thread_id)) {
        const list = children.get(s.parent_thread_id);
        if (list) list.push(s);
        else children.set(s.parent_thread_id, [s]);
      } else roots.push(s);
    }
  }
  const out: ThreadRow[] = [];
  const seen = new Set<string>();
  const walk = (s: ThreadSummary, depth: number): void => {
    if (seen.has(s.thread_id)) return;
    seen.add(s.thread_id);
    const kids = (children.get(s.thread_id) ?? []).filter(child => !visibleIds || visibleIds.has(child.thread_id));
    const count = s.awaiting_named_count ?? pending.get(s.thread_id) ?? 0;
    const listedChildCount = acceptedChildren ? (acceptedChildren.get(s.thread_id)?.length ?? 0) : kids.length;
    out.push({
      summary: s,
      status: statusOf(s, count),
      depth,
      childCount: listedChildCount,
      parentTitle: s.parent_thread_id !== undefined ? known.get(s.parent_thread_id)?.title : undefined,
      pending: count,
      pendingExact: s.awaiting_named_count_exact === true,
    });
    for (const k of kids) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // A parent cycle can't come from the owner, but must not hide a Thread.
  if (!acceptedChildren) for (const s of all) walk(s, 0);
  else {
    const listedChildren = new Set([...acceptedChildren.values()].flat().map(row => row.thread_id));
    for (const s of items) {
      const parentIsListed = s.parent_thread_id !== undefined && known.has(s.parent_thread_id);
      if (!listedChildren.has(s.thread_id) && !parentIsListed && !seen.has(s.thread_id)) walk(s, 0);
    }
  }
  return out;
}

export type StatusCounts = Partial<Record<StatusKey, number>>;

export function countByStatus(rows: ThreadRow[]): StatusCounts {
  const counts: StatusCounts = {};
  for (const r of rows) if (r.status) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return counts;
}
