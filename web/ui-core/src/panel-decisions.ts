import type { ReplyPages, ThreadContext, ThreadSummary } from "../../data/src";
import type { PendingReply } from "../../data/src/protocol";
import type { ChildAction, ChildPageState } from "../../data/src/store-index";
import type { PendingAdapter } from "../../data/src/human-inbox";
import { countFromCut, readFailed, subjectState, type CountEvidence, type Reason, type SubjectState } from "./accepted-page";
import type { PendingItem } from "./pending";

export function panelDecisions(context: ThreadContext, owner: ThreadContext["owner"], children: readonly ThreadSummary[], human: readonly PendingItem[]) {
  const direct = new Map(context.owner === owner
    ? children.filter(row => row.parent_thread_id === context.threadId).map(row => [row.thread_id, row] as const) : []);
  const admitsQuestion = (item: PendingItem) => context.owner === owner && (item.threadId === context.threadId || direct.has(item.threadId));
  const questions = human.filter(admitsQuestion);
  return { direct, admitsQuestion, questions, represented: new Set(questions.map(item => item.id)) };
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
  /** Unknown until the own row says none or the child page has an accepted cut. */
  readonly count: CountEvidence;
  readonly state: SubjectState;
  readonly coverageReason?: ChildCoverage;
  readonly action?: ChildAction;
  /** The page's continuation: More, or Retry after a failed read. It stays in place, blocked, while the connection is lost (#603). */
  readonly readRetry?: { readonly pending: boolean; readonly blocked: boolean };
  readonly continuation?: { readonly retry: boolean; readonly blocked: boolean; readonly pending?: boolean };
}

/**
 * The one children projection for a Thread (Studio 558 #8): Direct children, the Decisions part it
 * feeds and the child read demand all read it. An unread own row is loading with no demand and an
 * unknown count, never a lasting lower bound; `has_children: false` is an exact empty; `true` is the
 * child page's cut, loading only until its first page is accepted.
 */
export function threadChildren({ threadId, summary, page, connected }: ThreadChildInputs): ThreadChildren {
  const known = summary?.has_children;
  const rows = known === false ? [] : (page?.rows ?? []).filter(row => row.parent_thread_id === threadId);
  const action = known === false ? undefined : page?.action;
  // A lost connection keeps the accepted cut's coverage; it is not a failed read (#603).
  const complete = known === false || (known === true && page !== undefined && !page.partial && !readFailed(page.error));
  const read = readState(page, connected);
  const coverageReason: ChildCoverage | undefined = complete ? undefined
    : read === "failed" || read === "stale" ? "sidebar.childReadFailed" : read === "unavailable" ? "common.notReadable"
    // Loading only before the first accepted cut; a More in flight keeps the accepted cut's coverage (design §0).
    : known === undefined || !page || page.firstLoading ? "common.loading" : "panel.partial";
  const offline = action === "offline";
  const retry = readFailed(page?.continuationError);
  const continuation = retry || action === "more" || (action === "busy" && !!page?.loadingMore) || (offline && page?.nextCursor !== undefined)
    ? { retry, blocked: !connected || offline, ...(page?.actionBusy && { pending: true }) } : undefined;
  const readRetry = readFailed(page?.error) ? { pending: !!page?.readRetryBusy, blocked: !connected || !!page?.readRetryBlocked } : undefined;
  const more = continuation !== undefined;
  const state: SubjectState = (coverageReason === "common.loading" || coverageReason === "panel.partial") && !rows.length && !more ? "loading"
    : coverageReason === "common.notReadable" || coverageReason === "sidebar.childReadFailed" ? rows.length || more ? "stale" : coverageReason === "common.notReadable" ? "unavailable" : "failed"
    : !coverageReason && !rows.length && !more ? "empty" : "ready";
  return { known, demand: known === true, rows, complete,
    // The accepted cut decides exactness; a lost connection or a failed refresh changes no count.
    count: known === false ? { count: 0, exact: true } : known === true ? countFromCut(page && { loaded: page.loaded, complete: !page.partial }, rows.length) : undefined, state,
    ...(coverageReason ? { coverageReason } : {}), ...(readRetry ? { readRetry } : {}), ...(action ? { action } : {}), ...(continuation ? { continuation } : {}) };
}

/** One state vocabulary for the three Decisions subjects; unconfirmed absence is never shown as empty. */
export function decisionsState(coverage: Reason | undefined, rows: number, more = false): SubjectState {
  if (coverage === "common.notReadable") return rows || more ? "stale" : "unavailable";
  if (coverage === "activity.listReadFailed") return rows || more ? "stale" : "failed";
  if (rows || more) return "ready";
  return coverage === "common.loading" ? "loading" : coverage === "panel.partial" ? "partial" : "empty";
}

/** A Requests page (owed_by or asked_by) admitted for the Thread. */
export type ReplyPage = ReplyPages["owed_by"]["value"];

/** The human pending list's read facts, as plain values. */
export interface HumanPendingCut {
  readonly items: readonly PendingItem[];
  readonly complete?: boolean;
  readonly error?: unknown;
  readonly loaded?: boolean;
  /** The list has no accepted page yet and its first read is in flight; a More or a hint re-read is not this (#530). */
  readonly firstLoading?: boolean;
}

/** The human pending list's current cut, read once from its adapter. */
export function humanPendingCut(pending: Pick<PendingAdapter, "items" | "complete" | "error" | "loading" | "loaded">): HumanPendingCut {
  return { items: pending.items.value, complete: pending.complete?.value, error: pending.error?.value, loaded: pending.loaded?.value,
    firstLoading: pending.loading?.value === true && pending.loaded?.value !== true };
}

export interface ThreadDecisionInputs {
  readonly context: ThreadContext;
  /** The owner the human list belongs to. */
  readonly owner: ThreadContext["owner"];
  /** The owner's readability (the inspector's one ownerReady). */
  readonly connected: boolean;
  readonly children: ThreadChildren;
  /** Archived direct children: their questions are For you, but they are not Direct children (#475). */
  readonly archivedChildren: readonly ThreadSummary[];
  readonly human: HumanPendingCut;
  readonly owed: ReplyPage | undefined;
  readonly sent: ReplyPage | undefined;
}

export type DecisionCoverage = "common.notReadable" | "activity.listReadFailed" | "common.loading" | "panel.partial";

export interface DecisionCard<Row> {
  readonly rows: readonly Row[];
  readonly count: CountEvidence;
  readonly state: SubjectState;
  readonly coverageReason?: DecisionCoverage;
}

export interface ThreadDecisions {
  /** Direct children by ID, for naming a child's question. */
  readonly direct: ReadonlyMap<string, ThreadSummary>;
  readonly admitsQuestion: (item: PendingItem) => boolean;
  readonly cards: {
    readonly forYou: DecisionCard<PendingItem>;
    readonly owed_by: DecisionCard<PendingReply> & { readonly page?: ReplyPage };
    readonly asked_by: DecisionCard<PendingReply> & { readonly page?: ReplyPage };
  };
  /** The tab badge: For you plus Requests received (#546), from the same cards as the bodies. */
  readonly count: CountEvidence;
}

/**
 * The one Decisions projection for a Thread (Studio 558 A5, A6): For you, Requests received and sent,
 * and the badge. Rows and counts come only from accepted cuts; For you is unknown while the children are.
 */
export function threadDecisions({ context, owner, connected, children, archivedChildren, human, owed, sent }: ThreadDecisionInputs): ThreadDecisions {
  const facts = panelDecisions(context, owner, [...children.rows, ...archivedChildren], human.items);
  // A lost connection keeps each accepted cut's coverage; it is not a failed read (#603).
  const humanRead = readState(human, connected);
  const humanCoverage: DecisionCoverage | undefined = human.complete && children.complete ? undefined
    : humanRead === "failed" || humanRead === "stale" ? "activity.listReadFailed" : humanRead === "unavailable" ? "common.notReadable"
    // Reading shows only before the first accepted page or for an explicit More; a hint re-read is not a state (#530).
    : children.coverageReason === "common.loading" || human.firstLoading ? "common.loading" : "panel.partial";
  const forYou: DecisionCard<PendingItem> = { rows: facts.questions, state: decisionsState(humanCoverage, facts.questions.length),
    count: forYouCount(human, children, facts.questions.length), ...(humanCoverage ? { coverageReason: humanCoverage } : {}) };
  const directional = (page: ReplyPage | undefined) => {
    const rows = page?.items.filter(row => !facts.represented.has(row.message_id)) ?? [];
    const read = readState(page, connected);
    const coverageReason: DecisionCoverage | undefined = read === "failed" || read === "stale" ? "activity.listReadFailed"
      : read === "unavailable" ? "common.notReadable" : !page?.loaded || page.loadingMore ? "common.loading" : !page.complete ? "panel.partial" : undefined;
    return { rows, state: decisionsState(coverageReason, rows.length, !!page?.cursor), count: countFromCut(page, rows.length),
      ...(coverageReason ? { coverageReason } : {}), ...(page ? { page } : {}) };
  };
  const cards = { forYou, owed_by: directional(owed), asked_by: directional(sent) };
  return { direct: facts.direct, admitsQuestion: facts.admitsQuestion, cards, count: decisionsCount(cards.forYou.count, cards.owed_by.count) };
}

/** `subjectState`'s rule for one cut: a read that failed while connected stays failed over a loss (#603). */
function readState(read: { readonly loaded?: boolean; readonly firstLoading?: boolean; readonly error?: unknown } | undefined, connected: boolean): SubjectState {
  return subjectState({ loaded: read?.loaded === true, firstLoading: read?.firstLoading === true, error: read?.error,
    readiness: connected ? "ready" : "unavailable" });
}

/**
 * For you is a composite of the human pending cut and the children cut: it has a count once the human cut
 * and the own row are accepted, and it is exact only when both contributions are complete accepted cuts.
 * While the child page is unread, a question already known is a lower bound and no question is no count.
 */
function forYouCount(human: HumanPendingCut, children: ThreadChildren, questions: number): CountEvidence {
  const own = countFromCut(human, questions);
  if (!own || children.known === undefined) return undefined;
  if (!children.count) return questions > 0 ? { count: questions, exact: false } : undefined;
  return { count: questions, exact: own.exact && children.count.exact };
}

/** The sum of Decisions parts. A part with no accepted evidence is unknown, so the sum is then a lower bound; unknown when every part is. */
export function decisionsCount(...parts: readonly CountEvidence[]): CountEvidence {
  return parts.some(part => part !== undefined)
    ? { count: parts.reduce((sum, part) => sum + (part?.count ?? 0), 0), exact: parts.every(part => part?.exact === true) } : undefined;
}
