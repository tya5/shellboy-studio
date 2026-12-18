// Grouping of the saved Thread list. No visual assumptions (row counts, colours).
import type { ThreadSummary } from "../../data/src";
import { activityStatus, type ActivityStatus } from "../../data/src";
import type { CountEvidence } from "./accepted-page";
import type { StatusKey } from "./status";

/**
 * Per-Thread attention from the Thread's own summary (Studio issue 558, fact #1 and #3). The awaiting
 * count is the owner's `awaiting_named_count` with its own exactness flag; an absent count is unknown,
 * never a count of the loaded human page.
 */
export interface ThreadAttention {
  /** The activity status, from `data/activity.ts`. */
  status: ActivityStatus | undefined;
  /** `awaiting` when the owner counts open questions, else the activity status. */
  attention: StatusKey | undefined;
  awaiting: CountEvidence;
}

export function threadAttention(summary: ThreadSummary): ThreadAttention {
  const status = activityStatus(summary.activity);
  const count = summary.awaiting_named_count;
  const awaiting = count === undefined ? undefined : { count, exact: summary.awaiting_named_count_exact === true };
  return { status, attention: awaiting && awaiting.count > 0 ? "awaiting" : status, awaiting };
}

export interface ThreadPresentation extends ThreadAttention {
  summary: ThreadSummary;
}

export interface ThreadRow extends ThreadPresentation {
  depth: number;
  childCount: number;
  parentTitle: string | undefined;
}

export function projectThread(summary: ThreadSummary): ThreadPresentation {
  return { summary, ...threadAttention(summary) };
}

/** Depth-first by parent, keeping the owner's order among siblings. A child whose parent isn't listed is a root. */
export function threadTree(items: ThreadSummary[]): ThreadRow[] {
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
      ...projectThread(s),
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
