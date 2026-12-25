import { CountPhrase, countFact } from "../system/components/StableValue";
import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { errorMessage, formatBytes, type AppModel } from "../../../ui-core/src";
import type { GuideSource, ThreadTrimPreview } from "../../../data/src";
import { guideDestinationKey, writableGuideDestination } from "../../../ui-core/src/guide-sources";
import type { Translate } from "../../../ui-core/src/i18n";
import { ThreadTrimReview, type TrimReviewState, type TrimExtractionState, type TrimConfirmation, type TrimExportView } from "../../../ui-core/src/thread-trim";
import { CopyButton } from "../system/components/CopyButton";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { WorkSheet, WorkSheetRetiringRegion } from "../system/components/WorkSheet";
import { ACTION_PENDING, running } from "../system/connection-status";

export function ThreadTrim({ model, threadId, instance, onClose, getReturnFocusTarget }: {
  model: AppModel; threadId: string; instance: string; onClose: () => void;
  getReturnFocusTarget: () => HTMLElement | null;
}) {
  const [review] = useState(() => new ThreadTrimReview(model.ops, instance, model.data.threadContext(threadId), () =>
    model.selectedId.peek() === threadId && model.route.peek().view === "conversation" && model.guideSources.owner() === instance,
    (id, settle) => model.observeTrimAsk(instance, threadId, id, settle), model.data.threadExporter.exportThread));
  const [extracting, setExtracting] = useState(false);
  const ready = review.view.value.kind === "ready";
  useLayoutEffect(() => { if (!ready) setExtracting(false); }, [ready]);
  useLayoutEffect(() => {
    review.observeOwner(model.data);
    let latest = model.data.trimReviewChange.peek();
    const stop = model.data.trimReviewChange.subscribe(hint => {
      if (hint === latest) return;
      latest = hint;
      if (!hint.ids || hint.ids.includes(threadId)) review.invalidate();
    });
    void review.preview();
    return () => { stop(); review.retire(); };
  }, [model, review, threadId]);
  const state = review.view.value;
  return <ThreadTrimSheet t={model.t.value} locale={model.lang.value} state={state} ask={review.askView.value} exportView={review.exportView}
    confirmation={review.confirmation} extracting={extracting} onClose={onClose} getReturnFocusTarget={getReturnFocusTarget}
    onConfirm={preview => {
      // A failure after the sheet closed goes to the band (Studio 635); the press clears the visible line, not other pending results.
      const claim = model.bandFeedback.peek().claim();
      void review.confirm(preview, error => claim.settle(model.t.peek()("action.failed", { action: model.t.peek()("thread.trim"), message: errorMessage(error) })));
    }} onExport={() => void review.export()} onPreview={() => void review.preview()}
    extraction={<TrimExtraction model={model} instance={instance} review={review}
      preview={state.kind === "ready" ? state.preview : undefined} open={extracting} setOpen={setExtracting} />} />;
}

export function ThreadTrimSheet({ t, locale, state, ask, exportView, confirmation, extracting, extraction,
  onClose, getReturnFocusTarget, onConfirm, onExport, onPreview }: {
  t: Translate; locale?: string; state: TrimReviewState; ask?: TrimExtractionState; exportView: TrimExportView;
  confirmation: TrimConfirmation; extracting: boolean; extraction?: ComponentChildren;
  onClose: () => void; getReturnFocusTarget: () => HTMLElement | null;
  onConfirm: (preview: ThreadTrimPreview) => void; onExport: () => void; onPreview: () => void;
}) {
  const description = useId();
  const { kind: exportResult, available: exportAvailable } = exportView;
  const askBusy = ask?.kind === "sending" || ask?.kind === "awaiting";
  // Closing always closes; it says Cancel only while it stops the work (nothing sent yet, or an export), Close once a sent Trim or Ask runs (Studio 635).
  const sentRunning = (state.kind === "confirming" && state.sent) || ask?.kind === "awaiting" || (ask?.kind === "sending" && ask.sent);
  return <WorkSheet open committedReturn role="alertdialog" title={t("thread.trim")} dismissOnOutside={false} describedBy={description}
    close={{ label: t(sentRunning ? "common.close" : "thread.deleteCancel"), placement: "compact-footer", focus: "initial" }}
    onClose={onClose} getReturnFocusTarget={getReturnFocusTarget}
    confirmation={{ label: t("thread.trimConfirm"), visible: confirmation.kind === "confirming" || (!extracting && confirmation.kind !== "hidden"),
      state: confirmation.kind === "confirming" || confirmation.kind === "exportPending" ? running(t(ACTION_PENDING)) : undefined,
      activate: () => { if (confirmation.kind === "ready" && !extracting) onConfirm(confirmation.preview); } }}>
    <div class="stack">
      <p>{t("thread.trimEffect")}</p>
      <p id={description}>{t("thread.trimLoss")}</p>
      {state.kind === "queued" ? <Notice>{t("thread.trimQueued")}</Notice> : null}
      {state.kind === "failed" ? <Notice tone="bad">{state.error.message}</Notice> : null}
      {state.kind === "stale" ? <p role="status">{t("thread.trimStale")}</p> : null}
      {askBusy ? <p role="status">{t("thread.trimAskWaiting")}</p> : null}
      {ask?.kind === "closed" ? <p role="status">{t("thread.trimAskClosed")}</p> : null}
      {ask?.kind === "failed" ? <Notice tone="bad">{ask.error.message}</Notice> : null}
      {ask?.kind === "answered" ? <><p>{t("thread.trimAskReply")}</p><blockquote>{ask.text}</blockquote>
        {ask.partial ? <p>{t("thread.trimAskPartial")}</p> : null}</> : null}
      {!askBusy && (state.kind === "failed" || state.kind === "stale") ? <Button variant="ghost" onClick={onPreview}>{t("thread.trimRefresh")}</Button> : null}
      {state.kind === "ready" ? <>
        <p>{<CountPhrase locale={locale} pattern={t("thread.trimOriginals", { amount: formatBytes(state.preview.logicalBytes) })} facts={{ n: countFact(state.preview.sourceIds.length) }} />}</p>
        {state.preview.timeSpan ? <p>{t("thread.trimRange", state.preview.timeSpan)}</p> : null}
        <p>{<CountPhrase locale={locale} pattern={t("thread.trimCounts")} facts={{ summaries: countFact(state.preview.summaries), spills: countFact(state.preview.spills), kept: countFact(state.preview.protectedSources) }} />}</p>
        <p>{<CountPhrase locale={locale} pattern={t("thread.trimShared")} facts={{ summaries: countFact(state.preview.sharedSummaries), spills: countFact(state.preview.sharedSpills) }} />}</p>
        {state.preview.sourceIds.length > 0 ? <CopyButton key={state.preview.marker} treatment="text"
          text={state.preview.sourceIds.join("\n")} label={t("thread.trimCopy")} copiedLabel={t("thread.trimCopied")}
          failedLabel={t("thread.trimCopyFailed")} /> : null}
        {state.preview.spillRetrievalLost ? <Notice tone="bad">{<CountPhrase locale={locale} pattern={t("thread.trimSpill")} facts={{ n: countFact(state.preview.spills) }} />}</Notice> : null}
      </> : null}
      <WorkSheetRetiringRegion visible={state.kind === "ready"}>
        <Button variant="ghost" state={exportAvailable && exportResult === "pending" ? running(t("activity.actionPending")) : undefined}
          reasonSlot reason={exportAvailable ? undefined : t("thread.trimExportUnavailable")}
          onClick={onExport}>{t("thread.trimExport")}</Button>
        <p>{t("thread.trimExport.contents")}</p>
      </WorkSheetRetiringRegion>
      {exportResult === "failed" ? <Notice tone="bad">{t(`thread.trimExport.${exportResult}`)}</Notice>
        : exportResult && exportResult !== "cancelled" ? <p role="status">{t(`thread.trimExport.${exportResult}`)}</p> : null}
      <WorkSheetRetiringRegion visible={state.kind === "ready" && state.preview.sourceIds.length > 0}>
        {extraction}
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
  if (!open) return <Button variant="ghost" buttonRef={opener} onClick={event => {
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
    <Button variant="ghost" reason={!source ? t("thread.trimChooseSource") : undefined} reasonSlot onClick={() => {
      if (source) onAsk(source, key);
    }}>{t("thread.trimAsk")}</Button>
    <Button variant="ghost" onClick={event => {
      transfer.current = document.activeElement === event.currentTarget;
      setOpen(false);
    }}>{t("common.close")}</Button>
  </>;
}
