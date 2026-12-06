import { useId, useLayoutEffect, useState } from "preact/hooks";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { ThreadTrimReview } from "../../../ui-core/src/thread-trim";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { WorkSheet } from "../system/components/WorkSheet";

export function ThreadTrim({ model, threadId, instance, onClose, getReturnFocusTarget }: {
  model: AppModel; threadId: string; instance: string; onClose: () => void;
  getReturnFocusTarget: () => HTMLElement | null;
}) {
  const [review] = useState(() => new ThreadTrimReview(model.ops, instance, threadId, () =>
    model.selectedId.peek() === threadId && model.route.peek().view === "conversation" && model.guideSources.owner() === instance,
    (id, settle) => model.observeTrimAsk(instance, threadId, id, settle)));
  const description = useId();
  const [copied, setCopied] = useState<{ ids: readonly string[]; ok: boolean }>();
  const [extracting, setExtracting] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const eligibleSources = () => {
    const cwd = model.details.value?.cwd?.replaceAll("\\", "/").replace(/\/+$/, "");
    return cwd ? (model.guideSources.value.rows ?? []).filter(source => {
      const path = source.path.replaceAll("\\", "/").replace(/\/+$/, "");
      return !source.readOnly && (path === cwd || path.startsWith(`${cwd}/`));
    }) : [];
  };
  useLayoutEffect(() => extracting ? model.guideSources.watchPicker() : undefined, [extracting, model]);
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
  const askBusy = ask?.kind === "sending" || ask?.kind === "awaiting";
  const busy = state.kind === "confirming" || ask?.kind === "sending";
  const sources = extracting ? eligibleSources() : [];
  const source = sources.find(row => row.name === sourceName);
  const confirm = state.kind === "ready" && state.preview.sourceIds.length > 0 && !extracting
    ? <Button variant="stop-confirm" onClick={() => void review.confirm(state.preview)}>{t("thread.trimConfirm")}</Button> : null;
  return <WorkSheet open committedReturn role="alertdialog" title={t("thread.trim")} dismissOnOutside={false} describedBy={description}
    close={{ label: t("thread.deleteCancel"), placement: "compact-footer", focus: "initial" }}
    onClose={() => { if (!busy) onClose(); }} getReturnFocusTarget={getReturnFocusTarget} footerActions={confirm}>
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
      {!askBusy && (state.kind === "failed" || state.kind === "stale") ? <Button onClick={() => { setExtracting(false); void review.preview(); }}>{t("thread.trimRefresh")}</Button> : null}
      {state.kind === "ready" ? <>
        <p>{t("thread.trimOriginals", { n: state.preview.sourceIds.length, amount: formatBytes(state.preview.logicalBytes) })}</p>
        {state.preview.timeSpan ? <p>{t("thread.trimRange", state.preview.timeSpan)}</p> : null}
        <p>{t("thread.trimCounts", { summaries: state.preview.summaries, spills: state.preview.spills, kept: state.preview.protectedSources })}</p>
        <p>{t("thread.trimShared", { summaries: state.preview.sharedSummaries, spills: state.preview.sharedSpills })}</p>
        {state.preview.sourceIds.length > 0 ? <Button variant="ghost" onClick={async () => {
          const ids = state.preview.sourceIds;
          try { await navigator.clipboard.writeText(ids.join("\n")); setCopied({ ids, ok: true }); }
          catch { setCopied({ ids, ok: false }); }
        }}>{t("thread.trimCopy")}</Button> : null}
        {copied && copied.ids === state.preview.sourceIds ? <p role="status">{t(copied.ok ? "thread.trimCopied" : "thread.trimCopyFailed")}</p> : null}
        <Button variant="ghost" disabled disabledReason={t("thread.trimExportUnavailable")}>{t("thread.trimExport")}</Button>
        {state.preview.spillRetrievalLost ? <Notice tone="bad">{t("thread.trimSpill", { n: state.preview.spills })}</Notice> : null}
        {state.preview.sourceIds.length > 0 && !extracting ? <Button onClick={() => setExtracting(true)}>{t("thread.trimExtract")}</Button> : null}
        {extracting ? <>
          <label>{t("thread.trimDocsSource")} <select value={sourceName} onChange={event => setSourceName(event.currentTarget.value)}>
            <option value="">{t("thread.trimChooseSource")}</option>
            {sources.map(row => <option key={row.name} value={row.name}>{row.name}</option>)}
          </select></label>
          <Button disabled={!source} disabledReason={t("thread.trimChooseSource")} onClick={() => {
            if (source) void review.extract(state.preview, source, () => eligibleSources().includes(source));
          }}>{t("thread.trimAsk")}</Button>
          <Button variant="ghost" onClick={() => setExtracting(false)}>{t("common.close")}</Button>
        </> : null}
      </> : null}
    </div>
  </WorkSheet>;
}
