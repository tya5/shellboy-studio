import { displayThreadTitle } from "../../../ui-core/src/threads";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { running } from "../system/connection-status";
import { CountPhrase, countFact, localCount } from "../system/components/StableValue";
import type { AnalyticsCell } from "../system/section/spec";
import { LargeThreads } from "./LargeThreads";
import { Disclosure } from "../system/components/Disclosure";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ANALYTICS_SECTIONS, analyticsSection, cacheRate, COMPACTION_ROWS, dayFacts, hourlyPeriod, periodBucket, DEFAULT_WEIGHTS, excludedUsageLabel, formatClock, formatDuration, formatRoute, formatTokens, groupEffective, groupIncomplete, meanInput, rankingParts, periodTotals, PERIODS, readWeights, formatDayKey, formatNumber,
  type AnalyticsSection, type AppModel, type DayFacts, type DesignContext, type Translate, type UsageGroup, type WalkState, type Weights,
} from "../../../ui-core/src";
import { Button, IconButton } from "../system/components/Button";
import { ButtonGroup } from "../system/components/ButtonGroup";
import { Chart, type ChartPoint, type ChartSeries } from "../system/components/Chart";
import { Section as TypedSection } from "../system/section/Section";
import type { PropertyValue, SectionState, ViewSpec } from "../system/section/spec";
import { countFromCut, SUBJECT_READY, subjectState, type CountEvidence } from "../../../ui-core/src/accepted-page";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { RankedBarLegend } from "../system/components/RankedBar";
import { Stat } from "../system/components/Stat";
import { SubView } from "../system/components/SubView";
import { type IconRole } from "../system/components/Icon";
import { IndexPane, MemoryPane, StoragePane } from "./Resources";
import { tokenAmount } from "./usage-label";

import { RollingOverview } from "./RollingOverview";
import { useThreadRows } from "./thread-rows";

const percent = (v: number): string => `${Math.round(v * 100)}%`;
/** A share too small to round to 0.1% says so, rather than reading as none. */
const shareText = (fraction: number): string => (fraction > 0 && fraction < 0.001 ? "<0.1" : String(Math.round(fraction * 1000) / 10));
const excludedNote = (t: Translate, n: number) => n ? excludedUsageLabel(t, n) : undefined;
const noteOf = (t: Translate, d: DayFacts): string | undefined => d.inconsistent ? t("common.inconsistent") : excludedNote(t, d.excluded) ?? (d.incomplete ? t("common.incomplete") : undefined);

function peakSummary(t: Translate, buckets: number, values: (number | undefined)[], format: (n: number) => string, lowerBound = false, hourly = false): string {
  const known = values.filter((v): v is number => v !== undefined);
  const value = known.length ? format(Math.max(...known)) : t("analytics.noValue");
  return t(hourly ? lowerBound && known.length ? "chart.hour.peakLowerBound" : "chart.hour.peak" : lowerBound && known.length ? "chart.ariaPeakLowerBound" : "chart.ariaPeak", { days: buckets, value });
}

function WalkNotice({ t, state, onStop, onContinue, onRetry }: { t: Translate; state: WalkState; onStop: () => void; onContinue: () => void; onRetry: () => void }) {
  const c = state.coverage;
  if (state.status === "loading")
    return <Notice actions={<Button variant="ghost" onClick={onStop}>{t("analytics.stop")}</Button>}>{t("analytics.walking", { n: c.windows + 1 })}</Notice>;
  if (state.status === "stopped")
    return <Notice tone="wait" actions={state.canContinue ? <Button variant="ghost" onClick={onContinue}>{t("analytics.continue")}</Button> : undefined}>{t("analytics.stopped", { n: c.windows })}</Notice>;
  if (state.status === "failed") {
    const refusal = state.error ? refusalWords(t, "read", state.error) : t("refusal.read");
    const words = c.windows > 0 ? t("refusal.joinSentences", { left: refusal, right: t("analytics.incomplete") }) : refusal;
    return <Notice tone="bad" actions={<Button variant="retry" state={state.retryBlocked ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : state.retrying ? running(t("common.loading")) : undefined} onClick={onRetry}>{t("analytics.retry")}</Button>}>{words}</Notice>;
  }
  return null;
}

function Weighting({ context }: { context: DesignContext }) {
  const t = context.model.t.value;
  const weights = context.prefs.value.weights;
  const [draft, setDraft] = useState<{ n: string; m: string }>({ n: String(weights.cached), m: String(weights.output) });
  const parse = (s: string): number | undefined => {
    const v = s.trim() === "" ? NaN : Number(s);
    return Number.isFinite(v) && v >= 0 ? v : undefined;
  };
  const invalid = parse(draft.n) === undefined || parse(draft.m) === undefined;
  const change = (next: { n: string; m: string }) => {
    setDraft(next);
    const cached = parse(next.n);
    const output = parse(next.m);
    context.updatePrefs(prefs => ({ weights: readWeights({ cached: cached ?? prefs.weights.cached, output: output ?? prefs.weights.output }) }));
  };
  return <>
    <TypedSection t={t} subject="analytics-weights" spec={{ title: t("weights.title"), state: SUBJECT_READY,
      headingAction: { kind: "action", label: t("weights.reset"), run: () => {
        setDraft({ n: String(DEFAULT_WEIGHTS.cached), m: String(DEFAULT_WEIGHTS.output) }); context.updatePrefs(() => ({ weights: DEFAULT_WEIGHTS }));
      } }, rows: [
        { family: "property", id: "n", label: t("weights.n"), value: { kind: "missing" }, editor: { kind: "decimal", draft: draft.n, min: 0, step: 0.05, input: n => change({ ...draft, n }) } },
        { family: "property", id: "m", label: t("weights.m"), value: { kind: "missing" }, editor: { kind: "decimal", draft: draft.m, min: 0, step: 0.5, input: m => change({ ...draft, m }) } },
      ],
    }} />
    <code>{t("weights.formula")}</code>
    {invalid ? <Notice tone="wait">{t("weights.invalid")}</Notice> : null}
    <div class="muted caption">{t("weights.note")}</div>
  </>;
}

function walkComplete(walk: WalkState): boolean {
  const c = walk.coverage;
  return walk.cutComplete === true && !walk.capped && !c.scopeIncomplete && c.excludedTime === 0 && c.unknownTimeCompactions === 0 && c.malformedCompactions === 0;
}

/** A walk that ended (stopped, failed or done with gaps) without the cut a section needs. */
const WALK_ENDED = "walk-ended-incomplete";

/** The model breakdown keeps its read groups; with none, a walk not yet past its first window is loading. */
export function modelUsageState(walk: Pick<WalkState, "status" | "groups">, complete: boolean): SectionState {
  const loaded = walk.groups.size > 0;
  return subjectState({ loaded, firstLoading: walk.status === "loading" || walk.status === "idle",
    emptyAllowed: !loaded && complete, readiness: walk.status === "failed" && !loaded && !complete ? "unavailable" : "ready" });
}

/** The ranking is decided only from a complete walk. */
export function rankingState(walk: Pick<WalkState, "status">, complete: boolean, rows: number): SectionState {
  return subjectState({ loaded: complete, firstLoading: walk.status === "loading", error: complete || walk.status === "loading" || walk.status === "failed" ? undefined : WALK_ENDED,
    emptyAllowed: complete && rows === 0, readiness: !complete && walk.status === "failed" ? "unavailable" : "ready" });
}

/** The detailed ranking shows the rows read so far; with none, only a complete walk is empty. */
export function usageDetailsState(walk: Pick<WalkState, "status">, complete: boolean, rows: number): SectionState {
  const loaded = rows > 0;
  return subjectState({ loaded, firstLoading: walk.status === "loading", error: loaded || complete || walk.status === "loading" || walk.status === "failed" ? undefined : WALK_ENDED,
    emptyAllowed: complete && !loaded, readiness: !loaded && !complete && walk.status === "failed" ? "unavailable" : "ready" });
}

/** Compaction events of one Thread: without a Thread or a started read there is no cut to wait for. */
export function compactionState(c: { readonly events: readonly unknown[]; readonly error?: unknown; readonly threadId?: string; readonly status: WalkState["status"] }): SectionState {
  const loaded = c.events.length > 0;
  const error = c.error ?? (!loaded && (!c.threadId || c.status === "idle") ? WALK_ENDED : undefined);
  return subjectState({ loaded, firstLoading: c.status === "loading" && error === undefined, error, emptyAllowed: !loaded, readiness: "ready" });
}

/**
 * A Thread's compaction events in the detailed ranking: a lower bound until the walk is complete, since windows not
 * yet read can add events to the Thread (#558 step 11, the one count that changed).
 */
export function usageEvents(compactions: number, complete: boolean): NonNullable<CountEvidence> {
  return countFromCut({ loaded: true, complete }, compactions);
}

function periodPlaceholder(t: Translate, walk: WalkState, complete: boolean): string {
  if (walk.status === "loading") return t("usage.aggregating");
  if (complete) return t("analytics.noValue");
  return t(walk.groups.size ? "usage.unfinished" : "analytics.notRead");
}

function usageColumns(t: Translate) {
  return [{ label: t("usage.input"), numeric: true }, { label: t("usage.cached"), numeric: true }, { label: t("usage.output"), numeric: true }];
}

function usageValues(parts: UsageGroup["conversation"], incomplete: boolean): PropertyValue[] {
  return [parts.input, parts.cached, parts.output].map(sum => ({
    kind: "tokens", known: sum.known, lowerBound: incomplete || sum.unknown > 0, inconsistent: sum.overflow,
  }));
}

function ModelUsage({ model, threadId, title, onClose }: { model: AppModel; threadId: string; title: string; onClose: () => void }) {
  const t = model.t.value;
  const i = model.insights;
  const period = i.period.value;
  const walk = useMemo(() => i.modelWalk(model.data.threadContext(threadId), period), [i, model, threadId, period, i.usageEpoch]);
  useEffect(() => { void walk.start(); return () => walk.reset(); }, [walk]);
  const state = walk.state.value;
  const label = t("usage.models", { thread: title });
  const complete = walkComplete(state);
  const display = modelUsageState(state, complete);
  const rows = [...state.groups.values()].map(g => ({ id: g.key, cells: [
    { kind: "scope", name: g.key } satisfies PropertyValue, ...usageValues(g.conversation, !complete),
  ] }));
  return <>
    <WalkNotice t={t} state={state} onStop={() => walk.stop()} onContinue={() => void walk.continue()} onRetry={() => void walk.retry()} />
    <Coverage language={model.lang.value} t={t} walk={state} source="usage.get group_by=model" />
    {state.capped ? <Notice tone="wait">{t("usage.unfinished")}</Notice> : null}
    <TypedSection t={t} language={model.lang.value} subject="analytics-model-usage" spec={{ title: label, state: display,
      headingAction: { kind: "icon", icon: "settings.close", label: t("usage.closeModels"), run: onClose },
      view: { kind: "analytics-table", columns: [t("usage.model"), ...usageColumns(t)], rows },
    }} />
  </>;
}

const RANK_METRICS = [
  { label: "ranking.excluding", parts: [0, 2] },
  { label: "ranking.total", parts: [0, 1, 2] },
  { label: "ranking.cached", parts: [1] },
  { label: "usage.summary", parts: [2] },
] as const;
const RANK_PARTS = ["ranking.other", "ranking.cached", "usage.summary"] as const;

function compactionLink(model: AppModel, threadId: string) {
  return <a class="nav-link" href={formatRoute({ view: "analytics", section: "compaction", threadId })}>{model.t.value("threads.show")}</a>;
}

function ByThread({ model, weights }: { model: AppModel; weights: Weights }) {
  const t = model.t.value;
  const i = model.insights;
  const walk = i.byThread.state.value;
  const [limit, setLimit] = useState(25);
  const [choice, choose] = useState(0);
  const [details, setDetails] = useState(false);
  const [selected, select] = useState<string>();
  const returnTo = useRef<string>();
  const detailBack = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const metric = RANK_METRICS[choice]!;
  const included: readonly number[] = metric.parts;
  const rows = [...walk.groups.values()].map(group => {
    const metrics = rankingParts(group);
    const values = metrics.map(metric => metric.value);
    const parts = values.map((value, index) => included.includes(index) ? value : 0);
    const known = metrics.filter((_, index) => included.includes(index));
    const sum = known.reduce((n, metric) => n + (metric.value ?? 0), 0);
    const hasUsage = known.some(metric => metric.value !== undefined && (metric === metrics[2] ? group.summaryRequests > 0 : group.requests > 0));
    const excluded = Math.max(metrics[0].excluded, metrics[1].excluded) + metrics[2].excluded;
    return { key: group.key, parts, sum: hasUsage && Number.isSafeInteger(sum) ? sum : undefined, values, excluded };
  }).sort((a, b) => (b.sum ?? -1) - (a.sum ?? -1) || a.key.localeCompare(b.key));
  const total = rows.reduce((n, row) => n + (row.sum ?? 0), 0);
  const complete = walkComplete(walk) && Number.isSafeInteger(total);
  const top = Math.max(1, rows[0]?.sum ?? 0);
  const found = rows.find(row => row.key === selected);
  // The rows on screen are read by ID; they are held while the ranking is complete (Studio issues 587, 612).
  const shown = useThreadRows(model.data, [...new Set([...rows.slice(0, limit), ...(found ? [found] : [])].map(row => row.key))], complete && !details);
  const nameOf = (key: string) => displayThreadTitle(t, shown.get(key)?.summary) || key;
  const detail = found && { ...found, title: nameOf(found.key) };
  useLayoutEffect(() => {
    if (selected) detailBack.current?.focus();
    else if (returnTo.current) {
      buttons.current.get(returnTo.current)?.focus();
      returnTo.current = undefined;
    }
  }, [selected]);
  const language = model.lang.value;
  const table: Extract<ViewSpec, { kind: "analytics-table" }> = detail ? {
    kind: "analytics-table", caption: detail.title, flat: true,
    columns: [t("ranking.part"), { label: t("ranking.tokens"), numeric: true }],
    rows: RANK_PARTS.map((part, index) => ({ id: part, cells: [{ kind: "scope", name: t(part) }, { kind: "tokens", known: detail.values[index], lowerBound: false }] })),
  } : {
    kind: "analytics-table", caption: t(metric.label), flat: true, centerRows: true, compact: true,
    columns: [{ label: t("ranking.rank"), numeric: true }, t("threads.thread"), "", { label: t("ranking.tokens"), numeric: true }, { label: t("ranking.share"), numeric: true }],
    rows: rows.slice(0, limit).map(({ key, parts, sum, excluded }, index) => { const title = nameOf(key); return { id: key, cells: [
      sum === undefined ? { kind: "missing" } : { kind: "exact", n: index + 1 },
      { kind: "table-action", label: title, accessibleLabel: t("ranking.open", { title }), excluded,
        buttonRef: node => { if (node) buttons.current.set(key, node); else buttons.current.delete(key); },
        run: () => { returnTo.current = key; select(key); } },
      sum === undefined ? { kind: "blank" } : { kind: "rank-bar", parts: parts.map(value => value ?? 0), max: top },
      { kind: "tokens", known: sum, lowerBound: excluded > 0 },
      sum === undefined ? { kind: "missing" } : { kind: "rank-share", value: sum, total },
    ] }; }),
  };
  return <>
    <PeriodHead model={model} section="threads" viewChoice={
      <ButtonGroup label={t("ranking.view")}>
        <Button variant="outline" aria-pressed={!details} onClick={() => setDetails(false)}>{t("ranking.viewRanking")}</Button>
        <Button variant="outline" aria-pressed={details} onClick={() => setDetails(true)}>{t("ranking.viewTable")}</Button>
      </ButtonGroup>
    } />
    {details ? <ThreadUsageDetails model={model} weights={weights} /> : <>
      <p class="muted caption">{t("ranking.note")}</p>
      <ButtonGroup label={t("ranking.metric")}>{RANK_METRICS.map((item, index) =>
        <Button variant="outline" key={item.label} aria-pressed={choice === index} onClick={() => choose(index)}>{t(item.label)}</Button>)}</ButtonGroup>
      <WalkNotice t={t} state={walk} onStop={() => i.byThread.stop()} onContinue={() => void i.byThread.continue()} onRetry={() => i.byThread.retry()} />
      <Coverage language={language} t={t} walk={walk} source="usage.get group_by=thread" />
      {complete && rows.length > 0 && (detail ? <>
        <div class="muted caption">{t("ranking.detail")}</div>
        {detail.excluded ? <p>{excludedNote(t, detail.excluded)}</p> : null}
      </> : <RankedBarLegend labels={RANK_PARTS.map((part, index) => included.includes(index) ? t(part) : undefined)} />)}
      <TypedSection t={t} language={language} subject="analytics-thread-ranking" spec={{ title: detail?.title ?? t("threads.heading"),
        state: rankingState(walk, complete, rows.length), view: table,
        more: complete && !detail && rows.length > limit ? { hidden: localCount(rows.length - limit), open: () => setLimit(limit + 25) } : undefined,
        headingAction: detail ? { kind: "action", label: t("ranking.back"), buttonRef: detailBack, run: () => select(undefined) } : undefined,
      }} />
      {complete && detail && <>
        {shown.get(detail.key) ? <a class="nav-link" href={formatRoute({ view: "conversation", threadId: detail.key })}>{detail.title}</a> : null}
        {compactionLink(model, detail.key)}
      </>}
    </>}
    {!details && detail && <ModelUsage model={model} threadId={detail.key} title={detail.title} onClose={() => select(undefined)} />}
  </>;
}

function ThreadUsageDetails({ model, weights }: { model: AppModel; weights: Weights }) {
  const t = model.t.value;
  const i = model.insights;
  const walk = i.byThread.state.value;
  const [limit, setLimit] = useState(25);
  const [selected, select] = useState<string>();
  const rows = [...walk.groups.values()].map(g => ({ g, effective: groupEffective(g, weights) }))
    .sort((a, b) => (b.effective.value ?? -1) - (a.effective.value ?? -1)).slice(0, limit);
  const shown = useThreadRows(model.data, [...new Set([...rows.map(row => row.g.key), ...(selected ? [selected] : [])])]);
  const nameOf = (key: string) => displayThreadTitle(t, shown.get(key)?.summary) ?? key.slice(0, 8);
  const complete = walkComplete(walk);
  const placeholder = periodPlaceholder(t, walk, complete);
  const view: Extract<ViewSpec, { kind: "analytics-table" }> = { kind: "analytics-table",
    centerRows: true,
    columns: [{ label: t("threads.thread"), name: true }, ...usageColumns(t), { label: t("series.effective"), numeric: true }, { label: t("series.cacheRate"), numeric: true }, { label: t("usage.summary") }, { label: t("threads.mean"), numeric: true }, { label: t("threads.max"), numeric: true }, { label: t("threads.events"), numeric: true }, { label: "" }],
    rows: rows.map(({ g, effective }) => {
      const rate = cacheRate(g.conversation, g.unknownPairs, g.cachePairs);
      const cells: AnalyticsCell[] = [
        { kind: "table-thread", name: nameOf(g.key), href: shown.get(g.key) ? formatRoute({ view: "conversation", threadId: g.key }) : undefined, incomplete: groupIncomplete(g) },
        ...usageValues(g.conversation, !complete),
        walk.status === "loading" || effective.value === undefined ? { kind: "scope", name: placeholder } : { kind: "tokens", known: effective.value, lowerBound: effective.lowerBound || !complete },
        { kind: "table-cache-rate", fraction: complete ? rate.value : undefined, missing: placeholder, excluded: rate.excluded },
        { kind: "table-summary", requests: g.summaryRequests, lowerBound: !complete, tokens: g.summaryRequests || !complete
          ? usageValues(g.summary, !complete).map((value, index) => ({ label: usageColumns(t)[index]!.label, value })) : undefined },
        { kind: "tokens", known: meanInput(g), lowerBound: false },
        { kind: "tokens", known: g.inputMax, lowerBound: false },
        { kind: "count-fact", fact: countFact(usageEvents(g.compactions, complete)) },
        { kind: "table-model-actions", thread: nameOf(g.key), show: () => select(g.key),
          compactionHref: formatRoute({ view: "analytics", section: "compaction", threadId: g.key }) },
      ];
      return { id: g.key, cells };
    }),
  };
  return <>
    <p class="muted caption">{t("threads.sub")}</p>
    {walk.capped ? <Notice tone="wait">{t("threads.groupsCapped")}</Notice> : null}
    <WalkNotice t={t} state={walk} onStop={() => i.byThread.stop()} onContinue={() => void i.byThread.continue()} onRetry={() => i.byThread.retry()} />
    <Coverage language={model.lang.value} t={t} walk={walk} source="usage.get group_by=thread" />
    <TypedSection t={t} language={model.lang.value} subject="analytics-thread-ranking" spec={{ title: t("threads.heading"), view,
      state: usageDetailsState(walk, complete, rows.length),
      more: walk.groups.size > limit ? { hidden: localCount(walk.groups.size - limit), open: () => setLimit(limit + 25) } : undefined,
    }} />
    {selected ? <ModelUsage model={model} threadId={selected} title={nameOf(selected)} onClose={() => select(undefined)} /> : null}
  </>;
}

function CompactionEffect({ model, weights }: { model: AppModel; weights: Weights }) {
  const t = model.t.value;
  const c = model.insights.compaction.value;
  const shown = useThreadRows(model.data, c.threadId ? [c.threadId] : []);
  const name = c.threadId ? (displayThreadTitle(t, shown.get(c.threadId)?.summary) ?? c.threadId.slice(0, 8)) : "";
  const state = compactionState(c);
  return <>
    {c.error && <Notice tone="bad">{refusalWords(t, "read", c.error)}</Notice>}
    <TypedSection t={t} language={model.lang.value} subject={c.threadId ? "analytics-compaction" : "analytics-compaction-no-thread"} spec={{
      title: t("compact.heading"), state,
      headingAction: { kind: "action", label: t("compact.other"), href: formatRoute({ view: "analytics", section: "threads" }) },
      view: { kind: "compaction-table", events: c.events, weights, dateKey: model.localDate },
    }} />
    {c.threadId && <p class="muted caption">{t("compact.sub", { thread: name, n: COMPACTION_ROWS })}</p>}
    {c.limited && <p class="muted caption">{t("compact.limited")}</p>}
    {c.more && <p class="muted caption">{t("compact.more")}</p>}
  </>;
}

const ICONS: Record<AnalyticsSection, IconRole> = { overview: "analytics.overview", tokens: "analytics.tokens", compaction: "analytics.compaction", threads: "analytics.threads", storage: "analytics.storage", memory: "analytics.memory", index: "analytics.index" };

type PeriodSection = Extract<AnalyticsSection, "overview" | "tokens" | "compaction" | "threads">;

function PeriodHead({ model, section, viewChoice }: { model: AppModel; section: PeriodSection; viewChoice?: ComponentChildren }) {
  const t = model.t.value;
  const i = model.insights;
  const rolling = i.period.value.kind === "rolling";
  const period = i.period.value;
  const walk = section === "threads" ? i.byThread.state.value : i.daily.state.value;
  const time = formatClock(walk.readAt, false, model.localDate.value, model.lang.value);
  const range = walk.suffix ? t("analytics.coveredRange", {
    from: formatClock(period.since, false, model.localDate.value, model.lang.value) ?? period.since,
    to: formatClock(period.until, false, model.localDate.value, model.lang.value) ?? period.until,
  }) : undefined;
  const description = [rolling ? undefined : `${t(`ana.sub.${section}`)} ${t("analytics.subtitle", { zone: period.zone })}`,
    time && t("analytics.asOf", { time }), range].filter(Boolean).join(" ");
  return (
    <PageHeader title={t(`ana.section.${section}`)} description={description} toolbar={(
      <div class="choice-row">
        <ButtonGroup label={t("analytics.period")}>
          {PERIODS.map((p) => (
            <Fragment key={p}>
              <Button variant="outline" aria-pressed={!rolling && i.period.value.days === p} onClick={() => i.setPeriod(p)}>
                {p === 1 ? t("analytics.today") : t("analytics.days", { n: p })}
              </Button>
              {p === 1 ? <Button variant="outline" aria-pressed={rolling} onClick={() => i.setRollingPeriod()}>{t("analytics.hours24")}</Button> : null}
            </Fragment>
          ))}
        </ButtonGroup>
        {viewChoice}
      </div>
    )} />
  );
}

function Coverage({ language, t, walk, source }: { language: string; t: Translate; walk: WalkState; source: ComponentChildren }) {
  const c = walk.coverage;

  // The counts describe the pages the walk read; they are shown only once it is done.
  const walked = (n: number) => countFact(countFromCut({ loaded: true, complete: walk.status === "done" }, n));
  const exclusions = ([
    [c.excludedTime, "analytics.excludedStarts"],
    [c.unknownTimeCompactions, "analytics.excludedSummaryStarts"],
    [c.malformedCompactions, "analytics.excludedMalformed"],
  ] as const).filter(([n]) => n > 0);

  return (
    <Disclosure class="muted caption">
      <summary>{t("analytics.details")}</summary>
      {walk.status === "done" ? <div>{walk.suffix ? `${t("analytics.suffixCoverage")} ` : ""}{<CountPhrase locale={language} pattern={t("analytics.covered", { ms: formatDuration(c.elapsedMs) })} facts={{ windows: walked(c.windows), requests: walked(c.matchedAttempts), compactions: walked(c.matchedCompactions) }} />}{" "}
      {c.scopeIncomplete ? t("usage.unfinished") : null}{" "}
      {exclusions.map(([n, key], i) => <Fragment key={key}>{i > 0 && " "}<CountPhrase locale={language} pattern={t(key)} facts={{ n: walked(n) }} /></Fragment>)}
      </div> : null}
      <div>{t("common.source", { source: "" })}<code>{source}</code></div>
    </Disclosure>
  );
}

function UsagePane({ context, section }: { context: DesignContext; section: "overview" | "tokens" | "compaction" }) {
  const model = context.model;
  const t = model.t.value;
  const language = model.lang.value;
  const i = model.insights;
  const weights = context.prefs.value.weights;
  const walk = i.daily.state.value;
  const period = i.period.value;
  const bucket = periodBucket(period);
  const hourly = bucket === "hour";
  const hours = hourly ? hourlyPeriod(period).hours : [];
  const partialHours = new Set(hours.filter(hour => hour.partial).map(hour => hour.key));
  const days = dayFacts(hourly ? hours.map(hour => hour.key) : period.dayKeys, walk.groups, weights);
  const totals = periodTotals(walk.groups, weights);
  // Nothing read yet isn't the same as the owner having no value.
  const notReported = walk.groups.size > 0 || walk.status === "done" ? t("analytics.noValue") : walk.status === "loading" ? t("common.loading") : t("analytics.notRead");
  const hasSomething = walk.groups.size > 0;
  const complete = walkComplete(walk);
  const statValue = (value: ComponentChildren) => walk.status === "loading"
    ? { pending: t("common.loading") }
    : { value: value ?? periodPlaceholder(t, walk, complete) };
  const parts: ChartSeries[] = [
    { id: "cached", label: t("series.cached"), tone: "2" },
    { id: "uncached", label: t("series.uncached"), tone: "1" },
    { id: "output", label: t("series.output"), tone: "3" },
  ];
  const point = (d: DayFacts, values: ChartPoint["values"], note = noteOf(t, d)): ChartPoint => ({
    key: d.key, label: hourly ? d.key.slice(11, 16) : formatDayKey(d.key, language), values,
    note: [partialHours.has(d.key) ? t("analytics.partialHour") : undefined, !complete && d.recorded ? t("usage.unfinished") : undefined, note].filter(Boolean).join("; ") || undefined,
  });
  const tokens = (n: number) => formatTokens(n);
  const exact = (n: number) => formatNumber(n, language, { maximumSignificantDigits: 21 });
  const common = { tableLabel: t("analytics.table"), categoryLabel: t(hourly ? "analytics.hour" : "analytics.day"), noData: notReported };
  const dailyParts = days.map(d => [d.cached, d.uncached, d.output]);
  const dailyTotals = dailyParts.map(values => values.some(v => v !== undefined) ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0) : undefined);
  const dailyLowerBound = !complete || days.some((d, index) => d.recorded && (d.incomplete || d.inconsistent || dailyParts[index]!.some(v => v === undefined)));

  const summaryCount = countFact(countFromCut({ loaded: walk.coverage.windows > 0, complete }, totals.summaryRequests));
  const summaryShare = complete && !totals.effectiveLowerBound && !totals.summaryEffectiveLowerBound
    && totals.summaryEffective !== undefined && totals.effective !== undefined && totals.effective > 0
    ? shareText(totals.summaryEffective / totals.effective) : undefined;
  const summaryStat = (
    <Stat
      label={t("stat.summary")}
      {...statValue(totals.summaryEffective !== undefined ? tokenAmount(t, totals.summaryEffective, language, totals.summaryEffectiveLowerBound || !complete) : undefined)}
      note={<>{summaryCount && <CountPhrase locale={language} lowerBound={value => t("usage.minimum", { value })} pattern={t("stat.summaryRequests")} facts={{ n: summaryCount }} />}{summaryShare !== undefined && <>{summaryCount && "; "}{t("stat.summaryShare", { share: summaryShare })}</>}</>}
    />
  );
  const eventsStat = <Stat label={t("stat.compactions")} {...statValue(hasSomething ? <CountPhrase locale={language} lowerBound={value => t("usage.minimum", { value })} pattern="{n}" facts={{ n: countFact(countFromCut({ loaded: true, complete }, totals.compactions)) }} /> : undefined)} note={t("stat.compactionsNote")} />;

  return (
    <>
      <PeriodHead model={model} section={section} />
      <WalkNotice t={t} state={walk} onStop={() => i.daily.stop()} onContinue={() => void i.daily.continue()} onRetry={() => i.daily.retry()} />
      <Coverage language={model.lang.value} t={t} walk={walk} source={<>usage.get group_by={bucket}{section === "overview" ? `, ${t("chart.effectiveLocal")}` : section === "compaction" ? "; compact.list" : ""}</>} />
      {complete && !hasSomething ? <Notice>{t("analytics.empty")}</Notice> : null}

      {section === "overview" ? (
        <>
          <div class="stats">
            <Stat label={t("stat.effective")} {...statValue(totals.effective !== undefined ? tokenAmount(t, totals.effective, language, totals.effectiveLowerBound || !complete) : undefined)} note={excludedNote(t, totals.excluded) ?? (totals.incomplete ? t("common.incomplete") : t("stat.effectiveNote"))} />
            <Stat label={t("stat.cacheRate")} {...statValue(complete && totals.rate.value !== undefined ? percent(totals.rate.value) : undefined)} note={excludedNote(t, totals.rate.excluded) ?? t("stat.cacheRateNote")} />
            {summaryStat}
            {eventsStat}
          </div>
          <Disclosure touchTarget>
            <summary>{t("weights.adjust")}</summary>
            <Weighting context={context} />
          </Disclosure>
          <Chart
            kind="columns"
            title={t(hourly ? "chart.hour.effective" : "chart.effective")}
            sub={t("chart.effectiveSub")}
            series={[{ id: "effective", label: t("series.effective"), tone: "neutral" }]}
            points={days.map(d => point(d, { effective: d.effective }))}
            format={tokens}
            exactFormat={exact}
            ariaSummary={t(hourly ? "chart.hour.effectiveAria" : "chart.effectiveAria", { summary: peakSummary(t, days.length, days.map(d => d.effective), exact, days.some(d => d.effectiveLowerBound), hourly) })}
            {...common}
          />
          {period.kind === "rolling" ? <RollingOverview context={context} /> : null}
        </>
      ) : null}

      {section === "tokens" && !(complete && !hasSomething) ? (
        <>
          <Chart
            kind="columns"
            title={t(hourly ? "chart.hour.daily" : "chart.daily")}
            sub={t("chart.dailySub")}
            series={parts}
            points={days.map((d) => point(d, { cached: d.cached, uncached: d.uncached, output: d.output }))}
            format={tokens}
            exactFormat={exact}
            ariaSummary={t(hourly ? "chart.hour.dailyAria" : "chart.dailyAria", { summary: peakSummary(t, days.length, dailyTotals, exact, dailyLowerBound, hourly) })}
            {...common}
          />
          <Chart
            kind="line"
            title={t(hourly ? "chart.hour.cache" : "chart.cache")}
            sub={t(hourly ? "chart.hour.cacheSub" : "chart.cacheSub")}
            series={[{ id: "rate", label: t("series.cacheRate"), tone: "2" }]}
            points={days.map(d => point(d, { rate: complete ? d.rate.value : undefined }, excludedNote(t, d.rate.excluded)))}
            format={percent}
            floorMax={1}
            ariaSummary={t(hourly ? "chart.hour.cacheAria" : "chart.cacheAria", { summary: peakSummary(t, days.length, days.map(d => complete ? d.rate.value : undefined), percent, false, hourly) })}
            {...common}
          />
        </>
      ) : null}

      {section === "compaction" ? (
        <>
          <div class="stats">
            {summaryStat}
            {eventsStat}
          </div>
          <div class="charts">
            <Chart
              kind="columns"
              title={t(hourly ? "chart.hour.summary" : "chart.summary")}
              sub={t(hourly ? "chart.hour.summarySub" : "chart.summarySub")}
              series={parts}
              points={days.map((d) => point(d, { cached: d.summaryCached, uncached: d.summaryUncached, output: d.summaryOutput }))}
              format={tokens}
              exactFormat={exact}
              ariaSummary={t(hourly ? "chart.hour.summaryAria" : "chart.summaryAria", { summary: peakSummary(t, days.length, days.map((d) => ([d.summaryCached, d.summaryUncached, d.summaryOutput].some(n => n !== undefined) ? (d.summaryCached ?? 0) + (d.summaryUncached ?? 0) + (d.summaryOutput ?? 0) : undefined)), exact, days.some(d => d.excluded > 0), hourly) })}
              {...common}
            />
            <Chart
              kind="columns"
              title={t(hourly ? "chart.hour.events" : "chart.events")}
              sub={t(hourly ? "chart.hour.eventsSub" : "chart.eventsSub")}
              series={[{ id: "events", label: t("series.compactions"), tone: "neutral" }]}
              points={days.map((d) => point(d, { events: d.recorded ? d.compactions : undefined }))}
              format={String}
              whole
              ariaSummary={t(hourly ? "chart.hour.eventsAria" : "chart.eventsAria", { summary: peakSummary(t, days.length, days.map((d) => (d.recorded ? d.compactions : undefined)), String, false, hourly) })}
              {...common}
            />
          </div>
          <CompactionEffect model={model} weights={weights} />
        </>
      ) : null}
    </>
  );
}

export function Analytics({ context }: { context: DesignContext }) {
  const [largeThreads, setLargeThreads] = useState(false);
  const model = context.model;
  const t = model.t.value;
  const section = analyticsSection(model.route.value);
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === "visible") model.insights.returnToAnalytics();
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [model]);
  return (
    <SubView view="analytics"
      title={t("view.analytics")}
      groupedNav
      items={ANALYTICS_SECTIONS.map((s) => ({ key: s, href: formatRoute({ view: "analytics", section: s }), role: ICONS[s], label: t(`ana.section.${s}`),
        group: t(s === "storage" || s === "memory" || s === "index" ? "ana.group.resources" : "ana.group.usage"), current: s === section }))}
    >
      {section === "overview" || section === "tokens" || section === "compaction" ? (
        <UsagePane context={context} section={section} />
      ) : section === "threads" ? (
        <ByThread model={model} weights={context.prefs.value.weights} />
      ) : section === "storage" ? (
        largeThreads ? <LargeThreads model={model} onBack={() => setLargeThreads(false)} /> : <StoragePane model={model} onLargeThreads={() => setLargeThreads(true)} />
      ) : section === "memory" ? (
        <MemoryPane model={model} />
      ) : (
        <IndexPane model={model} />
      )}
    </SubView>
  );
}
