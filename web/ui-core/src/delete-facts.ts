import type { DeleteSetTarget, ThreadDeletePreview } from "../../data/src";
import type { CountEvidence } from "./accepted-page";

/**
 * The counts a delete sheet shows, from Core's preview (Studio 640). Core's counts are exact, except the Run counts of a
 * single-Thread preview whose blocker list Core truncated: those are lower bounds. An unreported count is unknown.
 */
export type SingleDeleteCounts = { readonly surviving: CountEvidence; readonly live: CountEvidence; readonly stopping: CountEvidence };
export type SetDeleteCounts = { readonly live: NonNullable<CountEvidence>; readonly stopping: NonNullable<CountEvidence>; readonly scheduled: NonNullable<CountEvidence> };

const reported = (count: number | undefined, exact = true): CountEvidence => count === undefined ? undefined : { count, exact };

export function singleDeleteCounts(preview: ThreadDeletePreview): SingleDeleteCounts {
  const complete = preview.blockers.truncated !== true;
  return {
    surviving: reported(preview.selection.surviving_descendant_thread_count),
    live: reported(preview.blockers.live_run_count, complete),
    stopping: reported(preview.blockers.stopping_run_count, complete),
  };
}

/** Summed over the Threads still in the target. */
export function setDeleteCounts(targets: readonly DeleteSetTarget[]): SetDeleteCounts {
  const sum = (count: (target: DeleteSetTarget) => number) => ({ count: targets.reduce((n, target) => n + count(target), 0), exact: true });
  return { live: sum(target => target.live_run_count), stopping: sum(target => target.stopping_run_count), scheduled: sum(target => target.scheduled_execution_count) };
}
