import { refusalGeneral, refusalWords } from "../../../../ui-core/src/refusal-words";
import type { ThreadActions } from "../../../../ui-core/src/branching";
import type { OpError, Operations } from "../../../../data/src";
import { SIDEBAR_PIN_TAG } from "../../../../ui-core/src/sidebar";
import type { ThreadSummary } from "../../../../data/src";
import { recoveryFacts, isRefusal, threadControls, type AppModel } from "../../../../ui-core/src";
import type { MenuEntry } from "./Menu";

/**
 * Stop and Retry come from `threadControls`, never the merged attention mark (an open question shows awaiting).
 * The selected Thread takes the same projection as its status row and Work tab (its execution image and
 * thread.get); another row has only its summary and reads its Run when pressed. Retry is never offered after
 * a policy refusal, whether the projection already knows it or the read at press finds it.
 */
export function threadMenuEntries(model: Pick<AppModel, "t" | "selectedId" | "controls" | "bandFeedback">, row: ThreadSummary, onDelete: (row: ThreadSummary, opener: HTMLElement | null) => void, actions: Pick<ThreadActions, "run"> & { scope: Pick<ThreadActions["scope"], "admit"> }, opts?: { onEditTags?: (opener: HTMLElement | null) => void; onMove?: (opener: HTMLElement | null) => void; listFeedback?: ThreadActions["deleteOutcome"] }): MenuEntry[] {
  const archived = row.archived_at !== undefined;
  const controls = (model.selectedId.value === row.thread_id ? model.controls.value : undefined) ?? threadControls({ threadId: row.thread_id, summary: row, ownerId: undefined });
  const refused = "reason" in controls.retry && controls.retry.reason === "recovery.continue";
  type Result = { ok: boolean; error?: OpError };
  const claim = (action: string) => opts?.listFeedback?.claimAction(action, [row.thread_id]) ?? model.bandFeedback.peek().claim();
  // A success adds no words: the row, list or status shows the result (Studio 552).
  const feedback = (action: Parameters<typeof refusalWords>[1], result: Result) => result.ok ? undefined : result.error ? refusalWords(model.t.value, action, result.error, "band") : refusalGeneral(model.t.value, action);
  const report = (action: Parameters<typeof refusalWords>[1], work: (ops: Operations) => Promise<Result>) => {
    const publish = claim(action).settle;
    return actions.run(work, result => publish(feedback(action, result)));
  };
  const runAction = (verb: "stop" | "retry") => {
    const action = verb === "stop" ? "run.stop" : "run.retry";
    const publish = claim(action).settle;
    void actions.run(ops => ops.threadGet(ops.threadContext(row.thread_id)), details => {
      if (verb === "retry" && details.ok && isRefusal(recoveryFacts(details.value))) {
        publish(model.t.value("recovery.agentFailure.refused"));
        return;
      }
      // The Run read at press, through the same projection as the selected Thread's controls (Studio 558 #5).
      const run = details.ok ? threadControls({ threadId: row.thread_id, summary: row, detail: details.value, ownerId: undefined }).stopRun : undefined;
      const id = run && "runId" in run ? run.runId : undefined;
      if (!id) {
        publish(!details.ok ? feedback(action, details) : model.t.value(verb === "stop" ? "action.stopRefused" : "action.retryNoRun"));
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
      { key: "pin", icon: "thread.pinned" as const, label: pinLabel, onSelect: () => void report(pinned ? "thread.unpin" : "thread.pin", async ops => {
        const result = await ops.threadTag({ thread_ids: [row.thread_id], ...(pinned ? { remove: [SIDEBAR_PIN_TAG] } : { add: [SIDEBAR_PIN_TAG] }) });
        return result.ok && result.value.not_found.includes(row.thread_id) ? { ok: false } : result;
      }) },
      { key: "edit-tags", modalHandoff: true, icon: "action.editTags" as const, label: model.t.value("sidebar.editTags"), establish: establish(opts.onEditTags) },
    ] : []),
    { key: "archive", icon: archived ? "action.unarchive" : "action.archive", label: archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), onSelect: () =>
      report(archived ? "thread.unarchive" : "thread.archive", async ops => {
        const result = await (archived ? ops.threadUnarchive([row.thread_id], { descendants: true }) : ops.threadArchive([row.thread_id], { descendants: true }));
        return opts?.listFeedback && result.ok && result.value.not_found?.includes(row.thread_id) ? { ok: false } : result;
      }) },
    { key: "stop", icon: "action.stop", label: model.t.value("action.stop"), disabled: "reason" in controls.stopRun, onSelect: () => runAction("stop") },
    { key: "retry", icon: "action.retry", label: model.t.value("action.retry"), disabled: "reason" in controls.retry,
      ...(refused ? { disabledReason: model.t.value("recovery.continue") } : {}), onSelect: () => runAction("retry") },
    { key: "actions-separator", separator: true },
    { key: "delete", icon: "action.delete", label: model.t.value("thread.deletePreview"), destructive: true, onSelect: intent(opener => onDelete(row, opener)) },
  ];
}
