import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { DELETE_SET_LIMIT, type ThreadDeleteSetPreview, type ThreadDeletePreview } from "../../../../../data/src";
import type { ComponentChildren } from "preact";
import type { AppModel } from "../../../../../ui-core/src";
import type { FeedbackClaim } from "../../../../../ui-core/src/band-feedback";
import { ACTION_PENDING, type ControlState, running, UNAVAILABLE } from "../../connection-status";
import { WorkSheet } from "../WorkSheet";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
export type ThreadDeleteTarget = { threadId: string };

type SheetProps = { model: AppModel; actions: ThreadActions; getReturnFocusTarget: () => HTMLElement | null; onClose: () => void };
type Confirmation = { label: string; visible: boolean; state?: ControlState | undefined; activate: () => void };
/**
 * `sent`: a delete request is out; closing no longer stops it, so the close control reads Close (Studio 635).
 * The delete itself is the footer confirmation (Studio 640); `described` names the body's description once it is drawn.
 */
function DeleteSheet({ model, getReturnFocusTarget, onClose, sent = false, described, confirmation, children }: SheetProps & { sent?: boolean; described: boolean; confirmation: Confirmation; children: ComponentChildren }) {
  const t = model.t.value;
  return <WorkSheet open committedReturn role="alertdialog" dismissOnOutside={false} title={t("thread.deletePreview")} close={{ label: t("common.close"), placement: "compact-footer", focus: "initial", cancel: { label: t("thread.deleteCancel"), state: sent ? running(t(ACTION_PENDING)) : undefined } }}
    confirmation={confirmation} describedBy={described ? "thread-delete-description" : undefined} getReturnFocusTarget={getReturnFocusTarget} onClose={onClose}>{children}</WorkSheet>;
}

/**
 * `closedFailure`: the owner outside the sheet that shows a delete failure arriving after the sheet closed (Studio 635).
 * `claim` is the band claim taken when Delete was pressed.
 */
type SetTarget = { threadIds: readonly string[]; session: object | undefined; titleOf: (id: string) => string | undefined;
  closedFailure: (message: string, claim: FeedbackClaim) => void };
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
      if (inFlight || committing.current || !sameSelection() || model.connection.peek() !== "connected" || !ids.length || ids.length > DELETE_SET_LIMIT) return;
      inFlight = true;
      dirty = false;
      void actions.run(ops => ops.threadDeleteSetPreview(ids), out => {
        inFlight = false;
        if (closed) return;
        if (dirty) { refresh(); return; }
        if (!sameSelection() || model.connection.peek() !== "connected") return;
        if (out.ok) { ready.current = out.value; setView({ preview: out.value, ready: true }); }
        else {
          setError(out.error.message);
          if (ids.length === 1 && out.error.kind === "owner" && out.error.code === "thread_not_found") onMissing?.(ids[0]!, out.error.message);
        }
      });
    };
    resume.current = refresh;
    setError(undefined);
    let lastHint = model.data.deletePreviewHint.peek();
    const stop = model.data.deletePreviewHint.subscribe(hint => {
      if (hint === lastHint) return;
      lastHint = hint;
      if (!hint.ids || ids.some(id => hint.ids?.includes(id))) refresh();
    });
    const stopConnection = model.connection.subscribe(refresh);
    return () => { closed = true; ready.current = undefined; stop(); stopConnection(); };
  }, [model, actions, target.session, key]);

  const confirm = () => {
    const observed = ready.current;
    if (!observed?.deletable_now || committing.current || model.connection.peek() !== "connected") return;
    const settle = actions.captureSelectedDelete(target.session, ids);
    if (!settle) return;
    committing.current = true;
    ready.current = undefined;
    setView(stale);
    setPending(true);
    setError(undefined);
    // Claiming supersedes an earlier action's late error; this dialog shows its own refusal while open (Studio 552),
    // and its target's owner shows one that arrives after it closed (Studio 635).
    const claim = model.bandFeedback.peek().claim();
    void actions.run(ops => ops.threadDeleteSet(ids, observed.preview_marker), out => {
      committing.current = false;
      // Accepted deletes are facts about the sent Threads, whether or not this sheet is still open (Studio 640).
      settle(out.ok);
      if (out.ok) {
        model.onThreadSetDeleted(ids);
        onAccepted?.(ids);
        if (alive.current) setPending(false);
      } else if (!alive.current) target.closedFailure(out.error.message, claim);
      else {
        setPending(false);
        if (out.error.kind === "owner" && ["preview_stale", "invalid_state", "thread_not_found"].includes(out.error.code)) {
          setError(out.error.message);
          if (ids.length === 1 && out.error.code === "thread_not_found" && onMissing) onMissing(ids[0]!, out.error.message);
          else resume.current?.();
        } else {
          // An unconfirmed mutation is not permission to send a second delete.
          setError(out.error.message);
          if (out.error.kind === "unconfirmed") committing.current = true;
          else resume.current?.();
        }
      }
    });
  };
  // A delete sent from an earlier sheet still runs (WorkSheet README).
  const earlier = !pending && actions.scope.setDeleteOut.value;
  const preview = ids.length && ids.length <= DELETE_SET_LIMIT ? view?.preview : undefined;
  // Rows of Threads that left the target go at once; the rest stay until the next preview replaces them.
  const rows = preview?.targets.filter(row => ids.includes(row.thread_id)) ?? [];
  const confirmation = { label: t("thread.deleteSetConfirm"), visible: pending || (!!view?.ready && preview?.deletable_now === true),
    state: pending ? running(t(ACTION_PENDING)) : earlier ? UNAVAILABLE : undefined, activate: confirm };
  return <DeleteSheet {...sheet} sent={pending} described confirmation={confirmation} onClose={onClose}>
    <div class="delete-preview delete-preview-set">
      <p id="thread-delete-description">{t("thread.deleteSetScope", { n: ids.length })}</p>
      {error ? <p role="alert">{error}</p> : null}
      {ids.length > DELETE_SET_LIMIT ? <p role="alert">{t("thread.blocker.inputLimit")}</p> : preview ? <>
          <ul role="list">{rows.map(row => <li key={row.thread_id}>
            <p><strong>{target.titleOf(row.thread_id) ?? row.thread_id}</strong> <code>{row.thread_id}</code></p>
            <p>{t("thread.deleteBlockerCounts", { live: row.live_run_count, stopping: row.stopping_run_count })}</p>
            {row.runs.length ? <ul>{row.runs.map(run => <li key={run.id}><code>{run.id}</code> {t(run.state === "live" ? "thread.blocker.live" : "thread.blocker.stopping")}</li>)}</ul> : null}
            {row.runs_more ? <p>{t("thread.blocker.truncated")}</p> : null}
            {row.scheduled_execution_count ? <><p>{t("thread.deleteSetScheduled", { n: row.scheduled_execution_count })}</p><ul>{row.scheduled_execution_ids.map(id => <li key={id}><code>{id}</code></li>)}</ul></> : null}
            {row.scheduled_executions_more ? <p>{t("thread.blocker.truncated")}</p> : null}
          </li>)}</ul>
          {preview.deletable_now ? null : <p role="alert">{t("thread.deleteBlocked")}</p>}
        </> : null}
    </div>
  </DeleteSheet>;
}

const stale = <T extends { ready: boolean }>(view: T | undefined): T | undefined => view && { ...view, ready: false };
function SingleDeleteDialog({ model, actions, target, getReturnFocusTarget, onClose }: { actions: ThreadActions; model: AppModel; target: ThreadDeleteTarget; getReturnFocusTarget: (threadId: string) => HTMLElement | null; onClose: () => void }) {
  const t = model.t.value;
  const [observed, setPreview] = useState<{ target: ThreadDeleteTarget; value: ThreadDeletePreview }>();
  const preview = observed?.target === target ? observed.value : undefined;
  useEffect(() => {
    let closed = false;
    const publish = model.bandFeedback.peek().claim().settle;
    void actions.run(ops => ops.threadDeletePreview(ops.threadContext(target.threadId)), outcome => {
      if (closed || actions.deletion.peek() !== target) return;
      if (outcome.ok) setPreview({ target, value: outcome.value });
      else publish(outcome.error.message);
    });
    return () => { closed = true; };
  }, [target, actions]);
  const confirm = () => {
    if (!preview?.deletable_now || !preview.preview_marker || actions.deletion.peek() !== target) return;
    const threadId = target.threadId;
    const marker = preview.preview_marker;
    const publish = model.bandFeedback.peek().claim().settle;
    void actions.run(ops => {
      onClose();
      return ops.threadDelete(threadId, marker);
    }, outcome => {
      publish(outcome.ok ? undefined : outcome.error.message);
    });
  };
  const deletable = !!(preview?.deletable_now && preview.preview_marker);
  const shown = (value: number | undefined): string => value === undefined ? t("thread.deleteUnknown") : String(value);
  const reason = preview?.preview_marker_unavailable_reason;
  return <DeleteSheet model={model} actions={actions} getReturnFocusTarget={() => getReturnFocusTarget(target.threadId)} onClose={onClose}
    described={!!preview} confirmation={{ label: t("thread.deleteConfirm"), visible: deletable, activate: confirm }}>
    {preview ? <div class="delete-preview">
      <p id="thread-delete-description">{t("thread.deleteConfirmBody", { n: shown(preview.selection.thread_count) })}</p>
      <dl><dt>{t("thread.deleteChildren")}</dt><dd>{shown(preview.selection.descendant_thread_count)}</dd><dt>{t("thread.deleteSurvivingChildren")}</dt><dd>{shown(preview.selection.surviving_descendant_thread_count)}</dd></dl>
      <h3>{t("thread.deleteBlockers")}</h3>
      <dl><dt>{t("thread.blocker.live")}</dt><dd>{shown(preview.blockers.live_run_count)}</dd><dt>{t("thread.blocker.stopping")}</dt><dd>{shown(preview.blockers.stopping_run_count)}</dd>{preview.blockers.truncated ? <dt>{t("thread.blocker.truncated")}</dt> : null}{reason ? <><dt>{reason === "input_limit" ? t("thread.blocker.inputLimit") : t("thread.blocker.other", { reason })}</dt><dd></dd></> : null}</dl>
      {deletable ? null : <p role="alert">{t("thread.deleteBlocked")}</p>}
    </div> : null}
  </DeleteSheet>;
}
