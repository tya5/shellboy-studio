import type { ThreadContext, ThreadSummary } from "../../data/src";
import type { ChildAction, ChildPageState } from "../../data/src/store-index";
import type { CountEvidence, Reason, SubjectState } from "./accepted-page";
import type { PendingItem } from "./pending";

export function panelDecisions(context: ThreadContext, owner: ThreadContext["owner"], children: readonly ThreadSummary[], human: readonly PendingItem[]) {
  const direct = new Map(children.filter(row => row.parent_thread_id === context.threadId).map(row => [row.thread_id, row]));
  if (context.owner !== owner) return { direct: new Map<string, ThreadSummary>(), questions: [] as PendingItem[], represented: new Set<string>() };
  const questions = human.filter(item => item.threadId === context.threadId || direct.has(item.threadId));
  return { direct, questions, represented: new Set(questions.map(item => item.id)) };
}

export interface ThreadChildInputs {
  readonly threadId: string;
  /** The Thread's own row; undefined while it is unread. */
  readonly summary: Pick<ThreadSummary, "has_children"> | undefined;
  /** The exclude-mode child page accepted for this Thread's owner. */
  readonly page: ChildPageState | undefined;
  /** The caller's owner readability. */
  readonly connected: boolean;
}

export type ChildCoverage = "common.notReadable" | "sidebar.childReadFailed" | "common.loading" | "panel.partial";

export interface ThreadChildren {
  /** Core's `has_children` from the own row; undefined while that row is unread. */
  readonly known: boolean | undefined;
  /** Read the child page: only when the own row says there are children. */
  readonly demand: boolean;
  /** The accepted direct children. */
  readonly rows: readonly ThreadSummary[];
  /** Every direct child is known: none (`has_children: false`) or a complete accepted page. */
  readonly complete: boolean;
  /** Unknown while the own row is unread. */
  readonly count: CountEvidence;
  readonly state: SubjectState;
  readonly coverageReason?: ChildCoverage;
  readonly action?: ChildAction;
}

/**
 * The one children projection for a Thread (Studio 558 #8): Direct children, the Decisions part it
 * feeds and the child read demand all read it. An unread own row is loading with no demand and an
 * unknown count, never a lasting lower bound; `has_children: false` is an exact empty; `true` is the
 * child page's cut.
 */
export function threadChildren({ threadId, summary, page, connected }: ThreadChildInputs): ThreadChildren {
  const known = summary?.has_children;
  const rows = known === false ? [] : (page?.rows ?? []).filter(row => row.parent_thread_id === threadId);
  const action = known === false ? undefined : page?.action;
  const complete = known === false || (known === true && page !== undefined && !page.partial && !page.error);
  const coverageReason: ChildCoverage | undefined = !connected ? "common.notReadable" : complete ? undefined
    : known === undefined ? "common.loading"
    : page?.error ? "sidebar.childReadFailed" : !page || page.firstLoading || page.loadingMore ? "common.loading" : "panel.partial";
  const more = action === "more" || action === "retry";
  const state: SubjectState = (coverageReason === "common.loading" || coverageReason === "panel.partial") && !rows.length && !more ? "loading"
    : coverageReason === "common.notReadable" || coverageReason === "sidebar.childReadFailed" ? rows.length || more ? "stale" : coverageReason === "common.notReadable" ? "unavailable" : "failed"
    : !coverageReason && !rows.length && !more ? "empty" : "ready";
  return { known, demand: known === true, rows, complete,
    count: known === undefined ? undefined : { count: rows.length, exact: connected && complete }, state,
    ...(coverageReason ? { coverageReason } : {}), ...(action ? { action } : {}) };
}

/** One state vocabulary for the three Decisions subjects; unconfirmed absence is never shown as empty. */
export function decisionsState(coverage: Reason | undefined, rows: number, more = false): SubjectState {
  if (coverage === "common.notReadable") return rows || more ? "stale" : "unavailable";
  if (coverage === "activity.listReadFailed") return rows || more ? "stale" : "failed";
  if (rows || more) return "ready";
  return coverage === "common.loading" ? "loading" : coverage === "panel.partial" ? "partial" : "empty";
}
