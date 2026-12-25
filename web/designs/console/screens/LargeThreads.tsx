import type { ComponentChildren } from "preact";
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel, type Translate } from "../../../ui-core/src";
import { ThreadActions } from "../../../ui-core/src/branching";
import { LargeThreadReview, type LargeThreadRow } from "../../../ui-core/src/large-threads";
import { ThreadExportReview } from "../../../ui-core/src/thread-export-review";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { SheetParts, threadFact, WorkSheet } from "../system/components/WorkSheet";
import { ACTION_PENDING, type Block, blocked as blockedBy, ConnectionStatus, control, pageBlock, running, UNAVAILABLE } from "../system/connection-status";
import { Section } from "../system/section/Section";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { Field } from "../system/components/Field";
import { useStorageConsultForm } from "./StorageActions";
import { largeThreadsConsultText } from "../../../ui-core/src/large-threads-consult";
import { CommittedFocusScope, createCommittedFocusReturn, visibleFocusTarget } from "../system/focus";
import { ownerInfo, peekOwnerInfo } from "../../../ui-core/src/owner-connection";

export function LargeThreads({ model, onBack }: { model: AppModel; onBack(): void }) {
  // One review for the page's life: its kept list outlives a loss and a new instance (Studio #670).
  const [review] = useState(() => new LargeThreadReview(model.data, model.ops));
  useLayoutEffect(() => () => review.retire(), [review]);
  const [focusReturn] = useState(createCommittedFocusReturn);
  // The store retires the scope with its owner: a review of the current owner's rows needs the current one.
  const { scope } = model.threadActions.value;
  const actions = useMemo(() => new ThreadActions(model.ops, scope), [model.ops, scope]);
  const [exportReview] = useState(() => new ThreadExportReview());
  const t = model.t.value;
  useLayoutEffect(() => () => exportReview.retire(), [exportReview]);
  const instance = ownerInfo(model.data)?.instance_id;
  if (!review.hasSnapshot.value && !review.readable.value) return <PageHeader title={t("largeThreads.title")} description={t("activity.actionDisconnected")}
    actions={<Button variant="ghost" onClick={onBack}>{t("largeThreads.backStorage")}</Button>} />;
  // Every action asks the one proof at the press: the shown cut is the current instance's, and the owner is live.
  const proof = () => {
    const owner = peekOwnerInfo(model.data);
    return review.confirmed.peek() && owner?.instance_id && owner.operation_epoch ? { instance: owner.instance_id, epoch: owner.operation_epoch } : undefined;
  };
  const retireActions = () => { exportReview.retire(); actions.closeSelection(actions.selection.peek().session); };
  const missing = (id: string, message: string) => {
    if (!review.rows.peek().has(id)) return;
    review.error.value = message;
    retireActions();
    review.remove(id);
  };
  return <LargeThreadsView t={t} language={model.lang.value} onBack={onBack} snapshot={review.snapshot} focusReturn={focusReturn} blocked={!!instance && model.ops.measurementBlocked(instance)} exportState={exportReview.kind} consultScope={review.directory.value}
    canConsult={review.confirmed.value && model.data.rescue.value === null && model.storageConsult.view.value === "ready"}
    commands={{
      measure: all => void review.measure(all), stop: () => review.stop(), select: (id, checked) => review.select(id, checked),
      refresh: () => void review.refresh(), more: () => void review.more(), retire: retireActions,
      trim: id => { const live = proof(); if (live) model.openThreadTrim(id, live.instance, live.epoch); },
      archive: id => {
        const live = proof();
        if (!live) return;
        void model.archive(id, live).then(out => {
          if (out) review.settleArchive(id, out);
        });
      },
      export: id => {
        const live = proof();
        if (live) void exportReview.start(model.data.threadExporter.exportThread, { ...live, thread: model.data.threadContext(id) },
          () => !!proof() && review.rows.peek().has(id), outcome => { if (outcome === "notFound") missing(id, t("thread.trimExport.notFound")); });
      },
      startDelete: row => {
        if (!proof() || !actions.startSelection()) return false;
        const session = actions.selection.peek().session;
        actions.toggleSelectedThread(session, row.thread_id, row.title, row.archived);
        actions.reviewSelectedDelete(session, true);
        exportReview.retire();
        return true;
      },
      consult: async goal => {
        if (!proof() || model.data.rescue.peek() !== null || model.storageConsult.view.peek() !== "ready") return;
        const facts = review.consultFacts();
        if (!facts) return;
        const out = await model.storageConsult.create(largeThreadsConsultText(t, facts, goal));
        if (proof() && "message" in out) return out.message;
      },
    }} renderDelete={(target, onClose, getReturnFocusTarget) => <ThreadDeleteDialog model={model} actions={actions}
      target={{ threadIds: [target.thread_id], session: actions.selection.value.session, titleOf: () => target.title,
        claimClosedFailure: () => message => { review.error.value = message; } }}
      onClose={onClose} onMissing={missing} onAccepted={ids => ids.forEach(id => review.remove(id))} getReturnFocusTarget={getReturnFocusTarget} />} />;
}

export type LargeThreadsSnapshot = LargeThreadReview["snapshot"];
export type LargeThreadsViewProps = {
  t: Translate; language: string; snapshot: LargeThreadsSnapshot; onBack(): void; blocked: boolean;
  focusReturn: ReturnType<typeof createCommittedFocusReturn>;
  exportState: ThreadExportReview["kind"]; consultScope: object; canConsult: boolean;
  commands: {
    measure(all: boolean): void; stop(): void; select(id: string, checked: boolean): void; refresh(): void; more(): void;
    trim(id: string): void; archive(id: string): void; export(id: string): void; retire(): void;
    startDelete(row: LargeThreadRow): boolean; consult(goal: string): Promise<string | undefined>;
  };
  renderDelete(row: LargeThreadRow, close: () => void, returnFocus: () => HTMLElement | null): ComponentChildren;
};

export function LargeThreadsView({ t, language, snapshot, onBack, focusReturn, blocked, exportState, consultScope, canConsult, commands, renderDelete }: LargeThreadsViewProps) {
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
  const retiringDetail = targetId && !target ? detail.current : null;
  const retiringFocus = retiringDetail?.contains(document.activeElement) ? document.activeElement : null;
  useLayoutEffect(() => {
    if (!targetId || target) return;
    if (retiringDetail) focusReturn.retireDetail(retiringFocus, retiringDetail, listFocus);
    commands.retire();
    setAction(undefined);
    setTarget(undefined);
  }, [targetId, target, commands, retiringDetail, retiringFocus, focusReturn]);
  const connectionStatus = useContext(ConnectionStatus);
  const progressId = useId();
  // A lost connection, a running read or an unconfirmed row blocks a control in its place (Button README, Studio #603, #624).
  const readBlock: Block | undefined = !snapshot.readable ? { kind: "connection" } : loading ? { kind: "reading" } : undefined;
  const proofBlock: Block | undefined = snapshot.confirmed ? undefined : readBlock ?? { kind: "reading" };
  const measureControl = blocked ? { state: { kind: "unavailable" as const, by: progressId } } : control(proofBlock ?? readBlock, connectionStatus);
  // An open review ends when its proof ends: no archive, export or delete is confirmed on rows the current instance has not confirmed.
  useLayoutEffect(() => { if (!snapshot.confirmed && action) { commands.retire(); setAction(undefined); } }, [snapshot.confirmed, action, commands]);
  useLayoutEffect(() => {
    const handoff = focus.current;
    if (!handoff) return;
    if (document.activeElement !== handoff.from && document.activeElement !== document.body) { focus.current = undefined; return; }
    if (!pending) {
      focus.current = undefined;
      // The measure actions keep their place and become unavailable (Studio issue 658): focus goes to one that can act.
      const usable = (button: HTMLButtonElement | null) => button && !button.disabled ? button : null;
      (handoff.returnTo === "selected" ? usable(selectedButton.current) ?? usable(allButton.current) ?? progress.current : usable(allButton.current) ?? progress.current)?.focus();
    } else if (handoff.waitUntilIdle) {
      progress.current?.focus();
      if (progress.current) handoff.from = progress.current;
    } else if (stopButton.current) {
      stopButton.current.focus();
      handoff.from = stopButton.current;
    }
  }, [pending]);
  const ranked = [...rows].sort((a,b) => (sizes.get(b.thread_id)?.total ?? -1) - (sizes.get(a.thread_id)?.total ?? -1));
  const total = [...sizes.values()].reduce((sum, size) => sum + size.total, 0);
  const partial = !snapshot.complete;
  const back = (click: () => void, label: string, block?: Block) => <Button variant="ghost" {...control(block, connectionStatus)} onClick={click}>{label}</Button>;
  const badge = (row: LargeThreadRow) => row.archived ? <span class="muted caption">{t("largeThreads.archived")}</span> : null;
  const dismiss = () => { commands.retire(); setAction(undefined); };
  const deleteReview = () => { if (target && commands.startDelete(target)) setAction("delete"); };
  const exportText = exportState && exportState !== "cancelled" ? t(`thread.trimExport.${exportState}`) : undefined;
  const exported = exportState === "saved" || exportState === "handedOff";
  const sheetTitle = (kind: "archive" | "export") => t(kind === "export" ? "sheet.title.exportThread" : "sheet.title.archiveThread");
  if (target) {
    const size = sizes.get(target.thread_id);
    const reviewAction = (kind: "trim" | NonNullable<typeof action>, title: string, description: string) => ({ family: "list" as const, id: kind, title, description, target: { kind: "none" as const },
      action: { label: t("largeThreads.review"), ...control(proofBlock, connectionStatus), run: (button: HTMLButtonElement) => {
        opener.current = button;
        if (kind === "trim") commands.trim(target.thread_id);
        else if (kind === "delete") deleteReview(); else setAction(kind);
      } } });
    return <CommittedFocusScope.Provider value={focusReturn}><div ref={detail}>
      <PageHeader title={target.title || target.thread_id} metadata={{ kind: "status", value: badge(target) }} description={size ? t("largeThreads.history", { amount: formatBytes(size.history) }) : t("largeThreads.unmeasured")}
        actions={back(() => setTarget(undefined), t("largeThreads.backList"))} />
      {snapshot.error && <Notice tone="bad">{snapshot.error}</Notice>}
      <Section t={t} subject="large-thread-review" labelOnly spec={{ title: target.title || target.thread_id, state: SUBJECT_READY, rows: [
        reviewAction("trim", t("thread.trim"), t("largeThreads.trimNote")),
        ...target.archived ? [] : [reviewAction("archive", t("action.archive"), t("largeThreads.archiveNote"))],
        reviewAction("delete", t("largeThreads.delete"), t("largeThreads.deleteNote")),
        reviewAction("export", t("largeThreads.exportDelete"), t("largeThreads.exportNote")),
      ] }} />
      {action === "delete" && renderDelete(target, dismiss, returnFocus)}
      {(action === "export" || action === "archive") && <WorkSheet t={t} open committedReturn title={sheetTitle(action)}
          onClose={dismiss} getReturnFocusTarget={returnFocus} close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("core.cancel") } }}
          confirmation={action === "archive" ? { label: sheetTitle(action), visible: true, variant: "primary", activate: () => { dismiss(); commands.archive(target.thread_id); } }
            : exported ? { label: t("sheet.export.toDelete"), visible: true, variant: "primary", activate: deleteReview }
            : { label: sheetTitle(action), visible: true, variant: "primary", state: exportState === "pending" ? running(t("thread.trimExport.pending")) : undefined, activate: () => commands.export(target.thread_id) }}
          outcome={action !== "export" || !exportText || exportState === "pending" ? undefined : exported
            ? { kind: "result", t, language, title: sheetTitle(action), facts: [{ family: "property", id: "export", label: t("sheet.export.result"), value: { kind: "scope", name: exportText } }] }
            : { kind: "refused", message: exportText }}>
        {/* One phase's action in the footer: export, then the way to the deletion review (Studio 660). */}
        <SheetParts t={t} language={language} title={sheetTitle(action)} facts={[threadFact(target.title, target.thread_id)]}
          effect={t(action === "archive" ? "largeThreads.archiveNote" : "thread.trimExport.contents")} />
      </WorkSheet>}
    </div></CommittedFocusScope.Provider>;
  }
  const measure = (all: boolean, ready: boolean) => <Button variant="ghost" {...ready ? measureControl : { state: UNAVAILABLE }} buttonRef={all ? allButton : selectedButton} onClick={event => {
    if (document.activeElement === event.currentTarget) focus.current = { from: event.currentTarget, returnTo: all ? "all" : "selected" };
    commands.measure(all);
  }}>{t(all ? "largeThreads.all" : "largeThreads.selected")}</Button>;
  return <>
    <PageHeader title={t("largeThreads.title")} description={t("largeThreads.intro")} actions={<Button variant="ghost" buttonRef={listBack} onClick={onBack}>{t("largeThreads.backStorage")}</Button>} />
    <div class="stack">
      <div class="band">
        {measure(true, !pending && !!(rows.length || snapshot.cursor))}
        {measure(false, !pending && rows.some(row => selected.has(row.thread_id)))}
        <Button variant="ghost" state={!pending ? UNAVAILABLE : pending.stopping ? running(t("largeThreads.stopping", { name: pending.name ?? "" })) : undefined} buttonRef={stopButton} onClick={event => {
          if (document.activeElement === event.currentTarget) focus.current = { from: event.currentTarget, returnTo: focus.current?.returnTo ?? "all", waitUntilIdle: true };
          commands.stop();
        }}>{t("largeThreads.stop")}</Button>
      </div>
      <div ref={progress} id={progressId} role="status" tabIndex={-1}>
        {t("largeThreads.progress", { measured: sizes.size, count: rows.length, amount: sizes.size ? formatBytes(total) : t("largeThreads.unmeasured") })}
        {blocked && !pending && <div>{t("largeThreads.settlementUnknown")}</div>}
        {partial && <div>{t("largeThreads.partial")}</div>}
        {pending?.name && <div>{t(pending.finishBeforeStop ? "largeThreads.finishBeforeStop" : pending.stopping ? "largeThreads.stopping" : "largeThreads.measuring", { name: pending.name })}</div>}
      </div>
      {snapshot.stale && <p role="status">{t("largeThreads.stale")}</p>}
      {snapshot.listError && <Notice tone="bad" actions={<Button variant="retry" {...control(pending ? blockedBy(ACTION_PENDING, t) : readBlock, connectionStatus)} onClick={commands.refresh}>{t("action.retry")}</Button>}>
        {t("largeThreads.listFailed", { reason: snapshot.listError })}</Notice>}
      {snapshot.stale && !snapshot.listError && !pending && back(commands.refresh, t("common.refresh"), readBlock)}
      {snapshot.error && <Notice tone="bad">{snapshot.error}</Notice>}
      {ranked.length > 0 && <Section t={t} subject="large-threads" labelOnly spec={{ title: t("largeThreads.title"), state: SUBJECT_READY, rows: ranked.map(row => {
        const size = sizes.get(row.thread_id);
        return { family: "list" as const, id: row.thread_id, title: row.title || row.thread_id, target: { kind: "none" as const }, archived: row.archived,
          check: { label: row.title || row.thread_id, checked: selected.has(row.thread_id), toggle: () => commands.select(row.thread_id, !selected.has(row.thread_id)) },
          size: pending?.threadId === row.thread_id ? { kind: "measure-state" as const, state: "measuring" as const } : size ? { kind: "size" as const, bytes: size.total }
            : { kind: "measure-state" as const, state: unreadable.has(row.thread_id) ? "unreadable" as const : "unmeasured" as const },
          action: { label: t("largeThreads.review"), run: () => setTarget(row.thread_id) } };
      }) }} />}
      {!snapshot.loaded ? loading && <p role="status">{t("common.loading")}</p>
        : !pending && snapshot.cursor && back(commands.more, t("threads.more"), pageBlock(snapshot.moreBlock, t("common.loadingRows")))}
      <p class="muted caption">{t("largeThreads.note")}</p>
      <LargeThreadsConsultForm t={t} scope={consultScope} enabled={canConsult} submit={commands.consult} />
    </div>
  </>;
}

function LargeThreadsConsultForm(props: Parameters<typeof useStorageConsultForm>[0]) {
  const { field, action, submit, refusal } = useStorageConsultForm(props);
  return <form onSubmit={event => { event.preventDefault(); submit(); }}>
    <Field label={field.label} value={field.value} maxLength={field.maxLength} onInput={event => field.change(event.currentTarget.value)} />
    <Button type="submit" variant="ghost" state={action.state}>{action.label}</Button>
    {refusal && <Notice tone="bad">{refusal}</Notice>}
  </form>;
}
