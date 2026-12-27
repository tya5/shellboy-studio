import { lostConnection, type OpError } from "../../data/src";
import type { MessageKey } from "./i18n";

/**
 * The one rule for deciding from a refreshed read (#202, #530): the last accepted page decides.
 * A hint, a read in flight or a superseded read is not a state, so `loading` and `stale` never
 * change the answer. A failed read is a state: it withholds the page. Callers keep their own
 * real refusals (no page, a missing item, a disconnected owner).
 */
export function lastAcceptedPage<T>(read: { readonly value?: T | undefined; readonly error?: unknown } | undefined): T | undefined {
  return read && read.error === undefined ? read.value : undefined;
}

/**
 * A count from accepted owner evidence (Section README: counts). `undefined` is unknown, never zero.
 * `exact` is false for a lower bound, including `0+` on a partial cut.
 */
export type CountEvidence = { readonly count: number; readonly exact: boolean } | undefined;

/** The accepted cut a count is taken from. `loaded` means a cut was accepted; a later failure retains it. */
export type CountCut = { readonly loaded?: boolean; readonly complete?: boolean; readonly coverage?: "complete" | "partial" } | undefined;

/**
 * The one rule for a count over an accepted cut: no accepted cut is unknown, a partial cut is a
 * lower bound (`0+` included), and only a complete cut is exact (an exact zero is a complete empty cut).
 */
export function countFromCut(cut: CountCut & { readonly loaded: true }, n: number): NonNullable<CountEvidence>;
export function countFromCut(cut: CountCut, n: number): CountEvidence;
export function countFromCut(cut: CountCut, n: number): CountEvidence {
  if (!cut?.loaded) return undefined;
  return { count: n, exact: cut.complete === true && cut.coverage !== "partial" };
}

/** The display state of one subject (Section README: state vocabulary). */
export type SubjectState = "ready" | "loading" | "partial" | "empty" | "failed" | "stale" | "sign-in-needed" | "disconnected" | "unavailable" | "retained-unavailable";

/** For a card that is ready whenever it is shown (recovery, stop settlement). */
export const SUBJECT_READY = "ready" satisfies SubjectState;

/** A reason is an i18n key, never translated text, so a projection stays plain data. */
export type Reason = MessageKey;

/** The read facts a subject's state is decided from (PageRun / ReadLifecycle). */
export type SubjectRead = {
  /** A cut was accepted (it may be retained after a failure). */
  readonly loaded: boolean;
  /** A read is in flight before the first accepted cut. A refresh is not a display state (#202). */
  readonly firstLoading: boolean;
  readonly error?: unknown;
  /** The reader admits the accepted cut as a complete empty cut. */
  readonly emptyAllowed?: boolean;
  readonly readiness: "ready" | "unavailable" | "disconnected" | "denied";
};

const opError = (error: unknown): error is OpError => typeof error === "object" && error !== null && "kind" in error;

/**
 * The one rule for what ended a read (#603): a read that failed while connected is a failure of its subject.
 * A read the lost connection ended is not: the connection is one fact with one visible place, the status bar.
 * Nor is a retired or cancelled read (`cancelled`, as `Operations` settles a read of a retired session): it is
 * no result, so it changes nothing (Studio issue 651).
 */
export function readFailed(error: unknown): boolean {
  return error !== undefined && !(opError(error) && (lostConnection(error) || error.kind === "cancelled"));
}

/**
 * `loading` only before the first accepted cut; `stale` is retained facts plus a read that failed while connected.
 * A lost connection leaves retained facts in their state. Before a first cut, a read ended by lost connection
 * is silent in the Section; this is distinct from unavailable access (#603).
 */
export function subjectState(read: SubjectRead): SubjectState {
  if (read.readiness === "denied") return "sign-in-needed";
  const unavailable = read.readiness === "unavailable", failed = readFailed(read.error);
  if (read.loaded) return failed ? "stale" : read.emptyAllowed ? "empty" : "ready";
  // A pending reread does not replace the settled failure or its Retry (#603, #659).
  if (failed) return "failed";
  if (read.readiness === "disconnected" || (opError(read.error) && lostConnection(read.error))) return "disconnected";
  if (!unavailable && read.firstLoading) return "loading";
  if (unavailable || read.error !== undefined) return "unavailable";
  return read.emptyAllowed ? "empty" : "ready";
}

type SectionRead = { value: unknown; loading: boolean; error?: unknown };

/** `subjectState`'s rule for a read shown through its own status line. */
export function panelReadStatus(resource: SectionRead | undefined, disconnected?: boolean, partial?: boolean) {
  const state = subjectState({ loaded: resource?.value !== undefined, firstLoading: !partial && !!resource?.loading, error: resource?.error,
    readiness: disconnected ? "unavailable" : "ready" });
  return state === "loading" ? "loading" : state === "stale" ? "refreshFailed" : state === "failed" || state === "unavailable" ? "unavailable" : undefined;
}

/** A section over one resource read: `panelReadStatus`'s rule, with the reader's own empty decision. */
export function readSubjectState(resource: SectionRead | undefined, disconnected: boolean, emptyAllowed: boolean): SubjectState {
  return subjectState({ loaded: resource?.value !== undefined, firstLoading: !!resource?.loading, error: resource?.error, emptyAllowed,
    readiness: disconnected ? "unavailable" : "ready" });
}

/** PageRun owns empty eligibility; request activity can only show first loading. */
export function panelPageState(page: { loaded?: boolean; loading: boolean; error?: unknown; emptyAllowed?: boolean } | undefined,
  disconnected: boolean, waiting = page?.loading ?? true): SubjectState {
  return subjectState({ loaded: !!page?.loaded, firstLoading: waiting, error: page?.error, emptyAllowed: page?.emptyAllowed,
    readiness: disconnected ? "unavailable" : "ready" });
}

/**
 * One owner's page in a list of owners (Awaiting you). An owner that cannot be read (a failed read or an
 * unavailable owner) keeps its retained rows under `retained-unavailable`. An available page with no accepted
 * cut is loading: PageRun marks a failed first read unavailable, so nothing else keeps it from its first cut.
 */
export function ownerPageState(page: { readonly loaded?: boolean; readonly unavailable?: boolean; readonly emptyAllowed?: boolean } | undefined,
  signInNeeded: boolean): SubjectState {
  if (!signInNeeded && page?.unavailable) return "retained-unavailable";
  return subjectState({ loaded: !!page?.loaded, firstLoading: true, emptyAllowed: page?.emptyAllowed, readiness: signInNeeded ? "denied" : "ready" });
}
