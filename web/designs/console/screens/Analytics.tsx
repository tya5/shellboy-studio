import { LargeThreads } from "./LargeThreads";
import { CompactionInputCell, compactionKindLabel } from "./compaction-cells";
import { Disclosure } from "../system/components/Disclosure";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ANALYTICS_SECTIONS, analyticsSection, cacheRate, COMPACTION_ROWS, dayFacts, hourlyPeriod, periodBucket, DEFAULT_WEIGHTS, effectiveTokens, excludedUsageLabel, formatClock, formatDuration, formatRoute, formatTokens, groupEffective, groupIncomplete, meanInput, rankingParts, periodTotals, PERIODS, readWeights, formatDayKey, formatNumber,
  splitParts, type AnalyticsSection, type AppModel, type CompactionEvent, type DayFacts, type DesignContext, type Translate, type UsageGroup, type WalkState, type Weights,
} from "../../../ui-core/src";
import { Button, IconButton } from "../system/components/Button";
import { ButtonGroup } from "../system/components/ButtonGroup";
import { Chart, type ChartPoint, type ChartSeries } from "../system/components/Chart";
import { DataTable } from "../system/components/DataTable";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { RangeBar } from "../system/components/RangeBar";
import { RankedBar, RankedBarLegend } from "../system/components/RankedBar";
import { Section } from "../system/components/Section";
import { Stat } from "../system/components/Stat";
import { Tooltip } from "../system/components/Tooltip";
import { SubView } from "../system/components/SubView";
import { type IconRole } from "../system/components/Icon";
import { IndexPane, MemoryPane, StoragePane } from "./Resources";
import { tokenAmount, tokenTotal } from "./usage-label";
import { ClockTime } from "./clock-display";

import { RollingOverview } from "./RollingOverview";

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

function WalkNotice({ t, state, onStop, onContinue, onRetry, retryLabel }: { t: Translate; state: WalkState; onStop: () => void; onContinue: () => void; onRetry: () => void; retryLabel?: string }) {
  const c = state.coverage;
  if (state.status === "loading")
    return <Notice actions={<Button variant="ghost" onClick={onStop}>{t("analytics.stop")}</Button>}>{t("analytics.walking", { n: c.windows + 1 })}</Notice>;
  if (state.status === "stopped")
    return <Notice tone="wait" actions={state.canContinue ? <Button variant="ghost" onClick={onContinue}>{t("analytics.continue")}</Button> : undefined}>{t("analytics.stopped", { n: c.windows })}</Notice>;
  if (state.status === "failed")
    return <Notice tone="bad" actions={state.canContinue ? <Button variant="ghost" onClick={onContinue}>{t("analytics.continue")}</Button> : <Button variant="ghost" onClick={onRetry}>{retryLabel ?? t("common.refresh")}</Button>}>{t("analytics.failed", { message: state.error?.message ?? "" })}</Notice>;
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
    context.setPrefs({ weights: readWeights({ cached: cached ?? weights.cached, output: output ?? weights.output }) });
  };
  return (
    <Section title={t("weights.title")} sub={<span class="mono">{t("weights.formula")}</span>}>
      <div class="fieldrow">
        <Field label={t("weights.n")} type="number" min="0" step="0.05" inputMode="decimal" value={draft.n} onInput={(e) => change({ ...draft, n: e.currentTarget.value })} />
        <Field label={t("weights.m")} type="number" min="0" step="0.5" inputMode="decimal" value={draft.m} onInput={(e) => change({ ...draft, m: e.currentTarget.value })} />
        <Button variant="ghost" onClick={() => { setDraft({ n: String(DEFAULT_WEIGHTS.cached), m: String(DEFAULT_WEIGHTS.output) }); context.setPrefs({ weights: DEFAULT_WEIGHTS }); }}>{t("weights.reset")}</Button>
      </div>
      {invalid ? <Notice tone="wait">{t("weights.invalid")}</Notice> : null}
      <div class="muted caption">{t("weights.note")}</div>
    </Section>
  );
}

function walkComplete(walk: WalkState): boolean {
  const c = walk.coverage;
  return walk.status === "done" && !walk.capped && !c.scopeIncomplete && c.excludedTime === 0 && c.unknownTimeCompactions === 0 && c.malformedCompactions === 0;
}

function periodPlaceholder(t: Translate, walk: WalkState, complete: boolean): string {
  if (walk.status === "loading") return t("usage.aggregating");
  if (complete) return t("analytics.noValue");
  return t(walk.groups.size ? "usage.unfinished" : "analytics.notRead");
}

function usageColumns(t: Translate) {
  return [{ label: t("usage.input"), numeric: true }, { label: t("usage.cached"), numeric: true }, { label: t("usage.output"), numeric: true }];
}

function usageCells(t: Translate, language: string, parts: UsageGroup["conversation"], incomplete: boolean) {
  return [parts.input, parts.cached, parts.output].map(sum => tokenTotal(t, sum, incomplete, language));
}

function ModelUsage({ model, threadId, title, onClose, nested = false }: { model: AppModel; threadId: string; title: string; onClose: () => void; nested?: boolean }) {
  const t = model.t.value;
  const i = model.insights;
  const period = i.period.value;
  const walk = useMemo(() => i.modelWalk(model.data.threadContext(threadId), period), [i, model, threadId, period, i.usageEpoch]);
  useEffect(() => { void walk.start(); return () => walk.reset(); }, [walk]);
  const state = walk.state.value;
  const label = t("usage.models", { thread: title });
  const content = <>
    <WalkNotice t={t} state={state} onStop={() => walk.stop()} onContinue={() => void walk.continue()} onRetry={() => void walk.start()} />
    <Coverage language={model.lang.value} t={t} walk={state} source="usage.get group_by=model" />
    {state.capped ? <Notice tone="wait">{t("usage.unfinished")}</Notice> : null}
    {state.groups.size ? <DataTable caption={label} columns={[{ label: t("usage.model") }, ...usageColumns(t)]}
      rows={[...state.groups.values()].map(g => ({ key: g.key, cells: [g.key, ...usageCells(t, model.lang.value, g.conversation, !walkComplete(state))] }))} />
      : walkComplete(state) ? <Notice>{t("analytics.empty")}</Notice> : null}
  </>;
  return nested ? <><div class="band"><h4 class="subhead">{label}</h4><IconButton glyph="settings.close" label={t("usage.closeModels")} onClick={onClose} /></div>
    <div class="muted caption">{t("usage.modelScope")}</div>{content}</>
    : <Section title={label} sub={t("usage.modelScope")} actions={<IconButton glyph="settings.close" label={t("usage.closeModels")} onClick={onClose} />}>{content}</Section>;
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
  const threadRows = model.rowById.value;
  const [limit, setLimit] = useState(25);
  const [choice, choose] = useState(0);
  const [details, setDetails] = useState(false);
  const [selected, select] = useState<string>();
  const returnTo = useRef<string>();
  const detailBack = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const metric = RANK_METRICS[choice]!;
  const included: readonly number[] = metric.parts;
  const nameOf = (key: string) => threadRows.get(key)?.summary.title || key;
  const rows = [...walk.groups.values()].map(group => {
    const metrics = rankingParts(group);
    const values = metrics.map(metric => metric.value);
    const parts = values.map((value, index) => included.includes(index) ? value : 0);
    const known = metrics.filter((_, index) => included.includes(index));
    const sum = known.reduce((n, metric) => n + (metric.value ?? 0), 0);
    const hasUsage = known.some(metric => metric.value !== undefined && (metric === metrics[2] ? group.summaryRequests > 0 : group.requests > 0));
    const excluded = Math.max(metrics[0].excluded, metrics[1].excluded) + metrics[2].excluded;
    return { key: group.key, title: nameOf(group.key), parts, sum: hasUsage && Number.isSafeInteger(sum) ? sum : undefined, values, excluded };
  }).sort((a, b) => (b.sum ?? -1) - (a.sum ?? -1) || a.key.localeCompare(b.key));
  const total = rows.reduce((n, row) => n + (row.sum ?? 0), 0);
  const complete = walkComplete(walk) && Number.isSafeInteger(total);
  const top = Math.max(1, rows[0]?.sum ?? 0);
  const detail = rows.find(row => row.key === selected);
  useLayoutEffect(() => {
    if (selected) detailBack.current?.focus();
    else if (returnTo.current) {
      buttons.current.get(returnTo.current)?.focus();
      returnTo.current = undefined;
    }
  }, [selected]);
  return <>
    <PeriodHead model={model} section="threads" />
    <Button variant="ghost" aria-pressed={details} onClick={() => setDetails(!details)}>{t("ranking.detailed")}</Button>
    {details ? <ThreadUsageDetails model={model} weights={weights} /> : <Section title={t("threads.heading")} sub={t("ranking.note")}>
      <ButtonGroup label={t("ranking.metric")}>{RANK_METRICS.map((item, index) =>
        <Button key={item.label} aria-pressed={choice === index} onClick={() => choose(index)}>{t(item.label)}</Button>)}</ButtonGroup>
      <WalkNotice t={t} state={walk} onStop={() => i.byThread.stop()} onContinue={() => void i.byThread.continue()} onRetry={() => void i.byThread.start()} />
      <Coverage language={model.lang.value} t={t} walk={walk} source="usage.get group_by=thread" />
      {!complete ? <Notice tone="wait">{t(walk.status === "loading" ? "usage.aggregating" : "ranking.unavailable")}</Notice> :
        !rows.length ? <Notice>{t("threads.none")}</Notice> : detail ? <>
          <div class="band"><h4 class="subhead">{detail.title}</h4><Button variant="ghost" buttonRef={detailBack} onClick={() => select(undefined)}>{t("ranking.back")}</Button></div>
          <div class="muted caption">{t("ranking.detail")}</div>
          {detail.excluded ? <p>{excludedNote(t, detail.excluded)}</p> : null}
          <DataTable flat caption={detail.title} columns={[{ label: t("ranking.part") }, { label: t("ranking.tokens"), numeric: true }]}
            rows={RANK_PARTS.map((part, index) => ({ key: part, cells: [t(part), detail.values[index] === undefined ? t("analytics.noValue") : tokenAmount(t, detail.values[index], model.lang.value)] }))} />
          {threadRows.has(detail.key) ? <a class="nav-link" href={formatRoute({ view: "conversation", threadId: detail.key })}>{detail.title}</a> : null}
          {compactionLink(model, detail.key)}
          <ModelUsage model={model} threadId={detail.key} title={detail.title} onClose={() => select(undefined)} nested />
        </> : <>
          <RankedBarLegend labels={RANK_PARTS.map((part, index) => included.includes(index) ? t(part) : undefined)} />
          <DataTable flat centerRows compact caption={t(metric.label)} columns={[
            { label: t("ranking.rank"), numeric: true }, { label: t("threads.thread") }, { label: "" },
            { label: t("ranking.tokens"), numeric: true }, { label: t("ranking.share"), numeric: true },
          ]} rows={rows.slice(0, limit).map(({ key, title, parts, sum, excluded }, index) => ({ key, cells: [sum === undefined ? "—" : index + 1,
            <><Tooltip label={title}><Button variant="ghost" aria-label={t("ranking.open", { title })} buttonRef={node => { if (node) buttons.current.set(key, node); else buttons.current.delete(key); }}
              onClick={() => { returnTo.current = key; select(key); }}>{title}</Button></Tooltip>{excluded ? <div class="muted caption">{excludedNote(t, excluded)}</div> : null}</>,
            sum === undefined ? null : <RankedBar parts={parts.map(value => value ?? 0)} max={top} />,
            sum === undefined ? t("analytics.noValue") : tokenAmount(t, sum, model.lang.value, excluded > 0), total === 0 || sum === undefined ? t("analytics.noValue") : sum === 0 ? "0%" : `${shareText(sum / total)}%`,
          ] }))} />
          {rows.length > limit ? <Button variant="ghost" onClick={() => setLimit(limit + 25)}>{t("usage.moreRows")}</Button> : null}
        </>}
    </Section>}
  </>;
}

function ThreadUsageDetails({ model, weights }: { model: AppModel; weights: Weights }) {
  const t = model.t.value;
  const i = model.insights;
  const walk = i.byThread.state.value;
  const threadRows = model.rowById.value;
  const [limit, setLimit] = useState(25);
  const [selected, select] = useState<string>();
  const rows = [...walk.groups.values()].map(g => ({ g, effective: groupEffective(g, weights) }))
    .sort((a, b) => (b.effective.value ?? -1) - (a.effective.value ?? -1)).slice(0, limit);
  const nameOf = (key: string) => threadRows.get(key)?.summary.title ?? key.slice(0, 8);
  const complete = walkComplete(walk);
  const placeholder = periodPlaceholder(t, walk, complete);
  return <>
    <Section title={t("threads.heading")} sub={t("threads.sub")}>
      {walk.capped ? <Notice tone="wait">{t("threads.groupsCapped")}</Notice> : null}
      <WalkNotice t={t} state={walk} onStop={() => i.byThread.stop()} onContinue={() => void i.byThread.continue()} onRetry={() => void i.byThread.start()} />
      <Coverage language={model.lang.value} t={t} walk={walk} source="usage.get group_by=thread" />
      {rows.length > 0 ? <DataTable caption={t("threads.heading")}
        columns={[{ label: t("threads.thread") }, ...usageColumns(t), { label: t("series.effective"), numeric: true }, { label: t("series.cacheRate"), numeric: true }, { label: t("usage.summary") }, { label: t("threads.mean"), numeric: true }, { label: t("threads.max"), numeric: true }, { label: t("threads.events"), numeric: true }, { label: "" }]}
        rows={rows.map(({ g, effective }) => {
          const rate = cacheRate(g.conversation, g.unknownPairs, g.cachePairs);
          const mean = meanInput(g);
          const count = t("usage.requests");
          const requests = formatNumber(g.summaryRequests, model.lang.value);
          const summary = g.summaryRequests || !complete ? <>
            {usageCells(t, model.lang.value, g.summary, !complete).map((value, index) => <div key={index}>{usageColumns(t)[index]!.label}: {value}</div>)}
            <div>{count}: {complete ? requests : t("usage.minimum", { value: requests })}</div>
          </> : `${count}: ${requests}`;
          return { key: g.key, cells: [
            <>{threadRows.has(g.key) ? <a class="nav-link" href={formatRoute({ view: "conversation", threadId: g.key })}>{nameOf(g.key)}</a> : <span class="mono">{nameOf(g.key)}</span>}
              {groupIncomplete(g) ? <div class="muted caption">{t("common.incomplete")}</div> : null}</>,
            ...usageCells(t, model.lang.value, g.conversation, !complete), walk.status === "loading" || effective.value === undefined ? placeholder : tokenAmount(t, effective.value, model.lang.value, effective.lowerBound || !complete), <>{!complete || rate.value === undefined ? placeholder : percent(rate.value)}{rate.excluded ? <div class="muted caption">{excludedNote(t, rate.excluded)}</div> : null}</>, summary,
            mean !== undefined ? tokenAmount(t, mean, model.lang.value) : t("analytics.noValue"),
            g.inputMax !== undefined ? tokenAmount(t, g.inputMax, model.lang.value) : t("analytics.noValue"), formatNumber(g.compactions, model.lang.value),
            <><Button variant="ghost" aria-pressed={selected === g.key} aria-label={`${t("usage.showModels")}: ${nameOf(g.key)}`} onClick={() => select(selected === g.key ? undefined : g.key)}>{t("usage.showModels")}</Button>
              {compactionLink(model, g.key)}</>,
          ] };
        })} />  : complete ? <div class="muted">{t("threads.none")}</div> : null}
      {walk.groups.size > limit ? <Button variant="ghost" onClick={() => setLimit(limit + 25)}>{t("usage.moreRows")}</Button> : null}
    </Section>
    {selected ? <ModelUsage model={model} threadId={selected} title={nameOf(selected)} onClose={() => select(undefined)} /> : null}
  </>;
}

const REASON: Record<string, Parameters<Translate>[0]> = { proactive_threshold: "compact.proactive", failure: "compact.failure" };

function Effect({ t, e, max, shared, language }: { t: Translate; language: string; e: CompactionEvent; max: number; shared: boolean }) {
  const input = <CompactionInputCell t={t} event={e} language={language} />;
  if (!e.triggerApplies && !e.afterApplies) return <span class="muted">{input}</span>;
  return (
    <>
      <div class="mono">
        {input}
      </div>
      {e.triggerInput !== undefined && e.afterInput !== undefined ? <RangeBar from={e.triggerInput} to={e.afterInput} max={max} aria={t("compact.aria", { from: e.triggerInput, to: e.afterInput })} /> : null}
      {!e.triggerApplies ? <div class="muted caption">{t("compact.manual")}</div> : null}
      {shared ? <div class="muted caption">{t("compact.shared")}</div> : null}
    </>
  );
}

function CompactionEffect({ model, weights }: { model: AppModel; weights: Weights }) {
  const t = model.t.value;
  const c = model.insights.compaction.value;
  const threadRows = model.rowById.value;
  const name = c.threadId ? (threadRows.get(c.threadId)?.summary.title ?? c.threadId.slice(0, 8)) : "";
  return (
    <Section title={t("compact.heading")} sub={c.threadId ? t("compact.sub", { thread: name, n: COMPACTION_ROWS }) : t("compact.noThread")} actions={<a class="nav-link" href={formatRoute({ view: "analytics", section: "threads" })}>{t("compact.other")}</a>}>
      {c.error ? <Notice tone="bad">{t("common.readError", { message: c.error.message })}</Notice> : null}
      {c.status === "loading" ? <div class="muted">{t("common.loading")}</div> : null}
      {c.threadId && c.status === "idle" ? <div class="muted">{t("analytics.notRead")}</div> : null}
      {c.status === "done" && c.events.length === 0 ? <div class="muted">{t("compact.none")}</div> : null}
      {c.events.length > 0 ? <CompactionEffectTable t={t} events={c.events} weights={weights} dateKey={model.localDate} language={model.lang.value} /> : null}
      {c.limited ? <div class="muted caption">{t("compact.limited")}</div> : null}
      {c.more ? <div class="muted caption">{t("compact.more")}</div> : null}
    </Section>
  );
}

export function CompactionEffectTable({ t, events, weights, dateKey, language }: {
  t: Translate; events: readonly CompactionEvent[]; weights: Weights;
  dateKey: AppModel["localDate"]; language: AppModel["lang"]["value"];
}) {
  const max = Math.max(0, ...events.flatMap((e) => [e.triggerInput ?? 0, e.afterInput ?? 0]));
  const attempts = new Map<string, number>();
  for (const e of events) if (e.afterAttempt) attempts.set(e.afterAttempt, (attempts.get(e.afterAttempt) ?? 0) + 1);
  return (
    <DataTable
      caption={t("compact.heading")}
      columns={[{ label: t("compact.at") }, { label: t("compact.kind") }, { label: t("compact.effect") }, { label: t("compact.cost"), numeric: true }]}
      rows={events.map((e) => {
        const split = e.summary ? splitParts(e.summary) : undefined;
        const effective = e.summary ? effectiveTokens(e.summary, weights) : undefined;
        const kind = compactionKindLabel(t, e.kind);
        const reason = e.reason ? REASON[e.reason] : undefined;
        return {
          key: e.id,
          cells: [
            <span class="mono">{e.at ? <ClockTime dateKey={dateKey} at={e.at} language={language} /> : t("analytics.noValue")}</span>,
            <>
              {kind ?? <span class="mono">{e.kind}</span>}
              {reason ? <div class="muted caption">{t(reason)}</div> : null}
              {e.state ? <div class="muted caption mono">{e.state}</div> : null}
            </>,
            <Effect t={t} e={e} language={language} max={max} shared={!!e.afterAttempt && (attempts.get(e.afterAttempt) ?? 0) > 1} />,
            split && effective !== undefined ? (
              <>
                {tokenAmount(t, effective, language)}
                <div class="muted caption">{t("compact.costNote", { requests: formatNumber(e.summaryRequests ?? 0, language) })}</div>
              </>
            ) : (
              <span class="muted">{t("analytics.noValue")}</span>
            ),
          ],
        };
      })}
    />
  );
}

const ICONS: Record<AnalyticsSection, IconRole> = { overview: "analytics.overview", tokens: "analytics.tokens", compaction: "analytics.compaction", threads: "analytics.threads", storage: "analytics.storage", memory: "analytics.memory", index: "analytics.index" };

type PeriodSection = Extract<AnalyticsSection, "overview" | "tokens" | "compaction" | "threads">;

function PeriodHead({ model, section }: { model: AppModel; section: PeriodSection }) {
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
              <Button aria-pressed={!rolling && i.period.value.days === p} onClick={() => i.setPeriod(p)}>
                {p === 1 ? t("analytics.today") : t("analytics.days", { n: p })}
              </Button>
              {p === 1 ? <Button aria-pressed={rolling} onClick={() => i.setRollingPeriod()}>{t("analytics.hours24")}</Button> : null}
            </Fragment>
          ))}
        </ButtonGroup>
      </div>
    )} />
  );
}

function Coverage({ language, t, walk, source }: { language: string; t: Translate; walk: WalkState; source: ComponentChildren }) {
  const c = walk.coverage;

  const exclusions = [
    c.excludedTime > 0 && t("analytics.excludedStarts", { n: formatNumber(c.excludedTime, language) }),
    c.unknownTimeCompactions > 0 && t("analytics.excludedSummaryStarts", { n: formatNumber(c.unknownTimeCompactions, language) }),
    c.malformedCompactions > 0 && t("analytics.excludedMalformed", { n: formatNumber(c.malformedCompactions, language) }),
  ].filter(Boolean).join(" ");

  return (
    <Disclosure class="muted caption">
      <summary>{t("analytics.details")}</summary>
      {walk.status === "done" ? <div>{walk.suffix ? `${t("analytics.suffixCoverage")} ` : ""}{t("analytics.covered", { windows: formatNumber(c.windows, language), ms: formatDuration(c.elapsedMs), requests: formatNumber(c.matchedAttempts, language), compactions: formatNumber(c.matchedCompactions, language) })}{" "}
      {c.scopeIncomplete ? t("usage.unfinished") : null}{" "}
      {exclusions}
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
    note: [partialHours.has(d.key) ? t("analytics.partialHour") : undefined, !complete && d.recorded ? t("usage.unfinished") : undefined, note].filter(Boolean).join(" · ") || undefined,
  });
  const tokens = (n: number) => formatTokens(n);
  const exact = (n: number) => formatNumber(n, language, { maximumSignificantDigits: 21 });
  const common = { tableLabel: t("analytics.table"), categoryLabel: t(hourly ? "analytics.hour" : "analytics.day"), noData: notReported };
  const dailyParts = days.map(d => [d.cached, d.uncached, d.output]);
  const dailyTotals = dailyParts.map(values => values.some(v => v !== undefined) ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0) : undefined);
  const dailyLowerBound = !complete || days.some((d, index) => d.recorded && (d.incomplete || d.inconsistent || dailyParts[index]!.some(v => v === undefined)));

  const summaryCount = walk.coverage.windows > 0 ? formatNumber(totals.summaryRequests, language) : undefined;
  const summaryShare = complete && !totals.effectiveLowerBound && !totals.summaryEffectiveLowerBound
    && totals.summaryEffective !== undefined && totals.effective !== undefined && totals.effective > 0
    ? shareText(totals.summaryEffective / totals.effective) : undefined;
  const summaryStat = (
    <Stat
      label={t("stat.summary")}
      {...statValue(totals.summaryEffective !== undefined ? tokenAmount(t, totals.summaryEffective, language, totals.summaryEffectiveLowerBound || !complete) : undefined)}
      note={[
        summaryCount !== undefined ? t("stat.summaryRequests", { n: complete ? summaryCount : t("usage.minimum", { value: summaryCount }) }) : undefined,
        summaryShare !== undefined ? t("stat.summaryShare", { share: summaryShare }) : undefined,
      ].filter(Boolean).join(" · ") || undefined}
    />
  );
  const eventsStat = <Stat label={t("stat.compactions")} {...statValue(hasSomething ? complete ? formatNumber(totals.compactions, language) : t("usage.minimum", { value: formatNumber(totals.compactions, language) }) : undefined)} note={t("stat.compactionsNote")} />;

  return (
    <>
      <PeriodHead model={model} section={section} />
      <WalkNotice t={t} state={walk} onStop={() => i.daily.stop()} onContinue={() => void i.daily.continue()} onRetry={() => i.daily.start()} retryLabel={t("analytics.retry")} />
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
