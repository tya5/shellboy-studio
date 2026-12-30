import type { ProtocolRefusal } from "../../data/src/protocol";
import type { OpError } from "../../data/src";
import type { MessageKey, Translate } from "./i18n";

const GENERAL = {
  "thread.archive": "refusal.action.thread.archive",
  "thread.unarchive": "refusal.action.thread.unarchive",
  "thread.delete": "refusal.action.thread.delete",
  "thread.tag": "refusal.action.thread.tag",
  "thread.pin": "refusal.action.thread.pin",
  "thread.unpin": "refusal.action.thread.unpin",
  "thread.move": "refusal.action.thread.move",
  "thread.folder": "refusal.action.thread.folder",
  "thread.rename": "refusal.action.thread.rename",
  "thread.rewind": "refusal.action.thread.rewind",
  "thread.prune": "refusal.action.thread.prune",
  "thread.create": "refusal.action.thread.create",
  "thread.fork": "refusal.action.thread.fork",
  "draft.submit": "refusal.action.draft.submit",
  "draft.image": "refusal.action.draft.image",
  "attachment.add": "refusal.action.attachment.add",
  "message.reply": "refusal.action.message.reply",
  "message.cancel": "refusal.action.message.cancel",
  "run.retry": "refusal.action.run.retry",
  "run.stop": "refusal.action.run.stop",
  "turn.interrupt": "refusal.action.turn.interrupt",
  "shell.background": "refusal.action.shell.background",
  "shell.stop": "refusal.action.shell.stop",
  "config.set": "refusal.action.config.set",
  "credentials.write": "refusal.action.credentials.write",
  "owner.shutdown": "refusal.action.owner.shutdown",
  "index.remove": "refusal.action.index.remove",
  "index.shrink": "refusal.action.index.shrink",
  "index.revert": "refusal.action.index.revert",
  "index.cancel": "refusal.action.index.cancel",
  "storage.collect": "refusal.action.storage.collect",
  "storage.vacuum": "refusal.action.storage.vacuum",
  "schedule.change": "refusal.action.schedule.change",
  "service.change": "refusal.action.service.change",
  "read": "refusal.read",
  "studio.quit": "refusal.action.studio.quit",
  "studio.storage.delete": "refusal.action.studio.storage.delete",
  "rescue.open": "refusal.action.rescue.open",
  "rescue.close": "refusal.action.rescue.close",
  "app.open": "refusal.action.app.open",
  "app.call": "refusal.action.app.call",
  "guide.add": "refusal.action.guide.add",
  "guide.remove": "refusal.action.guide.remove",
  "instruction.change": "refusal.action.instruction.change",
  "attachment.remove": "refusal.action.attachment.remove",
  "model.list": "refusal.read",
  "thread.delete.preview": "refusal.read",
} as const satisfies Record<string, MessageKey>;

export type RefusalOperation = keyof typeof GENERAL;

export const refusalGeneral = (t: Translate, operation: RefusalOperation): string => t(GENERAL[operation]);

const SHARED: Partial<Record<string, MessageKey>> = {
  // These codes have no universal wording beyond the operation's general sentence.
  "invalid_argument": undefined,
  "self_wait": undefined,
  "cursor_encoding_mismatch": undefined,
  "protocol_mismatch": undefined,
  "invalid_state": "refusal.code.invalid_state",
  "config_invalid": "refusal.code.config_invalid",
  "app_not_running": "refusal.code.app_not_running",
  "thread_not_found": "refusal.code.thread_not_found",
  "target_unavailable": "refusal.code.target_unavailable",
  "not_found": "refusal.code.not_found",
  "operation_conflict": "refusal.code.operation_conflict",
  "operation_expired": "refusal.code.operation_expired",
  "operation_not_found": "refusal.code.operation_not_found",
  "preview_stale": "refusal.code.preview_stale",
  "cursor_expired": "refusal.code.cursor_expired",
  "output_expired": "refusal.code.output_expired",
  "input_limit": "refusal.code.input_limit",
  "reply_limit": "refusal.code.reply_limit",
  "storage_limit": "refusal.code.storage_limit",
  "save_failed": "refusal.code.save_failed",
  "io_failed": "refusal.code.io_failed",
  "model_auth": "refusal.code.model_auth",
  "model_request_rejected": "refusal.code.model_request_rejected",
  "model_request_failed": "refusal.code.model_request_failed",
};
export const coreRefusalCodes = () => Object.keys(SHARED);

const STUDIO: Partial<Record<OpError["kind"], MessageKey>> = {
  "not_connected": "refusal.kind.not_connected",
  "connection_lost": "refusal.kind.connection_lost",
  "unconfirmed": "refusal.kind.unconfirmed",
  "not_applied": "refusal.kind.not_applied",
  "busy": "refusal.kind.busy",
  "invalid_response": "refusal.kind.invalid_response",
};
const OPERATION: Partial<Record<RefusalOperation, Partial<Record<string, MessageKey>>>> = {
  "read": { io_failed: "refusal.read" },
  "turn.interrupt": { unconfirmed: "refusal.interruptUnconfirmed" },
  "run.stop": { unconfirmed: "refusal.runStopUnconfirmed" },
  "thread.delete": { preview_stale: "refusal.threadDelete.previewStale", invalid_state: "refusal.row.thread.delete.invalid_state", unconfirmed: "refusal.threadDelete.unconfirmed" },
  "thread.delete.preview": { input_limit: "refusal.row.thread.delete.preview.input_limit" },
  "thread.archive": { input_limit: "refusal.row.thread.archive.input_limit" },
  "thread.unarchive": { input_limit: "refusal.row.thread.unarchive.input_limit" },
  "thread.tag": { input_limit: "org.tag.limit" },
  "thread.move": { thread_not_found: "refusal.row.thread.move.thread_not_found", invalid_state: "refusal.row.thread.move.invalid_state", input_limit: "refusal.row.thread.move.input_limit" },
  "thread.rewind": { invalid_argument: "refusal.row.thread.rewind.invalid_argument", target_unavailable: "refusal.row.thread.rewind.target_unavailable" },
  "thread.prune": { preview_stale: "refusal.row.thread.prune.preview_stale", invalid_state: "refusal.trimWorking" },
  "draft.submit": { input_limit: "refusal.row.draft.submit.input_limit", operation_conflict: "refusal.row.draft.submit.operation_conflict" },
  "draft.image": { input_limit: "refusal.row.draft.image.input_limit", invalid_argument: "refusal.row.draft.image.invalid_argument" },
  "attachment.add": { input_limit: "refusal.row.draft.image.input_limit" },
  "message.reply": { input_limit: "inbox.answerTooLong", invalid_state: "inbox.answerNotAccepted" },
  "run.retry": { invalid_state: "recovery.retryNotReady" },
  "shell.stop": { target_unavailable: "refusal.row.shell.stop.target_unavailable" },
  "shell.background": { target_unavailable: "refusal.row.shell.stop.target_unavailable" },
  "config.set": { config_invalid: "refusal.row.config.set.config_invalid", io_failed: "refusal.row.config.set.io_failed" },
  "credentials.write": { config_invalid: "refusal.row.config.set.config_invalid", io_failed: "refusal.row.config.set.io_failed" },
  "model.list": { io_failed: "refusal.row.model.list.io_failed" },
  "index.remove": { invalid_state: "refusal.row.index.remove.invalid_state" },
};

const field = (value: unknown, name: string): unknown =>
  value && typeof value === "object" && name in value ? (value as Record<string, unknown>)[name] : undefined;

function detailKey(operation: RefusalOperation, code: string, details: unknown): MessageKey | undefined {
  const reason = field(details, "reason");
  const notApplied = field(details, "request_may_have_been_applied") === false;
  if (code === "invalid_state" && reason === "owner_shutting_down") return "refusal.coreStopping";
  if (operation === "read") {
    if (code === "invalid_state" && field(details, "phase") === "admission" && notApplied) return "refusal.readOwnerBusy";
    if (code === "invalid_argument" && reason === "unknown_field" && field(details, "name") === "memory" && field(details, "command") === "status") return "refusal.readUnsupported";
  }
  if ((code === "invalid_state" || code === "operation_conflict") && reason === "expected_turn_changed" && notApplied) return "refusal.turnChanged";
  if (code === "operation_expired" && reason === "operation_epoch_rolled" && notApplied) return "refusal.notDoneRetry";
  if (operation === "owner.shutdown" && code === "invalid_state" && reason === "not_a_serve_owner") return "refusal.notServeOwner";
  if (operation === "turn.interrupt" && code === "invalid_state") {
    if (reason === "already_finished") return "refusal.interruptFinished";
    if (reason === "run_stopping") return "refusal.interruptStopping";
  }
  if (operation === "thread.folder" && code === "invalid_state") {
    if (reason === "agent_capabilities_unknown") return "agentConnection.cwdUnknown";
    if (reason === "agent_capability_unsupported") return "agentConnection.cwdUnsupported";
  }
  if (operation === "thread.rewind") {
    if (code === "input_limit" && typeof field(details, "path_nodes") === "number") return "refusal.rewindNodes";
    if (code === "invalid_state" && typeof field(details, "run_id") === "string") return "refusal.rewindRun";
    if (code === "invalid_state" && typeof field(details, "queued_messages") === "number") return "refusal.rewindQueued";
  }
  if (operation === "message.reply" && code === "invalid_state") {
    const reply = field(details, "reply_state"), delivery = field(details, "delivery_status");
    if (reply === "replied") return "refusal.questionReplied";
    if (reason === "withdrawn") return "refusal.questionWithdrawn";
    if (reply === "ignored" || reply === "cancelled" || reply === "recipient_deleted") return "refusal.questionClosed";
    if (delivery === "accepted" || delivery === "held") return "refusal.questionPending";
  }
  if ((operation === "credentials.write" || operation === "config.set") && field(details, "written") === false) {
    if (code === "io_failed") return "refusal.saveWrittenFalse";
    if (code === "config_invalid") return "refusal.settingWrittenFalse";
  }
}

const ownKey = (rows: Partial<Record<string, MessageKey>> | undefined, code: string): MessageKey | undefined =>
  rows && Object.hasOwn(rows, code) ? rows[code] : undefined;

export function ownerRefusalKey(operation: RefusalOperation, error: Extract<OpError, { kind: "owner" }>): MessageKey | undefined {
  return detailKey(operation, error.code, error.details) ?? ownKey(OPERATION[operation], error.code) ?? ownKey(SHARED, error.code);
}

export function deleteBlockerWords(t: Translate, overLimit: boolean, blocked: boolean, reason?: string | null): string | undefined {
  if (overLimit || (blocked && reason === "input_limit")) return t("thread.blocker.inputLimit");
  if (blocked) return t(reason ? "thread.blocker.other" : "thread.deleteBlocked");
}

export function protocolVersionFacts(t: Translate, refusal: ProtocolRefusal): string[] {
  return [`${t("conn.clientProtocol")}: ${refusal.client_protocol_version}`,
    `${t("conn.ownerProtocol")}: ${refusal.owner_protocol_version}`,
    ...(refusal.owner_version ? [`${t("studio.ownerVersion")}: ${refusal.owner_version}`] : [])];
}

export function protocolRefusalText(refusal: ProtocolRefusal, t: Translate): string {
  return [t("desktop.failure.protocol_mismatch"), ...protocolVersionFacts(t, refusal)].join("; ");
}

/** Only existing diagnostic surfaces receive this projection, never a refusal summary. */
export function refusalDiagnostic(error: OpError, operationId?: string) {
  return {
    diagnosticText: error.diagnosticText,
    code: error.kind === "owner" || error.kind === "bridge" ? error.code : undefined,
    hint: error.kind === "owner" ? error.hint : undefined,
    operationId,
  };
}

/** The specific localized reason, if it adds anything to the operation's general sentence. */
export function refusalReason(t: Translate, operation: RefusalOperation, error: OpError): string | undefined {
  const code = error.kind === "owner" ? error.code : error.kind;
  const details = error.kind === "owner" ? error.details : undefined;
  const client = field(details, "client_protocol_version"), owner = field(details, "owner_protocol_version");
  if (code === "protocol_mismatch" && typeof client === "number" && typeof owner === "number")
    return `${t("conn.clientProtocol")}: ${client}; ${t("conn.ownerProtocol")}: ${owner}`;
  const key = error.kind === "owner" ? ownerRefusalKey(operation, error) : ownKey(OPERATION[operation], code) ?? STUDIO[error.kind];
  return key && key !== GENERAL[operation] ? t(key) : undefined;
}

/** Refusal summaries are localized from typed evidence. Raw owner text stays with the diagnostic. */
export function refusalWords(t: Translate, operation: RefusalOperation, error: OpError, place?: "band"): string {
  if (error.kind === "cancelled") return "";
  const words = refusalReason(t, operation, error);
  const total = operation === "thread.delete" && error.kind === "owner" ? field(field(error.details, "disabled_schedules"), "total") : undefined;
  const extra = typeof total === "number" && Number.isSafeInteger(total) && total >= 1
    ? t(total === 1 ? "refusal.disabledOne" : "refusal.disabledMany", { n: total }) : undefined;
  return [(place === "band" && error.kind !== "unconfirmed") || !words ? refusalGeneral(t, operation) : undefined, words, extra]
    .reduce<string>((left, right) => !right ? left : left ? t("refusal.joinSentences", { left, right }) : right, "");
}
