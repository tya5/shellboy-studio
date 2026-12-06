import { ManagedMaintenance } from "./ManagedMaintenance";
import { scratchGroups } from "../../../ui-core/src/resources";
import { ReadDiagnostic } from "./OwnerDiagnostic";
import { memoryReadIssue, type CacheFact } from "../../../data/src";
import { formatNumber, formatBytes, formatClock, formatRoute, type AppModel, type Translate } from "../../../ui-core/src";
import { CompositionBar, CompositionKey, CompositionThresholdFacts } from "../system/components/CompositionBar";
import { Button } from "../system/components/Button";
import { DataTable } from "../system/components/DataTable";
import { FactList } from "../system/components/FactList";
import { LoadingRows } from "../system/components/LoadingRows";
import { Meter } from "../system/components/Meter";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section, SectionBody } from "../system/components/Section";
import { Rich } from "./Rich";
import { StorageCommands, StorageConsult, StorageIndexReview, StorageCollectionReview, StorageReview } from "./StorageActions";
import { StudioStorage } from "./StudioStorage";
import { useClockText } from "./clock-display";

const cacheName = (t: Translate, name: string): string => (["body", "layout", "attachment", "replay"].includes(name) ? t(`res.cache.${name}` as "res.cache.body") : name);
const metricName = (t: Translate, name: string): string => (["footprint", "rss", "pss", "working_set", "private_bytes"].includes(name) ? t(`res.metric.${name}` as "res.metric.rss") : name);
function CacheMeter({ t, c }: { t: Translate; c: CacheFact }) {
  const name = cacheName(t, c.name);
  const used = c.retained !== undefined ? formatBytes(c.retained) : undefined;
  const limit = c.limit !== undefined ? formatBytes(c.limit) : "";
  const text =
    used === undefined
      ? t("res.cacheUnknown", { reason: t("common.notReported"), limit })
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

const storageReference = "https://github.com/tya5/shellboy/blob/c8d015c87c386e3cf4df1dc77e91a198d7dd0c63/docs/guides/cli-reference.md#storage-2-operations-plus-standalone-check-vacuum-and-clear";

export function StoragePane({ model, onLargeThreads }: { model: AppModel; onLargeThreads?: () => void }) {
  const t = model.t.value;
  const i = model.insights;
  const storage = i.storage.value;
  const receipts = i.receipts.value;
  const missing = t("common.notReported");
  const s = storage.value;
  const operation = model.data.launcher.value?.maintenance;
  const bytes = (n: number | undefined) => (n !== undefined ? { value: formatBytes(n), mono: true } : {});
  const coherent = s && s.dbBytes !== undefined && s.liveBytes !== undefined && s.dbBytes >= s.liveBytes
    && s.categories.every(c => c.bytes !== undefined && c.bytes >= 0)
    && s.categories.reduce((total, c) => total + (c.bytes ?? 0), 0) === s.liveBytes;
  const overhead = coherent ? s.dbBytes! - s.liveBytes! : undefined;
  const storageHref = formatRoute({ view: "settings", section: "storage" });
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
        {s && <SectionBody>
              <StorageConsult model={model} />
              <h4>{t("res.db")} <span class="mono">{s.dbBytes !== undefined ? formatBytes(s.dbBytes) : missing}</span></h4>
              {coherent && s.dbBytes! > 0 ? <CompositionBar total={s.dbBytes!} subtotal={s.liveBytes!} parts={s.categories.map(c => ({ key: c.name, value: c.bytes! }))} /> : null}
              <div class="caption">{t("res.logicalSubtotal")} <span class="mono">{s.liveBytes !== undefined ? formatBytes(s.liveBytes) : missing}</span></div>
              <FactList missing={missing} facts={[
                ...s.categories.map(c => ({ label: t(`res.cat.${c.name}`),
                  labelDecoration: coherent ? <CompositionKey part={c.name} label={t(`res.cat.${c.name}`)} /> : undefined,
                  ...bytes(c.bytes), note: c.name === "history" && onLargeThreads ? <Button variant="ghost" onClick={onLargeThreads}>{t("largeThreads.title")}</Button> : c.name === "raw" ? <>
                    <StorageCollectionReview model={model} category="raw" />
                    <Button variant="ghost" onClick={() => model.navigateToSettingFocus({ view: "settings", section: "storage" }, "retention.tool_raw_days")}>{t("res.rawSettings")}</Button>
                  </> : c.name === "index" ? <><Button href={formatRoute({ view: "analytics", section: "index" })} variant="ghost">{t("res.openIndex")}</Button><StorageIndexReview model={model} /></> : undefined })),
                { label: t("res.overhead"), labelDecoration: coherent ? <CompositionKey part="overhead" label={t("res.overhead")} /> : undefined,
                  ...bytes(overhead), note: <>{t("res.overheadNote")}<br />{t("res.reusable")}: {s.reusableBytes !== undefined ? formatBytes(s.reusableBytes) : missing}</> },
              ]} />
              <h4>{t("res.thresholds")}</h4>
              <CompositionThresholdFacts>
                <span>{t("res.live")}: <span class="mono">{s.liveBytes !== undefined ? formatBytes(s.liveBytes) : missing}</span></span>
                <span>{t("res.thresholdWarning")}: <span class="mono">{s.warningBytes !== undefined ? formatBytes(s.warningBytes) : missing}</span></span>
                <span>{t("res.thresholdLimit")}: <span class="mono">{s.limitBytes !== undefined ? formatBytes(s.limitBytes) : missing}</span></span>
                <Button href={storageHref} variant="ghost">{t("res.openStorageSettings")}</Button>
              </CompositionThresholdFacts>
            </SectionBody>}
            {(s || operation?.action === "clear_logs") && <SectionBody>
              <h4>{t("res.outsideFiles")}</h4>
              <FactList missing={missing} facts={[
                ...(s ? [{ label: t("res.wal"), ...bytes(s.walBytes) }] : []),
                { label: t("res.logs"), ...bytes(s?.logBytes), note: <ManagedMaintenance model={model} action="clear_logs" label={t("storage.cleanupLogs")}
                  fallback={<StorageCommands model={model} commands={["storage clear --logs"]} />}>
                  <p>{t("storage.cleanupReported", { amount: s?.rotatedLogBytes === undefined ? t("storage.cleanupUnknown") : formatBytes(s.rotatedLogBytes) })}</p>
                  <p>{t("storage.cleanupLogsEffect")}</p>
                </ManagedMaintenance> },
                ...(s ? [...scratchGroups.map(group => ({ label: t(`storage.cleanupGroup.${group}`), ...bytes(s.scratch[group].bytes), note: <StorageReview label={t(`storage.cleanupReview.${group}`)}>
                  <p>{t("storage.cleanupScratchCounts", { count: s.scratch[group].count ?? t("storage.cleanupUnknown"), failures: s.scratch[group].failures ?? t("storage.cleanupUnknown") })}</p>
                  <p>{t("storage.cleanupScratchOmitted", { items: s.scratch[group].omittedItems ?? t("storage.cleanupUnknown"), failures: s.scratch[group].omittedFailures ?? t("storage.cleanupUnknown") })}</p>
                  {group === "rollbacks" ? <><p>{t("storage.cleanupScratchEffect")}</p>
                    <StorageCommands model={model} commands={["storage clear rollbacks"]} /></>
                    : <p>{t(`storage.cleanupScratch.${group}`)}{" "}<a href={storageReference}>{t("storage.cleanupCliReference")}</a></p>}
                </StorageReview> })),
                { label: t("res.files"), ...bytes(s.managedFileBytes), note: <StorageCollectionReview model={model} category="managed" /> }] : []),
              ]} />
            </SectionBody>}
            {s && <SectionBody>
              <h4 id="storage-disk-headroom">{t("res.diskHeadroom")}</h4>
              <FactList missing={missing} facts={[
                { label: t("res.free"), ...bytes(s.freeBytes), note: s.freeBytes === undefined ? t("res.freeMissing") : undefined },
                { label: t("res.minimumFree"), ...bytes(s.diskMinimumBytes) },
              ]} />
            </SectionBody>}
      </Section>

      {model.data.desktop.value && model.data.coreManagement.value && model.data.rescue.value !== null ? <StudioStorage model={model} /> : null}

      <Section title={t("res.receipts")} source={<>{t("common.source", { source: "" })}<code>status</code></>}>
        {receipts.error ? <Notice tone="bad"><ReadDiagnostic t={t} error={receipts.error} ownerOperationId={receipts.ownerOperationId} /></Notice> : null}
        {receipts.loading && !receipts.value ? <LoadingRows label={t("common.loading")} rows={1} /> : null}
        {receipts.value ? (
          <Meter label={t("res.receipts")} tone={receipts.value.atLimit ? "bad" : undefined} value={receipts.value.accounted} limit={receipts.value.limit} text={t("res.cacheText", { used: formatBytes(receipts.value.accounted ?? 0), limit: formatBytes(receipts.value.limit ?? 0) })} aria={t("res.cacheAria", { name: t("res.receipts"), used: receipts.value.accounted ?? "", limit: receipts.value.limit ?? "" })} />
        ) : null}
      </Section>

      {(s || operation?.action === "vacuum") && <Section title={t("storage.cleanupShrink")}><SectionBody>
        <ManagedMaintenance model={model} action="vacuum" label={t("storage.cleanupShrinkReview")}
          fallback={<StorageCommands model={model} before={t("storage.cleanupShrinkStop")} commands={["storage vacuum --dry-run", "storage vacuum"]}
            after={<p>{t("storage.cleanupShrinkVerify")} <code>quick_check</code> / <code>db_file_bytes_after</code></p>} />}>
          <p>{t("storage.cleanupShrinkEffect")}</p>
        </ManagedMaintenance>
      </SectionBody></Section>}

    </>
  );
}

export function MemoryPane({ model }: { model: AppModel }) {
  const t = model.t.value;
  const i = model.insights;
  const memory = i.memory.value;
  const caches = memory.value?.caches.filter(c => c.retained !== undefined || c.reason !== "UI cache owner is not available");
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
      {caches?.length !== 0 ? <Section title={t("res.caches")} source={<>{t("common.source", { source: "" })}<code>status --memory</code></>}>
        <div class="meters" data-memory-cache-cards="">
          {caches ? caches.map((c) => <CacheMeter key={c.name} t={t} c={c} />) : memoryFailure ? (
            <Meter prose label={t("res.caches")} value={undefined} limit={undefined} text={memoryFailure} aria={t("res.caches")} />
          ) : null}
        </div>
      </Section> : null}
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
