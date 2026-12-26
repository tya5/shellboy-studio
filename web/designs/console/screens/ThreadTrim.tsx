import { CountPhrase, countFact } from "../system/components/StableValue";
import type { ComponentChildren } from "preact";
import { useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { errorMessage, formatBytes, type AppModel } from "../../../ui-core/src";
import type { GuideSource, ThreadTrimPreview } from "../../../data/src";
import { guideDestinationKey, writableGuideDestination } from "../../../ui-core/src/guide-sources";
import type { Translate } from "../../../ui-core/src/i18n";
import { ThreadTrimReview, trimCounts, type TrimReviewState, type TrimExtractionState, type TrimConfirmation, type TrimExportView } from "../../../ui-core/src/thread-trim";
import { CopyButton } from "../system/components/CopyButton";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { SheetParts, WorkSheet, WorkSheetRetiringRegion } from "../system/components/WorkSheet";
import type { ListRowSpec, PropertyRowSpec } from "../system/section/spec";
import { ACTION_PENDING, blocked, ConnectionStatus, control, type Control, HELD, LOST_CONNECTION, READY, running, UNAVAILABLE } from "../system/connection-status";

export function ThreadTrim({ model, threadId, threadTitle, instance, onClose, getReturnFocusTarget }: {
  model: AppModel; threadId: string; threadTitle: string; instance: string; onClose: () => void;
  getReturnFocusTarget: () => HTMLElement | null;
}) {
  const [review] = useState(() => new ThreadTrimReview(model.ops, instance, model.data.threadContext(threadId), () =>
    model.selectedId.peek() === threadId && model.route.peek().view === "conversation" && model.guideSources.owner() === instance,
    (id, settle) => model.observeTrimAsk(instance, threadId, id, settle), model.data.threadExporter.exportThread));
  const [extracting, setExtracting] = useState(false);
  // The Extract option opens and closes the extraction; it stays in place, so the closed extraction returns focus to it.
  const extractOpener = useRef<HTMLButtonElement | null>(null);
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
  return <ThreadTrimSheet thread={{ id: threadId, title: threadTitle }} t={model.t.value} locale={model.lang.value} state={state} ask={review.askView.value} exportView={review.exportView}
    confirmation={review.confirmation} extracting={extracting} onClose={onClose} getReturnFocusTarget={getReturnFocusTarget}
    onConfirm={preview => {
      // A failure after the sheet closed goes to the band (Studio 635); the claim at press supersedes older results there.
      const claim = model.bandFeedback.peek().claim();
      void review.confirm(preview, error => claim.settle(model.t.peek()("action.failed", { action: model.t.peek()("thread.trim"), message: errorMessage(error) })));
    }} onExport={() => void review.export()} onPreview={() => void review.preview()} onExtractToggle={opener => { extractOpener.current = opener; setExtracting(open => !open); }}
    extraction={<TrimExtraction model={model} instance={instance} review={review} opener={() => extractOpener.current}
      preview={state.kind === "ready" ? state.preview : undefined} open={extracting} setOpen={setExtracting} />} />;
}

export function ThreadTrimSheet({ thread, t, locale, state, ask, exportView, confirmation, extracting, extraction,
  onClose, getReturnFocusTarget, onConfirm, onExport, onPreview, onExtractToggle }: {
  thread: { id: string; title: string }; t: Translate; locale?: string; state: TrimReviewState; ask?: TrimExtractionState; exportView: TrimExportView;
  confirmation: TrimConfirmation; extracting: boolean; extraction?: ComponentChildren;
  onClose: () => void; getReturnFocusTarget: () => HTMLElement | null;
  onConfirm: (preview: ThreadTrimPreview) => void; onExport: () => void; onPreview: () => void; onExtractToggle?: (opener: HTMLButtonElement) => void;
}) {
  const description = useId();
  const { kind: exportResult, available: exportAvailable } = exportView;
  const askBusy = ask?.kind === "sending" || ask?.kind === "awaiting";
  // Closing is the heading icon and always closes. Cancel keeps its word: `running` while a sent Trim runs, ready where it
  // still stops the work (nothing sent yet, an export, an Ask). The reviewed preview stays while its Trim runs; its options
  // stay in place, held (Studio 640).
  const shown = state.kind === "ready" || state.kind === "confirming" ? state.preview : undefined;
  const connection = control(blocked(LOST_CONNECTION, t), useContext(ConnectionStatus));
  const exportControl: Control = state.kind === "confirming" ? { state: HELD } : !exportAvailable ? connection
    : exportResult === "pending" ? { state: running(t(ACTION_PENDING)) } : { state: READY };
  return <WorkSheet t={t} open committedReturn role="alertdialog" title={t("sheet.title.trim")} dismissOnOutside={false} describedBy={description}
    close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("thread.deleteCancel"), state: state.kind === "confirming" && state.sent ? running(t(ACTION_PENDING)) : undefined } }}
    onClose={onClose} getReturnFocusTarget={getReturnFocusTarget} outcome={state.kind === "failed" ? { kind: "refused", message: state.error.message, action: { label: t("thread.trimRefresh"), variant: "ghost", run: onPreview, state: askBusy ? UNAVAILABLE : undefined } } : undefined}
    confirmation={{ label: t("thread.trimConfirm"), visible: confirmation.kind === "confirming" || (!extracting && confirmation.kind !== "hidden"),
      state: confirmation.kind === "confirming" || confirmation.kind === "exportPending" ? running(t(ACTION_PENDING)) : undefined,
      activate: () => { if (confirmation.kind === "ready" && !extracting) onConfirm(confirmation.preview); } }}>
    <SheetParts t={t} language={locale ?? "en"} title={t("sheet.title.trim")} effect={t("sheet.trim.effect")} effectId={description}
      facts={shown ? trimFacts(t, thread, shown) : undefined} />
    {/* The options are the shown preview's; with it they retire, handing off only focus they owned, and are dropped. */}
    <WorkSheetRetiringRegion visible={!!shown}>
      {shown ? <SheetParts t={t} language={locale ?? "en"} title={t("sheet.title.trim")}
        options={trimOptions(t, shown, exportControl, state.kind === "confirming", onExport, extracting, onExtractToggle)} /> : null}
    </WorkSheetRetiringRegion>
    {/* The extraction retires with the preview it would use: owned focus goes to Cancel before it is dropped. */}
    <WorkSheetRetiringRegion visible={state.kind === "ready" && state.preview.sourceIds.length > 0}>{extraction}</WorkSheetRetiringRegion>
    {state.kind === "ready" && state.preview.spillRetrievalLost ? <Notice tone="bad">{<CountPhrase locale={locale} pattern={t("thread.trimSpill")} facts={{ n: countFact(state.preview.spills) }} />}</Notice> : null}
    {state.kind === "queued" ? <Notice>{t("thread.trimQueued")}</Notice> : null}
    {state.kind === "stale" ? <p role="status">{t("thread.trimStale")}</p> : null}
    {askBusy ? <p role="status">{t("thread.trimAskWaiting")}</p> : null}
    {ask?.kind === "closed" ? <p role="status">{t("thread.trimAskClosed")}</p> : null}
    {ask?.kind === "failed" ? <Notice tone="bad">{ask.error.message}</Notice> : null}
    {ask?.kind === "answered" ? <><p>{t("thread.trimAskReply")}</p><blockquote>{ask.text}</blockquote>
      {ask.partial ? <p>{t("thread.trimAskPartial")}</p> : null}</> : null}
    {!askBusy && state.kind === "stale" ? <Button variant="ghost" onClick={onPreview}>{t("thread.trimRefresh")}</Button> : null}
    {exportResult === "failed" ? <Notice tone="bad">{t(`thread.trimExport.${exportResult}`)}</Notice>
      : exportResult && exportResult !== "cancelled" ? <p role="status">{t(`thread.trimExport.${exportResult}`)}</p> : null}
  </WorkSheet>;
}

function TrimExtraction({ model, instance, review, opener, preview, open, setOpen }: {
  model: AppModel; instance: string; review: ThreadTrimReview; opener: () => HTMLElement | null; preview: ThreadTrimPreview | undefined;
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
  return <TrimExtractionDisclosure t={model.t.value} open={open} setOpen={setOpen} opener={opener}
    rows={open ? eligible(model.guideSources.value.rows) ?? [] : []} qualified={qualified}
    onAsk={(source, key) => {
      if (preview) void review.extract(preview, source,
        () => !!writableGuideDestination(eligible(model.guideSources.pickerRows(instance)), key));
    }} />;
}

/** The extraction a separate opener (the Extract option) opens: focus moves in from the opener and back to it on Close. */
export function TrimExtractionDisclosure({ t, open, setOpen, opener, rows, qualified, onAsk }: {
  t: Translate; open: boolean; setOpen: (open: boolean) => void; opener: () => HTMLElement | null;
  rows: readonly GuideSource[]; qualified: readonly GuideSource[] | undefined;
  onAsk: (source: GuideSource, key: string) => void;
}) {
  const picker = useRef<HTMLSelectElement>(null);
  const returning = useRef(false);
  const [key, setKey] = useState("");
  useLayoutEffect(() => { if (!open) setKey(""); }, [open]);
  useLayoutEffect(() => {
    if (open && document.activeElement === opener()) picker.current?.focus({ preventScroll: true });
    else if (!open && returning.current) opener()?.focus({ preventScroll: true });
    returning.current = false;
  }, [open]);
  const source = writableGuideDestination(qualified, key);
  useLayoutEffect(() => { if (qualified && key && !source) setKey(""); }, [qualified, key, source]);
  if (!open) return null;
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
      returning.current = document.activeElement === event.currentTarget;
      setOpen(false);
    }}>{t("common.close")}</Button>
  </>;
}

const count = (evidence: { readonly count: number; readonly exact: true }) => ({ kind: "count-fact", fact: countFact(evidence) }) as const;
function trimFacts(t: Translate, thread: { id: string; title: string }, preview: ThreadTrimPreview): PropertyRowSpec[] {
  const row = (id: string, label: string, value: PropertyRowSpec["value"]): PropertyRowSpec => ({ family: "property", id, label, value });
  const n = trimCounts(preview);
  return [
    row("thread", thread.title || thread.id.slice(0, 8), { kind: "command", command: thread.id.slice(0, 8) }),
    row("originals", t("sheet.trim.originals"), count(n.originals)),
    row("logical", t("sheet.trim.logical"), { kind: "size", bytes: preview.logicalBytes }),
    row("freed", t("sheet.trim.freed"), { kind: "unknown-until-run" }),
    ...(preview.timeSpan ? [row("first", t("sheet.trim.first"), { kind: "time", iso: preview.timeSpan.first }),
      row("last", t("sheet.trim.last"), { kind: "time", iso: preview.timeSpan.last })] : []),
    row("summaries", t("sheet.trim.summaries"), count(n.summaries)),
    row("spills", t("sheet.trim.spills"), count(n.spills)),
    row("kept", t("sheet.trim.kept"), count(n.kept)),
    row("shared-summaries", t("sheet.trim.sharedSummaries"), count(n.sharedSummaries)),
    row("shared-spills", t("sheet.trim.sharedSpills"), count(n.sharedSpills)),
  ];
}

/**
 * The options beside the reviewed preview: export first, copy the original IDs, extract knowledge. All are held while the Trim
 * runs. The copy row is the preview's own (keyed by its marker), so a copied announcement never carries over to a newer preview.
 */
function trimOptions(t: Translate, preview: ThreadTrimPreview, exportControl: Control, held: boolean, onExport: () => void, extracting: boolean, onExtractToggle?: (opener: HTMLButtonElement) => void): ListRowSpec[] {
  const state = held ? HELD : undefined;
  return [
    { family: "list", id: "export", title: t("sheet.trim.exportTitle"), description: t("sheet.trim.exportText"), target: { kind: "none" }, action: { label: t("sheet.trim.exportAction"), ...exportControl, run: onExport } } satisfies ListRowSpec,
    ...(preview.sourceIds.length ? [{ family: "list", id: `copy:${preview.marker}`, title: t("sheet.trim.copyTitle"), description: t("sheet.trim.copyText"), target: { kind: "none" }, action: { label: t("sheet.trim.copyAction"), state,
      copy: { text: preview.sourceIds.join("\n"), copiedLabel: t("thread.trimCopied"), failedLabel: t("thread.trimCopyFailed") } } } satisfies ListRowSpec] : []),
    ...(preview.sourceIds.length && onExtractToggle ? [{ family: "list", id: "extract", title: t("sheet.trim.extractTitle"), description: t("sheet.trim.extractText"), target: { kind: "none" }, action: { label: t("sheet.trim.extractAction"), state, expanded: extracting, run: onExtractToggle } } satisfies ListRowSpec] : []),
  ];
}
