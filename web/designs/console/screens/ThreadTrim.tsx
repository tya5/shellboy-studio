import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import type { GuideSource, ThreadTrimPreview } from "../../../data/src";
import { exportThread, type ThreadExportOutcome } from "../../../data/src/thread-export";
import { guideDestinationKey, writableGuideDestination } from "../../../ui-core/src/guide-sources";
import type { Translate } from "../../../ui-core/src/i18n";
import { ThreadTrimReview } from "../../../ui-core/src/thread-trim";
import { CopyButton } from "../system/components/CopyButton";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { WorkSheet, WorkSheetRetiringRegion } from "../system/components/WorkSheet";

export function ThreadTrim({ model, threadId, instance, onClose, getReturnFocusTarget }: {
  model: AppModel; threadId: string; instance: string; onClose: () => void;
  getReturnFocusTarget: () => HTMLElement | null;
}) {
  const [review] = useState(() => new ThreadTrimReview(model.ops, instance, threadId, () =>
    model.selectedId.peek() === threadId && model.route.peek().view === "conversation" && model.guideSources.owner() === instance,
    (id, settle) => model.observeTrimAsk(instance, threadId, id, settle)));
  const description = useId();
  const [extracting, setExtracting] = useState(false);
  const ready = review.view.value.kind === "ready";
  useLayoutEffect(() => { if (!ready) setExtracting(false); }, [ready]);
  useLayoutEffect(() => {
    let latest = model.data.trimReviewChange.peek();
    const stop = model.data.trimReviewChange.subscribe(hint => {
      if (hint === latest) return;
      latest = hint;
      if (!hint.ids || hint.ids.includes(threadId)) review.invalidate();
    });
    void review.preview();
    return () => { stop(); review.retire(); };
  }, [model, review, threadId]);
  const t = model.t.value;
  const state = review.view.value;
  const ask = review.askView.value;
  const owner = model.data.owner.value;
  const epoch = owner.state === "connected" && owner.info.instance_id === instance ? owner.info.operation_epoch ?? undefined : undefined;
  const [exportResult, setExportResult] = useState<ThreadExportOutcome | "pending">();
  const exportAttempt = useRef<AbortController>();
  useLayoutEffect(() => {
    setExportResult(undefined);
    return () => { exportAttempt.current?.abort(); exportAttempt.current = undefined; };
  }, [threadId, instance, epoch]);
  const startExport = async () => {
    const current = model.data.owner.peek();
    if (!epoch || exportAttempt.current || review.view.value.kind !== "ready"
      || current.state !== "connected" || current.info.instance_id !== instance || current.info.operation_epoch !== epoch
      || model.selectedId.peek() !== threadId || model.route.peek().view !== "conversation") return;
    const attempt = new AbortController();
    exportAttempt.current = attempt;
    setExportResult("pending");
    const result = await exportThread({ instance, epoch, thread_id: threadId }, attempt.signal);
    if (exportAttempt.current !== attempt) return;
    exportAttempt.current = undefined;
    setExportResult(result);
  };
  const askBusy = ask?.kind === "sending" || ask?.kind === "awaiting";
  const busy = state.kind === "confirming" || ask?.kind === "sending";
  const confirm = state.kind === "ready" && state.preview.sourceIds.length > 0 && !extracting ? state.preview : undefined;
  return <WorkSheet open committedReturn role="alertdialog" title={t("thread.trim")} dismissOnOutside={false} describedBy={description}
    close={{ label: t("thread.deleteCancel"), placement: "compact-footer", focus: "initial" }}
    onClose={() => { if (!busy) onClose(); }} getReturnFocusTarget={getReturnFocusTarget}
    confirmation={{ label: t("thread.trimConfirm"), visible: !!confirm || state.kind === "confirming", pending: state.kind === "confirming" || exportResult === "pending",
      activate: () => { if (confirm && !exportAttempt.current) void review.confirm(confirm); } }}>
    <div class="stack">
      <p>{t("thread.trimEffect")}</p>
      <p id={description}>{t("thread.trimLoss")}</p>
      {state.kind === "reading" || busy ? <p role="status">{t("activity.actionPending")}</p> : null}
      {state.kind === "queued" ? <Notice>{t("thread.trimQueued")}</Notice> : null}
      {state.kind === "failed" ? <Notice tone="bad">{state.error.message}</Notice> : null}
      {state.kind === "stale" ? <p role="status">{t("thread.trimStale")}</p> : null}
      {askBusy ? <p role="status">{t("thread.trimAskWaiting")}</p> : null}
      {ask?.kind === "closed" ? <p role="status">{t("thread.trimAskClosed")}</p> : null}
      {ask?.kind === "failed" ? <Notice tone="bad">{ask.error.message}</Notice> : null}
      {ask?.kind === "answered" ? <><p>{t("thread.trimAskReply")}</p><blockquote>{ask.text}</blockquote>
        {ask.partial ? <p>{t("thread.trimAskPartial")}</p> : null}</> : null}
      {!askBusy && (state.kind === "failed" || state.kind === "stale") ? <Button variant="ghost" onClick={() => void review.preview()}>{t("thread.trimRefresh")}</Button> : null}
      {state.kind === "ready" ? <>
        <p>{t("thread.trimOriginals", { n: state.preview.sourceIds.length, amount: formatBytes(state.preview.logicalBytes) })}</p>
        {state.preview.timeSpan ? <p>{t("thread.trimRange", state.preview.timeSpan)}</p> : null}
        <p>{t("thread.trimCounts", { summaries: state.preview.summaries, spills: state.preview.spills, kept: state.preview.protectedSources })}</p>
        <p>{t("thread.trimShared", { summaries: state.preview.sharedSummaries, spills: state.preview.sharedSpills })}</p>
        {state.preview.sourceIds.length > 0 ? <CopyButton key={state.preview.marker} treatment="text"
          text={state.preview.sourceIds.join("\n")} label={t("thread.trimCopy")} copiedLabel={t("thread.trimCopied")}
          failedLabel={t("thread.trimCopyFailed")} /> : null}
        {state.preview.spillRetrievalLost ? <Notice tone="bad">{t("thread.trimSpill", { n: state.preview.spills })}</Notice> : null}
      </> : null}
      <WorkSheetRetiringRegion visible={state.kind === "ready"}>
        <Button variant="ghost" disabled={!epoch || exportResult === "pending"}
          disabledReason={t(!epoch ? "thread.trimExportUnavailable" : "activity.actionPending")}
          onClick={() => void startExport()}>{t("thread.trimExport")}</Button>
      </WorkSheetRetiringRegion>
      {exportResult === "failed" || exportResult === "tooLarge" ? <Notice tone="bad">{t(`thread.trimExport.${exportResult}`)}</Notice>
        : exportResult && exportResult !== "cancelled" ? <p role="status">{t(`thread.trimExport.${exportResult}`)}</p> : null}
      <WorkSheetRetiringRegion visible={state.kind === "ready" && state.preview.sourceIds.length > 0}>
        <TrimExtraction model={model} instance={instance} review={review}
          preview={state.kind === "ready" ? state.preview : undefined} open={extracting} setOpen={setExtracting} />
      </WorkSheetRetiringRegion>
    </div>
  </WorkSheet>;
}

function TrimExtraction({ model, instance, review, preview, open, setOpen }: {
  model: AppModel; instance: string; review: ThreadTrimReview; preview: ThreadTrimPreview | undefined;
  open: boolean; setOpen: (open: boolean) => void;
}) {
  const eligible = (rows: readonly GuideSource[] | undefined) => {
    const cwd = model.details.value?.cwd?.replaceAll("\\", "/").replace(/\/+$/, "");
    return rows && (cwd ? rows.filter(source => {
      const path = source.path.replaceAll("\\", "/").replace(/\/+$/, "");
      return !source.readOnly && (path === cwd || path.startsWith(`${cwd}/`));
    }) : []);
  };
  useLayoutEffect(() => open && preview ? model.guideSources.watchPicker() : undefined, [open, preview, model]);
  const qualified = open ? eligible(model.guideSources.pickerRows(instance)) : undefined;
  return <TrimExtractionDisclosure t={model.t.value} open={open} setOpen={setOpen}
    rows={open ? eligible(model.guideSources.value.rows) ?? [] : []} qualified={qualified}
    onAsk={(source, key) => {
      if (preview) void review.extract(preview, source,
        () => !!writableGuideDestination(eligible(model.guideSources.pickerRows(instance)), key));
    }} />;
}

export function TrimExtractionDisclosure({ t, open, setOpen, rows, qualified, onAsk }: {
  t: Translate; open: boolean; setOpen: (open: boolean) => void;
  rows: readonly GuideSource[]; qualified: readonly GuideSource[] | undefined;
  onAsk: (source: GuideSource, key: string) => void;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const transfer = useRef(false);
  const [key, setKey] = useState("");
  useLayoutEffect(() => { if (!open) setKey(""); }, [open]);
  useLayoutEffect(() => {
    if (transfer.current) {
      transfer.current = false;
      (open ? picker.current : opener.current)?.focus({ preventScroll: true });
    }
  }, [open]);
  const source = writableGuideDestination(qualified, key);
  useLayoutEffect(() => { if (qualified && key && !source) setKey(""); }, [qualified, key, source]);
  if (!open) return <Button buttonRef={opener} onClick={event => {
    transfer.current = document.activeElement === event.currentTarget;
    setOpen(true);
  }}>{t("thread.trimExtract")}</Button>;
  return <>
    <label>{t("thread.trimDocsSource")} <select ref={picker} value={key} onChange={event => {
      const next = event.currentTarget.value;
      setKey(writableGuideDestination(qualified, next) ? next : "");
    }}>
      <option value="">{t("thread.trimChooseSource")}</option>
      {rows.map(row => {
        const identity = guideDestinationKey(row);
        return <option key={identity} value={identity} disabled={!writableGuideDestination(qualified, identity)}>{row.name}: {row.path}</option>;
      })}
    </select></label>
    <Button disabled={!source} disabledReason={t("thread.trimChooseSource")} onClick={() => {
      if (source) onAsk(source, key);
    }}>{t("thread.trimAsk")}</Button>
    <Button variant="ghost" onClick={event => {
      transfer.current = document.activeElement === event.currentTarget;
      setOpen(false);
    }}>{t("common.close")}</Button>
  </>;
}
