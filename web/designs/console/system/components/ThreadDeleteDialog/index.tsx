import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { DELETE_SET_LIMIT, type ThreadDeleteSetPreview, type ThreadDeletePreview } from "../../../../../data/src";
import type { ComponentChildren } from "preact";
import type { AppModel } from "../../../../../ui-core/src";
import { ACTION_PENDING, type ControlState, running, UNAVAILABLE } from "../../connection-status";
import { SheetParts, threadFact, WorkSheet, type SheetOutcome } from "../WorkSheet";
import { countFact } from "../StableValue";
import type { CountEvidence } from "../../../../../ui-core/src/accepted-page";
import { setDeleteCounts, singleDeleteCounts } from "../../../../../ui-core/src/delete-facts";
import { refusalWords } from "../../../../../ui-core/src/refusal-words";
import type { PropertyRowSpec } from "../../section/spec";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
/** `title`: the Thread's name as the opener showed it; the sheet's first fact names it (Studio 640). */
export type ThreadDeleteTarget = { threadId: string; title: string | undefined };

type SheetProps = { model: AppModel; actions: ThreadActions; getReturnFocusTarget: () => HTMLElement | null; onClose: () => void };
type Confirmation = { label: string; visible: boolean; state?: ControlState | undefined; activate: () => void };
/**
 * `sent`: a delete request is out; closing no longer stops it, so Cancel stands `running` with its word unchanged (Studio 640).
 * The delete itself is the footer confirmation (Studio 640); `described` names the body's description once it is drawn.
 */
function DeleteSheet({ model, title, getReturnFocusTarget, onClose, sent = false, described, confirmation, outcome, children }: SheetProps & { title: string; sent?: boolean; described: boolean; confirmation: Confirmation; outcome?: SheetOutcome | undefined; children: ComponentChildren }) {
  const t = model.t.value;
  return <WorkSheet t={t} open committedReturn role="alertdialog" dismissOnOutside={false} title={title} close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("thread.deleteCancel"), state: sent ? running(t(ACTION_PENDING)) : undefined } }}
    outcome={outcome} confirmation={confirmation} describedBy={described ? "thread-delete-description" : undefined} getReturnFocusTarget={getReturnFocusTarget} onClose={onClose}>{children}</WorkSheet>;
}

/**
 * The caller captures its reporter at confirmation for failures after Close. `effect`: an opener that shows Thread sizes takes
 * the sentence that also says what the delete gives back to disk (Studio 671).
 */
type SetTarget = { threadIds: readonly string[]; session: object | undefined; titleOf: (id: string) => string | undefined; effect?: "sheet.delete.setSpace";
  claimClosedFailure: () => (message: string) => void };
export function ThreadDeleteDialog({ target, model, actions, getReturnFocusTarget, onClose, onAccepted, onMissing }: { actions: ThreadActions; target: ThreadDeleteTarget | SetTarget; model: AppModel; getReturnFocusTarget: (id: string) => HTMLElement | null; onClose: () => void; onAccepted?: (ids: readonly string[]) => void; onMissing?: (id: string, message: string) => void }) {
  if ("threadIds" in target) return <SetDeleteDialog model={model} actions={actions} target={target} onAccepted={onAccepted} onMissing={onMissing} getReturnFocusTarget={() => getReturnFocusTarget(target.threadIds[0] ?? "")} onClose={onClose} />;
  return <SingleDeleteDialog model={model} actions={actions} target={target} getReturnFocusTarget={getReturnFocusTarget} onClose={onClose} />;
}

function SetDeleteDialog({ target, onAccepted, onMissing, ...sheet }: SheetProps & { target: SetTarget; onAccepted?: ((ids: readonly string[]) => void) | undefined; onMissing?: ((id: string, message: string) => void) | undefined }) {
  const { model, onClose, actions } = sheet;
  const t = model.t.value;
  const ids = [...target.threadIds].sort();
  const key = JSON.stringify(ids);
  // The shown preview stays until the next one replaces it; only a `ready` one can be confirmed (Studio 640).
  const [view, setView] = useState<{ preview: ThreadDeleteSetPreview; ready: boolean }>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const ready = useRef<ThreadDeleteSetPreview>();
  const committing = useRef(false);
  const resume = useRef<() => void>();
  const alive = useRef(false);
  const sameSelection = () => JSON.stringify(actions.selectedDeleteIds(target.session).sort()) === key;
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useLayoutEffect(() => {
    let closed = false, inFlight = false, dirty = true;
    const clear = () => { ready.current = undefined; setView(stale); };
    const refresh = () => {
      clear();
      dirty = true;
      if (inFlight || committing.current || actions.deleteOutcome.covers(ids) || !sameSelection() || model.connection.peek() !== "connected" || !ids.length || ids.length > DELETE_SET_LIMIT) return;
      inFlight = true;
      dirty = false;
      void actions.run(ops => ops.threadDeleteSetPreview(ids), out => {
        inFlight = false;
        if (closed) return;
        if (dirty) { refresh(); return; }
        if (!sameSelection() || model.connection.peek() !== "connected") return;
        if (out.ok) { ready.current = out.value; setView({ preview: out.value, ready: true }); }
        else {
          setError(refusalWords(t, "thread.delete.preview", out.error));
          if (ids.length === 1 && out.error.kind === "owner" && out.error.code === "thread_not_found") onMissing?.(ids[0]!, refusalWords(t, "thread.delete.preview", out.error));
        }
      });
    };
    resume.current = refresh;
    setError(undefined);
    // Opening Delete for Threads of an unconfirmed delete asks Core about it; the sheet stays locked until it answers
    // (Studio 666). Its words stay where the failure stands, never a second time in the sheet (Studio 653).
    if (actions.deleteOutcome.covers(ids)) void actions.checkUnconfirmed();
    let lastHint = model.data.deletePreviewHint.peek();
    const stop = model.data.deletePreviewHint.subscribe(hint => {
      if (hint === lastHint) return;
      lastHint = hint;
      if (!hint.ids || ids.some(id => hint.ids?.includes(id))) refresh();
    });
    const stopConnection = model.connection.subscribe(refresh);
    let lastHeld = actions.deleteOutcome.unconfirmed.peek();
    const stopHeld = actions.deleteOutcome.unconfirmed.subscribe(held => {
      if (held === lastHeld) return;
      lastHeld = held;
      refresh();
    });
    return () => { closed = true; ready.current = undefined; stop(); stopConnection(); stopHeld(); };
  }, [model, actions, target.session, key]);

  const confirm = () => {
    const observed = ready.current;
    if (!observed?.deletable_now || committing.current || actions.deleteOutcome.covers(ids) || model.connection.peek() !== "connected") return;
    const settle = actions.captureSelectedDelete(target.session, ids);
    if (!settle) return;
    committing.current = true;
    ready.current = undefined;
    setView(stale);
    setPending(true);
    setError(undefined);
    const report = target.claimClosedFailure();
    void actions.run(ops => ops.threadDeleteSet(ids, observed.preview_marker), out => {
      committing.current = false;
      // Accepted deletes are facts about the sent Threads, whether or not this sheet is still open (Studio 640).
      settle(out.ok);
      if (alive.current) setPending(false);
      if (out.ok) { onAccepted?.(ids); return; }
      const error = out.error;
      // An unconfirmed delete is not permission to send a second one: its Threads stay locked until Core answers (Studio 666).
      const message = refusalWords(t, "thread.delete", error, alive.current ? undefined : "band");
      if (alive.current) setError(message);
      else report(message);
      if (error.kind === "unconfirmed") actions.deleteOutcome.hold(ids, message);
      else if (error.kind === "owner" && (error.code === "preview_stale" || error.code === "thread_not_found")) {
        if (alive.current && ids.length === 1 && error.code === "thread_not_found") onMissing?.(ids[0]!, message);
        // Each ID is read once; the gone ones leave the selection and the rest get a new preview (Studio 666 step 5).
        void actions.readRefusedSet(ids).then(left => { if (!left.length) resume.current?.(); });
      } else resume.current?.();
    });
  };
  // A delete sent from an earlier sheet still runs (WorkSheet README).
  const earlier = !pending && actions.scope.setDeleteOut.value;
  const preview = ids.length && ids.length <= DELETE_SET_LIMIT ? view?.preview : undefined;
  // Rows of Threads that left the target go at once; the rest stay until the next preview replaces them.
  const rows = preview?.targets.filter(row => ids.includes(row.thread_id)) ?? [];
  const confirmation = { label: t("thread.deleteSetConfirm"), visible: pending || (!!view?.ready && preview?.deletable_now === true),
    state: pending ? running(t(ACTION_PENDING)) : earlier ? UNAVAILABLE : undefined, activate: confirm };
  const refusal = error ?? (ids.length > DELETE_SET_LIMIT ? t("thread.blocker.inputLimit") : preview && !preview.deletable_now ? t("thread.deleteBlocked") : undefined);
  // Each fact in its own row: every Thread by its name and short ID, then the Runs that block and the scheduled executions
  // the delete stops, summed over the set (Studio 640).
  const counts = preview ? setDeleteCounts(rows) : undefined;
  const facts = counts ? [...rows.map(row => threadFact(target.titleOf(row.thread_id), row.thread_id)),
    fact("live", t("thread.blocker.live"), counts.live), fact("stopping", t("thread.blocker.stopping"), counts.stopping),
    ...counts.scheduled.count ? [fact("scheduled", t("sheet.delete.scheduled"), counts.scheduled)] : []] : undefined;
  return <DeleteSheet {...sheet} title={t("sheet.title.deleteThreads")} sent={pending} described confirmation={confirmation} outcome={refusal ? { kind: "refused", message: refusal } : undefined} onClose={onClose}>
    <SheetParts t={t} language={model.lang.value} title={t("sheet.title.deleteThreads")} facts={facts}
      effect={t(target.effect ?? "sheet.delete.set", { n: ids.length })} effectId="thread-delete-description" />
  </DeleteSheet>;
}

const stale = <T extends { ready: boolean }>(view: T | undefined): T | undefined => view && { ...view, ready: false };
function SingleDeleteDialog({ model, actions, target, getReturnFocusTarget, onClose }: { actions: ThreadActions; model: AppModel; target: ThreadDeleteTarget; getReturnFocusTarget: (threadId: string) => HTMLElement | null; onClose: () => void }) {
  const t = model.t.value;
  const [observed, setPreview] = useState<{ target: ThreadDeleteTarget; value: ThreadDeletePreview }>();
  const preview = observed?.target === target ? observed.value : undefined;
  const [refusal, setRefusal] = useState<{ target: ThreadDeleteTarget; message: string }>();
  // A Thread of an unconfirmed delete: the sheet asks Core and stays locked until it answers (Studio 666).
  const held = actions.deleteOutcome.covers([target.threadId]);
  useEffect(() => {
    if (actions.deleteOutcome.covers([target.threadId])) void actions.checkUnconfirmed();
  }, [target, actions]);
  useEffect(() => {
    if (held) return;
    let closed = false;
    void actions.run(ops => ops.threadDeletePreview(ops.threadContext(target.threadId)), outcome => {
      if (closed || actions.deletion.peek() !== target) return;
      if (outcome.ok) setPreview({ target, value: outcome.value });
      else setRefusal({ target, message: refusalWords(t, "thread.delete.preview", outcome.error) });
    });
    return () => { closed = true; };
  }, [target, actions, held]);
  const confirm = () => {
    if (!preview?.deletable_now || !preview.preview_marker || held || actions.deletion.peek() !== target) return;
    const threadId = target.threadId;
    const marker = preview.preview_marker;
    // The sheet closes as the delete is sent, so its failure stands in the Thread list (Studio 653).
    const report = actions.deleteOutcome.claim();
    void actions.run(ops => {
      onClose();
      return ops.threadDelete(threadId, marker);
    }, outcome => {
      if (outcome.ok) { actions.deleteOutcome.deleted([threadId]); return; }
      const message = refusalWords(t, "thread.delete", outcome.error, "band");
      report(message);
      if (outcome.error.kind === "unconfirmed") actions.deleteOutcome.hold([threadId], message);
    });
  };
  const deletable = !held && !!(preview?.deletable_now && preview.preview_marker);
  const reason = preview?.preview_marker_unavailable_reason;
  return <DeleteSheet model={model} title={t("sheet.title.deleteThread")} actions={actions} getReturnFocusTarget={() => getReturnFocusTarget(target.threadId)} onClose={onClose}
    described={!!preview} confirmation={{ label: t("thread.deleteConfirm"), visible: deletable, activate: confirm }}
    outcome={refusal?.target === target ? { kind: "refused", message: refusal.message } : preview && !deletable ? { kind: "refused", message: reason ? reason === "input_limit" ? t("thread.blocker.inputLimit") : t("thread.blocker.other") : t("thread.deleteBlocked") } : undefined}>
    {preview ? <SheetParts t={t} language={model.lang.value} title={t("sheet.title.deleteThread")} effect={t("sheet.delete.single")} effectId="thread-delete-description"
      facts={[
        // The Thread first, by its name and the short ID the product uses elsewhere. A single delete sends descendants: false,
        // so Core reports every child as surviving (src/deletion.rs: surviving = descendants - (thread_count - 1)); only that row stays.
        threadFact(target.title, target.threadId),
        fact("surviving", t("thread.deleteSurvivingChildren"), singleDeleteCounts(preview).surviving),
        fact("live", t("thread.blocker.live"), singleDeleteCounts(preview).live),
        fact("stopping", t("thread.blocker.stopping"), singleDeleteCounts(preview).stopping),
      ]} /> : null}
  </DeleteSheet>;
}

/** One counted fact; an unreported count is missing, a lower bound reads as one. */
const fact = (id: string, label: string, evidence: CountEvidence): PropertyRowSpec => ({ family: "property", id, label,
  value: evidence === undefined ? { kind: "missing" } : { kind: "count-fact", fact: countFact(evidence) } });
