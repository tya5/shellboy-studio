import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { HUMAN_PAGE_LIMIT, type OpError, type Outcome, type PendingAdapter, type PendingItem, type ShellboyData } from "../../data/src";
import type { ShellDefinition } from "../../data/src/schedules";
import { countFromCut, readFailed, subjectState, type CountEvidence, type SubjectState } from "./accepted-page";
import { EMPTY_COVERAGE, periodOf, splitParts, totalGroups, type Period, type Sum, type WalkCoverage } from "./analytics";
import { parseTime } from "./format";
import type { HomeSource } from "./home-profile";
import { coverageComplete, UsageWalk } from "./insights";

export interface VisibleHomeSources {
  readonly directory: string;
  readonly sources: readonly HomeSource[];
  readonly scheduleThreadId?: string;
}

interface SectionRead {
  readonly state: SubjectState;
  readonly error?: OpError;
  readonly retryBusy?: boolean;
  readonly retry?: () => void;
}
type ScheduleRow = Pick<ShellDefinition, "id" | "command" | "description"> & { readonly next: string };
export type HomeSourceView = SectionRead & (
  | { readonly kind: "questions"; readonly rows: readonly PendingItem[]; readonly count: CountEvidence; readonly more: boolean; readonly canOpen: boolean }
  | { readonly kind: "schedule"; readonly threadId?: string; readonly title?: string; readonly rows: readonly ScheduleRow[]; readonly count: CountEvidence; readonly canOpen: boolean }
  | { readonly kind: "usage"; readonly input: TokenMetric; readonly output: TokenMetric;
      readonly period: Period; readonly asOf?: string; readonly coverage: WalkCoverage;
      readonly capped?: boolean; readonly reading: boolean; readonly refresh?: () => void; readonly stop?: () => void; readonly continue?: () => void }
);

type TokenMetric = { readonly kind: "tokens"; readonly known?: number; readonly lowerBound: boolean; readonly inconsistent?: boolean };
const tokenMetric = (sum: Sum | undefined, incomplete: boolean, inconsistent = false): TokenMetric => ({
  kind: "tokens", known: sum?.known, lowerBound: incomplete || !!sum?.unknown, inconsistent: inconsistent || !!sum?.overflow,
});

type SourceEvidence = { loaded: boolean; known: boolean; complete: boolean; available: boolean; error?: OpError };
function sourceState({ loaded, known, complete, available, error }: SourceEvidence): SubjectState {
  const state = subjectState({ loaded, firstLoading: !loaded, emptyAllowed: loaded && !known && complete, error,
    readiness: available ? "ready" : unavailable });
  return state === "ready" && !known && !complete ? "partial" : state;
}

type Observation = Extract<ReturnType<ShellboyData["observeThread"]>, { ok: true }>["value"];
const missingThread = (error?: OpError) => error?.kind === "owner" && error.code === "thread_not_found";
const unavailable = "unavailable" as const;
const DAY = 86_400_000;

/** `visible` belongs to the page. Inbox demand remains with the mounted local Inbox badge. */
export function homeSources(data: ShellboyData, inbox: PendingAdapter, visible: ReadonlySignal<VisibleHomeSources | undefined>,
  clock: ReadonlySignal<{ now: number; offsetMinutes: number }>) {
  const closed = signal(false);
  const active = computed(() => {
    if (closed.value) return;
    const home = visible.value;
    return home?.directory === data.ownerDataDir.value ? home : undefined;
  });
  const ready = computed(() => data.availability.value === "connected");
  const today = computed(() => periodOf(1, clock.value.now, clock.value.offsetMinutes));
  const thread = computed(() => active.value?.sources.includes("schedule") ? active.value.scheduleThreadId : undefined);
  const observed = signal<Outcome<Observation>>();
  const scheduleAttempt = signal(0);
  const scheduleDemand = effect(() => {
    const id = thread.value;
    scheduleAttempt.value;
    if (!id) return;
    const result = untracked(() => data.observeThread(data.threadContext(id)));
    observed.value = result;
    const release = result.ok ? untracked(() => result.value.observeDefinitions()) : undefined;
    return () => {
      release?.();
      if (result.ok) result.value.close();
      observed.value = undefined;
    };
  });

  const usageDay = computed(() => active.value?.sources.includes("usage") ? `${today.value.since}/${today.value.zone}` : undefined);
  const elapsed = computed(() => today.value.since !== today.value.until);
  const usage = signal<UsageWalk>();
  const usageDemand = effect(() => {
    const key = usageDay.value;
    if (!key || !elapsed.value) return;
    const walk = new UsageWalk(data.operations, "hour", today.peek(), undefined, notify => data.observePageTransport(notify),
      () => usageDay.peek() === key && elapsed.peek() ? today.peek() : undefined);
    usage.value = walk;
    void untracked(() => walk.start());
    return () => { walk.reset(); usage.value = undefined; };
  });

  function questions(): HomeSourceView {
    const rows = inbox.items.value;
    const complete = inbox.complete?.value === true;
    const loaded = inbox.loaded?.value ?? rows.length > 0;
    const error = inbox.error?.value;
    const state = sourceState({ loaded, known: rows.length > 0, complete, error, available: ready.value });
    return { kind: "questions", rows: rows.slice(0, HUMAN_PAGE_LIMIT), count: countFromCut({ loaded, complete }, rows.length),
      canOpen: ready.value,
      more: !complete || rows.length > HUMAN_PAGE_LIMIT, state,
      error, retryBusy: !!inbox.loading?.value, retry: readFailed(error) && inbox.retry ? () => {
        if (active.peek()?.sources.includes("questions") && ready.peek()) inbox.retry?.();
      } : undefined };
  }

  function schedule(): HomeSourceView {
    const result = observed.value;
    const handle = result?.ok ? result.value : undefined;
    const id = thread.value;
    const detail = handle?.detail.value;
    const title = detail?.value?.title ?? (id ? data.threadRows.value.get(id)?.title : undefined) ?? undefined;
    const deleted = missingThread(detail?.error);
    const resource = handle?.definitions.schedule.value;
    const error = result?.ok === false ? result.error : detail?.error ?? resource?.error;
    const rows: ScheduleRow[] = [];
    let partial = false;
    const now = clock.value.now, end = Date.parse(today.value.since) + DAY;
    if (!deleted) for (const row of resource?.value?.values() ?? []) {
      if (!row.enabled) continue;
      const next = row.next, instant = parseTime(next);
      if (next === undefined || instant === undefined || instant < now) partial = true;
      else if (instant < end) rows.push({ id: row.id, command: row.command, description: row.description, next });
    }
    rows.sort((a, b) => Date.parse(a.next) - Date.parse(b.next) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const loaded = !deleted && !!resource?.value;
    const state = sourceState({ loaded, known: rows.length > 0, complete: !partial, error: deleted ? undefined : error,
      available: !deleted && !!id && ready.value });
    return { kind: "schedule", threadId: id, title, rows, error, state, count: countFromCut({ loaded, complete: !partial }, rows.length),
      canOpen: !!id && !deleted && ready.value && !!detail?.value && !detail.stale && !!resource?.value && !resource.stale,
      retryBusy: !!resource?.loading || !!detail?.loading,
      retry: !deleted && id && readFailed(error) ? () => {
        if (!ready.peek() || observed.peek() !== result || thread.peek() !== id || missingThread(handle?.detail.peek().error)) return;
        if (handle) handle.retryRead(detail?.error ? "thread" : "schedule");
        else scheduleAttempt.value = scheduleAttempt.peek() + 1;
      } : undefined };
  }

  function usageView(): HomeSourceView {
    const walk = usage.value, period = today.value;
    const state = walk?.state.value;
    const coverage = state?.coverage ?? EMPTY_COVERAGE;
    const totals = state?.summary ?? (state ? totalGroups([...state.groups.values()])?.conversation : undefined);
    const inconsistent = !!totals && splitParts(totals).inconsistent;
    const loaded = !!coverage.windows || !elapsed.value && ready.value;
    const known = totals?.input.known !== undefined || totals?.output.known !== undefined;
    const complete = !elapsed.value || !!state?.cutComplete && coverageComplete(coverage) && !state.capped;
    const error = state?.error;
    const displayed = state?.bounds ? { ...period, ...state.bounds } : period;
    const onCurrent = (action: () => void) => () => {
      if (walk && active.peek()?.sources.includes("usage") && usage.peek() === walk && ready.peek()) action();
    };
    return { kind: "usage", state: sourceState({ loaded, known, complete: complete && (known || !totals), error, available: ready.value }),
      coverage, period: displayed, asOf: state?.bounds?.until ?? (!elapsed.value && loaded ? period.until : undefined),
      input: tokenMetric(totals?.input, !complete, inconsistent), output: tokenMetric(totals?.output, !complete),
      capped: state?.capped, error, reading: state?.status === "loading", retryBusy: state?.retrying,
      refresh: walk && ready.value ? onCurrent(() => walk.refresh()) : undefined,
      retry: readFailed(error) && walk ? onCurrent(() => { void walk.retry(); }) : undefined,
      stop: walk && state?.status === "loading" ? onCurrent(() => walk.stop()) : undefined,
      continue: walk && state?.canContinue ? onCurrent(() => { void walk.continue(); }) : undefined };
  }

  return {
    view: computed<readonly HomeSourceView[]>(() => active.value?.sources.map(source =>
      source === "questions" ? questions() : source === "schedule" ? schedule() : usageView()) ?? []),
    close() { closed.value = true; usageDemand(); scheduleDemand(); },
  };
}
