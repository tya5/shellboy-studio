import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { HUMAN_PAGE_LIMIT, type OpError, type Outcome, type PendingAdapter, type PendingItem, type ShellboyData } from "../../data/src";
import type { ShellDefinition } from "../../data/src/schedules";
import { countFromCut, readFailed, subjectState, type CountEvidence, type SubjectState } from "./accepted-page";
import { EMPTY_COVERAGE, periodOf, splitParts, totalGroups, type Period, type Sum, type WalkCoverage } from "./analytics";
import { parseTime } from "./format";
import type { HomeSource } from "./home-profile";
import { coverageComplete, UsageWalk, type WalkState } from "./insights";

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
  | { readonly kind: "schedule"; readonly threadId?: string; readonly title?: string; readonly rows: readonly ScheduleRow[]; readonly canOpen: boolean }
  | { readonly kind: "usage"; readonly input?: Sum; readonly output?: Sum; readonly inconsistent: boolean;
      readonly period: Period; readonly asOf?: string; readonly coverage: WalkCoverage;
      readonly capped?: boolean; readonly reading: boolean; readonly refresh?: () => void; readonly stop?: () => void; readonly continue?: () => void }
);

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
  const attempt = signal(0);
  const usage = signal<{ walk: UsageWalk; period: Period; previous?: AcceptedUsage }>();
  let previous: AcceptedUsage | undefined;
  const usageDemand = effect(() => {
    const key = usageDay.value;
    attempt.value;
    if (!key || !elapsed.value) return;
    const period = today.peek();
    let replaced = false;
    const retained = previous;
    const walk = new UsageWalk(data.operations, "hour", period, undefined, notify => data.observePageTransport(event => {
      if (event === "owner-moved" || usageDay.peek() !== key) { notify("unavailable"); return; }
      if (event === "owner-replaced" || event === "returned") {
        replaced = event === "owner-replaced";
        attempt.value = attempt.peek() + 1;
        return;
      }
      notify(event);
    }));
    usage.value = { walk, period, previous: retained };
    void untracked(() => walk.start());
    return () => {
      previous = !replaced && usageDay.peek() === key && elapsed.peek()
        ? accepted(walk.state.peek(), period) ?? retained : undefined;
      walk.reset();
      usage.value = undefined;
    };
  });

  function questions(): HomeSourceView {
    const rows = inbox.items.value;
    const complete = inbox.complete?.value === true;
    const loaded = inbox.loaded?.value ?? rows.length > 0;
    const error = inbox.error?.value;
    const state = subjectState({ loaded, firstLoading: inbox.loading?.value ?? !loaded, error,
      emptyAllowed: loaded && complete && rows.length === 0, readiness: ready.value ? "ready" : unavailable });
    return { kind: "questions", rows: rows.slice(0, HUMAN_PAGE_LIMIT), count: countFromCut({ loaded, complete }, rows.length),
      canOpen: ready.value,
      more: !complete || rows.length > HUMAN_PAGE_LIMIT, state: state === "ready" && !complete ? "partial" : state,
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
    const error = result?.ok === false ? result.error : detail?.error && !detail.value ? detail.error : resource?.error;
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
    const state = deleted || !id ? unavailable : subjectState({ loaded: !!resource?.value, firstLoading: !resource?.value && !error,
      emptyAllowed: !partial && rows.length === 0, error, readiness: ready.value ? "ready" : unavailable });
    return { kind: "schedule", threadId: id, title, rows, error, state: state === "ready" && partial ? "partial" : state,
      canOpen: !!id && !deleted && ready.value && !!detail?.value && !detail.stale && !resource?.stale,
      retryBusy: !!resource?.loading || !!detail?.loading,
      retry: !deleted && id && readFailed(error) ? () => {
        if (!ready.peek() || observed.peek() !== result || thread.peek() !== id || missingThread(handle?.detail.peek().error)) return;
        if (handle) handle.retryRead(detail?.error && !detail.value ? "thread" : "schedule");
        else scheduleAttempt.value = scheduleAttempt.peek() + 1;
      } : undefined };
  }

  function usageView(): HomeSourceView {
    const current = usage.value, period = today.value;
    const sameDay = current?.period.since === period.since && current.period.zone === period.zone;
    const walk = sameDay && elapsed.value ? current.walk : undefined;
    const state = walk?.state.value;
    const cut = (current && walk ? accepted(state, current.period) ?? current.previous : undefined);
    const coverage = cut?.coverage ?? EMPTY_COVERAGE;
    const totals = totalGroups([...cut?.groups.values() ?? []])?.conversation;
    const inconsistent = !!totals && splitParts(totals).inconsistent;
    const partial = state?.status === "stopped" && !cut || !!cut && (!cut.cutComplete || !coverageComplete(coverage) || !!cut.capped || inconsistent ||
      (!!cut.groups.size && [totals?.input, totals?.output].some(sum => sum?.known === undefined || !!sum.unknown || sum.overflow)));
    const error = state?.error;
    const loaded = !!cut || !elapsed.value && ready.value;
    const subject = subjectState({ loaded, firstLoading: !loaded && (!state || state.status === "loading" || state.status === "idle"),
      error, emptyAllowed: loaded && !partial && !cut?.groups.size, readiness: ready.value ? "ready" : unavailable });
    const onCurrent = (action: () => void) => () => {
      if (active.peek()?.sources.includes("usage") && usage.peek() === current && ready.peek() &&
        today.peek().since === period.since && today.peek().zone === period.zone) action();
    };
    return { kind: "usage", state: subject === "ready" && partial ? "partial" : subject, coverage, inconsistent,
      period: cut?.period ?? (walk && current ? current.period : period),
      asOf: cut?.readAt ?? cut?.period.until ?? (!elapsed.value && loaded ? period.until : undefined),
      input: totals?.input, output: totals?.output, capped: cut?.capped, error, reading: state?.status === "loading", retryBusy: state?.retrying,
      refresh: ready.value ? onCurrent(() => { attempt.value = attempt.peek() + 1; }) : undefined,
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

type AcceptedUsage = WalkState & { period: Period };
function accepted(state: WalkState | undefined, period: Period): AcceptedUsage | undefined {
  return state?.coverage.windows ? { ...state, period } : undefined;
}
