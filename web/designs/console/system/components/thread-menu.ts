import type { ThreadActions } from "../../../../ui-core/src/branching";
import type { Operations } from "../../../../data/src";
import { SIDEBAR_PIN_TAG } from "../../../../ui-core/src/sidebar";
import type { ThreadSummary } from "../../../../data/src";
import { isThreadRecovery, statusOfActivity, type AppModel } from "../../../../ui-core/src";
import type { MenuEntry } from "./Menu";

/** Stop and Retry follow the row's owner activity, not the merged attention mark (an open question shows awaiting). */
export function threadMenuEntries(model: AppModel, row: ThreadSummary, onDelete: (row: ThreadSummary, opener: HTMLElement | null) => void, actions: ThreadActions, opts?: { onEditTags?: (opener: HTMLElement | null) => void; onMove?: (opener: HTMLElement | null) => void }): MenuEntry[] {
  const archived = row.archived_at !== undefined;
  const activity = statusOfActivity(row.activity);
  const liveRun = activity === "running" || activity === "waiting" || isThreadRecovery(row.activity);
  type Result = { ok: boolean; error?: { message: string } };
  const publish = (action: string, result: Result, announceSuccess = true) => {
    actions.feedback.value = result.ok ? (announceSuccess ? { kind: "success", text: model.t.value("action.succeeded", { action }) } : undefined) : { kind: "error", text: result.error?.message ?? model.t.value("action.failed", { action }) };
  };
  const begin = (attempt: object) => {
    actions.feedbackAttempt = attempt;
    actions.feedback.value = undefined;
  };
  const report = (action: string, work: (ops: Operations) => Promise<Result>, announceSuccess = true) => {
    const attempt = {};
    return actions.run(ops => { begin(attempt); return work(ops); }, result => {
      if (actions.feedbackAttempt === attempt) publish(action, result, announceSuccess);
    });
  };
  const runAction = (verb: "stop" | "retry") => {
    const action = model.t.value(verb === "stop" ? "action.stop" : "action.retry");
    const attempt = {};
    void actions.run(ops => { begin(attempt); return ops.threadGet(row.thread_id); }, details => {
      const id = details.ok ? details.value.run_id : undefined;
      if (!id) {
        if (actions.feedbackAttempt === attempt) publish(action, verb === "retry" && !details.ok ? details : { ok: false, error: { message: model.t.value(verb === "stop" ? "action.stopRefused" : "action.retryNoRun") } });
        return;
      }
      void actions.run(ops => verb === "stop" ? ops.runStop(id) : ops.runRetry(id), result => {
        if (actions.feedbackAttempt === attempt) publish(action, result);
      });
    });
  };
  const intent = (work: (opener: HTMLElement | null) => void) => (opener: HTMLElement | null) => actions.scope.admit(() => work(opener));
  const pinned = row.tags?.includes(SIDEBAR_PIN_TAG) ?? false;
  const pinLabel = model.t.value(pinned ? "sidebar.unpin" : "sidebar.pin");
  return [
    ...(opts?.onMove ? [{ key: "move", icon: "thread.move" as const, label: model.t.value("org.move"), onSelect: intent(opts.onMove) }] : []),
    ...(opts?.onEditTags ? [
      { key: "pin", icon: "thread.pinned" as const, label: pinLabel, onSelect: () => void report(pinLabel, async ops => {
        const result = await ops.threadTag({ thread_ids: [row.thread_id], ...(pinned ? { remove: [SIDEBAR_PIN_TAG] } : { add: [SIDEBAR_PIN_TAG] }) });
        return result.ok && result.value.not_found.includes(row.thread_id) ? { ok: false } : result;
      }, false) },
      { key: "edit-tags", icon: "action.editTags" as const, label: model.t.value("sidebar.editTags"), onSelect: intent(opts.onEditTags) },
    ] : []),
    { key: "archive", icon: archived ? "action.unarchive" : "action.archive", label: archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), onSelect: () => void report(archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), ops => archived ? ops.threadUnarchive([row.thread_id], { descendants: false }) : ops.threadArchive([row.thread_id], { descendants: false })) },
    { key: "stop", icon: "action.stop", label: model.t.value("action.stop"), disabled: !liveRun, onSelect: () => runAction("stop") },
    { key: "retry", icon: "action.retry", label: model.t.value("action.retry"), disabled: !isThreadRecovery(row.activity), onSelect: () => runAction("retry") },
    { key: "actions-separator", separator: true },
    { key: "delete", icon: "action.delete", label: model.t.value("thread.deletePreview"), destructive: true, onSelect: intent(opener => { begin({}); onDelete(row, opener); }) },
  ];
}
