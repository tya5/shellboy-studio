import { ACTIVITY_STATUS, activityStatus, type ActivityStatus, type ThreadDetails, type ThreadSummary } from "../../data/src";
import type { ThreadExecution } from "../../data/src/protocol";
import { isRefusal, recoveryFacts, type RecoveryFacts } from "./usage";
export { activityStatus } from "../../data/src";

import { activityLabel, type Lang, type Translate } from "./i18n";

/** Thread marks group owner activities by what needs attention. Awaiting is supplied by the pending adapter. */
export type StatusKey = "running" | "awaiting" | "error" | "waiting" | "idle";
export type ShellStatusKey = "running" | "completed" | "failed" | "stopped";

export const STATUS_KEYS: readonly StatusKey[] = ["awaiting", "error", "running", "waiting", "idle"];


export const statusOfActivity = activityStatus;

export function threadCategory(activity: string | undefined): { mark: ActivityStatus; word: "status.recovery" | "status.failed" | "status.running" | "status.waiting" | "status.quiet" } | undefined {
  const mark = activityStatus(activity);
  if (!mark) return undefined;
  return { mark, word: mark === "error" ? activity === "recovery" ? "status.recovery" : "status.failed" : mark === "idle" ? "status.quiet" : `status.${mark}` };
}

export function threadStatusLabel(t: Translate, lang: Lang, status: ActivityStatus, activity: string | undefined): string {
  if (status === "running" && activity) return activityLabel(lang, activity);
  const category = threadCategory(activity);
  if (category?.mark === status) return t(category.word);
  return statusLabel(t, status);
}

export type RecoveryRunTarget = { ownerId: string; runId: string };
export type RetryUnavailable = "recovery.continue" | "recovery.retryStopping" | "recovery.retryChecking" | "action.retryNoRun" | "recovery.retryNotReady" | "recovery.retryDisconnected";
export type StopUnavailable = "recovery.retryChecking" | "action.stopRefused";
/** The open recovery wait: its facts and the actions its own evidence allows. */
export type RecoveryProjection = RecoveryFacts & {
  retry: { target: RecoveryRunTarget } | { reason: RetryUnavailable };
  stop?: RecoveryRunTarget;
  changeModel?: { ownerId: string; threadId: string };
};

export interface ThreadControlInputs {
  /** The Thread every other input belongs to. */
  readonly threadId: string;
  /** The Thread's row summary (undefined while unread): its owner activity and state, never the merged attention mark. */
  readonly summary: Pick<ThreadSummary, "thread_id" | "activity" | "state"> | undefined;
  /** The execution image, present only while this tab holds the Thread's execution demand (`model.executionFor`). */
  readonly execution?: { readonly execution?: ThreadExecution };
  /** The Thread's `thread.get` detail; "reading" while this tab reads it and has none accepted yet. */
  readonly detail?: ThreadDetails | "reading";
  /** The connected owner instance, else undefined. */
  readonly ownerId: string | undefined;
}

export interface ThreadControls {
  /** Stop everything: the Run of the best evidence, or, with only a summary, the Run read when pressed. */
  readonly stopRun: { readonly runId: string } | { readonly resolveAtPress: true } | { readonly reason: StopUnavailable };
  /** Stop the model: the current Turn of a Run. */
  readonly interruptTurn: { readonly turnId: string } | { readonly reason: StopUnavailable };
  /** Retry: the recovering Run, or, with only a summary, the Run read when pressed. */
  readonly retry: { readonly target: RecoveryRunTarget } | { readonly resolveAtPress: true } | { readonly reason: RetryUnavailable };
  /** Present while the Thread waits in recovery and the tab has its execution image or detail. */
  readonly recovery?: RecoveryProjection;
}

/**
 * Stop and Retry for one Thread, from its best evidence in order: the execution image, then
 * `thread.get`, then the summary only (Studio 558 #5). Every surface for the Thread (sidebar menu,
 * status row, Work, composer) reads this, so they agree; only a summary leaves the Run to the press.
 */
export function threadControls({ threadId, summary, execution, detail, ownerId }: ThreadControlInputs): ThreadControls {
  // Holding the demand makes the image the only Run evidence, even while it is unknown (after a resync).
  const held = execution !== undefined;
  const image = execution?.execution;
  const current = held ? image : typeof detail === "object" && detail.thread_id === threadId ? detail : undefined;
  const summaryOnly = !held && detail === undefined;
  // Retry is an owner recovery fact (the known image, else the row activity), not the merged attention mark.
  const recovering = image ? image.recovering : summary?.activity === "recovery";
  if (summaryOnly) {
    const status = statusOfActivity(summary?.activity);
    return {
      stopRun: status === "running" || status === "waiting" || recovering ? { resolveAtPress: true } : { reason: "action.stopRefused" },
      interruptTurn: { reason: "action.stopRefused" },
      retry: recovering ? { resolveAtPress: true } : { reason: "recovery.retryNotReady" },
    };
  }
  const runId = current?.run_id ?? undefined;
  const turnId = current?.turn_id ?? undefined;
  const missing = current ? "action.stopRefused" : "recovery.retryChecking";
  const stop = ownerId !== undefined && runId ? { ownerId, runId } : undefined;
  const facts = recoveryFacts(current);
  // A policy refusal is never retried blindly; the person continues with a new instruction (#566).
  const retry: RecoveryProjection["retry"] = isRefusal(facts) ? { reason: "recovery.continue" } : stop && recovering ? { target: stop } : {
    reason: summary?.activity === "stopping" ? "recovery.retryStopping"
      : ownerId === undefined ? "recovery.retryDisconnected"
      : !current ? "recovery.retryChecking" : !runId ? "action.retryNoRun" : "recovery.retryNotReady",
  };
  const shown = image ? recovering : summary?.state === "recovery_wait" || recovering;
  return {
    stopRun: runId ? { runId } : { reason: missing },
    interruptTurn: runId && turnId ? { turnId } : { reason: missing },
    retry,
    ...(shown ? { recovery: { message: undefined, hint: undefined, ...facts, retry, stop,
      changeModel: ownerId !== undefined && current ? { ownerId, threadId: current.thread_id } : undefined } } : {}),
  };
}

export const statusLabel = (t: Translate, status: StatusKey): string => t(status === "idle" ? "status.quiet" : `status.${status}`);
export const activityStatusLabel = (t: Translate, status: ActivityStatus | StatusKey | ShellStatusKey): string => t(`status.${status === "idle" ? "quiet" : status}`);

/** Saved native shell state plus exit code. Exit code 0 is the only exit that counts as completed. */
export function statusOfShell(state: string | undefined, exitCode: number | null | undefined): ShellStatusKey | undefined {
  switch (state) {
    case "starting":
    case "running":
    case "stopping":
      return "running";
    case "exited":
      return exitCode === 0 ? "completed" : "failed";
    case "failed":
      return "failed";
    case "stopped":
      return "stopped";
    default:
      return undefined;
  }
}

/** Core's message and attachment delivery states, in Shellboy's own words; an unknown value stays as sent. */
export function deliveryStateLabel(t: Translate, state: string): string {
  return state === "accepted" ? t("work.accepted") : state === "held" ? t("work.held")
    : state === "applied" ? t("work.applied") : state === "cancelled" ? t("work.cancelled") : state;
}
