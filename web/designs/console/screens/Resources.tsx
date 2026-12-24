import { countFact } from "../system/components/StableValue";
import { ManagedMaintenance } from "./ManagedMaintenance";
import { scratchGroups } from "../../../ui-core/src/resources";
import { ReadDiagnostic } from "./OwnerDiagnostic";
import { memoryReadIssue } from "../../../data/src";
import { formatBytes, formatClock, formatRoute, type AppModel, type Translate } from "../../../ui-core/src";
import { countFromCut, subjectState, type SubjectState } from "../../../ui-core/src/accepted-page";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { Rich } from "./Rich";
import { StorageCommands, StorageConsult, StorageIndexReview, StorageCollectionReview, StorageReview } from "./StorageActions";
import { StudioStorage } from "./StudioStorage";
import { useClockText } from "./clock-display";
import { running } from "../system/connection-status";

const cacheName = (t: Translate, name: string): string => ["body", "layout", "attachment", "replay"].includes(name) ? t(`res.cache.${name}` as "res.cache.body") : name;
const metricName = (t: Translate, name: string): string => (["footprint", "rss", "pss", "working_set", "private_bytes"].includes(name) ? t(`res.metric.${name}` as "res.metric.rss") : name);

function Head({ model, title, sub, loading, readAt, retry }: { model: AppModel; title: string; sub: string; loading: boolean; readAt?: string; retry?: () => void }) {
  const t = model.t.value;
  const time = formatClock(readAt, false, model.localDate.value, model.lang.value);
  const description = time ? `${sub} ${t("analytics.asOf", { time })}` : sub;
  return <PageHeader title={title} description={description} actions={loading && !time
    ? <span class="muted caption" role="status">{t("common.loading")}</span>
    : retry && <Button variant="retry" state={loading ? running(t("common.loadingRows")) : undefined} onClick={retry}>{t("convo.retryLoad")}</Button>} />;
}

/**
 * A section over one Analytics resource read. The pane starts the read when it opens, so no cut and no failure is the
 * first read; a failure without a cut is failed, and with a cut it is stale.
 */
export function resourceState(loaded: boolean, failure: unknown, emptyAllowed = false): SubjectState {
  return subjectState({ loaded, firstLoading: failure === undefined, error: failure, emptyAllowed, readiness: "ready" });
}

/** The receipts read is empty only once a read has answered (it has a read time) without a cut. */
export function receiptsState(receipts: { readonly value?: unknown; readonly loading: boolean; readonly error?: unknown; readonly readAt?: string }): SubjectState {
  const loaded = receipts.value !== undefined;
  return subjectState({ loaded, firstLoading: receipts.error === undefined && (receipts.loading || !receipts.readAt), error: receipts.error,
    emptyAllowed: !loaded, readiness: "ready" });
}

/** The files outside the database are shown without a storage cut while a log cleanup runs; only a retained cut can be stale. */
export function outsideFilesState(loaded: boolean, failure: unknown): SubjectState {
  return subjectState({ loaded, firstLoading: false, error: loaded ? failure : undefined, readiness: "ready" });
}

const storageReference = "https://github.com/tya5/shellboy/blob/c8d015c87c386e3cf4df1dc77e91a198d7dd0c63/docs/guides/cli-reference.md#storage-2-operations-plus-standalone-check-vacuum-and-clear";

export function StoragePane({ model, onLargeThreads }: { model: AppModel; onLargeThreads?: () => void }) {
  const t = model.t.value;
  const i = model.insights;
  const storage = i.storage.value;
  const receipts = i.receipts.value;
  const s = storage.value;
  const operation = model.data.launcher.value?.maintenance;
  const storageHref = formatRoute({ view: "settings", section: "storage" });
  const storageState = resourceState(s !== undefined, storage.error);
  const total = s?.dbBytes, logical = s?.liveBytes;
  const categories = s?.categories ?? [];
  const coherent = total !== undefined && logical !== undefined && total >= logical
    && categories.every(c => c.bytes !== undefined && c.bytes >= 0)
    && categories.reduce((sum, c) => sum + (c.bytes ?? 0), 0) === logical;
  const showComposition = coherent && total > 0;
  const parts = showComposition ? categories.flatMap(c => c.bytes === undefined ? [] : [{ key: c.name, value: c.bytes }]) : [];
  return <>
    <Head model={model} title={t("res.storage")} sub={t("ana.sub.storage")} loading={storage.loading || receipts.loading} readAt={storage.readAt} retry={(storage.error || receipts.error) && (() => { i.refreshRead("storage"); i.refreshRead("receipts"); })} />
    <Section t={t} subject="resource-storage" spec={{ title: t("res.cat"), state: storageState,
      rows: s ? [byteFact("db", t("res.db"), total), byteFact("logical", t("res.logicalSubtotal"), logical),
        ...categories.map(c => ({ ...byteFact(c.name, t(`res.cat.${c.name}`), c.bytes), compositionKey: parts.find(part => part.key === c.name)?.key })),
        { ...byteFact("overhead", t("res.overhead"), coherent ? total - logical : undefined), compositionKey: showComposition ? "overhead" as const : undefined, help: { id: "storage-overhead-note", text: t("res.overheadNote") } },
        byteFact("reusable", t("res.reusable"), s.reusableBytes),
      ] : [],
    }} />
    {showComposition && <Section t={t} subject="resource-composition" spec={{ title: t("res.db"), state: storageState,
      view: { kind: "composition-bar", total, subtotal: logical, parts },
    }} />}
    {storage.error && <Notice tone="bad"><ReadDiagnostic t={t} error={storage.error} ownerOperationId={storage.ownerOperationId} /></Notice>}
    {s && <>
      {s.limitReached ? <Notice tone="bad">{t("res.storageLimit")}</Notice> : s.warning ? <Notice tone="wait">{t("res.storageWarning")}</Notice> : null}
      <StorageConsult model={model} />
      <div class="band">
        {onLargeThreads && <Button variant="ghost" onClick={onLargeThreads}>{t("largeThreads.title")}</Button>}
        <StorageCollectionReview model={model} category="raw" />
        <Button variant="ghost" onClick={() => model.navigateToSettingFocus({ view: "settings", section: "storage" }, "retention.tool_raw_days")}>{t("res.rawSettings")}</Button>
        <Button href={formatRoute({ view: "analytics", section: "index" })} variant="ghost">{t("res.openIndex")}</Button>
        <StorageIndexReview model={model} />
      </div>
      <Section t={t} subject="resource-storage" spec={{ title: t("res.thresholds"), state: storageState,
        headingAction: { kind: "action", label: t("res.openStorageSettings"), href: storageHref },
        rows: [byteFact("live", t("res.live"), s.liveBytes), byteFact("warning", t("res.thresholdWarning"), s.warningBytes), byteFact("limit", t("res.thresholdLimit"), s.limitBytes)],
      }} />
    </>}
    {(s || operation?.action === "clear_logs") && <>
      <Section t={t} subject="resource-storage" spec={{ title: t("res.outsideFiles"), state: outsideFilesState(s !== undefined, storage.error), rows: [
        ...(s ? [byteFact("wal", t("res.wal"), s.walBytes)] : []),
        byteFact("logs", t("res.logs"), s?.logBytes),
        ...(s ? [...scratchGroups.map(group => byteFact(group, t(`storage.cleanupGroup.${group}`), s.scratch[group].bytes)), byteFact("files", t("res.files"), s.managedFileBytes)] : []),
      ] }} />
      <ManagedMaintenance model={model} action="clear_logs" label={t("storage.cleanupLogs")}
        fallback={<StorageCommands model={model} commands={["storage clear --logs"]} />}>
        <p>{t("storage.cleanupReported", { amount: s?.rotatedLogBytes === undefined ? t("storage.cleanupUnknown") : formatBytes(s.rotatedLogBytes) })}</p>
        <p>{t("storage.cleanupLogsEffect")}</p>
      </ManagedMaintenance>
      {s && <>
        {scratchGroups.map(group => <StorageReview key={group} label={t(`storage.cleanupReview.${group}`)}>
          <p>{t("storage.cleanupScratchCounts", { count: s.scratch[group].count ?? t("storage.cleanupUnknown"), failures: s.scratch[group].failures ?? t("storage.cleanupUnknown") })}</p>
          <p>{t("storage.cleanupScratchOmitted", { items: s.scratch[group].omittedItems ?? t("storage.cleanupUnknown"), failures: s.scratch[group].omittedFailures ?? t("storage.cleanupUnknown") })}</p>
          {group === "rollbacks" ? <><p>{t("storage.cleanupScratchEffect")}</p><StorageCommands model={model} commands={["storage clear rollbacks"]} /></>
            : <p>{t(`storage.cleanupScratch.${group}`)}{" "}<a href={storageReference}>{t("storage.cleanupCliReference")}</a></p>}
        </StorageReview>)}
        <StorageCollectionReview model={model} category="managed" />
      </>}
    </>}
    {s && <Section t={t} subject="resource-storage" spec={{ title: t("res.diskHeadroom"), state: storageState, rows: [
      byteFact("free", t("res.free"), s.freeBytes, s.freeBytes === undefined ? t("res.freeMissing") : undefined),
      byteFact("minimum", t("res.minimumFree"), s.diskMinimumBytes),
    ] }} />}
    {model.data.desktop.value && model.data.coreManagement.value && model.data.rescue.value !== null && <StudioStorage model={model} />}
    <Section t={t} subject="resource-storage" spec={{ title: t("res.receipts"),
      state: receiptsState(receipts),
      rows: receipts.value ? [{ family: "metric", id: "receipts", label: t("res.live"), value: {
        kind: "bounded-bytes", used: receipts.value.accounted, limit: receipts.value.limit, atLimit: receipts.value.atLimit,
      } }] : [],
    }} />
    {receipts.error && <Notice tone="bad"><ReadDiagnostic t={t} error={receipts.error} ownerOperationId={receipts.ownerOperationId} /></Notice>}
    {(s || operation?.action === "vacuum") && <div role="region" aria-label={t("storage.cleanupShrink")}>
      <h3>{t("storage.cleanupShrink")}</h3>
      <ManagedMaintenance model={model} action="vacuum" label={t("storage.cleanupShrinkReview")}
        fallback={<StorageCommands model={model} before={t("storage.cleanupShrinkStop")} commands={["storage vacuum --dry-run", "storage vacuum"]}
          after={<p>{t("storage.cleanupShrinkVerify")} <code>quick_check</code> / <code>db_file_bytes_after</code></p>} />}>
        <p>{t("storage.cleanupShrinkEffect")}</p>
      </ManagedMaintenance>
    </div>}
  </>;
}

const byteFact = (id: string, label: string, bytes?: number, reason?: string): PropertyRowSpec =>
  ({ family: "property", id, label, value: resourceBytes(bytes, reason) });

function resourceBytes(bytes?: number, reason?: string): PropertyValue {
  return bytes === undefined ? { kind: "unreported-resource", reason } : { kind: "size", bytes };
}

export function MemoryPane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const memory = i.memory.value;
  const caches = memory.value?.caches.filter(c => c.retained !== undefined || c.reason !== "UI cache owner is not available");
  const bridge = i.bridge.value;
  const observedAt = useClockText(model.localDate, date => formatClock(memory.value?.observedAt, true, date, model.lang.value), [memory.value?.observedAt, model.lang.value]);
  const readIssue = memoryReadIssue(memory.error);
  const ownerBusy = readIssue === "owner_busy";
  const memoryFailure = ownerBusy ? t("res.memory.ownerBusy") : readIssue === "unsupported" ? t("res.memory.unsupported") : readIssue === "invalid_response" ? t("res.memory.invalid_response") : readIssue === "disconnected" ? t("res.memory.disconnected") : memory.error ? t("res.memory.readFailed") : undefined;
  return (
    <>
      <Head model={model} title={t("ana.section.memory")} sub={t("ana.sub.memory")} loading={memory.loading || (!ownerBusy && bridge.loading)} readAt={memory.readAt} retry={(memory.error || bridge.error) && (() => { i.refreshRead("memory"); if (!ownerBusy) i.refreshRead("bridge"); })} />
      <Section t={t} subject="resource-memory" spec={{ title: t("res.memory"),
        state: resourceState(memory.value !== undefined, memoryFailure),
        rows: (memory.value?.metrics ?? []).map(m => ({ family: "property", id: m.name, label: metricName(t, m.name), value: resourceBytes(m.bytes, m.reason) })),
      }} />
      {memory.value?.observedAt && <p class="muted caption">{t("res.memorySub", { at: observedAt ?? "" })}</p>}
      {memoryFailure && <Notice tone="wait">{memoryFailure}{!ownerBusy && memory.error?.kind === "owner" && <div><ReadDiagnostic t={t} error={memory.error} ownerOperationId={memory.ownerOperationId} /></div>}{memory.value && <div class="muted caption">{t("res.memory.readFailedStale")}</div>}</Notice>}
      <Section t={t} subject="resource-memory" spec={{ title: t("res.bridge"),
        state: resourceState(bridge.value !== undefined, bridge.error),
        rows: bridge.value ? [{ family: "property", id: "bridge-rss", label: t("res.bridgeRss"), value: resourceBytes(bridge.value.rssBytes, bridge.value.reason) }] : [],
      }} />
      <p class="muted caption">{t("res.bridgeSub")}</p>
      {bridge.error && <Notice tone="bad"><ReadDiagnostic t={t} error={bridge.error} ownerOperationId={bridge.ownerOperationId} /></Notice>}
      {((caches?.length ?? 0) > 0 || (caches === undefined && !!memoryFailure)) && <Section t={t} subject="resource-caches" spec={{ title: t("res.caches"),
        state: resourceState(caches !== undefined, memoryFailure, caches?.length === 0),
        rows: (caches ?? []).map(cache => ({ family: "metric", id: cache.name, label: cacheName(t, cache.name),
          value: { kind: "bounded-bytes", used: cache.retained, limit: cache.limit, entries: cache.entries },
        })),
      }} /> }
    </>
  );
}

export function IndexPane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const index = i.index.value;
  const facts = index.value;
  // An absent count is unknown, never 0 (Core 136).
  const counted = (n: number | undefined) => n ?? t("common.notReported");
  return <>
    <Head model={model} title={t("res.index")} sub={t("ana.sub.index")} loading={index.loading} readAt={index.readAt} retry={index.error && (() => i.refreshRead("index"))} />
    <Section t={t} subject="resource-index" language={model.lang.value} spec={{ title: t("res.spaces"),
      state: resourceState(facts !== undefined, index.error, facts !== undefined && !facts.spaces.length && !facts.truncated),
      view: { kind: "data-table", columns: [t("res.space.model"), t("res.space.state"), { label: t("res.space.dimension"), numeric: true }, { label: t("res.space.segments"), numeric: true }, { label: t("res.space.size"), numeric: true }],
        rows: (facts?.spaces ?? []).map(sp => ({ id: sp.id, cells: [
          { kind: "index-model", connection: sp.connection, model: sp.model },
          { kind: "index-state", state: sp.state, selected: sp.selected },
          sp.dimension === undefined ? resourceBytes() : { kind: "exact", n: sp.dimension },
          sp.segments === undefined ? resourceBytes() : { kind: "count-fact", fact: countFact(countFromCut({ loaded: true, complete: true }, sp.segments)) },
          resourceBytes(sp.vectorBytes),
        ] })),
      },
    }} />
    {index.error && <Notice tone="bad"><ReadDiagnostic t={t} error={index.error} ownerOperationId={index.ownerOperationId} log /></Notice>}
    {facts?.paused && <Notice tone="wait">{t("res.indexPaused")}</Notice>}
    {facts?.reason && <p class="muted">{facts.reason}</p>}
    {facts && <p class="muted caption">{t("res.indexCounts", { pending: counted(facts.pending), running: counted(facts.running), done: counted(facts.done), failed: counted(facts.failed), held: counted(facts.held) })}</p>}
    {facts?.truncated && <p class="muted caption">{t("res.spacesTruncated", { n: facts.spaces.length, total: facts.spacesTotal })}</p>}
    <div role="region" aria-label={t("res.indexTitle")} class="muted"><h3>{t("res.indexTitle")}</h3><Rich text={t("res.indexBody")} /></div>
  </>;
}
