// Grouping of the saved Thread list. No visual assumptions (row counts, colours).
import type { ThreadSummary } from "../../data/src";
import { activityStatus, type ActivityStatus } from "../../data/src";

export interface ThreadPresentation {
  summary: ThreadSummary;
  status: ActivityStatus | undefined;
  pending: number;
  /** False when the owner says `pending` is a lower bound (`awaiting_named_count_exact: false`). */
  pendingExact: boolean;
}

export interface ThreadRow extends ThreadPresentation {
  depth: number;
  childCount: number;
  parentTitle: string | undefined;
}

export function projectThread(summary: ThreadSummary, pending: ReadonlyMap<string, number>): ThreadPresentation {
  return {
    summary,
    status: activityStatus(summary.activity),
    pending: summary.awaiting_named_count ?? pending.get(summary.thread_id) ?? 0,
    pendingExact: summary.awaiting_named_count_exact === true,
  };
}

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
    out.push({
      ...projectThread(s, pending),
      depth,
      childCount: kids.length,
      parentTitle: s.parent_thread_id !== undefined ? known.get(s.parent_thread_id)?.title : undefined,
    });
    for (const k of kids) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // A parent cycle can't come from the owner, but must not hide a Thread.
  for (const row of items) walk(row, 0);
  return out;
}
