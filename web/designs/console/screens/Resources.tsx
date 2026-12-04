import { ReadDiagnostic } from "./OwnerDiagnostic";
import { memoryReadIssue, type CacheFact } from "../../../data/src";
import { formatNumber, formatBytes, formatClock, type AppModel, type Translate } from "../../../ui-core/src";
import { BarList } from "../system/components/BarList";
import { Button } from "../system/components/Button";
import { DataTable } from "../system/components/DataTable";
import { FactList } from "../system/components/FactList";
import { LoadingRows } from "../system/components/LoadingRows";
import { Meter } from "../system/components/Meter";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/components/Section";
import { Stat } from "../system/components/Stat";
import { Rich } from "./Rich";
import { useClockText } from "./clock-display";

const cacheName = (t: Translate, name: string): string => (["body", "layout", "attachment", "replay"].includes(name) ? t(`res.cache.${name}` as "res.cache.body") : name);
const metricName = (t: Translate, name: string): string => (["footprint", "rss", "pss", "working_set", "private_bytes"].includes(name) ? t(`res.metric.${name}` as "res.metric.rss") : name);
function CacheMeter({ t, c }: { t: Translate; c: CacheFact }) {
  const name = cacheName(t, c.name);
  const used = c.retained !== undefined ? formatBytes(c.retained) : undefined;
  const limit = c.limit !== undefined ? formatBytes(c.limit) : "";
  const text =
    used === undefined
      ? t("res.cacheUnknown", { reason: c.reason === "UI cache owner is not available" ? t("res.memory.serveCacheUnavailable", { missing: t("common.notReported") }) : t("common.notReported"), limit })
      : c.entries !== undefined
        ? t("res.cacheEntries", { used, limit, entries: c.entries })
        : t("res.cacheText", { used, limit });
  return <Meter prose={used === undefined} label={name} value={c.retained} limit={c.limit} text={text} aria={t("res.cacheAria", { name, used: c.retained ?? "", limit: c.limit ?? "" })} />;
}

function Head({ model, title, sub, loading, readAt, retry }: { model: AppModel; title: string; sub: string; loading: boolean; readAt?: string; retry?: () => void }) {
  const t = model.t.value;
  const time = formatClock(readAt, false, model.localDate.value, model.lang.value);
  const description = time ? `${sub} ${t("analytics.asOf", { time })}` : sub;
  return <PageHeader title={title} description={description} actions={loading && !time
    ? <span class="muted caption" role="status">{t("common.loading")}</span>
    : retry && <Button variant="ghost" disabled={loading} disabledReason={t("common.loadingRows")} onClick={retry}>{t("convo.retryLoad")}</Button>} />;
}

export function StoragePane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const storage = i.storage.value;
  const receipts = i.receipts.value;
  const missing = t("common.notReported");
  const s = storage.value;
  const bytes = (n: number | undefined) => (n !== undefined ? { value: formatBytes(n), mono: true } : {});
  return (
    <>
      <Head model={model} title={t("res.storage")} sub={t("ana.sub.storage")} loading={storage.loading || receipts.loading} readAt={storage.readAt} retry={(storage.error || receipts.error) && (() => { i.refreshRead("storage"); i.refreshRead("receipts"); })} />
      <Section
        title={t("res.cat")}
        sub={<>{s ? t(s.limitReached ? "res.storageLimit" : s.warning ? "res.storageWarning" : "res.storageOk") : null}</>}
        source={<>{t("common.source", { source: "" })}<code>storage.status</code></>}
      >
        {storage.error ? <Notice tone="bad"><ReadDiagnostic t={t} error={storage.error} ownerOperationId={storage.ownerOperationId} /></Notice> : null}
        {storage.loading && !s ? <LoadingRows label={t("common.loading")} /> : null}
        {s?.limitReached ? <Notice tone="bad">{t("res.storageLimit")}</Notice> : s?.warning ? <Notice tone="wait">{t("res.storageWarning")}</Notice> : null}
        {s ? (
          <>
            <div class="stats">
              <Stat label={t("res.db")} value={s.dbBytes !== undefined ? formatBytes(s.dbBytes) : missing} />
              <Stat label={t("res.live")} value={s.liveBytes !== undefined ? formatBytes(s.liveBytes) : missing} />
              <Stat label={t("res.free")} value={s.freeBytes !== undefined ? formatBytes(s.freeBytes) : missing} note={s.freeBytes === undefined ? t("res.freeMissing") : undefined} />
            </div>
            <BarList aria={t("res.cat")} rows={s.categories.map((c) => ({ key: c.name, label: t(`res.cat.${c.name}`), value: c.bytes, text: c.bytes !== undefined ? formatBytes(c.bytes) : missing }))} />
            <div class="muted caption">{t("res.storageNoLimit")}</div>
            <FactList missing={missing} facts={[
              { label: t("res.wal"), ...bytes(s.walBytes) },
              { label: t("res.logs"), ...bytes(s.logBytes) },
              { label: t("res.files"), ...bytes(s.managedFileBytes) },
              { label: t("res.reclaimable"), ...bytes(s.reclaimableBytes), ...(s.reclaimableIsLowerBound ? { note: t("res.reclaimableLower") } : {}) },
              { label: t("res.reusable"), ...bytes(s.reusableBytes) },
            ]} />
          </>
        ) : null}
      </Section>

      <Section title={t("res.receipts")} source={<>{t("common.source", { source: "" })}<code>status</code></>}>
        {receipts.error ? <Notice tone="bad"><ReadDiagnostic t={t} error={receipts.error} ownerOperationId={receipts.ownerOperationId} /></Notice> : null}
        {receipts.loading && !receipts.value ? <LoadingRows label={t("common.loading")} rows={1} /> : null}
        {receipts.value ? (
          <Meter label={t("res.receipts")} tone={receipts.value.atLimit ? "bad" : undefined} value={receipts.value.accounted} limit={receipts.value.limit} text={t("res.cacheText", { used: formatBytes(receipts.value.accounted ?? 0), limit: formatBytes(receipts.value.limit ?? 0) })} aria={t("res.cacheAria", { name: t("res.receipts"), used: receipts.value.accounted ?? "", limit: receipts.value.limit ?? "" })} />
        ) : null}
      </Section>

      <Section title={t("res.largest")}>
        <div class="muted"><Rich text={t("res.largestMissing")} /></div>
      </Section>

      <Section title={t("res.actions")} sub={t("res.actionsSub")}>
        <ul class="steps-list">
          <li><h4>{t("res.collectTitle")}</h4><span class="muted"><Rich text={t("res.collectBody")} /></span></li>
          <li><h4>{t("res.vacuumTitle")}</h4><span class="muted"><Rich text={t("res.vacuumBody")} /></span></li>
          <li><h4>{t("res.pruneTitle")}</h4><span class="muted"><Rich text={t("res.pruneBody")} /></span></li>
        </ul>
      </Section>
    </>
  );
}

export function MemoryPane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const memory = i.memory.value;
  const bridge = i.bridge.value;
  const missing = t("common.notReported");
  const observedAt = useClockText(model.localDate, date => formatClock(memory.value?.observedAt, true, date, model.lang.value), [memory.value?.observedAt, model.lang.value]);
  const readIssue = memoryReadIssue(memory.error);
  const ownerBusy = readIssue === "owner_busy";
  const memoryFailure = ownerBusy ? t("res.memory.ownerBusy") : readIssue === "unsupported" ? t("res.memory.unsupported") : readIssue === "invalid_response" ? t("res.memory.invalid_response") : readIssue === "disconnected" ? t("res.memory.disconnected") : memory.error ? t("res.memory.readFailed") : undefined;
  return (
    <>
      <Head model={model} title={t("ana.section.memory")} sub={t("ana.sub.memory")} loading={memory.loading || (!ownerBusy && bridge.loading)} readAt={memory.readAt} retry={(memory.error || bridge.error) && (() => { i.refreshRead("memory"); if (!ownerBusy) i.refreshRead("bridge"); })} />
      <Section
        title={t("res.memory")}
        sub={memory.value?.observedAt ? t("res.memorySub", { at: observedAt ?? "" }) : undefined}
        source={<>{t("common.source", { source: "" })}<code>status --memory</code></>}
      >
        {memoryFailure ? <Notice tone="wait">{memoryFailure}{memory.error?.kind === "owner" ? <div><ReadDiagnostic t={t} error={memory.error} ownerOperationId={memory.ownerOperationId} /></div> : null}{memory.value ? <div class="muted caption">{t("res.memory.readFailedStale")}</div> : null}</Notice> : null}
        {memory.value ? (
          <FactList missing={missing} facts={memory.value.metrics.map(m => ({ label: metricName(t, m.name),
            ...(m.bytes !== undefined ? { value: formatBytes(m.bytes), mono: true } : { note: m.reason }) }))} />
        ) : null}
      </Section>
      <Section title={t("res.bridge")} sub={t("res.bridgeSub")} source={<>{t("common.source", { source: "" })}<code>bridge.memory</code></>}>
        {bridge.error ? <Notice tone="bad"><ReadDiagnostic t={t} error={bridge.error} ownerOperationId={bridge.ownerOperationId} /></Notice> : null}
        {bridge.value ? (
          <FactList missing={missing} facts={[{ label: t("res.bridgeRss"), note: bridge.value.reason,
            ...(bridge.value.rssBytes !== undefined ? { value: formatBytes(bridge.value.rssBytes), mono: true } : {}) }]} />
        ) : null}
      </Section>
      <Section title={t("res.caches")} source={<>{t("common.source", { source: "" })}<code>status --memory</code></>}>
        <div class="meters" data-memory-cache-cards="">
          {memory.value ? memory.value.caches.map((c) => <CacheMeter key={c.name} t={t} c={c} />) : memoryFailure ? (
            <Meter prose label={t("res.caches")} value={undefined} limit={undefined} text={memoryFailure} aria={t("res.caches")} />
          ) : null}
        </div>
      </Section>
    </>
  );
}

export function IndexPane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const index = i.index.value;
  const missing = t("common.notReported");
  return (
    <>
      <Head model={model} title={t("res.index")} sub={t("ana.sub.index")} loading={index.loading} readAt={index.readAt} retry={index.error && (() => i.refreshRead("index"))} />
      <Section title={t("res.spaces")} sub={index.value ? t("res.indexCounts", { pending: index.value.pending ?? 0, running: index.value.running ?? 0, done: index.value.done ?? 0, failed: index.value.failed ?? 0, held: index.value.held ?? 0 }) : undefined} source={<>{t("common.source", { source: "" })}<code>index.status</code></>}>
        {index.error ? <Notice tone="bad"><ReadDiagnostic t={t} error={index.error} ownerOperationId={index.ownerOperationId} log /></Notice> : null}
        {index.value?.paused ? <Notice tone="wait">{t("res.indexPaused")}</Notice> : null}
        {index.value?.reason ? <div class="muted">{index.value.reason}</div> : null}
        {index.value && index.value.spaces.length > 0 ? (
          <DataTable
            caption={t("res.spaces")}
            columns={[{ label: t("res.space.model") }, { label: t("res.space.state") }, { label: t("res.space.dimension"), numeric: true }, { label: t("res.space.segments"), numeric: true }, { label: t("res.space.size"), numeric: true }]}
            rows={index.value.spaces.map((sp) => ({
              key: sp.id,
              cells: [
                <code>{sp.connection ?? ""} / {sp.model ?? ""}</code>,
                <>{sp.state ?? ""}{sp.selected ? <div class="muted caption">{t("res.space.selected")}</div> : null}</>,
                sp.dimension ?? missing,
                sp.segments === undefined ? missing : formatNumber(sp.segments, model.lang.value),
                sp.vectorBytes !== undefined ? formatBytes(sp.vectorBytes) : missing,
              ],
            }))}
          />
        ) : index.value ? (
          <div class="muted">{t("res.noSpaces")}</div>
        ) : null}
        {index.value?.truncated ? <div class="muted caption">{t("res.spacesTruncated", { n: index.value.spaces.length, total: index.value.spacesTotal })}</div> : null}
      </Section>
      <Section title={t("res.indexTitle")}>
        <div class="muted"><Rich text={t("res.indexBody")} /></div>
      </Section>
    </>
  );
}
