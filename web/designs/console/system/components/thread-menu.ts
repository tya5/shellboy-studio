import type { ThreadActions } from "../../../../ui-core/src/branching";
import type { Operations } from "../../../../data/src";
import { SIDEBAR_PIN_TAG } from "../../../../ui-core/src/sidebar";
import type { ThreadSummary } from "../../../../data/src";
import { isThreadRecovery, statusOfActivity, type AppModel } from "../../../../ui-core/src";
import type { MenuEntry } from "./Menu";

/** Stop and Retry follow the row's owner activity, not the merged attention mark (an open question shows awaiting). */
export function threadMenuEntries(model: Pick<AppModel, "t">, row: ThreadSummary, onDelete: (row: ThreadSummary, opener: HTMLElement | null) => void, actions: Pick<ThreadActions, "run" | "claimFeedback"> & { scope: Pick<ThreadActions["scope"], "admit"> }, opts?: { onEditTags?: (opener: HTMLElement | null) => void; onMove?: (opener: HTMLElement | null) => void }): MenuEntry[] {
  const archived = row.archived_at !== undefined;
  const activity = statusOfActivity(row.activity);
  const liveRun = activity === "running" || activity === "waiting" || isThreadRecovery(row.activity);
  type Result = { ok: boolean; error?: { message: string } };
  const feedback = (action: string, result: Result, announceSuccess = true) => result.ok
    ? (announceSuccess ? { kind: "success" as const, text: model.t.value("action.succeeded", { action }) } : undefined)
    : { kind: "error" as const, text: result.error?.message ?? model.t.value("action.failed", { action }) };
  const report = (action: string, work: (ops: Operations) => Promise<Result>, announceSuccess = true) => {
    const publish = actions.claimFeedback();
    return actions.run(work, result => publish(feedback(action, result, announceSuccess)));
  };
  const runAction = (verb: "stop" | "retry") => {
    const action = model.t.value(verb === "stop" ? "action.stop" : "action.retry");
    const publish = actions.claimFeedback();
    void actions.run(ops => ops.threadGet(ops.threadContext(row.thread_id)), details => {
      const id = details.ok ? details.value.run_id : undefined;
      if (!id) {
        const result = verb === "retry" && !details.ok ? details : { ok: false, error: { message: model.t.value(verb === "stop" ? "action.stopRefused" : "action.retryNoRun") } };
        publish(feedback(action, result));
        return;
      }
      void actions.run(ops => verb === "stop" ? ops.runStop(id) : ops.runRetry(id), result => publish(feedback(action, result)));
    });
  };
  const intent = (work: (opener: HTMLElement | null) => void) => (opener: HTMLElement | null) => actions.scope.admit(() => work(opener));
  const establish = (work: (opener: HTMLElement | null) => void) => (opener: HTMLElement | null) => actions.scope.admit(() => { work(opener); return true; }) === true;
  const pinned = row.tags?.includes(SIDEBAR_PIN_TAG) ?? false;
  const pinLabel = model.t.value(pinned ? "sidebar.unpin" : "sidebar.pin");
  return [
    ...(opts?.onMove ? [{ key: "move", modalHandoff: true, icon: "thread.move" as const, label: model.t.value("org.move"), establish: establish(opts.onMove) }] : []),
    ...(opts?.onEditTags ? [
      { key: "pin", icon: "thread.pinned" as const, label: pinLabel, onSelect: () => void report(pinLabel, async ops => {
        const result = await ops.threadTag({ thread_ids: [row.thread_id], ...(pinned ? { remove: [SIDEBAR_PIN_TAG] } : { add: [SIDEBAR_PIN_TAG] }) });
        return result.ok && result.value.not_found.includes(row.thread_id) ? { ok: false } : result;
      }, false) },
      { key: "edit-tags", modalHandoff: true, icon: "action.editTags" as const, label: model.t.value("sidebar.editTags"), establish: establish(opts.onEditTags) },
    ] : []),
    { key: "archive", icon: archived ? "action.unarchive" : "action.archive", label: archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), onSelect: () => void report(archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), ops => archived ? ops.threadUnarchive([row.thread_id], { descendants: false }) : ops.threadArchive([row.thread_id], { descendants: false })) },
    { key: "stop", icon: "action.stop", label: model.t.value("action.stop"), disabled: !liveRun, onSelect: () => runAction("stop") },
    { key: "retry", icon: "action.retry", label: model.t.value("action.retry"), disabled: !isThreadRecovery(row.activity), onSelect: () => runAction("retry") },
    { key: "actions-separator", separator: true },
    { key: "delete", icon: "action.delete", label: model.t.value("thread.deletePreview"), destructive: true, onSelect: intent(opener => onDelete(row, opener)) },
  ];
}
