import type { ComponentChildren } from "preact";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AppModel, Translate } from "../../../ui-core/src";
import { ThreadActions } from "../../../ui-core/src/branching";
import { LargeThreadReview, type LargeThreadRow } from "../../../ui-core/src/large-threads";
import { ThreadExportReview } from "../../../ui-core/src/thread-export-review";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { SheetParts, threadFact, WorkSheet } from "../system/components/WorkSheet";
import { ACTION_PENDING, type Block, blocked as blockedBy, ConnectionStatus, control, running } from "../system/connection-status";
import { Section } from "../system/section/Section";
import type { CardAction } from "../system/section/spec";
import { countFact, localCount } from "../system/components/StableValue";
import { countFromCut, SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { useStorageConsultForm } from "./StorageActions";
import { largeThreadsConsultText } from "../../../ui-core/src/large-threads-consult";
import { CommittedFocusScope, createCommittedFocusReturn, visibleFocusTarget } from "../system/focus";
import { ownerInfo, peekOwnerInfo } from "../../../ui-core/src/owner-connection";

export function LargeThreads({ model, onBack }: { model: AppModel; onBack(): void }) {
  // One review for the page's life: its kept list outlives a loss and a new instance (Studio #670).
  const [review] = useState(() => new LargeThreadReview(model.data, model.ops, () => model.t.peek()));
  useLayoutEffect(() => () => review.retire(), [review]);
  const [focusReturn] = useState(createCommittedFocusReturn);
  // The store retires the scope with its owner: a review of the current owner's rows needs the current one.
  const { scope } = model.threadActions.value;
  const actions = useMemo(() => new ThreadActions(model.ops, scope, model.threadDelete), [model.ops, scope, model.threadDelete]);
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
  return <LargeThreadsView t={t} language={model.lang.value} localDate={model.localDate.value} onBack={onBack} snapshot={review.snapshot} focusReturn={focusReturn} blocked={!!instance && model.ops.measurementBlocked(instance)} exportState={exportReview.kind} consultScope={review.directory.value}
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
      target={{ threadIds: [target.thread_id], session: actions.selection.value.session, titleOf: () => target.title, effect: "sheet.delete.setSpace",
        claimClosedFailure: () => message => { review.error.value = message; } }}
      onClose={onClose} onMissing={missing} onAccepted={ids => ids.forEach(id => review.remove(id))} getReturnFocusTarget={getReturnFocusTarget} />} />;
}

export type LargeThreadsSnapshot = LargeThreadReview["snapshot"];
export type LargeThreadsViewProps = {
  t: Translate; language: string; localDate: string; snapshot: LargeThreadsSnapshot; onBack(): void; blocked: boolean;
  focusReturn: ReturnType<typeof createCommittedFocusReturn>;
  exportState: ThreadExportReview["kind"]; consultScope: object; canConsult: boolean;
  commands: {
    measure(all: boolean): void; stop(): void; select(id: string, checked: boolean): void; refresh(): void; more(): void;
    trim(id: string): void; archive(id: string): void; export(id: string): void; retire(): void;
    startDelete(row: LargeThreadRow): boolean; consult(goal: string): Promise<string | undefined>;
  };
  renderDelete(row: LargeThreadRow, close: () => void, returnFocus: () => HTMLElement | null): ComponentChildren;
};

export function LargeThreadsView({ t, language, localDate, snapshot, onBack, focusReturn, blocked, exportState, consultScope, canConsult, commands, renderDelete }: LargeThreadsViewProps) {
  const [targetId, setTarget] = useState<string>();
  const [action, setAction] = useState<"archive" | "delete" | "export">();
  const opener = useRef<HTMLElement>();
  const firstButton = useRef<HTMLButtonElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const focus = useRef<{ from: HTMLElement }>();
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
  // A lost connection, a running read or an unconfirmed row blocks a control in its place (Button README, Studio #603, #624).
  const readBlock: Block | undefined = !snapshot.readable ? { kind: "connection" } : loading ? { kind: "reading" } : undefined;
  const proofBlock = snapshot.confirmed ? undefined : readBlock ?? { kind: "reading" as const };
  // An open review ends when its proof ends: no archive, export or delete is confirmed on rows the current instance has not confirmed.
  useLayoutEffect(() => { if (!snapshot.confirmed && action) { commands.retire(); setAction(undefined); } }, [snapshot.confirmed, action, commands]);
  // Measure selected hands focus to the first place (Stop) while the walk runs, and takes it back when it ends (Studio #658, #671).
  useLayoutEffect(() => {
    const handoff = focus.current;
    if (!handoff) return;
    if (document.activeElement !== handoff.from && document.activeElement !== document.body) { focus.current = undefined; return; }
    if (pending) {
      firstButton.current?.focus();
      if (firstButton.current) handoff.from = firstButton.current;
      return;
    }
    focus.current = undefined;
    (selectedButton.current && !selectedButton.current.disabled ? selectedButton.current : firstButton.current)?.focus();
  }, [pending]);
  const ranked = [...rows].sort((a,b) => (sizes.get(b.thread_id)?.total ?? -1) - (sizes.get(a.thread_id)?.total ?? -1));
  const total = [...sizes.values()].reduce((sum, size) => sum + size.total, 0);
  const measureState = (id: string) => ({ kind: "measure-state" as const, state: pending?.threadId === id ? "measuring" as const : unreadable.has(id) ? "unreadable" as const : "unmeasured" as const });
  const dismiss = () => { commands.retire(); setAction(undefined); };
  const deleteReview = () => { if (target && commands.startDelete(target)) setAction("delete"); };
  const exportText = exportState && exportState !== "cancelled" ? t(`thread.trimExport.${exportState}`) : undefined;
  const exported = exportState === "saved" || exportState === "handedOff";
  const sheetTitle = (kind: "archive" | "export") => t(kind === "export" ? "sheet.title.exportThread" : "sheet.title.archiveThread");
  if (target) {
    const size = sizes.get(target.thread_id);
    const title = target.title || target.thread_id;
    // Each action row opens its review; while the cut is unproven it stays in place, blocked (Studio #670, #671).
    const actionRow = (kind: "trim" | NonNullable<typeof action>, rowTitle: string) => ({ family: "list" as const, id: kind, title: rowTitle, navigation: true as const, block: proofBlock,
      target: { kind: "open" as const, open: (button: HTMLButtonElement) => {
        opener.current = button;
        if (kind === "trim") commands.trim(target.thread_id);
        else if (kind === "delete") deleteReview(); else setAction(kind);
      } } });
    const part = (id: string, partTitle: string, bytes: number, depth?: 1) => ({ family: "list" as const, id, title: partTitle, target: { kind: "none" as const }, storageDepth: depth, storageValue: { kind: "bytes" as const, bytes } });
    const measured = { family: "list" as const, id: "measured", title: t("largeThreads.measurement"), target: { kind: "none" as const },
      storageValue: size ? { kind: "clock-time" as const, iso: size.measuredAt, localDate } : measureState(target.thread_id) };
    return <CommittedFocusScope.Provider value={focusReturn}><div class="page-part" ref={detail}>
      <PageHeader title={title} titleAction={target.archived ? <span class="muted caption">{t("largeThreads.archived")}</span> : undefined}
        actions={<Button variant="ghost" onClick={() => setTarget(undefined)}>{t("largeThreads.backList")}</Button>} />
      <div class="stack">
        {snapshot.error && <Notice tone="bad">{snapshot.error}</Notice>}
        <Section t={t} subject="large-thread-size" spec={{ title: t("largeThreads.logical"), state: SUBJECT_READY, completeFacts: true, rows: size ? [
          part("total", t("largeThreads.total"), size.total),
          part("history", t("largeThreads.historyPart"), size.history, 1), part("raw", t("largeThreads.raw"), size.raw, 1), part("managed", t("largeThreads.managed"), size.managed, 1), measured,
        ] : [measured] }} />
        <Section t={t} subject="large-thread-actions" labelOnly spec={{ title: t("largeThreads.actions"), state: SUBJECT_READY, completeFacts: true, rows: [
          actionRow("trim", t("thread.trim")),
          ...target.archived ? [] : [actionRow("archive", t("action.archive"))],
          actionRow("export", t("largeThreads.exportDelete")),
        ] }} />
        <Section t={t} subject="large-thread-delete" labelOnly spec={{ title: t("largeThreads.delete"), state: SUBJECT_READY, completeFacts: true, rows: [actionRow("delete", t("largeThreads.delete"))] }} />
      </div>
      {action === "delete" && renderDelete(target, dismiss, returnFocus)}
      {(action === "export" || action === "archive") && <WorkSheet t={t} open committedReturn title={sheetTitle(action)}
          onClose={dismiss} getReturnFocusTarget={returnFocus} close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("core.cancel") } }}
          confirmation={action === "archive" ? { label: sheetTitle(action), visible: true, variant: "primary", ...control(proofBlock, connectionStatus), activate: () => { dismiss(); commands.archive(target.thread_id); } }
            : exported ? { label: t("sheet.export.toDelete"), visible: true, variant: "primary", ...control(proofBlock, connectionStatus), activate: deleteReview }
            : { label: sheetTitle(action), visible: true, variant: "primary", ...exportState === "pending" ? { state: running(t("thread.trimExport.pending")) } : control(proofBlock, connectionStatus), activate: () => commands.export(target.thread_id) }}
          outcome={action !== "export" || !exportText || exportState === "pending" ? undefined : exported
            ? { kind: "result", t, language, title: sheetTitle(action), facts: [{ family: "property", id: "export", label: t("sheet.export.result"), value: { kind: "scope", name: exportText } }] }
            : { kind: "refused", message: exportText }}>
        {/* One phase's action in the footer: export, then the way to the deletion review (Studio 660); the export's own note is its step. */}
        <SheetParts t={t} language={language} title={sheetTitle(action)} facts={[threadFact(target.title, target.thread_id)]}
          effect={t(action === "archive" ? "largeThreads.archiveNote" : "thread.trimExport.contents")}
          steps={action === "export" ? [{ id: "export-then-delete", text: t("largeThreads.exportNote") }] : undefined} />
      </WorkSheet>}
    </div></CommittedFocusScope.Provider>;
  }
  // The list changed or the last walk's end is unknown: the measure actions keep their places and name it (Studio #671).
  const hold = blocked ? t("largeThreads.settlementUnknown") : snapshot.stale ? t("largeThreads.stale") : undefined;
  const measure = (all: boolean, ready: boolean): CardAction => {
    const label = t(all ? "largeThreads.all" : "largeThreads.selected"), buttonRef = all ? firstButton : selectedButton;
    const run = (button: HTMLButtonElement) => {
      if (!all && document.activeElement === button) focus.current = { from: button };
      commands.measure(all);
    };
    if (pending) return { label, buttonRef, run, block: { kind: "running", words: t("largeThreads.measuring", { name: pending.name ?? "" }) } };
    if (snapshot.readable && hold) return { label, buttonRef, run, block: { kind: "reason", words: hold } };
    return { label, buttonRef, run, block: proofBlock ?? readBlock ?? (ready ? undefined : { kind: "unavailable" }) };
  };
  // Stop takes Measure all's place while a walk runs: the same Button, so focus stays (Studio #671).
  const first: CardAction = pending ? { label: t("largeThreads.stop"), buttonRef: firstButton, run: () => commands.stop(),
    block: pending.stopping ? { kind: "running", words: t(pending.finishBeforeStop ? "largeThreads.finishBeforeStop" : "largeThreads.stopping", { name: pending.name ?? "" }) } : undefined } : measure(true, !!(rows.length || snapshot.cursor));
  const listed = countFromCut({ loaded: snapshot.loaded, complete: !snapshot.cursor }, rows.length);
  const listState = snapshot.listError ? (snapshot.loaded ? "stale" as const : "failed" as const) : !snapshot.loaded ? (loading ? "loading" as const : SUBJECT_READY)
    : !rows.length && !snapshot.cursor ? "empty" as const : SUBJECT_READY;
  return <>
    <PageHeader title={t("largeThreads.title")} actions={<Button variant="ghost" buttonRef={listBack} onClick={onBack}>{t("largeThreads.backStorage")}</Button>} />
    <div class="stack">
      <Section t={t} subject="large-threads-measure" spec={{ title: t("largeThreads.measurement"), state: SUBJECT_READY, completeFacts: true,
        headingAction: { kind: "action", label: t("common.refresh"), run: commands.refresh,
          block: loading ? { kind: "running", words: t("common.loadingRows") } : pending ? blockedBy(ACTION_PENDING, t) : readBlock },
        rows: [
          { family: "list", id: "measured", title: t("largeThreads.measured"), target: { kind: "none" },
            // Measured of the listed cut: the listed count is exact only for a complete cut (Section README: counts).
            storageValue: listed ? { kind: "count-phrase", pattern: t("largeThreads.measuredCount"), facts: { measured: localCount(sizes.size), count: countFact(listed) } } : { kind: "unreported" } },
          { family: "list", id: "logical", title: t("largeThreads.logical"), target: { kind: "none" },
            storageValue: sizes.size ? { kind: "bytes", bytes: total } : { kind: "measure-state", state: "unmeasured" } },
        ],
        actions: { items: [first, measure(false, rows.some(row => selected.has(row.thread_id)))] } }} />
      {snapshot.error && <Notice tone="bad">{snapshot.error}</Notice>}
      <Section t={t} subject="large-threads" labelOnly spec={{ title: t("largeThreads.threads"), state: listState, failureSubject: t("largeThreads.list"),
        retry: { run: commands.refresh, blockedBy: snapshot.readable ? undefined : "connection", busy: loading || !!pending },
        more: snapshot.cursor && !pending ? { hidden: "unknown", open: commands.more, blocked: snapshot.moreBlock } : undefined,
        rows: ranked.map(row => {
          const size = sizes.get(row.thread_id);
          return { family: "list" as const, id: row.thread_id, title: row.title || row.thread_id,
            target: { kind: "open" as const, open: (button: HTMLButtonElement) => { opener.current = button; setTarget(row.thread_id); } },
            check: { label: row.title || row.thread_id, checked: selected.has(row.thread_id), toggle: () => commands.select(row.thread_id, !selected.has(row.thread_id)) },
            storageValue: size && pending?.threadId !== row.thread_id ? { kind: "bytes" as const, bytes: size.total } : measureState(row.thread_id),
            storageFact: row.archived ? t("largeThreads.archived") : undefined };
        }) }} />
      <LargeThreadsConsult t={t} scope={consultScope} enabled={canConsult} submit={commands.consult} />
    </div>
  </>;
}

function LargeThreadsConsult({ t, ...form }: Parameters<typeof useStorageConsultForm>[0]) {
  const view = useStorageConsultForm({ t, ...form });
  return <Section t={t} subject="large-threads-consult" spec={{ title: t("storage.cleanupConsult"), state: SUBJECT_READY, view }} />;
}
