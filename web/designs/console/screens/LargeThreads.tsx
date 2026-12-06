import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { ThreadActions } from "../../../ui-core/src/branching";
import { LargeThreadReview, type LargeThreadRow } from "../../../ui-core/src/large-threads";
import { ThreadExportReview } from "../../../ui-core/src/thread-export-review";
import { exportThread } from "../../../data/src/thread-export";
import { Check } from "../system/components/Check";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { SettingRow } from "../system/components/SettingRow";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { WorkSheet } from "../system/components/WorkSheet";
import { StorageConsultForm } from "./StorageActions";
import { largeThreadsConsultText } from "../../../ui-core/src/large-threads-consult";
import { returnFocusAfterCommit, visibleFocusTarget } from "../system/focus";

export function LargeThreads({ model, onBack }: { model: AppModel; onBack(): void }) {
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const epoch = owner.state === "connected" ? owner.info.operation_epoch : undefined;
  const t = model.t.value;
  return model.data.coreManagement.value && instance && epoch
    ? <LargeThreadsBinding key={JSON.stringify([instance, epoch])} model={model} instance={instance} epoch={epoch} onBack={onBack} />
    : <PageHeader title={t("largeThreads.title")} description={t("activity.actionDisconnected")}
        actions={<Button variant="ghost" onClick={onBack}>{t("largeThreads.backStorage")}</Button>} />;
}

function LargeThreadsBinding({ model, instance, epoch, onBack }: { model: AppModel; instance: string; epoch: string; onBack(): void }) {
  const current = () => {
    const owner = model.data.owner.peek();
    return model.data.coreManagement.peek() && owner.state === "connected" && owner.info.instance_id === instance && owner.info.operation_epoch === epoch;
  };
  const [review] = useState(() => new LargeThreadReview(model.ops, model.data.listHint, instance, epoch, current));
  useLayoutEffect(() => { void review.refresh(); return () => review.retire(); }, [review]);
  const [actions] = useState(() => new ThreadActions(model.ops, model.threadActions.peek().scope));
  const [exportReview] = useState(() => new ThreadExportReview());
  const t = model.t.value;
  useLayoutEffect(() => () => exportReview.retire(), [exportReview]);
  const retireActions = () => { exportReview.retire(); actions.closeSelection(actions.selection.peek().session); };
  const missing = (id: string, message: string) => {
    if (!current() || !review.rows.peek().has(id)) return;
    review.error.value = message;
    retireActions();
    review.remove(id);
  };
  return <LargeThreadsView t={t} onBack={onBack} snapshot={{
    rows: review.rows.value, sizes: review.sizes.value, unreadable: review.unreadable.value,
    selected: review.selected.value, pending: review.pending.value, loading: review.loading.value,
    complete: review.complete.value, stale: review.stale.value, cursor: review.cursor.value,
    error: review.error.value, listError: review.listError.value,
  }} trimTarget={{ model, instance, epoch }} blocked={model.ops.measurementBlocked(instance)} exportState={exportReview.kind} consultScope={review}
    canConsult={review.hasSnapshot.value && model.connection.value === "connected" && model.data.rescue.value === null && model.storageConsult.view.value === "ready"}
    commands={{
      measure: all => void review.measure(all), stop: () => review.stop(), select: (id, checked) => review.select(id, checked),
      refresh: () => void review.refresh(), more: () => void review.more(), retire: retireActions,
      archive: id => {
        if (!current()) return;
        void model.archive(id, { instance, epoch }).then(out => {
          if (out) review.settleArchive(id, out);
        });
      },
      export: id => void exportReview.start(exportThread, { instance, epoch, thread_id: id },
        () => current() && review.rows.peek().has(id), outcome => { if (outcome === "notFound") missing(id, t("thread.trimExport.notFound")); }),
      startDelete: row => {
        if (!current() || !actions.startSelection()) return false;
        const session = actions.selection.peek().session;
        actions.toggleSelectedThread(session, row.thread_id, row.title, row.archived);
        actions.reviewSelectedDelete(session, true);
        exportReview.retire();
        return true;
      },
      consult: async goal => {
        if (!current() || model.connection.peek() !== "connected" || model.data.rescue.peek() !== null || model.storageConsult.view.peek() !== "ready") return;
        const facts = review.consultFacts();
        if (!facts) return;
        const out = await model.storageConsult.create(largeThreadsConsultText(t, facts, goal));
        if (current() && "message" in out) return out.message;
      },
    }} renderDelete={(target, onClose, getReturnFocusTarget) => <ThreadDeleteDialog model={model} actions={actions}
      target={{ threadIds: [target.thread_id], session: actions.selection.value.session, titleOf: () => target.title }}
      onClose={onClose} onMissing={missing} onAccepted={ids => ids.forEach(id => review.remove(id))} getReturnFocusTarget={getReturnFocusTarget} />} />;
}

type Published<K extends keyof LargeThreadReview> = LargeThreadReview[K] extends { value: infer V } ? V : never;
export type LargeThreadsSnapshot = { [K in "rows" | "sizes" | "unreadable" | "selected" | "pending" | "loading" | "complete" | "stale" | "cursor" | "error" | "listError"]: Published<K> };
export type LargeThreadsViewProps = {
  t: Translate; snapshot: LargeThreadsSnapshot; onBack(): void; blocked: boolean;
  exportState: ThreadExportReview["kind"]; consultScope: object; canConsult: boolean;
  trimTarget?: { model: Pick<AppModel, "openThreadTrim">; instance: string; epoch: string };
  commands: {
    measure(all: boolean): void; stop(): void; select(id: string, checked: boolean): void; refresh(): void; more(): void;
    archive(id: string): void; export(id: string): void; retire(): void;
    startDelete(row: LargeThreadRow): boolean; consult(goal: string): Promise<string | undefined>;
  };
  renderDelete(row: LargeThreadRow, close: () => void, returnFocus: () => HTMLElement | null): ComponentChildren;
};

export function LargeThreadsView({ t, snapshot, onBack, trimTarget, blocked, exportState, consultScope, canConsult, commands, renderDelete }: LargeThreadsViewProps) {
  const [targetId, setTarget] = useState<string>();
  const [action, setAction] = useState<"archive" | "delete" | "export">();
  const opener = useRef<HTMLElement>();
  const stopButton = useRef<HTMLButtonElement>(null);
  const allButton = useRef<HTMLButtonElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  const focus = useRef<{ returnTo: "all" | "selected"; from: HTMLElement; waitUntilIdle?: boolean }>();
  const detail = useRef<HTMLDivElement>(null);
  const listBack = useRef<HTMLButtonElement>(null);
  const listFocus = () => visibleFocusTarget(listBack.current);
  const returnFocus = () => visibleFocusTarget(opener.current) ?? listFocus();
  const rows = [...snapshot.rows.values()];
  const { sizes, unreadable, loading, pending, selected } = snapshot;
  const target = targetId ? snapshot.rows.get(targetId) : undefined;
  const retiringFocus = targetId && !target && detail.current?.contains(document.activeElement) ? document.activeElement : null;
  useLayoutEffect(() => {
    if (!targetId || target) return;
    if (retiringFocus) returnFocusAfterCommit(listFocus, retiringFocus);
    commands.retire();
    setAction(undefined);
    setTarget(undefined);
  }, [targetId, target, commands, retiringFocus]);
  const canMeasure = !pending && !loading && !blocked;
  useLayoutEffect(() => {
    const handoff = focus.current;
    if (!handoff) return;
    if (document.activeElement !== handoff.from && document.activeElement !== document.body) { focus.current = undefined; return; }
    if (!pending) {
      focus.current = undefined;
      (handoff.returnTo === "selected" ? selectedButton.current ?? allButton.current ?? progress.current : allButton.current ?? progress.current)?.focus();
    } else if (handoff.waitUntilIdle) {
      progress.current?.focus();
      if (progress.current) handoff.from = progress.current;
    } else if (stopButton.current) {
      stopButton.current.focus();
      handoff.from = stopButton.current;
    }
  }, [pending, canMeasure]);
  const ranked = [...rows].sort((a,b) => (sizes.get(b.thread_id)?.total ?? -1) - (sizes.get(a.thread_id)?.total ?? -1));
  const total = [...sizes.values()].reduce((sum, size) => sum + size.total, 0);
  const partial = !snapshot.complete;
  const back = (click: () => void, label: string) => <Button variant="ghost" onClick={click}>{label}</Button>;
  const badge = (row: LargeThreadRow) => row.archived ? <span class="muted caption">{t("largeThreads.archived")}</span> : null;
  const dismiss = () => { commands.retire(); setAction(undefined); };
  const deleteReview = () => { if (target && commands.startDelete(target)) setAction("delete"); };
  const exportText = exportState && exportState !== "cancelled" ? t(`thread.trimExport.${exportState}`) : undefined;
  if (target) {
    const size = sizes.get(target.thread_id);
    const actionRow = (kind: "trim" | NonNullable<typeof action>, label: string, description: string) => <SettingRow first={kind === "trim"} label={label} description={description}
      control={<Button variant="ghost" onClick={event => {
        opener.current = event.currentTarget;
        if (kind === "trim") trimTarget?.model.openThreadTrim(target.thread_id, trimTarget.instance, trimTarget.epoch);
        else if (kind === "delete") deleteReview(); else setAction(kind);
      }}>{t("largeThreads.review")}</Button>} />;
    return <div ref={detail}>
      <PageHeader title={target.title || target.thread_id} count={badge(target)} description={size ? t("largeThreads.history", { amount: formatBytes(size.history) }) : t("largeThreads.unmeasured")}
        actions={back(() => setTarget(undefined), t("largeThreads.backList"))} />
      {snapshot.error && <Notice tone="bad">{snapshot.error}</Notice>}
      {actionRow("trim", t("thread.trim"), t("largeThreads.trimNote"))}
      {!target.archived && actionRow("archive", t("action.archive"), t("largeThreads.archiveNote"))}
      {actionRow("delete", t("largeThreads.delete"), t("largeThreads.deleteNote"))}
      {actionRow("export", t("largeThreads.exportDelete"), t("largeThreads.exportNote"))}
      {action === "delete" && renderDelete(target, dismiss, returnFocus)}
      {(action === "export" || action === "archive") && <WorkSheet open committedReturn title={t(action === "export" ? "largeThreads.exportDelete" : "action.archive")}
          onClose={dismiss} getReturnFocusTarget={returnFocus} close={{ label: t("thread.deleteCancel"), focus: "initial" }}>
        {action === "archive" ? <div class="stack"><p>{t("largeThreads.archiveNote")}</p><Button variant="primary" onClick={() => {
          dismiss(); commands.archive(target.thread_id);
        }}>{t("action.archive")}</Button></div> : <div class="stack"><p>{t("thread.trimExport.contents")}</p>
          {exportState === "pending" ? <p role="status">{exportText}</p> : <Button variant="ghost" onClick={() => commands.export(target.thread_id)}>{t("thread.trimExport")}</Button>}
          {exportText && exportState !== "pending" && <Notice tone={exportState === "failed" ? "bad" : undefined}>{exportText}</Notice>}
          {(exportState === "saved" || exportState === "handedOff") && <Button variant="ghost" onClick={deleteReview}>{t("largeThreads.reviewDelete")}</Button>}
        </div>}
      </WorkSheet>}
    </div>;
  }
  const measure = (all: boolean) => <Button variant="ghost" buttonRef={all ? allButton : selectedButton} onClick={event => {
    if (document.activeElement === event.currentTarget) focus.current = { from: event.currentTarget, returnTo: all ? "all" : "selected" };
    commands.measure(all);
  }}>{t(all ? "largeThreads.all" : "largeThreads.selected")}</Button>;
  return <>
    <PageHeader title={t("largeThreads.title")} description={t("largeThreads.intro")} actions={<Button variant="ghost" buttonRef={listBack} onClick={onBack}>{t("largeThreads.backStorage")}</Button>} />
    <div class="stack">
      <div class="band">
        {canMeasure && (rows.length || snapshot.cursor) ? measure(true) : <span class="muted caption">{t("largeThreads.all")}</span>}
        {canMeasure && rows.some(row => selected.has(row.thread_id)) ? measure(false) : <span class="muted caption">{t("largeThreads.selected")}</span>}
        {pending && !pending.stopping ? <Button variant="ghost" buttonRef={stopButton} onClick={event => {
          if (document.activeElement === event.currentTarget) focus.current = { from: event.currentTarget, returnTo: focus.current?.returnTo ?? "all", waitUntilIdle: true };
          commands.stop();
        }}>{t("largeThreads.stop")}</Button> : <span class="muted caption">{t("largeThreads.stop")}</span>}
      </div>
      <div ref={progress} role="status" tabIndex={-1}>
        {t("largeThreads.progress", { measured: sizes.size, count: rows.length, amount: sizes.size ? formatBytes(total) : t("largeThreads.unmeasured") })}
        {blocked && !pending && <div>{t("largeThreads.settlementUnknown")}</div>}
        {partial && <div>{t("largeThreads.partial")}</div>}
        {pending?.name && <div>{t(pending.finishBeforeStop ? "largeThreads.finishBeforeStop" : pending.stopping ? "largeThreads.stopping" : "largeThreads.measuring", { name: pending.name })}</div>}
      </div>
      {snapshot.stale && <p role="status">{t("largeThreads.stale")}</p>}
      {snapshot.listError && <Notice tone="bad">{t("largeThreads.listFailed", { reason: snapshot.listError })}</Notice>}
      {(snapshot.stale || snapshot.listError) && !pending && !loading && back(commands.refresh, t("common.refresh"))}
      {snapshot.error && <Notice tone="bad">{snapshot.error}</Notice>}
      <div>{ranked.map(row => <SettingRow key={row.thread_id} layout="actions" label={<Check checked={selected.has(row.thread_id)} onChange={checked => commands.select(row.thread_id, checked)}>{row.title || row.thread_id} {badge(row)}</Check>}
        description={pending?.threadId === row.thread_id ? t("largeThreads.rowMeasuring") : sizes.has(row.thread_id) ? formatBytes(sizes.get(row.thread_id)!.total) : unreadable.has(row.thread_id) ? t("largeThreads.unreadable") : t("largeThreads.unmeasured")}
        control={back(() => setTarget(row.thread_id),t("largeThreads.review"))} />)}</div>
      {loading ? <p role="status">{t("common.loading")}</p> : !pending && snapshot.cursor ? back(commands.more,t("threads.more")) : null}
      <p class="muted caption">{t("largeThreads.note")}</p>
      <StorageConsultForm t={t} scope={consultScope} enabled={canConsult} submit={commands.consult} />
    </div>
  </>;
}
