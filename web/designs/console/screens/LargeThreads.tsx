import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { ThreadActions } from "../../../ui-core/src/branching";
import { LargeThreadReview } from "../../../ui-core/src/large-threads";
import type { ThreadSummary } from "../../../data/src";
import { exportThread, type ThreadExportOutcome } from "../../../data/src/thread-export";
import { Check } from "../system/components/Check";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { SettingRow } from "../system/components/SettingRow";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { WorkSheet } from "../system/components/WorkSheet";
import { visibleFocusTarget } from "../system/focus";
import { ThreadTrim } from "./ThreadTrim";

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
  const [review] = useState(() => new LargeThreadReview(model.ops, instance, current));
  const [actions] = useState(() => new ThreadActions(model.ops, model.threadActions.peek().scope));
  const [target, setTarget] = useState<ThreadSummary>();
  const [action, setAction] = useState<"trim" | "archive" | "delete" | "export">();
  const [exportState, setExport] = useState<ThreadExportOutcome | "pending">();
  const exportAbort = useRef<AbortController>();
  const opener = useRef<HTMLElement>();
  const returnFocus = () => visibleFocusTarget(opener.current);
  const t = model.t.value;
  useLayoutEffect(() => {
    void review.page();
    return () => { review.retire(); exportAbort.current?.abort(); };
  }, [review]);
  const rows = review.rows.value;
  const sizes = review.sizes.value;
  const pending = review.pending.value;
  const selected = review.selected.value;
  const ranked = [...rows].sort((a,b) => (sizes.get(b.thread_id)?.total ?? -1) - (sizes.get(a.thread_id)?.total ?? -1));
  const total = [...sizes.values()].reduce((sum, row) => sum + row.total, 0);
  const back = (click: () => void, label: string) => <Button variant="ghost" onClick={click}>{label}</Button>;
  const badge = (row: ThreadSummary) => row.archived_at ? <span class="muted caption">{t("largeThreads.archived")}</span> : null;
  const dismiss = () => { setAction(undefined); actions.closeSelection(actions.selection.peek().session); };
  const deleteReview = () => {
    if (!target || !current() || !actions.startSelection()) return;
    const session = actions.selection.peek().session;
    actions.toggleSelectedThread(session, target.thread_id, target.title, !!target.archived_at);
    actions.reviewSelectedDelete(session, true);
    setAction("delete");
  };
  const doExport = async () => {
    if (!current() || !target || exportAbort.current) return;
    const abort = new AbortController();
    exportAbort.current = abort;
    setExport("pending");
    const result = await exportThread({ instance, epoch, thread_id: target.thread_id }, abort.signal);
    if (!abort.signal.aborted && current()) setExport(result);
    if (exportAbort.current === abort) exportAbort.current = undefined;
  };
  const exportText = exportState && exportState !== "cancelled" ? t(`thread.trimExport.${exportState}`) : undefined;
  if (target) {
    const size = sizes.get(target.thread_id);
    const actionRow = (kind: typeof action, label: string, description: string) => <SettingRow first={kind === "trim"} label={label} description={description}
      control={<Button variant="ghost" onClick={event => {
        opener.current = event.currentTarget;
        if (kind === "delete") deleteReview(); else { setExport(undefined); setAction(kind); }
      }}>{t("largeThreads.review")}</Button>} />;
    return <>
      <PageHeader title={target.title || target.thread_id} count={badge(target)} description={size ? t("largeThreads.history", { amount: formatBytes(size.history) }) : t("largeThreads.unmeasured")}
        actions={back(() => setTarget(undefined), t("largeThreads.backList"))} />
      {actionRow("trim", t("thread.trim"), t("largeThreads.trimNote"))}
      {!target.archived_at && actionRow("archive", t("action.archive"), t("largeThreads.archiveNote"))}
      {actionRow("delete", t("largeThreads.delete"), t("largeThreads.deleteNote"))}
      {actionRow("export", t("largeThreads.exportDelete"), t("largeThreads.exportNote"))}
      {action === "trim" && <ThreadTrim model={model} threadId={target.thread_id} instance={instance} isCurrent={current} onClose={dismiss} getReturnFocusTarget={returnFocus} />}
      {action === "delete" && <ThreadDeleteDialog model={model} actions={actions} target={{ threadIds: [target.thread_id], session: actions.selection.value.session, titleOf: () => target.title }}
        onClose={dismiss} getReturnFocusTarget={returnFocus} />}
      {(action === "export" || action === "archive") && <WorkSheet open committedReturn title={t(action === "export" ? "largeThreads.exportDelete" : "action.archive")}
          onClose={dismiss} getReturnFocusTarget={returnFocus} close={{ label: t("thread.deleteCancel"), focus: "initial" }}>
        {action === "archive" ? <div class="stack"><p>{t("largeThreads.archiveNote")}</p><Button variant="primary" onClick={() => {
          if (!current()) return;
          dismiss(); void model.archive(target.thread_id); setTarget(undefined);
        }}>{t("action.archive")}</Button></div> : <div class="stack"><p>{t("thread.trimExport.contents")}</p>
          {exportState === "pending" ? <p role="status">{exportText}</p> : <Button variant="ghost" onClick={() => void doExport()}>{t("thread.trimExport")}</Button>}
          {exportText && exportState !== "pending" && <Notice tone={exportState === "failed" ? "bad" : undefined}>{exportText}</Notice>}
          {(exportState === "saved" || exportState === "handedOff") && <Button variant="ghost" onClick={deleteReview}>{t("largeThreads.reviewDelete")}</Button>}
        </div>}
      </WorkSheet>}
    </>;
  }
  const measure = (all: boolean) => <Button variant="ghost" onClick={() => void review.measure(all)}>{t(all ? "largeThreads.all" : "largeThreads.selected")}</Button>;
  return <>
    <PageHeader title={t("largeThreads.title")} description={t("largeThreads.intro")} actions={back(onBack,t("largeThreads.backStorage"))} />
    <div class="stack">
      <div class="band">
        {!pending && !review.loading.value && rows.length ? measure(true) : <span class="muted caption">{t("largeThreads.all")}</span>}
        {!pending && !review.loading.value && selected.size ? measure(false) : <span class="muted caption">{t("largeThreads.selected")}</span>}
        {pending && !pending.stopping ? back(() => review.stop(),t("largeThreads.stop")) : <span class="muted caption">{t("largeThreads.stop")}</span>}
      </div>
      <div role="status">
        {t("largeThreads.progress", { measured: sizes.size, count: rows.length, amount: sizes.size ? formatBytes(total) : t("largeThreads.unmeasured") })}
        {pending?.name && <div>{t(pending.stopping ? "largeThreads.stopping" : "largeThreads.measuring", { name: pending.name })}</div>}
      </div>
      {review.error.value && <Notice tone="bad">{review.error.value}</Notice>}
      <div>{ranked.map(row => <SettingRow key={row.thread_id} layout="actions" label={<Check disabled={!!pending} checked={selected.has(row.thread_id)} onChange={checked => review.select(row.thread_id, checked)}>{row.title || row.thread_id} {badge(row)}</Check>}
        description={pending?.threadId === row.thread_id ? t("largeThreads.rowMeasuring") : sizes.has(row.thread_id) ? formatBytes(sizes.get(row.thread_id)!.total) : t("largeThreads.unmeasured")}
        control={back(() => setTarget(row),t("largeThreads.review"))} />)}</div>
      {review.loading.value ? <p role="status">{t("common.loading")}</p> : !pending && review.more.value ? back(() => void review.page(),t("threads.more")) : null}
      <p class="muted caption">{t("largeThreads.note")}</p>
    </div>
  </>;
}
