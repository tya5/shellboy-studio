import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { useMemo, useState } from "preact/hooks";
import { countFact } from "../system/components/StableValue";
import { ManagedMaintenanceSheet, useManagedMaintenance } from "./ManagedMaintenance";
import { scratchGroups } from "../../../ui-core/src/resources";
import type { ReadState, ResourceRead } from "../../../ui-core/src/insights";
import { sectionRetry } from "./panel-read";
import { formatBytes, formatClock, formatRoute, type AppModel, type Translate } from "../../../ui-core/src";
import { countFromCut, subjectState, type SubjectState } from "../../../ui-core/src/accepted-page";
import { ReadDiagnostic } from "./OwnerDiagnostic";
import { Button } from "../system/components/Button";
import { running } from "../system/connection-status";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { ListRowSpec, PropertyValue } from "../system/section/spec";
import { Rich } from "../system/InlineText";
import { StorageConsult, StorageIndexReview, StorageCollectionReviewView, StorageScratchReview, storageRowStatus, useStorageCollection, useStorageIndex, type StorageOpening } from "./StorageActions";
import { StudioStorage } from "./StudioStorage";
import { useClockText } from "./clock-display";

const cacheName = (t: Translate, name: string): string => ["body", "layout", "attachment", "replay"].includes(name) ? t(`res.cache.${name}` as "res.cache.body") : name;
const metricName = (t: Translate, name: string): string => (["footprint", "rss", "pss", "working_set", "private_bytes"].includes(name) ? t(`res.metric.${name}` as "res.metric.rss") : name);

function Head({ model, title, sub, loading, readAt, retry }: { model: AppModel; title: string; sub: string; loading: boolean; readAt?: string; retry?: () => void }) {
  const t = model.t.value;
  const time = formatClock(readAt, false, model.localDate.value, model.lang.value);
  const description = time ? `${sub} ${t("analytics.asOf", { time })}` : sub;
  return <PageHeader title={title} description={description} actions={loading && !time
    ? <span class="muted caption" role="status">{t("common.loading")}</span>
    : retry && <Button variant="retry" state={loading ? running(t("common.loadingRows")) : undefined} onClick={retry}>{t("action.retry")}</Button>} />;
}

function resourceFailure(model: AppModel, kind: ResourceRead, read: ReadState<unknown>, subject: string) {
  return {
    failureSubject: subject,
    failureEvidence: read.error && { operation: "read" as const, error: read.error },
    retry: sectionRetry(read.error && (() => model.insights.refreshRead(kind)), model.connection.value !== "connected", read.loading),
  };
}

/**
 * A section over one Analytics resource read. The pane starts the read when it opens, so no cut and no failure is the
 * first read; a failure without a cut is failed, and with a cut it is stale.
 */
export function resourceState(loaded: boolean, failure: unknown, emptyAllowed = false, disconnected = false): SubjectState {
  return subjectState({ loaded, firstLoading: failure === undefined, error: failure, emptyAllowed, readiness: disconnected ? "disconnected" : "ready" });
}

/** The receipts read is empty only once a read has answered (it has a read time) without a cut. */
export function receiptsState(receipts: { readonly value?: unknown; readonly error?: unknown; readonly readAt?: string }, disconnected: boolean): SubjectState {
  const loaded = receipts.value !== undefined;
  return subjectState({ loaded, firstLoading: receipts.error === undefined && !receipts.readAt, error: receipts.error,
    emptyAllowed: !loaded, readiness: disconnected ? "disconnected" : "ready" });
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
  const disconnected = model.connection.value !== "connected";
  const storageState = resourceState(s !== undefined, storage.error, false, disconnected);
  const total = s?.dbBytes, logical = s?.liveBytes;
  const categories = s?.categories ?? [];
  const coherent = total !== undefined && logical !== undefined && total >= logical
    && categories.every(c => c.bytes !== undefined && c.bytes >= 0)
    && categories.reduce((sum, c) => sum + (c.bytes ?? 0), 0) === logical;
  const showComposition = coherent && total > 0;
  const parts = showComposition ? categories.flatMap(c => c.bytes === undefined ? [] : [{ key: c.name, value: c.bytes }]) : [];
  const [selection, select] = useState<{ id: string; opener: HTMLButtonElement }>();
  const opening = useMemo(() => selection && { opener: selection.opener, close: () => select(undefined) }, [selection]);
  const opened = (id: string): StorageOpening | undefined => selection?.id === id ? opening : undefined;
  const raw = useStorageCollection(model), managed = useStorageCollection(model), index = useStorageIndex(model);
  const rawStatus = storageRowStatus(raw), managedStatus = storageRowStatus(managed), indexStatus = storageRowStatus(index, i.index.value.value ?? {});
  const rotated = t("storage.sheet.rotated");
  const logs = useManagedMaintenance({ model, action: "clear_logs", label: rotated, opening: opened("rotated") });
  const shrink = useManagedMaintenance({ model, action: "vacuum", label: t("res.reusable"), opening: opened("vacuum-db") });
  type StorageRow = Extract<ListRowSpec, { readonly storageValue: object }>;
  const row = (id: string, title: string, bytes?: number, options: { review?: boolean; depth?: 1 | 2 | 3; mark?: StorageRow["storageKey"]; lowerBound?: boolean; atLimit?: boolean; fact?: string } = {}): StorageRow => ({
    family: "list", id, title, storageDepth: options.depth, storageKey: options.mark, storageFact: options.fact,
    storageValue: bytes === undefined ? { kind: "unreported" } : { kind: "bytes", bytes, lowerBound: options.lowerBound, atLimit: options.atLimit },
    target: options.review ? { kind: "open", open: opener => select({ id, opener }) } : { kind: "none" },
  });
  const positive = (value?: number) => value !== undefined && value > 0;
  return <>
    <Head model={model} title={t("res.storage")} sub={t("ana.sub.storage")} loading={storageState === "loading"} readAt={storage.readAt} />
    <Section t={t} subject="resource-breakdown" spec={{ completeFacts: true, title: t("res.cat"), state: !s && operation?.action === "vacuum" && !storage.error ? SUBJECT_READY : storageState,
      ...resourceFailure(model, "storage", storage, t("res.storage")),
      rows: s ? [row("db", t("res.db"), total), row("logical", t("res.logicalSubtotal"), logical, { depth: 1 }),
        ...categories.flatMap(c => [row(c.name, t(`res.cat.${c.name}`), c.bytes, { depth: 2, mark: showComposition ? c.name : undefined, review: c.name === "index", fact: c.name === "index" ? indexStatus : undefined }),
          ...(c.name === "raw" ? [row("raw-reclaim", t("storage.sheet.raw"), s.reclaimableBytes, { depth: 3, lowerBound: s.reclaimableIsLowerBound, review: positive(s.reclaimableBytes) || !!rawStatus, fact: rawStatus })] : [])]),
        row("overhead", t("res.overhead"), coherent ? total - logical : undefined, { depth: 1, mark: showComposition ? "overhead" : undefined }),
        row("vacuum-db", t("res.reusable"), s.reusableBytes, { depth: 2, review: positive(s.reusableBytes) || !!shrink.rowStatus, fact: shrink.rowStatus }),
      ] : operation?.action === "vacuum" ? [row("vacuum-db", t("res.reusable"), undefined, { review: true, fact: shrink.rowStatus })] : [],
    }} />
    {showComposition && <Section t={t} subject="resource-composition" spec={{ title: t("res.db"), state: SUBJECT_READY,
      view: { kind: "composition-bar", total, subtotal: logical, parts },
    }} />}
    {s && <>
      {s.limitReached ? <Notice tone="bad">{t("res.storageLimit")}</Notice> : s.warning ? <Notice tone="wait">{t("res.storageWarning")}</Notice> : null}
      <StorageConsult model={model} />
      <Section t={t} subject="storage-related" spec={{ title: t("storage.sheet.related"), state: SUBJECT_READY, rows: [
        ...(onLargeThreads ? [{ family: "list" as const, id: "large", title: t("largeThreads.title"), navigation: true as const, target: { kind: "open" as const, open: onLargeThreads } }] : []),
        { family: "list", id: "retention", title: t("res.rawSettings"), navigation: true, target: { kind: "link", href: storageHref, navigate: () => model.navigateToSettingFocus({ view: "settings", section: "storage" }, "retention.tool_raw_days") } },
        { family: "list", id: "index-analytics", title: t("res.openIndex"), navigation: true, target: { kind: "link", href: formatRoute({ view: "analytics", section: "index" }) } },
      ] }} />
      <Section t={t} subject="resource-thresholds" spec={{ completeFacts: true, title: t("res.thresholds"), state: SUBJECT_READY,
        headingAction: { kind: "action", label: t("res.openStorageSettings"), href: storageHref },
        rows: [row("live", t("res.live"), s.liveBytes), row("warning", t("res.thresholdWarning"), s.warningBytes), row("limit", t("res.thresholdLimit"), s.limitBytes)],
      }} />
    </>}
    {(s || operation?.action === "clear_logs") && <Section t={t} subject="resource-outside-files" spec={{ completeFacts: true, title: t("res.outsideFiles"), state: SUBJECT_READY, rows: [
      ...(s ? [row("wal", t("res.wal"), s.walBytes)] : []), row("logs", t("res.logs"), s?.logBytes),
      row("rotated", rotated, s?.rotatedLogBytes, { depth: 1, review: positive(s?.rotatedLogBytes) || !!logs.rowStatus, fact: logs.rowStatus }),
      ...(s ? [...scratchGroups.map(group => {
        const fact = s.scratch[group];
        return row(group, t(`storage.cleanupGroup.${group}`), fact.bytes, { review: positive(fact.bytes) || positive(fact.failures) || positive(fact.omittedItems) || positive(fact.omittedFailures) });
      }), row("files", t("res.files"), s.managedFileBytes, { review: positive(s.managedFileBytes) || !!managedStatus, fact: managedStatus })] : []),
    ] }} />}
    {s && <Section t={t} subject="resource-disk" spec={{ completeFacts: true, title: t("res.diskHeadroom"), state: SUBJECT_READY, rows: [
      row("free", t("res.free"), s.freeBytes, { fact: s.freeBytes === undefined ? t("res.freeMissing") : undefined }), row("minimum", t("res.minimumFree"), s.diskMinimumBytes),
    ] }} />}
    {model.data.desktop.value && model.data.coreManagement.value && model.data.rescue.value !== null && <StudioStorage model={model} />}
    <Section t={t} subject="resource-receipts" spec={{ completeFacts: true, title: t("res.receipts"), state: receiptsState(receipts, disconnected), ...resourceFailure(model, "receipts", receipts, t("res.receipts")), rows: receipts.value ? [
      row("receipts", t("res.live"), receipts.value.accounted, { atLimit: receipts.value.atLimit }), row("receipt-limit", t("res.thresholdLimit"), receipts.value.limit),
    ] : [] }} />
    <StorageCollectionReviewView port={raw} category="raw" publication={storage} locale={model.lang.value} opening={opened("raw-reclaim")} />
    <StorageCollectionReviewView port={managed} category="managed" publication={storage} locale={model.lang.value} opening={opened("files")} />
    <StorageIndexReview model={model} opening={opened("index")} port={index} />
    <ManagedMaintenanceSheet view={logs.sheet} /><ManagedMaintenanceSheet view={shrink.sheet} />
    {s && scratchGroups.map(group => <StorageScratchReview key={group} model={model} group={group} facts={s.scratch[group]} opening={opened(group)} reference={storageReference} />)}
  </>;
}

function resourceBytes(bytes?: number, reason?: string): PropertyValue {
  return bytes === undefined ? { kind: "unreported-resource", reason } : { kind: "size", bytes };
}

export function MemoryPane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const memory = i.memory.value;
  const caches = memory.value?.caches.filter(c => c.retained !== undefined || c.reason !== "UI cache owner is not available");
  const bridge = i.bridge.value;
  const disconnected = model.connection.value !== "connected";
  const memoryState = resourceState(memory.value !== undefined, memory.error, false, disconnected);
  const observedAt = useClockText(model.localDate, date => formatClock(memory.value?.observedAt, true, date, model.lang.value), [memory.value?.observedAt, model.lang.value]);
  return (
    <>
      <Head model={model} title={t("ana.section.memory")} sub={t("ana.sub.memory")} loading={memoryState === "loading"} readAt={memory.readAt} />
      <Section t={t} subject="resource-memory" spec={{ title: t("res.memory"),
        state: memoryState,
        ...resourceFailure(model, "memory", memory, t("res.memory")),
        rows: (memory.value?.metrics ?? []).map(m => ({ family: "property", id: m.name, label: metricName(t, m.name), value: resourceBytes(m.bytes, m.reason) })),
      }} />
      {memory.value?.observedAt && <p class="muted caption">{t("res.memorySub", { at: observedAt ?? "" })}</p>}
      <Section t={t} subject="resource-memory" spec={{ title: t("res.bridge"),
        state: resourceState(bridge.value !== undefined, bridge.error, false, disconnected),
        ...resourceFailure(model, "bridge", bridge, t("res.bridge")),
        rows: bridge.value ? [{ family: "property", id: "bridge-rss", label: t("res.bridgeRss"), value: resourceBytes(bridge.value.rssBytes, bridge.value.reason) }] : [],
      }} />
      <p class="muted caption">{t("res.bridgeSub")}</p>
      {((caches?.length ?? 0) > 0) && <Section t={t} subject="resource-caches" spec={{ title: t("res.caches"),
        state: SUBJECT_READY,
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
