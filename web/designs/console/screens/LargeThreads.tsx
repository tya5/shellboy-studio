import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { ThreadActions } from "../../../ui-core/src/branching";
import { LargeThreadReview } from "../../../ui-core/src/large-threads";
import type { ThreadSummary } from "../../../data/src";
import { ThreadExportReview } from "../../../ui-core/src/thread-export-review";
import { exportThread } from "../../../data/src/thread-export";
import { Check } from "../system/components/Check";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { SettingRow } from "../system/components/SettingRow";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { WorkSheet } from "../system/components/WorkSheet";
import { visibleFocusTarget } from "../system/focus";

export function LargeThreads({ model, onBack }: { model: AppModel; onBack(): void }) {
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const epoch = owner.state === "connected" ? owner.info.operation_epoch : undefined;
  const t = model.t.value;
  return model.data.coreManagement.value && instance && epoch
    ? <Review key={JSON.stringify([instance, epoch])} model={model} instance={instance} epoch={epoch} onBack={onBack} />
    : <PageHeader title={t("largeThreads.title")} description={t("activity.actionDisconnected")}
        actions={<Button variant="ghost" onClick={onBack}>{t("largeThreads.backStorage")}</Button>} />;
}

function Review({ model, instance, epoch, onBack }: { model: AppModel; instance: string; epoch: string; onBack(): void }) {
  const current = () => {
    const owner = model.data.owner.peek();
    return model.data.coreManagement.peek() && owner.state === "connected" && owner.info.instance_id === instance && owner.info.operation_epoch === epoch;
  };
  const [review] = useState(() => new LargeThreadReview(model.ops, model.data, instance, epoch, current));
  const [actions] = useState(() => new ThreadActions(model.ops, model.threadActions.peek().scope));
  const [targetId, setTarget] = useState<string>();
  const [action, setAction] = useState<"archive" | "delete" | "export">();
  const [exportReview] = useState(() => new ThreadExportReview());
  const exportState = exportReview.kind;
  const opener = useRef<HTMLElement>();
  const stopButton = useRef<HTMLButtonElement>(null);
  const allButton = useRef<HTMLButtonElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  const focus = useRef<{ returnTo: "all" | "selected"; from: HTMLElement; waitUntilIdle?: boolean }>();
  const returnFocus = () => visibleFocusTarget(opener.current);
  const t = model.t.value;
  useLayoutEffect(() => {
    void review.page(true);
    return () => { review.retire(); exportReview.retire(); };
  }, [review, exportReview]);
  const listHint = model.data.listHint.value;
  const deleteHint = model.data.deletePreviewHint.value;
  const acceptedHint = useRef({ listHint, deleteHint });
  useLayoutEffect(() => {
    const prior = acceptedHint.current;
    if (prior.listHint === listHint && prior.deleteHint === deleteHint) return;
    acceptedHint.current = { listHint, deleteHint };
    review.invalidateRanking();
    if (prior.listHint !== listHint && !review.pending.peek()) void review.page(true);
  }, [listHint, deleteHint, review]);
  const canonical = model.data.threadRows.value;
  const pageIds = review.ids.value;
  useLayoutEffect(() => model.data.pinMeasurementRows(pageIds), [model, pageIds]);
  const sizes = review.sizes.value;
  const unreadable = review.unreadable.value;
  const rows = [...new Set([...pageIds, ...sizes.keys(), ...unreadable])].flatMap(id => {
    const row = canonical.get(id);
    return row ? [row] : [];
  });
  const target = targetId ? canonical.get(targetId) : undefined;
  useLayoutEffect(() => {
    if (!targetId || target) return;
    exportReview.retire();
    actions.closeSelection(actions.selection.peek().session);
    setAction(undefined);
    setTarget(undefined);
  }, [targetId, target, actions, exportReview]);
  const pending = review.pending.value;
  const selected = review.selected.value;
  useLayoutEffect(() => {
    const handoff = focus.current;
    if (!handoff) return;
    if (document.activeElement !== handoff.from && document.activeElement !== document.body) { focus.current = undefined; return; }
    if (!pending) {
      focus.current = undefined;
      (handoff.returnTo === "selected" ? selectedButton.current ?? allButton.current : allButton.current)?.focus();
    } else if (handoff.waitUntilIdle) {
      progress.current?.focus();
      if (progress.current) handoff.from = progress.current;
    } else if (stopButton.current) {
      stopButton.current.focus();
      handoff.from = stopButton.current;
    }
  }, [pending]);
  const ranked = [...rows].sort((a,b) => (sizes.get(b.thread_id)?.total ?? -1) - (sizes.get(a.thread_id)?.total ?? -1));
  const measured = ranked.filter(row => sizes.has(row.thread_id));
  const total = measured.reduce((sum, row) => sum + sizes.get(row.thread_id)!.total, 0);
  const partial = !review.complete.value || measured.length !== sizes.size;
  const back = (click: () => void, label: string) => <Button variant="ghost" onClick={click}>{label}</Button>;
  const badge = (row: ThreadSummary) => row.archived_at ? <span class="muted caption">{t("largeThreads.archived")}</span> : null;
  const dismiss = () => { exportReview.retire(); setAction(undefined); actions.closeSelection(actions.selection.peek().session); };
  const deleteReview = () => {
    if (!target || !current() || !actions.startSelection()) return;
    const session = actions.selection.peek().session;
    actions.toggleSelectedThread(session, target.thread_id, target.title, !!target.archived_at);
    actions.reviewSelectedDelete(session, true);
    exportReview.retire();
    setAction("delete");
  };
  const doExport = () => target && exportReview.start(exportThread, { instance, epoch, thread_id: target.thread_id },
    () => current() && model.data.threadRows.peek().has(target.thread_id));
  const exportText = exportState && exportState !== "cancelled" ? t(`thread.trimExport.${exportState}`) : undefined;
  if (target) {
    const size = sizes.get(target.thread_id);
    const actionRow = (kind: "trim" | NonNullable<typeof action>, label: string, description: string) => <SettingRow first={kind === "trim"} label={label} description={description}
      control={<Button variant="ghost" onClick={event => {
        opener.current = event.currentTarget;
        if (kind === "trim") { if (current()) model.openThreadTrim(target.thread_id, instance, epoch); }
        else if (kind === "delete") deleteReview(); else setAction(kind);
      }}>{t("largeThreads.review")}</Button>} />;
    return <>
      <PageHeader title={target.title || target.thread_id} count={badge(target)} description={size ? t("largeThreads.history", { amount: formatBytes(size.history) }) : t("largeThreads.unmeasured")}
        actions={back(() => setTarget(undefined), t("largeThreads.backList"))} />
      {actionRow("trim", t("thread.trim"), t("largeThreads.trimNote"))}
      {!target.archived_at && actionRow("archive", t("action.archive"), t("largeThreads.archiveNote"))}
      {actionRow("delete", t("largeThreads.delete"), t("largeThreads.deleteNote"))}
      {actionRow("export", t("largeThreads.exportDelete"), t("largeThreads.exportNote"))}
      {action === "delete" && <ThreadDeleteDialog model={model} actions={actions} target={{ threadIds: [target.thread_id], session: actions.selection.value.session, titleOf: () => target.title }}
        onClose={dismiss} getReturnFocusTarget={returnFocus} />}
      {(action === "export" || action === "archive") && <WorkSheet open committedReturn title={t(action === "export" ? "largeThreads.exportDelete" : "action.archive")}
          onClose={dismiss} getReturnFocusTarget={returnFocus} close={{ label: t("thread.deleteCancel"), focus: "initial" }}>
        {action === "archive" ? <div class="stack"><p>{t("largeThreads.archiveNote")}</p><Button variant="primary" onClick={() => {
          if (!current()) return;
          dismiss(); void model.archive(target.thread_id);
        }}>{t("action.archive")}</Button></div> : <div class="stack"><p>{t("thread.trimExport.contents")}</p>
          {exportState === "pending" ? <p role="status">{exportText}</p> : <Button variant="ghost" onClick={() => void doExport()}>{t("thread.trimExport")}</Button>}
          {exportText && exportState !== "pending" && <Notice tone={exportState === "failed" ? "bad" : undefined}>{exportText}</Notice>}
          {(exportState === "saved" || exportState === "handedOff") && <Button variant="ghost" onClick={deleteReview}>{t("largeThreads.reviewDelete")}</Button>}
        </div>}
      </WorkSheet>}
    </>;
  }
  const measure = (all: boolean) => <Button variant="ghost" buttonRef={all ? allButton : selectedButton} onClick={event => {
    if (document.activeElement === event.currentTarget) focus.current = { from: event.currentTarget, returnTo: all ? "all" : "selected" };
    void review.measure(all);
  }}>{t(all ? "largeThreads.all" : "largeThreads.selected")}</Button>;
  return <>
    <PageHeader title={t("largeThreads.title")} description={t("largeThreads.intro")} actions={back(onBack,t("largeThreads.backStorage"))} />
    <div class="stack">
      <div class="band">
        {!pending && !review.loading.value && rows.length ? measure(true) : <span class="muted caption">{t("largeThreads.all")}</span>}
        {!pending && !review.loading.value && selected.size ? measure(false) : <span class="muted caption">{t("largeThreads.selected")}</span>}
        {pending && !pending.stopping ? <Button variant="ghost" buttonRef={stopButton} onClick={event => {
          if (document.activeElement === event.currentTarget) focus.current = { from: event.currentTarget, returnTo: focus.current?.returnTo ?? "all", waitUntilIdle: true };
          review.stop();
        }}>{t("largeThreads.stop")}</Button> : <span class="muted caption">{t("largeThreads.stop")}</span>}
      </div>
      <div ref={progress} role="status" tabIndex={-1}>
        {t("largeThreads.progress", { measured: measured.length, count: rows.length, amount: measured.length ? formatBytes(total) : t("largeThreads.unmeasured") })}
        {partial && <div>{t("largeThreads.partial")}</div>}
        {pending?.name && <div>{t(pending.finishBeforeStop ? "largeThreads.finishBeforeStop" : pending.stopping ? "largeThreads.stopping" : "largeThreads.measuring", { name: pending.name })}</div>}
      </div>
      {review.error.value && <Notice tone="bad">{review.error.value}</Notice>}
      <div>{ranked.map(row => <SettingRow key={row.thread_id} layout="actions" label={<Check checked={selected.has(row.thread_id)} onChange={checked => review.select(row.thread_id, checked)}>{row.title || row.thread_id} {badge(row)}</Check>}
        description={pending?.threadId === row.thread_id ? t("largeThreads.rowMeasuring") : sizes.has(row.thread_id) ? formatBytes(sizes.get(row.thread_id)!.total) : unreadable.has(row.thread_id) ? t("largeThreads.unreadable") : t("largeThreads.unmeasured")}
        control={back(() => setTarget(row.thread_id),t("largeThreads.review"))} />)}</div>
      {review.loading.value ? <p role="status">{t("common.loading")}</p> : !pending && review.more.value ? back(() => void review.page(),t("threads.more")) : null}
      <p class="muted caption">{t("largeThreads.note")}</p>
    </div>
  </>;
}
