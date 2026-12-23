// Facts of one saved Thread row. No visual assumptions (row counts, colours).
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

export function projectThread(summary: ThreadSummary): ThreadPresentation {
  return { summary, ...threadAttention(summary) };
}
