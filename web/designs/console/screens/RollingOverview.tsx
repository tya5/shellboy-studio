import { displayThreadTitle } from "../../../ui-core/src/threads";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { running } from "../system/connection-status";
import { CountPhrase, countFact, localCount } from "../system/components/StableValue";
import { Disclosure } from "../system/components/Disclosure";
import { excludedUsageLabel, formatRoute, hourlyTotals, usageChange, type AppModel, type DesignContext, type Translate } from "../../../ui-core/src";
import { Button, IconButton } from "../system/components/Button";
import { Chart } from "../system/components/Chart";
import { Notice } from "../system/components/Notice";
import { Stat } from "../system/components/Stat";
import { useState } from "preact/hooks";
import { Field } from "../system/components/Field";
import { Section } from "../system/section/Section";
import type { SectionState, ViewSpec } from "../system/section/spec";
import { countFromCut, subjectState } from "../../../ui-core/src/accepted-page";
import { useThreadRows } from "./thread-rows";

const localLabel = (time: string, exact = false) => time.slice(exact ? 0 : 5, exact ? -6 : 16).replace("T", " ");

export function RollingOverview({ context }: { context: DesignContext }) {
  const { model } = context;
  const t = model.t.value;
  const rolling = model.insights.rolling;
  const cut = rolling.displayed.value;
  if (!cut) return <Notice>{t("analytics.notRead")}</Notice>;
  const { interval, walk, selection, partial: cutIncomplete } = cut;
  const drilldown = model.insights.bucketDrilldown.value;
  const hours = interval.hours;
  const display = (n: number | undefined) => n === undefined ? t("analytics.noValue") : n.toLocaleString(model.lang.value);
  const facts = hours.map(h => {
    const group = walk.groups.get(h.key);
    const value = group && Number.isSafeInteger(group.requests) ? group.requests : undefined;
    return { ...h, value };
  });
  const totals = hourlyTotals(hours.flatMap(h => {
    const group = walk.groups.get(h.key);
    return group ? [group] : [];
  }));
  const comparing = rolling.comparison.enabled.value;
  const prior = rolling.comparison.walk.state.value;
  const priorInterval = rolling.comparison.interval.value;
  const aligned = priorInterval?.until === interval.since && priorInterval.zone === interval.zone &&
    Date.parse(priorInterval.until) - Date.parse(priorInterval.since) === Date.parse(interval.until) - Date.parse(interval.since);
  const bothComplete = comparing && !cutIncomplete && aligned && prior.status === "done" &&
    !prior.coverage.scopeIncomplete && prior.coverage.excludedTime === 0;
  const bothEmpty = bothComplete && !walk.groups.size && !prior.groups.size;
  const baseline = bothComplete ? hourlyTotals(priorInterval.hours.flatMap(h => {
    const group = prior.groups.get(h.key);
    return group ? [group] : [];
  })) : undefined;
  const requestsDelta = baseline ? usageChange(totals.requests, baseline.requests) : undefined;
  const inputDelta = baseline && !baseline.excluded && !totals.excluded ? usageChange(totals.uncached, baseline.uncached) : undefined;
  const cacheDelta = totals.excluded || baseline?.excluded || totals.share === undefined || baseline?.share === undefined ? undefined : (totals.share - baseline.share) * 100;
  const signed = (n: number, style: "percent" | "decimal") => n.toLocaleString(model.lang.value, { style, maximumFractionDigits: 1, signDisplay: "exceptZero" });
  const changeLabel = ({ difference, ratio }: NonNullable<ReturnType<typeof usageChange>>) =>
    `${signed(difference, "decimal")} (${ratio === undefined ? t("analytics.percentUnavailable") : signed(ratio, "percent")})`;
  const deltaNote = (base: number | undefined, change: ReturnType<typeof usageChange>) =>
    change ? <>{t("analytics.periodPrevious")}: {display(base)} <span>({changeLabel(change)})</span></> : undefined;
  const outline = bothComplete && totals.requests !== undefined && baseline?.requests !== undefined ? {
    label: t("analytics.periodPrevious"), currentLabel: t("analytics.periodCurrent"),
    values: new Map<string, number>(), details: new Map<string, string>(),
    differenceLabel: t("analytics.difference"), differences: new Map<string, string>(),
  } : undefined;
  const detail = (h: (typeof hours)[number]) => `${localLabel(h.since, true)} – ${localLabel(h.until, true)} (UTC${interval.zone})`;
  if (outline) facts.forEach((h, i) => {
    const previous = priorInterval!.hours[i]!;
    const n = prior.groups.get(previous.key)?.requests;
    if (n !== undefined && Number.isSafeInteger(n)) outline.values.set(h.key, n);
    outline.details.set(h.key, detail(previous));
    const change = usageChange(h.value, n);
    if (change) outline.differences.set(h.key, changeLabel(change));
  });
  const bucket = facts.find(h => h.key === selection?.key);
  const count = (n: number | undefined) => n === undefined ? t("analytics.noValue") : <CountPhrase locale={model.lang.value} lowerBound={value => t("usage.minimum", { value })} pattern="{n}" facts={{ n: countFact(countFromCut({ loaded: true, complete: !cutIncomplete }, n)) }} />;
  const intervalLabel = `${localLabel(hours[0]!.since)} – ${localLabel(hours[hours.length - 1]!.until)} (UTC${interval.zone})`;
  return <div class="rolling-overview">
    <div class="head">
      <div class="muted caption">{t("analytics.ownerWide")} <span>{intervalLabel}</span></div>
      <Button variant="outline" aria-pressed={comparing} onClick={() => context.updatePrefs(() => ({ analyticsCompare: !comparing }))}>{t("analytics.compare24")}</Button>
    </div>
    {comparing && !bothComplete ? <Notice tone={prior.status === "failed" ? "bad" : "wait"} actions={prior.status === "loading" ? <Button variant="ghost" onClick={() => rolling.comparison.walk.stop()}>{t("analytics.stopPrevious")}</Button>
      : prior.canContinue ? <Button variant="ghost" onClick={() => void rolling.comparison.walk.continue()}>{t("analytics.continuePrevious")}</Button>
      : prior.status === "failed" ? <Button variant="retry" state={prior.retryBlocked ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : prior.retrying ? running(t("common.loading")) : undefined} onClick={() => rolling.retryComparison()}>{t("analytics.retryPrevious")}</Button> : undefined}>
      {t("analytics.compareIncomplete")}
    </Notice> : null}
    {bothComplete && !bothEmpty && [requestsDelta, inputDelta, cacheDelta].some(v => v === undefined) ? <Notice tone="wait">{t("analytics.compareLimited")}</Notice> : null}
    <Disclosure class="muted caption">
      <summary>{t("analytics.details")}</summary>
      {t("common.source", { source: "" })}<code>usage.get group_by=hour</code>
    </Disclosure>
    {comparing ? <div class="stats">
      <Stat label={t("analytics.requests")} value={count(totals.requests)} note={deltaNote(baseline?.requests, requestsDelta)} />
      <Stat label={t("analytics.uncachedInput")} value={count(totals.uncached === undefined ? undefined : totals.uncached)} note={totals.excluded ? excludedUsageLabel(t, totals.excluded) : deltaNote(baseline?.uncached, inputDelta)} />
      <Stat label={t("analytics.pairedCache")} value={cutIncomplete || totals.share === undefined ? t("analytics.noValue") : totals.share.toLocaleString(model.lang.value, { style: "percent", maximumFractionDigits: 1 })} note={<>{cacheDelta === undefined ? null : <div>{t("analytics.periodPrevious")}: {baseline?.share?.toLocaleString(model.lang.value, { style: "percent", maximumFractionDigits: 1 })} <span>{t("analytics.changePoints", { value: signed(cacheDelta, "decimal") })}</span></div>}{totals.excluded ? excludedUsageLabel(t, totals.excluded) : t("analytics.reportedPairs")}</>} />
    </div> : null}
    <Chart kind="columns" whole title={t("analytics.hourlyRequests")} ariaSummary={t("analytics.hourlyRequests")}
      series={[{ id: "requests", label: t("analytics.requests"), tone: "neutral" }]} format={n => display(n)}
      points={facts.map(h => ({ key: h.key, label: h.label, detail: detail(h), values: { requests: h.value }, note: [h.partial && t("analytics.partialHour"), cutIncomplete && h.value !== undefined && t("usage.unfinished")].filter(Boolean).join("; ") }))}
      {...(outline ? { reference: outline } : {})}
      selection={{ key: selection?.key, select: key => model.insights.selectBucketThreads(key) }}
      tableLabel={t("analytics.table")} categoryLabel={t("analytics.period")} noData={t("analytics.noValue")}
      source={bothEmpty ? t("analytics.compareEmpty") : walk.status === "done" && !walk.groups.size && !cutIncomplete ? t("analytics.empty") : undefined}
      extra={bothEmpty ? undefined : <div class="rolling-stepper">
        <IconButton glyph="analytics.previousBucket" label={t("analytics.previousBucket")} onClick={() => model.insights.stepBucket(-1)} />
        <div aria-live="polite">{bucket ? <><strong>{localLabel(bucket.since)} – {localLabel(bucket.until)}</strong>
          <div class="muted caption">{t("analytics.requests")}: {count(bucket.value)}{bucket.partial && <span> ({t("analytics.partialHour")})</span>}</div>
          {outline ? <div class="muted caption">{outline.label}: {display(outline.values.get(bucket.key))}{outline.differences.has(bucket.key) && <span> ({outline.differences.get(bucket.key)})</span>}</div> : null}
        </> : <span class="muted caption">{t("analytics.noBucket")}</span>}</div>
        <IconButton glyph="analytics.nextBucket" label={t("analytics.nextBucket")} onClick={() => model.insights.stepBucket(1)} />
      </div>}
    />
    {drilldown ? <BucketDrilldown key={JSON.stringify([drilldown.key.owner, drilldown.key.bucket, drilldown.key.context?.threadId])} model={model} t={t} bucket={drilldown} /> : null}
  </div>;
}

/** A stale bucket cut (other bounds, or a failed re-read) keeps its rows; with no rows the bucket is empty. */
export function bucketState(rows: number, stale: boolean | undefined): SectionState {
  const loaded = rows > 0;
  return subjectState({ loaded, firstLoading: false, error: loaded && stale ? "bucket-stale" : undefined, emptyAllowed: !loaded, readiness: "ready" });
}

function BucketDrilldown({ model, t, bucket }: { model: AppModel; t: Translate; bucket: NonNullable<AppModel["insights"]["bucketDrilldown"]["value"]> }) {
  const [rankLimit, setRankLimit] = useState(25);
  const [scopeOpened, setScopeOpened] = useState(false);
  const { displayed, attempt, key: { context } } = bucket;
  const threadId = context?.threadId;
  const bounds = displayed?.bounds ?? bucket.key.admitted?.bounds;
  const groups = [...(displayed?.rows.values() ?? [])].sort((a, b) => b.requests - a.requests || a.key.localeCompare(b.key));
  const max = Math.max(1, ...groups.map(group => group.requests));
  const isThreadScope = threadId !== undefined;
  // The rows on screen; the scope menu's other options are read once it is opened.
  const shown = useThreadRows(model.data, threadId !== undefined ? [threadId] : groups.slice(0, scopeOpened ? undefined : rankLimit).map(group => group.key));
  const options = [
    { value: "", label: t("analytics.allThreads") },
    ...(!isThreadScope ? groups : []).map(group => ({ value: group.key, label: displayThreadTitle(t, shown.get(group.key)?.summary) ?? group.key })),
    ...(threadId ? [{ value: threadId, label: displayThreadTitle(t, shown.get(threadId)?.summary) ?? threadId }] : []),
  ];
  const title = isThreadScope ? t("analytics.bucketModels") : t("analytics.bucketThreads");
  const threadLabel = threadId ? displayThreadTitle(t, shown.get(threadId)?.summary) ?? threadId : undefined;
  const view: Extract<ViewSpec, { kind: "analytics-table" }> = { kind: "analytics-table",
    columns: [isThreadScope ? t("usage.model") : t("analytics.bucketThreads"), { label: t("analytics.bucketRequests"), numeric: true }],
    rows: groups.slice(0, rankLimit).map(group => ({ id: group.key, cells: [
      { kind: "rank-bar", name: isThreadScope ? group.key : displayThreadTitle(t, shown.get(group.key)?.summary) ?? group.key, parts: [group.requests], max },
      { kind: "rank-count", n: group.requests, href: !isThreadScope ? formatRoute({ view: "conversation", threadId: group.key }) : undefined },
    ] })),
  };
  return <div class="stack" role="region" aria-label={title}>
    {bounds && <div class="muted caption">{localLabel(bounds.since, true)} – {localLabel(bounds.until, true)} (UTC{bounds.zone})</div>}
    {threadLabel && <div class="muted caption">{t("analytics.scopeThread", { thread: threadLabel })}</div>}
    <p class="muted caption"><code>usage.get group_by={isThreadScope ? "model" : "thread"}</code></p>
    {displayed?.stale ? <Notice tone="wait">{t("analytics.bucketStale")}</Notice> : null}
    {attempt.state === "idle" ? <Notice tone="wait">{t("analytics.bucketWaiting")}</Notice> : null}
    {attempt.state === "reading" ? <Notice tone="wait" actions={<Button variant="ghost" onClick={() => model.insights.stopBucket()}>{t("analytics.stop")}</Button>}>{t("analytics.bucketLoading")}</Notice> : null}
    {attempt.state === "settled" && attempt.stopped ? <Notice tone="wait" actions={attempt.continuation ? <Button variant="ghost" onClick={() => model.insights.continueBucket()}>{t("analytics.continue")}</Button> : undefined}>{t("analytics.stopped", { n: attempt.windows })}</Notice> : null}
    {attempt.state === "failed" ? <Notice tone="bad" actions={<Button variant="retry" onClick={() => model.insights.retryBucket()}>{t("analytics.retry")}</Button>}>{attempt.error ? refusalWords(t, "read", attempt.error) : t("refusal.read")}</Notice> : null}
    <Field as="select" label={t("analytics.bucketScope")} value={threadId ?? ""} options={options} onFocus={() => setScopeOpened(true)} onSelectChange={threadId => {
      model.insights.setBucketThread(threadId ? model.data.threadContext(threadId) : undefined);
    }} />
    {displayed && !displayed.complete ? <Notice tone="wait">{t("usage.unfinished")} <span>{t("analytics.bucketPartial")}</span></Notice> : null}
    {(view.rows.length > 0 || displayed?.complete) && <Section t={t} language={model.lang.value} subject="analytics-bucket" spec={{
      title, state: bucketState(view.rows.length, displayed?.stale), view,
      more: groups.length > rankLimit ? { hidden: localCount(groups.length - rankLimit), open: () => setRankLimit(rankLimit + 25) } : undefined,
    }} />}
  </div>;
}
