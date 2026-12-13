import { ACTIVITY_STATUS, activityStatus, type ActivityStatus } from "../../data/src";
export { activityStatus } from "../../data/src";

import { activityLabel, type Lang, type Translate } from "./i18n";

/** Thread marks group owner activities by what needs attention. Awaiting is supplied by the pending adapter. */
export type StatusKey = "running" | "awaiting" | "error" | "waiting" | "idle";
export type ShellStatusKey = "running" | "completed" | "failed" | "stopped";

export const STATUS_KEYS: readonly StatusKey[] = ["awaiting", "error", "running", "waiting", "idle"];


export const statusOfActivity = activityStatus;

export function threadStatusLabel(t: Translate, lang: Lang, status: ActivityStatus, activity: string | undefined): string {
  if (status === "running" && activity) return activityLabel(lang, activity);
  if (status === "error" && (activity === "recovery" || activity === "failed")) return t(`status.${activity}`);
  return statusLabel(t, status);
}

/** Retry is an owner recovery fact (the activity), not a capability implied by the merged attention mark. */
export function isThreadRecovery(activity: string | undefined): boolean {
  return activity === "recovery";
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
