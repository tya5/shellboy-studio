import { SIDEBAR_PIN_TAG } from "../../../../ui-core/src/sidebar";
import type { ThreadSummary } from "../../../../data/src";
import { isThreadRecovery, statusOfActivity, type AppModel } from "../../../../ui-core/src";
import type { MenuEntry } from "./Menu";

/** Stop and Retry follow the row's owner activity, not the merged attention mark (an open question shows awaiting). */
export function threadMenuEntries(model: AppModel, row: ThreadSummary, onDelete: (row: ThreadSummary) => void, opts?: { lifetime?: AbortSignal; onEditTags?: () => void; onMove?: () => void }): MenuEntry[] {
  const archived = row.archived_at !== undefined;
  const activity = statusOfActivity(row.activity);
  const liveRun = activity === "running" || activity === "waiting" || isThreadRecovery(row.activity);
  const report = async (action: string, work: () => Promise<{ ok: boolean; error?: { message: string } }>, announceSuccess = true) => {
    if (opts?.lifetime?.aborted) return;
    model.actionError.value = undefined;
    const result = await work();
    if (opts?.lifetime?.aborted) return;
    model.actionError.value = result.ok ? (announceSuccess ? { kind: "success", text: model.t.value("action.succeeded", { action }) } : undefined) : { kind: "error", text: result.error?.message ?? model.t.value("action.failed", { action }) };
  };
  const pinned = row.tags?.includes(SIDEBAR_PIN_TAG) ?? false;
  const pinLabel = model.t.value(pinned ? "sidebar.unpin" : "sidebar.pin");
  return [
    ...(opts?.onMove ? [{ key: "move", icon: "thread.move" as const, label: model.t.value("org.move"), onSelect: opts.onMove }] : []),
    ...(opts?.onEditTags ? [
      { key: "pin", icon: "thread.pinned" as const, label: pinLabel, onSelect: () => void report(pinLabel, async () => {
        const result = await model.ops.threadTag({ thread_ids: [row.thread_id], ...(pinned ? { remove: [SIDEBAR_PIN_TAG] } : { add: [SIDEBAR_PIN_TAG] }) });
        return result.ok && result.value.not_found.includes(row.thread_id) ? { ok: false } : result;
      }, false) },
      { key: "edit-tags", icon: "action.editTags" as const, label: model.t.value("sidebar.editTags"), onSelect: opts.onEditTags },
    ] : []),
    { key: "archive", icon: archived ? "action.unarchive" : "action.archive", label: archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), onSelect: () => void report(archived ? model.t.value("org.unarchive") : model.t.value("action.archive"), () => archived ? model.ops.threadUnarchive([row.thread_id], { descendants: false }) : model.ops.threadArchive([row.thread_id], { descendants: false })) },
    { key: "stop", icon: "action.stop", label: model.t.value("action.stop"), disabled: !liveRun, onSelect: () => void report(model.t.value("action.stop"), async () => { const details = await model.ops.threadGet(row.thread_id); if (opts?.lifetime?.aborted) return { ok: false }; if (!details.ok || !details.value.run_id) return { ok: false, error: { message: model.t.value("action.stopRefused") } }; return model.ops.runStop(details.value.run_id); }) },
    { key: "retry", icon: "action.retry", label: model.t.value("action.retry"), disabled: !isThreadRecovery(row.activity), onSelect: () => void report(model.t.value("action.retry"), async () => { const details = await model.ops.threadGet(row.thread_id); if (opts?.lifetime?.aborted) return { ok: false }; if (!details.ok) return details; if (!details.value.run_id) return { ok: false, error: { message: model.t.value("action.retryNoRun") } }; return model.ops.runRetry(details.value.run_id); }) },
    { key: "actions-separator", separator: true },
    { key: "delete", icon: "action.delete", label: model.t.value("thread.deletePreview"), destructive: true, onSelect: () => { model.actionError.value = undefined; onDelete(row); } },
  ];
}
