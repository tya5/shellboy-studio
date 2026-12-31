import { isNamedCursor, isNamedOrder, type NamedRow } from "./named-request-cut";
import { decodePendingHold, type PendingHoldCut } from "./pending-hold";
import { ACTIVE_LIMIT, activePosition, type ActiveBaseline, type ProvedActiveRow } from "./active-cut";
import type { AdmittedRead, ReadOutcome, ReadRejection, ThreadReadOutcome } from "./errors";
import { type BoundThread, type OwnerBinding, type OwnerAvailability, type OwnerReadProvenance, type ReadProvenance, type ThreadContext, type ThreadReadProvenance } from "./owner-context";
import { layerTarget, readLayerPage, type InstructionLayer, type LayerPage, type LayerWrite } from "./instruction-layers";
import { renderableAnswerSchema, type ReplyInput } from "./typed-answer";
import { decodeAppLaunchSpec, decodeAppPage, type AppLaunchSpec, type AppPage } from "./app-catalogue";
import type { ReadCache, ReadLease, ReadScope } from "./read-cache";
import { recordFilters, validPageFacts, type ArtifactScopeFilter, type MessageListFilters, type NameListFilters, type ShellListFilters, type StatusFilters, type ThreadListFilters, type ThreadScopeFilter } from "./record-pages";
import {HistoryWindowInput} from './history-input';
import {decodeHistoryWindow} from './history-decoder';
import {admitMessageProvenance,receivedAskFact,sanitizeMessageRelation,validHistoryProvenance} from './message-provenance';
import {captureDecode,InputCaptureError} from './immutable-input';
// Typed operations: the UX boundary for requests. Stateless wrappers over `Link.call`;
// they never touch the store (saved facts change only by re-reading after a hint).
import { decodeAgentReply, type AgentReplyResult, decodeAgentCheck, type AgentCheckFacts, decodeCredentialsClear, decodeCredentialsSet, decodeTest, encodeCredentialsClear, encodeCredentialsSet, encodeTest, type CredentialsClearResult, type CredentialsSetResult, type TestFacts, type TestTarget } from "./connection-setup";
import { fromApiError, lostConnection, type Outcome } from "./errors";
import type { Link } from "./link";
import { decodeDefinitions, type DefinitionKind, type ShellDefinition } from "./schedules";
import type { DeleteMarker, ThreadDeletePreview, ThreadDeleteSetPreview } from "./thread-delete";
import type {
  ArtifactHistory,
  ArtifactSelected,
  ArtifactSummary,
  ArtifactVersionStamp,
  CompactListArgs,
  CompactListResult,
  ContextCommand,
  HistoryBody,
  HistoryReadArgs,
  HistoryItem,
  HistoryWindowArgs,
  HistoryWindowResult,
  MessageSendArgs,
  MessageDetails,
  MessageAccepted,
  MessageReplied,
  OperationReceiptDetails,
  OperationReplayPolicy,
  PendingReply,
  NamedRecipient,
  ReplyDirection,
  AttachmentDetails,
  ModelListArgs,
  ModelListResult,
  OwnerResponse,
  NamesArgs,
  Page,
  ShellEntry,
  ShellListArgs,
  ShellOutput,
  ShellReadArgs,
  ThreadBranchesArgs,
  ThreadCreateArgs,
  ThreadDetails,
  ThreadForkArgs,
  ThreadListArgs,
  ThreadRewindArgs,
  ThreadSummary,
  ThreadTagArgs,
  TagResult,
  UsageGetArgs,
  WorkItem,
} from "./protocol";
import { validReportedSelection } from "./protocol";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

type Decoded<T> = { ok: true; value: T } | { ok: false; reason: string };
type Decoder<T> = (v: unknown) => Decoded<T>;

export const indexRequeueValues = ["automatic", "auto_history_off", "other_configuration", "paused", "rebuild_in_progress"] as const;
export type IndexRequeue = typeof indexRequeueValues[number];

export type ThreadTrimPreview = {
  threadId: string;
  marker: string;
  sourceIds: readonly string[];
  timeSpan: { first: string; last: string } | null;
  logicalBytes: number;
  summaries: number;
  spills: number;
  protectedSources: number;
  sharedSummaries: number;
  sharedSpills: number;
  spillRetrievalLost: boolean;
};

const trimCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function decodeTrimPreview(threadId: string, v: unknown): Decoded<ThreadTrimPreview> {
  const invalid = { ok: false, reason: "Invalid Thread trim preview" } as const;
  if (!isObject(v) || v.thread_id !== threadId || v.before_node_id !== null || v.dry_run !== true || v.gc_job_id !== null
    || typeof v.preview_marker !== "string" || !/^[a-f0-9]{64}$/.test(v.preview_marker)
    || !trimCount(v.releasable_payload_bytes) || !trimCount(v.protected_source_nodes_kept)
    || typeof v.spill_retrieval_lost !== "boolean" || !isObject(v.replacements)
    || !trimCount(v.replacements.summaries) || !trimCount(v.replacements.spills)
    || !isObject(v.shared_replacements_kept) || !trimCount(v.shared_replacements_kept.summaries)
    || !trimCount(v.shared_replacements_kept.spills) || !Array.isArray(v.source_node_ids)) return invalid;
  const sourceIds: string[] = [];
  for (const id of v.source_node_ids) {
    if (typeof id !== "string" || !id) return invalid;
    sourceIds.push(id);
  }
  if (v.source_nodes !== sourceIds.length || new Set(sourceIds).size !== sourceIds.length) return invalid;
  const span = v.source_time_span;
  if (!isObject(span)) return invalid;
  const first = span.first, last = span.last;
  const timeSpan = typeof first === "string" && first && typeof last === "string" && last ? { first, last } : null;
  if (sourceIds.length ? !timeSpan : first !== null || last !== null) return invalid;
  return { ok: true, value: { threadId, marker: v.preview_marker, sourceIds, timeSpan,
    logicalBytes: v.releasable_payload_bytes, summaries: v.replacements.summaries,
    spills: v.replacements.spills, protectedSources: v.protected_source_nodes_kept,
    sharedSummaries: v.shared_replacements_kept.summaries, sharedSpills: v.shared_replacements_kept.spills,
    spillRetrievalLost: v.spill_retrieval_lost } };
}

export type CleanupResult =
  | { kind: "raw"; bytes: number; nodes: number; deferred: boolean }
  | { kind: "managed"; deleted: number; failures: number; refusals: readonly string[]; deferred: boolean; truncated: boolean }
  | { kind: "remove"; space: string }
  | { kind: "run" | "revert" | "cancel" };

const invalidCleanup = { ok: false, reason: "Invalid result for the submitted cleanup action" } as const;
const cleanupCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

function decodeCollection(kind: "raw" | "managed", raw: unknown): Decoded<CleanupResult> {
  if (!isObject(raw) || typeof raw.deferred !== "boolean") return invalidCleanup;
  if (kind === "raw") return cleanupCount(raw.raw_bytes_collected) && cleanupCount(raw.nodes_tombstoned)
    ? { ok: true, value: { kind, bytes: raw.raw_bytes_collected, nodes: raw.nodes_tombstoned, deferred: raw.deferred } }
    : invalidCleanup;
  if (!cleanupCount(raw.managed_deleted_count) || !cleanupCount(raw.managed_failure_count)
    || typeof raw.managed_details_truncated !== "boolean" || !Array.isArray(raw.managed_failures)) return invalidCleanup;
  const refusals: string[] = [];
  for (const row of raw.managed_failures) {
    if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string") return invalidCleanup;
    refusals.push(`${row[0]}: ${row[1]}`);
  }
  return { ok: true, value: { kind, deleted: raw.managed_deleted_count, failures: raw.managed_failure_count,
    deferred: raw.deferred, truncated: raw.managed_details_truncated, refusals } };
}

function decodeShrink(kind: "run" | "revert" | "cancel", raw: unknown): Decoded<CleanupResult> {
  if (!isObject(raw)) return invalidCleanup;
  const valid = kind === "cancel" ? raw.cancelled === true && typeof raw.source_space === "string"
    : raw.accepted === true && (kind === "revert" ? raw.state === "reverting" && typeof raw.target_space === "string"
      : raw.state === "started" || raw.state === "resumed" || raw.state === "running");
  return valid ? { ok: true, value: { kind } } : invalidCleanup;
}
const outcomeDecoder = <T>(decoder: Decoder<T>) => (raw: unknown): Outcome<T> => {
  try { const value=decoder(raw); return value.ok ? { ok:true, value:value.value } : { ok:false, error:{kind:'invalid_response',diagnosticText:value.reason} }; }
  catch(error) {
    const reason = error instanceof InputCaptureError ? error.reason : 'invalid-input';
    return { ok:false, error:{kind:'invalid_response', diagnosticText: reason, reason} };
  }
};

/** Check the returned fact before projecting it or admitting it into the read cache. */
function forThread<T>(threadId: string, decode: Decoder<T>): Decoder<T> {
  return raw => isObject(raw) && raw.thread_id === threadId ? decode(raw)
    : { ok: false, reason: "Result does not identify the requested Thread" };
}

function pageOf<T, F>(item: (v: unknown) => string | undefined, filters: (v: unknown) => boolean, allowBare = false): Decoder<Page<T, F>> {
  return (v) => {
    if (!isObject(v) || !Array.isArray(v.items)) return { ok: false, reason: "expected a page with items" };
    for (const it of v.items) {
      const why = item(it);
      if (why) return { ok: false, reason: why };
    }
    if (v.next_cursor !== undefined && v.next_cursor !== null && typeof v.next_cursor !== "string")
      return { ok: false, reason: "next_cursor must be a string" };
    const page: Page<T, F> = { items: v.items as T[] };
    if (!allowBare || Object.hasOwn(v, "limit") || Object.hasOwn(v, "filters")) {
      if (!validPageFacts(v, filters)) return { ok: false, reason: "invalid record page metadata" };
      page.limit = v.limit as number;
      page.filters = v.filters as F;
    }
    if (typeof v.next_cursor === "string") page.next_cursor = v.next_cursor;
    return { ok: true, value: page };
  };
}

export const REPLY_PAGE_SIZE = 16;
const recipientPage = pageOf<NamedRecipient, NameListFilters>(row => {
  if (!isObject(row) || typeof row.name !== "string" || !row.name || !isObject(row.pending)
    || typeof row.pending.count !== "number" || !Number.isSafeInteger(row.pending.count) || row.pending.count < 1
    || typeof row.pending.exact !== "boolean") return "invalid named recipient";
}, recordFilters.names);


function replyPage(direction: ReplyDirection): Decoder<Page<PendingReply, MessageListFilters>> {
  const decode = pageOf<PendingReply, MessageListFilters>(row => {
    if (!isObject(row) || typeof row.message_id !== "string" || !row.message_id
      || typeof row.created_at !== "string" || typeof row.excerpt !== "string"
      || (row.asked_by !== null && typeof row.asked_by !== "string")
      || !isObject(row.sender) || !["model", "external_cli", "human", "unknown"].includes(String(row.sender.kind))
      || (row.sender.label !== undefined && typeof row.sender.label !== "string")
      || !isObject(row.recipient)) return "invalid pending reply";
    if ("to" in direction && (typeof row.thread_id !== "string" || !row.thread_id)) return "named inbox row lacks its saved-message Thread";
    if (row.sender.kind === "model" ? (typeof row.sender.thread_id !== "string" || row.sender.thread_id !== row.asked_by) : row.asked_by !== null)
      return "invalid pending reply sender";
    if (row.answer_schema !== undefined && !renderableAnswerSchema(row.answer_schema)) return "invalid answer form";
    const recipient = row.recipient;
    if (!(recipient.kind === "name" && typeof recipient.name === "string")
      && !(recipient.kind === "thread" && typeof recipient.thread_id === "string")) return "invalid reply recipient";
    if ("owed_by" in direction && !(recipient.kind === "thread" && recipient.thread_id === direction.owed_by)
      || "asked_by" in direction && row.asked_by !== direction.asked_by
      || "to" in direction && !(recipient.kind === "name" && recipient.name === direction.to)) return "pending reply does not match its direction";
  }, raw => {
    if (!isObject(raw) || !("reply_state" in raw)) return recordFilters.messages(raw);
    const { reply_state, ...filters } = raw;
    return "to" in direction && direction.to === "human" && reply_state === "awaiting" && recordFilters.messages(filters);
  });
  return raw => {
    if (!isObject(raw) || !Array.isArray(raw.items) || raw.items.length > REPLY_PAGE_SIZE)
      return { ok: false, reason: "expected a bounded pending reply page" };
    const page = decode(raw);
    if (page.ok && new Set(page.value.items.map(row => row.message_id)).size !== page.value.items.length)
      return { ok: false, reason: "duplicate pending reply identity" };
    return page;
  };
}

export function decodeNamedHumanRow(row: unknown): (PendingReply & NamedRow) | undefined {
  if (!isObject(row) || !isNamedOrder(row.order_key)) return;
  const parsed = replyPage({ to: "human" })({ items: [row], limit: 1, filters: { reply_state: "awaiting" } });
  const value = parsed.ok ? parsed.value.items[0] : undefined;
  return value ? { ...value, order_key: row.order_key } : undefined;
}

export const ATTACHMENT_PAGE_SIZE = 50;
export const CAPABILITY_ATTACHMENT_PAGE = "attachment.list.page";

function attachmentPage(threadId: string): Decoder<Page<AttachmentDetails, ThreadScopeFilter>> {
  const decode = pageOf<AttachmentDetails, ThreadScopeFilter>(row => !(isObject(row) && row.thread_id === threadId
    && typeof row.attachment_id === "string" && row.attachment_id.length > 0
    && typeof row.source_node_id === "string" && typeof row.delivery_status === "string"
    && typeof row.path === "string" && (row.kind === "file" || row.kind === "image")
    && typeof row.selected === "boolean" && typeof row.managed === "boolean"
    && (row.unavailable_reason === undefined || typeof row.unavailable_reason === "string"))
    ? "invalid attachment details" : undefined, recordFilters.thread(threadId), true);
  return raw => {
    if (!isObject(raw) || !Array.isArray(raw.items) || raw.items.length > ATTACHMENT_PAGE_SIZE)
      return { ok: false, reason: "expected a bounded attachment page" };
    const page = decode(raw);
    if (page.ok && new Set(page.value.items.map(row => row.attachment_id)).size !== page.value.items.length)
      return { ok: false, reason: "duplicate attachment identity" };
    return page;
  };
}

export const ARTIFACT_PAGE_SIZE = 32;
const validVersion = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const validArtifactStamp = (raw: unknown): boolean => isObject(raw) && validVersion(raw.version) && typeof raw.created_at === "string";
const validArtifactVersion = (raw: unknown): boolean => isObject(raw) && validArtifactStamp(raw)
  && typeof raw.uri === "string" && typeof raw.title === "string" && (raw.mime === null || typeof raw.mime === "string");
const validArtifactIdentity = (raw: Record<string, unknown>, thread: string): boolean => raw.thread_id === thread
  && typeof raw.artifact_id === "string" && raw.artifact_id.length > 0
  && typeof raw.created_at === "string" && typeof raw.updated_at === "string";
function artifactPage<T, F>(raw: unknown, invalidItem: (item: unknown) => string | undefined, key: (item: T) => string | number, filters: (x: unknown) => boolean): Decoded<Page<T, F>> {
  if (!isObject(raw) || !Array.isArray(raw.items) || raw.items.length > ARTIFACT_PAGE_SIZE) return { ok: false, reason: "expected a bounded artifact page" };
  const page = pageOf<T, F>(invalidItem, filters)(raw);
  if (page.ok && new Set(page.value.items.map(key)).size !== page.value.items.length) return { ok: false, reason: "duplicate artifact page identity" };
  return page;
}
const decodeArtifactList = (thread: string): Decoder<Page<ArtifactSummary, ThreadScopeFilter>> => (raw) => artifactPage(raw,
  (item) => isObject(item) && validArtifactIdentity(item, thread) && validArtifactVersion(item.latest) ? undefined : "invalid artifact summary", (item) => item.artifact_id, recordFilters.thread(thread));
const decodeArtifactHistory = (thread: string, artifact: string): Decoder<ArtifactHistory> => (raw) => {
  if (!isObject(raw) || raw.artifact_id !== artifact || !validArtifactIdentity(raw, thread) || !validArtifactVersion(raw.latest)) return { ok: false, reason: "invalid artifact history identity" };
  const page = artifactPage<ArtifactVersionStamp, ArtifactScopeFilter>(raw.versions, (item) => validArtifactStamp(item) ? undefined : "invalid artifact version stamp", (item) => item.version, recordFilters.artifact(artifact));
  return page.ok ? { ok: true, value: { ...(raw as Omit<ArtifactHistory, "versions">), versions: page.value } } : page;
};
const decodeArtifactVersion = (thread: string, artifact: string, version: number): Decoder<ArtifactSelected> => (raw) =>
  isObject(raw) && raw.artifact_id === artifact && validArtifactIdentity(raw, thread) && isObject(raw.version)
    && raw.version.version === version && validArtifactVersion(raw.version)
    ? { ok: true, value: raw as unknown as ArtifactSelected } : { ok: false, reason: "invalid selected artifact version identity" };

const validEndMessage = (value: unknown): boolean => value == null
  || (isObject(value) && (value.node_id === null || typeof value.node_id === "string")
    && (value.turn_id === undefined || (typeof value.turn_id === "string" && value.turn_id.length > 0)));

const summaryProblem = (v: unknown): string | undefined =>
  !(isObject(v) && typeof v.thread_id === "string" && typeof v.title === "string" && typeof v.state === "string")
    ? "thread summary lacks thread_id, title or state"
    : typeof v.has_children !== "boolean"
      ? "thread summary lacks has_children"
      : [v.awaiting_named_count_exact, v.awaiting_replies_count_exact, v.awaiting_thread_count_exact].some(flag => typeof flag !== "boolean")
      ? "thread summary lacks reply count exactness"
      : v.tags !== undefined && !(Array.isArray(v.tags) && v.tags.every((t) => typeof t === "string"))
      ? "thread summary tags is not a list of strings"
      : v.detail_revision !== undefined && (typeof v.detail_revision !== "number" || !Number.isSafeInteger(v.detail_revision) || v.detail_revision < 0)
        ? "thread summary detail_revision is not a non-negative safe integer"
      : !validEndMessage(v.last_end_message)
        ? "thread summary last_end_message is not an answer marker"
        : undefined;

const optionalNumber = (v: Record<string, unknown>, key: string): number | undefined => typeof v[key] === "number" ? v[key] as number : undefined;
const decodeThreadDeletePreview = (value: unknown): Decoded<ThreadDeletePreview> => {
  if (!isObject(value) || !isObject(value.selection) || !isObject(value.blockers)) return { ok: false, reason: "delete preview lacks selection or blockers" };
  const markerValue = value.preview_marker;
  const marker = isObject(markerValue) && typeof markerValue.thread_count === "number" && typeof markerValue.ids_hash === "string" ? { thread_count: markerValue.thread_count, ids_hash: markerValue.ids_hash } : undefined;
  const selection = value.selection;
  const blockers = value.blockers;
  return { ok: true, value: {
    selection: { thread_count: optionalNumber(selection, "thread_count"), descendant_thread_count: optionalNumber(selection, "descendant_thread_count"), surviving_descendant_thread_count: optionalNumber(selection, "surviving_descendant_thread_count") },
    blockers: { live_run_count: optionalNumber(blockers, "live_run_count"), stopping_run_count: optionalNumber(blockers, "stopping_run_count"), truncated: typeof blockers.truncated === "boolean" ? blockers.truncated : undefined },
    deletable_now: typeof value.deletable_now === "boolean" ? value.deletable_now : undefined,
    preview_marker: marker,
    preview_marker_unavailable_reason: typeof value.preview_marker_unavailable_reason === "string" ? value.preview_marker_unavailable_reason : undefined,
  } };
};

const decodeDeleteSetPreview = (ids: readonly string[]): Decoder<ThreadDeleteSetPreview> => (v) => {
  const requested = new Set(ids);
  const sameIds = (actual: unknown[]) => actual.length === ids.length && new Set(actual).size === ids.length
    && actual.every(id => typeof id === "string" && requested.has(id));
  const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  const target = (x: unknown) => {
    if (!isObject(x) || !count(x.live_run_count) || !count(x.stopping_run_count) || !count(x.scheduled_execution_count)) return false;
    const total = x.live_run_count + x.stopping_run_count;
    return Array.isArray(x.runs) && x.runs.length === Math.min(total, 50)
      && x.runs.every(r => isObject(r) && typeof r.id === "string" && (r.state === "live" || r.state === "stopping"))
      && x.runs_more === (total > 50)
      && Array.isArray(x.scheduled_execution_ids) && x.scheduled_execution_ids.length === Math.min(x.scheduled_execution_count, 50)
      && x.scheduled_execution_ids.every(id => typeof id === "string") && x.scheduled_executions_more === (x.scheduled_execution_count > 50);
  };
  if (!isObject(v) || !ids.length || !Array.isArray(v.thread_ids) || !sameIds(v.thread_ids)
    || !Array.isArray(v.targets) || !v.targets.every(target) || !sameIds(v.targets.map(x => x.thread_id))
    || !isObject(v.preview_marker) || v.preview_marker.thread_count !== ids.length
    || typeof v.preview_marker.ids_hash !== "string" || !/^[0-9a-f]{64}$/.test(v.preview_marker.ids_hash)
    || v.deletable_now !== v.targets.every(x => x.live_run_count === 0 && x.stopping_run_count === 0))
    return { ok: false, reason: "incomplete or mismatched exact-set deletion preview" };
  return { ok: true, value: v as unknown as ThreadDeleteSetPreview };
};

const threadPage = pageOf<ThreadSummary, ThreadListFilters>(summaryProblem, recordFilters.threads);
const decodeThreadPage: Decoder<Page<ThreadSummary, ThreadListFilters>> = raw => {
  const page = threadPage(raw);
  if (page.ok && isObject(raw) && typeof raw.change_cursor === "string" && raw.change_cursor) {
    page.value.change_cursor = raw.change_cursor;
  }
  return page;
};

export function decodeSummaryImage(raw: unknown): ThreadSummary | undefined {
  return summaryProblem(raw) === undefined ? raw as ThreadSummary : undefined;
}
/** Optional Core list (protocol 43): omitted when empty, else `{message_id, blocking_message_id}` pairs. */
const validAwaitingOwnAsk = (replies: unknown): boolean => {
  if (!isObject(replies) || replies.awaiting_own_ask === undefined) return true;
  const list = replies.awaiting_own_ask;
  return Array.isArray(list) && list.every(pair => isObject(pair)
    && typeof pair.message_id === "string" && pair.message_id !== ""
    && typeof pair.blocking_message_id === "string" && pair.blocking_message_id !== "");
};
const contextPage = pageOf<ContextCommand, never>(row =>
  isObject(row) && typeof row.name === "string" && row.name.length > 0
    && typeof row.command === "string" && row.command.length > 0 && typeof row.timeout_ms === "number"
    && Number.isSafeInteger(row.timeout_ms) && row.timeout_ms > 0 && row.timeout_ms <= 0xffff_ffff
    ? undefined : "invalid Context command", () => false, true);

const decodeDetails: Decoder<ThreadDetails> = (v) =>
  isObject(v) && typeof v.thread_id === "string" && typeof v.title === "string"
    ? !validEndMessage(v.last_end_message)
      ? { ok: false, reason: "thread detail last_end_message is not an answer marker" }
      : !validAwaitingOwnAsk(v.pending_replies)
        ? { ok: false, reason: "thread detail pending_replies.awaiting_own_ask is not a list of message ID pairs" }
        : v.last_reported_selection !== undefined && !validReportedSelection(v.last_reported_selection)
          ? { ok: false, reason: "thread detail last_reported_selection is not a reported selection" }
          : { ok: true, value: v as ThreadDetails }
    : { ok: false, reason: "thread.get result lacks thread_id or title" };
const stopSettlementFailures: readonly unknown[] = ["storage", "invariant"];
const decodeShellPage = pageOf<ShellEntry, ShellListFilters>((v) =>
  isObject(v) && typeof v.execution_id === "string" && typeof v.state === "string"
    && (v.foreground === undefined || v.foreground === null || typeof v.foreground === "boolean")
    ? undefined
    : "shell entry lacks execution_id or state, or has a non-Boolean foreground", recordFilters.shells,
);
export const ACTIVE_STATUS_PAGE_LIMIT = 200;

const workPage = pageOf<WorkItem, StatusFilters>((v) =>
  isObject(v) && typeof v.kind === "string" && typeof v.id === "string" && typeof v.state === "string" && typeof v.thread_id === "string"
    && (v.description === undefined || typeof v.description === "string")
    && (v.command_excerpt === undefined || typeof v.command_excerpt === "string")
    && (v.stop_settlement_failure === undefined || v.stop_settlement_failure === null || stopSettlementFailures.includes(v.stop_settlement_failure))
    ? undefined : "status item has invalid identity, shell label facts or stop_settlement_failure", recordFilters.status,
);
const decodeThreadWorkPage = (threadId: string): Decoder<Page<WorkItem, StatusFilters>> => (v) => {
  const decoded = workPage(v);
  if (!decoded.ok) return decoded;
  if (decoded.value.items.length > 200) return { ok: false, reason: "status page exceeds 200 items" };
  if (decoded.value.items.some(item => item.thread_id !== threadId)) return { ok: false, reason: "status page contains a foreign Thread" };
  return decoded;
};
const decodeBody: Decoder<HistoryBody> = (v) => {
  if (!isObject(v) || typeof v.node_id !== 'string' || typeof v.text !== 'string') return { ok: false, reason: 'history.read result lacks node_id or text' };
  if (!validHistoryProvenance(v.provenance,v.kind)) return { ok: false, reason: 'history.read has invalid provenance identity' };
  if (Object.hasOwn(v, 'source_node_ids')) {
    const ids = v.source_node_ids;
    if (!Array.isArray(ids) || ids.length > 4096 || !ids.every(id => typeof id === 'string' && id.length > 0) || new Set(ids).size !== ids.length) return { ok: false, reason: 'history.read has invalid explicit source identities' };
  }
  return { ok: true, value: sanitizeMessageRelation(v as HistoryBody) };
};
function decodeStderr(text: string, segments: unknown): ShellOutput["stderr"] {
  if (!Array.isArray(segments) || segments.length === 0) return;
  let bytes = 0, offset = 0;
  const advance = (end: number) => {
    while (bytes < end && offset < text.length) {
      const code = text.codePointAt(offset)!;
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      offset += code < 0x10000 ? 1 : 2;
    }
    return bytes === end;
  };
  const stderr = [];
  for (const segment of segments as unknown[]) {
    if (!isObject(segment) || (segment.stream !== 'stdout' && segment.stream !== 'stderr')) return;
    const { start_byte: start, end_byte: end } = segment;
    if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < bytes ||
        typeof end !== 'number' || !Number.isSafeInteger(end) || end <= start || !advance(start)) return;
    const from = offset;
    if (!advance(end)) return;
    if (segment.stream === 'stderr') stderr.push({ start: from, end: offset });
  }
  return stderr.length ? stderr : undefined;
}
const decodeShellOutput: Decoder<ShellOutput> = (v) => {
  if (!isObject(v) || typeof v.execution_id !== 'string' || typeof v.text !== 'string')
    return { ok: false, reason: 'shell.read result lacks execution_id or text' };
  const { segments, stderr: _untrusted, ...page } = v;
  const stderr = decodeStderr(v.text, segments);
  return { ok: true, value: { ...page, ...(stderr && { stderr }) } as ShellOutput };
};
const decodeNames = pageOf<string, NameListFilters>((v) => (typeof v === "string" ? undefined : "a name in the page is not a string"), recordFilters.names);
const decodeTagResult: Decoder<TagResult> = (v) =>
  isObject(v) && Array.isArray(v.changed) && Array.isArray(v.unchanged) && Array.isArray(v.not_found)
    ? { ok: true, value: v as unknown as TagResult }
    : { ok: false, reason: "thread.tag result lacks changed, unchanged or not_found" };
const decodeRecord: Decoder<Record<string, unknown>> = (v) =>
  isObject(v) ? { ok: true, value: v } : { ok: false, reason: "expected an object result" };
const decodeOperationReceipt = (expectedOperationId: string): Decoder<OperationReceiptDetails> => (v) => {
  const policies: OperationReplayPolicy[] = ["do_not_reexecute", "operation_expired", "return_saved_outcome"];
  if (!isObject(v) || v.operation_id !== expectedOperationId
    || typeof v.instance_id !== "string" || !v.instance_id || typeof v.created_at !== "string"
    || typeof v.current_instance !== "boolean" || typeof v.state !== "string"
    || !Object.hasOwn(v, "outcome")
    || typeof v.result_uncertain !== "boolean" || typeof v.result_expired !== "boolean"
    || !policies.includes(v.replay_policy as OperationReplayPolicy) || !isObject(v.targets)
    || !Object.values(v.targets).every(target => typeof target === "string"))
    return { ok: false, reason: "invalid operation receipt evidence" };
  // The schema allows null wherever Core omits an absent optional fact.
  const absent = (x: unknown) => x === undefined || x === null;
  if (!absent(v.downstream)) {
    const downstream = v.downstream;
    const common = isObject(downstream) && typeof downstream.state === "string";
    const validMessage = common && downstream.kind === "message"
      && (absent(downstream.hold_reason) || typeof downstream.hold_reason === "string");
    const validCompact = common && downstream.kind === "compact"
      && (absent(downstream.ended_at) || typeof downstream.ended_at === "string")
      && (absent(downstream.result_uncertain) || typeof downstream.result_uncertain === "boolean");
    if (!validMessage && !validCompact) return { ok: false, reason: "invalid operation receipt downstream" };
  }
  return { ok: true, value: v as unknown as OperationReceiptDetails };
};

export interface ProcessMetric {
  name: string;
  bytes: number | undefined;
  reason: string | undefined;
}

export interface CacheFact {
  name: string;
  retained: number | undefined;
  limit: number | undefined;
  entries: number | undefined;
  unit: string | undefined;
  live: number | undefined;
  pinned: number | undefined;
  reason: string | undefined;
}

export interface MemoryFacts {
  platform: string | undefined;
  observedAt: string | undefined;
  /** Metrics this platform provides; the rest carry a reason and are left out. */
  metrics: ProcessMetric[];
  caches: CacheFact[];
  accounting: string | undefined;
}

const decodeMemoryStatus: Decoder<MemoryFacts> = value => {
  const numberOrNull = (v: unknown) => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
  const stringOrNull = (v: unknown) => v === null || typeof v === "string";
  const fields = (record: Record<string, unknown>, requiredNumbers: readonly string[], requiredStrings: readonly string[], optionalNumbers: readonly string[] = [], optionalStrings: readonly string[] = []) =>
    requiredNumbers.every(key => Object.hasOwn(record, key) && numberOrNull(record[key]))
      && requiredStrings.every(key => Object.hasOwn(record, key) && stringOrNull(record[key]))
      && optionalNumbers.every(key => !Object.hasOwn(record, key) || numberOrNull(record[key]))
      && optionalStrings.every(key => !Object.hasOwn(record, key) || stringOrNull(record[key]));
  if (!isObject(value) || !isObject(value.caches) || !isObject(value.process) || !isObject(value.process.metrics))
    return { ok: false, reason: "status --memory result lacks caches or process metrics" };
  if (!Object.hasOwn(value, "accounting") || !stringOrNull(value.accounting)
    || !fields(value.process, [], ["platform", "observed_at"]))
    return { ok: false, reason: "status --memory metadata has an invalid type" };
  if (Object.values(value.caches).some(cache => !isObject(cache)
    || !fields(cache, ["retained_bytes", "limit_bytes", "entries"], ["unavailable_reason"], ["live_bytes", "live_encoded_bytes", "pinned_bytes"], ["entry_unit"])))
    return { ok: false, reason: "status --memory cache entry has an invalid field type" };
  if (Object.values(value.process.metrics).some(metric => !isObject(metric)
    || !fields(metric, ["bytes"], ["unavailable_reason"])))
    return { ok: false, reason: "status --memory process metric has an invalid field type" };
  // The fields above are qualified once, at the wire boundary.
  const cache = Object.entries(value.caches) as [string, Record<string, number | string | null>][];
  const metrics = Object.entries(value.process.metrics) as [string, {bytes: number | null; unavailable_reason: string | null}][];
  return { ok: true, value: {
    platform: (value.process.platform as string | null) ?? undefined,
    observedAt: (value.process.observed_at as string | null) ?? undefined,
    accounting: (value.accounting as string | null) ?? undefined,
    metrics: metrics.flatMap(([name, item]) => item.bytes === null && item.unavailable_reason === "Not provided on this platform" ? []
      : [{ name, bytes: item.bytes ?? undefined, reason: item.unavailable_reason ?? undefined }]),
    caches: cache.map(([name, c]) => ({ name, retained: (c.retained_bytes as number | null) ?? undefined,
      limit: (c.limit_bytes as number | null) ?? undefined, entries: (c.entries as number | null) ?? undefined,
      unit: (c.entry_unit as string | null) ?? undefined, live: ((c.live_bytes ?? c.live_encoded_bytes) as number | null) ?? undefined,
      pinned: (c.pinned_bytes as number | null) ?? undefined, reason: (c.unavailable_reason as string | null) ?? undefined })),
  } };
};

export type MemoryReadIssue = "unsupported" | "invalid_response" | "disconnected" | "owner_busy";
export function memoryReadIssue(error: import("./errors").OpError | undefined): MemoryReadIssue | undefined {
  if (lostConnection(error) || (error?.kind === "owner" && error.code === "app_not_running")) return "disconnected";
  if (!error) return undefined;
  if (error.kind === "invalid_response") return "invalid_response";
  if (error.kind !== "owner") return undefined;
  const details = isObject(error.details) ? error.details : undefined;
  if (error.code === "invalid_state" && details?.phase === "admission" && details.request_may_have_been_applied === false) return "owner_busy";
  // Protocol-6 rejects an unsupported memory field as typed invalid_argument, not a made-up operation code.
  if (error.code === "invalid_argument" && details?.reason === "unknown_field" && details.name === "memory" && details.command === "status") return "unsupported";
  return undefined;
}

/** A name belongs to a listed value and is one line of text (Core #739 bounds the rest). */
const modelNames = (names: unknown, models: readonly unknown[]) => names === undefined || isObject(names)
  && Object.entries(names).every(([value, name]) => models.includes(value) && typeof name === "string" && name.length > 0 && !/[\x00-\x1f\x7f]/.test(name));
const decodeModelList: Decoder<ModelListResult> = (v) =>
  isObject(v) && typeof v.connection === "string" && Array.isArray(v.models) && v.models.every((m) => typeof m === "string" && m.length > 0 && !/[\s\x00-\x1f\x7f]/.test(m))
    && modelNames(v.names, v.models)
    ? { ok: true, value: v as unknown as ModelListResult }
    : { ok: false, reason: "model.list result lacks connection or models" };

export const decodeMessageAccepted: Decoder<MessageAccepted> = value =>
  isObject(value) && typeof value.message_id === "string" && value.message_id.length > 0
    && typeof value.thread_id === "string" && value.thread_id.length > 0
    ? { ok: true, value: value as MessageAccepted }
    : { ok: false, reason: "expected MessageAccepted with nonempty message_id and thread_id" };
// Ask is registered by the pinned Core as the same acceptance result as Send.

const decodeMessageDetailsFor = (messageId: string): Decoder<MessageDetails> => value => {
  if (!isObject(value) || value.message_id !== messageId || typeof value.thread_id !== "string" || typeof value.delivery_status !== "string")
    return { ok: false, reason: "message.get returned details for a different message" };
  if (value.held_by !== undefined) {
    const hold = value.held_by;
    if (!isObject(hold) || typeof hold.kind !== "string"
      || (hold.kind === "foreground_shell" ? typeof hold.execution_id !== "string" || !hold.execution_id
        : !["response_generation", "run_completion", "recovery_wait", "stopping", "previous_instance_interrupted", "terminal_before_path_admission", "uncertain_path_admission", "unknown"].includes(hold.kind)))
      return { ok: false, reason: "message.get returned an invalid hold reason" };
  }
  const { message_id, thread_id, delivery_status, held_by, reply } = value;
  const relation = value.expect_reply === true && isObject(reply) ? admitMessageProvenance({
    expect_reply: true, reply_state: reply.state,
    ...(Object.hasOwn(reply, "node_id") ? { reply_node_id: reply.node_id } : {}),
  }, messageId) : undefined;
  return { ok: true, value: {
    message_id, thread_id, delivery_status,
    ...(typeof value.named_recipient === "string" ? { named_recipient: value.named_recipient } : {}),
    held_by: held_by as MessageDetails["held_by"],
    answerSchema: renderableAnswerSchema(value.answer_schema) ? value.answer_schema : undefined,
    receivedAsk: relation?.expect_reply && relation.reply_state !== undefined ? receivedAskFact(relation) : undefined,
  } };
};

/** What a receipt proves about a mutation: its decoded result, its refusal, or nothing. */
function receiptOutcome<T>(receipt: OperationReceiptDetails, operationId: string, decode: Decoder<T>): Outcome<T> {
  const saved = receipt.outcome;
  // A saved outcome is the same proof whichever instance wrote it: Core replays it on any later instance
  // (`current_instance` only compares instances).
  if (!receipt.result_uncertain && !receipt.result_expired
    && receipt.replay_policy === "return_saved_outcome" && isObject(saved)) {
    if (receipt.state === "completed" && saved.error == null && Object.hasOwn(saved, "result")) {
      return { ...outcomeDecoder(decode)(saved.result), operationId };
    }
    // Every receipt read here is of an atomic database mutation: a saved terminal failure proves no commit.
    if (receipt.state === "failed" && saved.result == null && isObject(saved.error)
      && typeof saved.error.code === "string" && typeof saved.error.message === "string") {
      return { ok: false, error: { kind: "not_applied", diagnosticText: saved.error.message }, operationId };
    }
  }
  return { ok: false, error: { kind: "invalid_response", diagnosticText: "Receipt does not prove a completed mutation" }, operationId };
}
const savedErrorMessage = (saved: unknown) => isObject(saved) && isObject(saved.error) && typeof saved.error.message === "string" ? saved.error.message : undefined;

const decodeSendFor = (threadId: string | undefined): Decoder<MessageAccepted> => value => {
  const decoded = decodeMessageAccepted(value);
  return decoded.ok && threadId !== undefined && decoded.value.thread_id !== threadId
    ? { ok: false, reason: "send result belongs to a different Thread" } : decoded;
};

const decodeRewind = (args: ThreadRewindArgs): Decoder<MutationResult> => value =>
  isObject(value) && value.thread_id === args.thread_id && value.node_id === args.node_id
    ? { ok: true, value } : { ok: false, reason: "rewind result lacks the selected Thread and node" };

const decodeMessageReplied: Decoder<MessageReplied> = value =>
  isObject(value) && typeof value.message_id === "string" && value.message_id.length > 0
    && typeof value.reply_to === "string" && value.reply_to.length > 0
    && (!Object.hasOwn(value, "delivery") || decodeMessageAccepted(value.delivery).ok)
    ? { ok: true, value: value as MessageReplied }
    : { ok: false, reason: "expected MessageReplied with nonempty message_id and reply_to, and optional MessageAccepted delivery" };

const decodeReplyFor = (id: string): Decoder<MessageReplied> => value => {
  const decoded = decodeMessageReplied(value);
  return decoded.ok && decoded.value.reply_to !== id ? { ok: false, reason: "reply targets a different message" } : decoded;
};
const decodeCancelFor = (id: string): Decoder<MutationResult> => value =>
  isObject(value) && Array.isArray(value.items) && value.items.length === 1
  && value.items[0]?.message_id === id && typeof value.items[0]?.outcome === "string"
    ? { ok: true, value } : { ok: false, reason: "expected a cancel outcome for the requested message" };

export type MutationResult = Record<string, unknown>;

/** Validate the singleton result of message.cancel for the requested target. */
export function messageCancelFailure(result: MutationResult, id: string, kind: "pending" | "reply"): import("./errors").OpError | undefined {
  const { items } = result;
  if (!Array.isArray(items) || items.length !== 1 || items[0]?.message_id !== id) return { kind: "invalid_response", diagnosticText: "invalid response" };
  const outcome: unknown = items[0].outcome;
  if (outcome === "cancelled" || (kind === "reply" && outcome === "reply_cancelled")) return;
  return typeof outcome === "string" ? { kind: "owner", code: outcome, diagnosticText: outcome }
    : { kind: "invalid_response", diagnosticText: "invalid response" };
}

export interface ArchiveResult {
  archived?: string[];
  already?: string[];
  unarchived?: string[];
  not_found?: string[];
  descendants?: boolean;
  [extra: string]: unknown;
}

/** Hooks for reads. */
export const ownerReadKey = (command: string, args: unknown) => JSON.stringify([command, args]);

export interface GuideSource { name: string; path: string; readOnly: boolean }

function guideReceiptSource(raw: unknown, name: string): { name: string; path: string } | undefined {
  if (!isObject(raw) || raw.name !== name || typeof raw.path !== "string" || !raw.path) return;
  return { name, path: raw.path };
}

export interface ReadOptions {
  selectedInstance?: string;
  /** Recheck an operation-specific receipt before a queued read is sent. */
  canSend?: () => boolean;
  retain?: { scope: ReadScope; lease: ReadLease };
  onSent?: () => void;
  /** Observe a newly decoded value before it can enter the cache. Cache hits do not call this. */
  onFreshValue?: (value: unknown) => void;
  /** Cancels the call: dropped if queued, and a `cancel` frame if sent. */
  cancel?: Cancel;
  /** See `CallOptions.waits`. */
  waits?: boolean;
}

/** One measurement of a Thread's logical size: Core's History, raw output and managed files groups, each own plus shared bytes, and their sum. */
export type ThreadSize = { total: number; history: number; raw: number; managed: number; measuredAt: string };
function decodeThreadSize(threadId: string, raw: unknown): Decoded<ThreadSize | null> {
  const invalid = { ok: false, reason: "Invalid Thread size result" } as const;
  if (!isObject(raw) || raw.thread_id !== threadId) return invalid;
  if (raw.status === "cancelled") return { ok: true, value: null };
  if (raw.status !== "measured" || typeof raw.measured_at !== "string") return invalid;
  const amounts = [raw.history, raw.raw, raw.managed].map(group => {
    if (!isObject(group)) return NaN;
    const { own_bytes: own, shared_bytes: shared } = group;
    if (typeof own !== "number" || typeof shared !== "number" || !Number.isSafeInteger(own) || !Number.isSafeInteger(shared) || own < 0 || shared < 0) return NaN;
    return own + shared;
  });
  const total = amounts.reduce((a, b) => a + b, 0);
  return Number.isSafeInteger(total) ? { ok: true, value: { total, history: amounts[0]!, raw: amounts[1]!, managed: amounts[2]!, measuredAt: raw.measured_at } } : invalid;
}

/** Cancels whatever registered with it. Later registrations run at once. */
export class Cancel {
  private done = false;
  private readonly actions = new Set<() => void>();
  get cancelled(): boolean {
    return this.done;
  }
  add(action: () => void): () => void {
    if (this.done) {
      action();
      return () => {};
    }
    this.actions.add(action);
    return () => this.actions.delete(action);
  }
  cancel(): void {
    if (this.done) return;
    this.done = true;
    for (const a of [...this.actions]) a();
    this.actions.clear();
  }
}

export type UuidFn = () => string;

function unwrap<T>(response: OwnerResponse, decode: (raw: unknown) => Outcome<T>): Outcome<T> {
  if (!response.ok) return response.error ? { ok:false,error:fromApiError(response.error) } : { ok:false,error:{kind:'invalid_response',diagnosticText:'Core reported an error without details'} };
  if (response.result === undefined) return { ok:false,error:{kind:'invalid_response',diagnosticText:'Core returned no result'} };
  return decode(response.result);
}

export interface DispatchHooks {
  canSend(): boolean;
  onSent(): void;
  selectedInstance?: string;
}

export type InstructionCursor = { offset: number; hash: string };
export type InstructionPage = { text: string; offset: number; bytes: number; hash: string; next?: InstructionCursor };

export type ListQuery = Omit<ThreadListArgs, "parent"> & { parent?: never };

type Mutation = { operationId?: string; dispatch?: DispatchHooks };

export class Operations {
  constructor(
    private readonly link: Link,
    private readonly newId: UuidFn,
    private readonly historyWindowSupported: (() => boolean) | undefined,
    private readonly cache: ReadCache | undefined,
    private readonly session: { binding: OwnerBinding; generation(): number; availability(): OwnerAvailability },
  ) {}

  threadContext(threadId: string): ThreadContext {
    return Object.freeze({ owner: this.session.binding.owner, threadId });
  }

  /** Client-local reservation key, never passed to Link. */
  localMutationKey(): string { return this.newId(); }

  private read<T>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>, read: ReadOptions | undefined, scope: undefined): Promise<AdmittedRead<T, OwnerReadProvenance>>;
  private read<T>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>, read: ReadOptions | undefined, scope: ThreadContext, preflight?: () => ReadRejection | undefined): Promise<ThreadReadOutcome<T>>;
  private read<T>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>, read: ReadOptions | undefined, scope: ThreadContext | undefined, preflight?: () => ReadRejection | undefined): Promise<ReadOutcome<T>>;
  private read<T>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>, read: ReadOptions | undefined, scope: ThreadContext | undefined, preflight?: () => ReadRejection | undefined): Promise<ReadOutcome<T>> {
    if (scope === undefined) return this.readBound(command, args, decode, read, undefined);
    return this.session.binding.thread(scope, thread => {
      const refusal = preflight?.();
      return refusal ? Promise.resolve(refusal) : this.readBound(command, args, decode, read, thread);
    }, () => Promise.resolve(this.foreignRead()));
  }

  private readBound<T>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>, read: ReadOptions | undefined, scope: BoundThread | undefined): Promise<AdmittedRead<T>> {
    const { retain, onFreshValue, ...options } = read ?? {};
    const fresh = (raw: unknown) => {
      const out = decode(raw);
      if (out.ok) onFreshValue?.(out.value);
      return out;
    };
    const source = this.readReceipt(scope);
    const settle = (out: Outcome<T>) => this.settle(source, out);
    if (retain && this.cache) {
      return this.cache.read(retain.scope, ownerReadKey(command, args), retain.lease,
        () => this.dispatch(command, args, fresh, undefined, options, out => out), () => this.current(source))
        .then(settle);
    }
    return this.dispatch(command, args, fresh, undefined, options, settle);
  }

  private mutate<T>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>, mutation: Mutation): Promise<Outcome<T>> {
    return this.dispatch(command, args, decode, mutation, {}, out => out);
  }

  private foreignRead(): ReadRejection {
    return { ok: false, error: { kind: "not_applied", diagnosticText: "Read belongs to a different owner context" } };
  }

  private readReceipt(context: ThreadContext): ThreadReadProvenance;
  private readReceipt(context: ThreadContext | undefined): ReadProvenance;
  private readReceipt(context: ThreadContext | undefined): ReadProvenance {
    const stamp = { owner: this.session.binding.owner, generation: this.session.generation(), availability: this.session.availability() };
    return context ? { ...stamp, thread: context } : stamp;
  }

  private current(source: ReadProvenance): boolean { return source.generation === this.session.generation(); }

  private settle<T, Source extends ReadProvenance>(source: Source, out: Outcome<T>): AdmittedRead<T, Source> {
    return this.current(source) ? { ...out, source }
      : { ok: false, error: { kind: "cancelled", diagnosticText: "Read session retired" }, source };
  }

  private async dispatch<T, R>(command: string, args: unknown, decode: (raw: unknown) => Outcome<T>,
    mutation: Mutation | undefined, { cancel, ...options }: Omit<ReadOptions, "retain">,
    finish: (out: Outcome<T>) => R): Promise<R> {
    let announcedId = mutation?.operationId;
    const handle = this.link.call(command, args, mutation ? { ...(announcedId ? { operationId: announcedId } : {}), mutation: true, ...mutation.dispatch, onOperationId: id => { announcedId = id; } } : options);
    const forget = cancel?.add(() => handle.cancel());
    const reply = await handle.promise;
    forget?.();
    const extra = mutation ? { operationId: announcedId } : {};
    if (!reply.ok) return finish({ ok: false, error: reply.error, ...extra, ...(reply.error.kind === "unconfirmed" && reply.error.operationId ? { operationId: reply.error.operationId } : {}) });
    const ownerOperationId = reply.response.operation_id;
    return finish({ ...unwrap(reply.response, decode), ...extra,
      ...(typeof ownerOperationId === "string" && ownerOperationId.trim() !== "" && { ownerOperationId }) });
  }

  // ---- reads ----
  definitions(kind: DefinitionKind, context: ThreadContext, read?: ReadOptions): Promise<ThreadReadOutcome<ReadonlyMap<string, ShellDefinition>>> {
    const threadId = context.threadId;
    return this.read(`${kind}.list`, { thread_id: threadId }, outcomeDecoder(raw => {
      const value = decodeDefinitions(raw, kind, threadId);
      return value ? { ok: true, value } : { ok: false, reason: "invalid schedule or service list" };
    }), read, context);
  }
  scheduleAction(action: "enable" | "disable" | "remove", id: string, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate(`schedule.${action}`, { schedule_id: id }, outcomeDecoder(decodeRecord), { operationId });
  }
  serviceAction(action: "start" | "stop", id: string, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate(`service.${action}`, { service_id: id }, outcomeDecoder(decodeRecord), { operationId });
  }

  threadList(args: ListQuery = {}, read?: ReadOptions): Promise<AdmittedRead<Page<ThreadSummary, ThreadListFilters>, OwnerReadProvenance>> {
    return this.read("thread.list", args, outcomeDecoder(decodeThreadPage), read, undefined);
  }
  childList(parent: ThreadContext, args: ListQuery, read?: ReadOptions): Promise<ThreadReadOutcome<Page<ThreadSummary, ThreadListFilters>>> {
    return this.read("thread.list", { ...args, parent: parent.threadId }, outcomeDecoder(raw => {
      const page = decodeThreadPage(raw);
      return page.ok && page.value.items.some(row => row.parent_thread_id !== parent.threadId)
        ? { ok: false, reason: "Child page contains a row outside its parent Thread" } : page;
    }), read, parent);
  }
  childCount(context: ThreadContext, archived: "only" | "exclude", state: "running" | undefined, read: ReadOptions): Promise<ThreadReadOutcome<number>> {
    const parent = context.threadId;
    return this.read("thread.list", { parent, archived, count_only: true, ...(state && { state }) }, outcomeDecoder(raw => {
      const total = isObject(raw) && Array.isArray(raw.items) && raw.items.length === 0 && raw.next_cursor === undefined ? raw.total : undefined;
      return typeof total === "number" && Number.isSafeInteger(total) && total >= 0
        ? { ok: true, value: total } : { ok: false, reason: "Invalid child count result" };
    }), read, context);
  }

  measurementBlocked(instance: string): boolean { return this.link.measurementBlocked(instance); }

  threadSize(context: ThreadContext, selectedInstance: string, epoch: string, lifetime: Cancel): { promise: Promise<ThreadReadOutcome<ThreadSize | null>>; stop(): void | Promise<Outcome<Record<string, unknown>>> } {
    return this.session.binding.thread(context,
      thread => this.measureThread(thread, selectedInstance, epoch, lifetime),
      () => ({ promise: Promise.resolve(this.foreignRead()), stop: () => {} }));
  }

  private measureThread(context: BoundThread, selectedInstance: string, epoch: string, lifetime: Cancel) {
    const threadId = context.threadId;
    const source = this.readReceipt(context);
    const operationId = `${epoch}:${this.newId()}`;
    const call = this.link.measurementCall(threadId, selectedInstance, operationId);
    const forget = lifetime.add(call.cancelUnsent);
    const promise = call.promise.then((reply): ThreadReadOutcome<ThreadSize | null> => {
      forget();
      return this.settle(source, "retired" in reply ? { ok: true, value: null } : reply.ok ? unwrap(reply.response, outcomeDecoder(raw => decodeThreadSize(threadId, raw))) : reply);
    });
    return { promise, stop: async (): Promise<Outcome<Record<string, unknown>>> => {
      if (!call.wasSent()) {
        call.cancelUnsent();
        return { ok: true, value: { status: "retired" } };
      }
      const reply = await this.link.stopMeasurement(operationId, selectedInstance);
      if ("retired" in reply) return { ok: true, value: { status: "retired" } };
      return reply.ok ? { ok: false, error: { kind: "invalid_response", diagnosticText: "Expected Studio measurement retirement" } } : reply;
    } };
  }
  /** Distinct tag names in byte order. Names only: the owner reports no counts. Needs `thread.tags`. */
  threadTags(args: NamesArgs = {}, read?: ReadOptions): Promise<AdmittedRead<Page<string, NameListFilters>, OwnerReadProvenance>> {
    return this.read("thread.tags", args, outcomeDecoder(decodeNames), read, undefined);
  }
  /**
   * Distinct working directories. Shellboy `thread.cwds` mirrors
   * `thread.tags` (`{limit, cursor}` in, a page of strings out). This is the only place that says so.
   * Needs `thread.cwds`.
   */
  threadCwds(args: NamesArgs = {}, read?: ReadOptions): Promise<AdmittedRead<Page<string, NameListFilters>, OwnerReadProvenance>> {
    return this.read("thread.cwds", args, outcomeDecoder(decodeNames), read, undefined);
  }
  attachmentRemove(threadId: string, attachmentId: string, dispatch: DispatchHooks): Promise<Outcome<MutationResult>> {
    return this.mutate("attachment.remove", { thread_id: threadId, attachment_id: attachmentId }, outcomeDecoder(raw =>
      isObject(raw) && raw.attachment_id === attachmentId && raw.removed === true
        ? { ok: true, value: raw } : { ok: false, reason: "Invalid attachment removal result" }), { dispatch });
  }
  collectRawStorage(dispatch: DispatchHooks): Promise<Outcome<CleanupResult>> {
    return this.mutate("storage.collect", { category: "raw" }, outcomeDecoder(raw => decodeCollection("raw", raw)), { dispatch });
  }
  previewThreadTrim(context: ThreadContext, selectedInstance: string, cancel: Cancel): Promise<ThreadReadOutcome<ThreadTrimPreview>> {
    const threadId = context.threadId;
    return this.read("thread.prune", { thread_id: threadId, dry_run: true },
      outcomeDecoder(raw => decodeTrimPreview(threadId, raw)), { selectedInstance, cancel }, context);
  }
  confirmThreadTrim(preview: ThreadTrimPreview, dispatch: DispatchHooks): Promise<Outcome<{ gcJobId: string }>> {
    return this.mutate("thread.prune", { thread_id: preview.threadId, preview_marker: preview.marker },
      outcomeDecoder(raw => isObject(raw) && raw.thread_id === preview.threadId && raw.before_node_id === null
        && raw.preview_marker === preview.marker && raw.dry_run === false
        && typeof raw.gc_job_id === "string" && raw.gc_job_id.length > 0
        ? { ok: true, value: { gcJobId: raw.gc_job_id } }
        : { ok: false, reason: "Invalid Thread trim confirmation" }), { dispatch });
  }
  previewIndexRemoval(space_id: string, selectedInstance: string, cancel: Cancel): Promise<AdmittedRead<MutationResult, OwnerReadProvenance>> {
    return this.read("index.remove", { space_id, dry_run: true }, outcomeDecoder(raw =>
      isObject(raw) && raw.space_id === space_id && raw.dry_run === true && typeof raw.removable === "boolean"
        ? { ok: true, value: raw } : { ok: false, reason: "Invalid index removal preview" }), { selectedInstance, cancel }, undefined);
  }
  removeIndexSpace(space_id: string, dispatch: DispatchHooks): Promise<Outcome<CleanupResult>> {
    return this.mutate("index.remove", { space_id, dry_run: false }, outcomeDecoder<CleanupResult>(raw =>
      isObject(raw) && raw.space_id === space_id && raw.removed === true
        ? { ok: true, value: { kind: "remove", space: space_id } } : invalidCleanup), { dispatch });
  }
  previewIndexShrink(revert: boolean, selectedInstance: string, cancel: Cancel): Promise<AdmittedRead<MutationResult, OwnerReadProvenance>> {
    return this.read("index.shrink", { dry_run: true, revert }, outcomeDecoder(raw =>
      isObject(raw) && raw.dry_run === true && (raw.revert === true) === revert && typeof raw.state === "string"
        ? { ok: true, value: raw } : { ok: false, reason: "Invalid index shrink preview" }), { selectedInstance, cancel }, undefined);
  }
  changeIndexShrink(action: "run" | "cancel" | { revert: IndexRequeue }, dispatch: DispatchHooks): Promise<Outcome<CleanupResult>> {
    const revert = typeof action === "object";
    return this.mutate("index.shrink", { revert, cancel: action === "cancel", ...(revert && { requeue: action.revert }) },
      outcomeDecoder(raw => decodeShrink(revert ? "revert" : action, raw)), { dispatch });
  }
  collectManagedImages(dispatch: DispatchHooks): Promise<Outcome<CleanupResult>> {
    return this.mutate("storage.collect", { category: "managed_images" }, outcomeDecoder(raw => decodeCollection("managed", raw)), { dispatch });
  }
  attachmentList(context: ThreadContext, cursor?: string, read?: ReadOptions): Promise<ThreadReadOutcome<Page<AttachmentDetails, ThreadScopeFilter>>> {
    const threadId = context.threadId;
    return this.read("attachment.list", { thread_id: threadId, limit: ATTACHMENT_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }, outcomeDecoder(attachmentPage(threadId)), read, context);
  }
  contextList(context: ThreadContext, cursor: string | undefined, read: ReadOptions): Promise<ThreadReadOutcome<Page<ContextCommand>>> {
    const threadId = context.threadId;
    const decode: Decoder<Page<ContextCommand>> = value => isObject(value) && value.thread_id === threadId
      ? contextPage(value) : { ok: false, reason: "Context commands belong to a different Thread" };
    return this.read("context.list", { thread_id: threadId, ...(cursor === undefined ? {} : { cursor }) }, outcomeDecoder(decode), read, context);
  }
  artifactList(context: ThreadContext, cursor?: string, read?: ReadOptions): Promise<ThreadReadOutcome<Page<ArtifactSummary, ThreadScopeFilter>>> {
    const threadId = context.threadId;
    return this.read("artifact.list", { thread_id: threadId, limit: ARTIFACT_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }, outcomeDecoder(decodeArtifactList(threadId)), read, context);
  }
  artifactHistory(context: ThreadContext, artifactId: string, cursor?: string, read?: ReadOptions): Promise<ThreadReadOutcome<ArtifactHistory>> {
    const threadId = context.threadId;
    return this.read("artifact.get", { artifact_id: artifactId, limit: ARTIFACT_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }, outcomeDecoder(decodeArtifactHistory(threadId, artifactId)), read, context);
  }
  artifactVersion(context: ThreadContext, artifactId: string, version: number, read?: ReadOptions): Promise<ThreadReadOutcome<ArtifactSelected>> {
    const threadId = context.threadId;
    return this.read("artifact.get", { artifact_id: artifactId, version }, outcomeDecoder(decodeArtifactVersion(threadId, artifactId, version)), read, context);
  }
  threadGet(context: ThreadContext, read?: ReadOptions): Promise<ThreadReadOutcome<ThreadDetails>> {
    const threadId = context.threadId;
    return this.read("thread.get", { thread_id: threadId }, outcomeDecoder(forThread(threadId, decodeDetails)), read, context);
  }
  instructionPage(context: ThreadContext, path: string, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel): Promise<ThreadReadOutcome<InstructionPage>> {
    return this.readInstruction({ thread_id: context.threadId, id: "agents", expected_path: path }, instance, cursor, cancel, context);
  }
  layerFilePage(context: ThreadContext, row: Omit<InstructionLayer, "thread">, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel): Promise<ThreadReadOutcome<InstructionPage>>;
  layerFilePage(context: undefined, row: Omit<InstructionLayer, "thread">, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel): Promise<ReadOutcome<InstructionPage, OwnerReadProvenance>>;
  layerFilePage(context: ThreadContext | undefined, row: Omit<InstructionLayer, "thread">, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel): Promise<ReadOutcome<InstructionPage>>;
  layerFilePage(context: ThreadContext | undefined, row: Omit<InstructionLayer, "thread">, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel): Promise<ReadOutcome<InstructionPage>> {
    if (row.source.kind !== "file") return Promise.resolve({ ok: false, error: { kind: "invalid_response", diagnosticText: "Expected a file-backed layer" } });
    return this.readInstruction({ ...layerTarget({ ...row, thread: context?.threadId }), expected_path: row.source.path, ...(row.launch && { launch_provided: true }) }, instance, cursor, cancel, context);
  }
  private readInstruction(target: Record<string, unknown>, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel, context: ThreadContext): Promise<ThreadReadOutcome<InstructionPage>>;
  private readInstruction(target: Record<string, unknown>, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel, context: ThreadContext | undefined): Promise<ReadOutcome<InstructionPage>>;
  private readInstruction(target: Record<string, unknown>, instance: string, cursor: InstructionCursor | undefined, cancel: Cancel, context: ThreadContext | undefined): Promise<ReadOutcome<InstructionPage>> {
    const decode: Decoder<InstructionPage> = raw => {
      if (isObject(raw) && typeof raw.text === "string" && typeof raw.offset === "number" && Number.isSafeInteger(raw.offset)
        && typeof raw.bytes === "number" && Number.isSafeInteger(raw.bytes) && typeof raw.hash === "string" && /^[a-f0-9]{64}$/.test(raw.hash)) {
        const next = raw.next_cursor;
        if (next == null) return { ok: true, value: { text: raw.text, offset: raw.offset, bytes: raw.bytes, hash: raw.hash } };
        if (isObject(next) && typeof next.offset === "number" && Number.isSafeInteger(next.offset) && next.hash === raw.hash) {
          return { ok: true, value: { text: raw.text, offset: raw.offset, bytes: raw.bytes, hash: raw.hash, next: { offset: next.offset, hash: raw.hash } } };
        }
      }
      return { ok: false, reason: "Invalid instruction file page" };
    };
    return this.read("layer.read", { ...target, ...(cursor && { cursor }) },
      outcomeDecoder(decode), { selectedInstance: instance, cancel }, context);
  }
  instructionLayers(context: ThreadContext, cursor: string | undefined, read: ReadOptions): Promise<ThreadReadOutcome<LayerPage>>;
  instructionLayers(context: undefined, cursor: string | undefined, read: ReadOptions): Promise<AdmittedRead<LayerPage, OwnerReadProvenance>>;
  instructionLayers(context: ThreadContext | undefined, cursor: string | undefined, read: ReadOptions): Promise<ReadOutcome<LayerPage>>;
  instructionLayers(context: ThreadContext | undefined, cursor: string | undefined, read: ReadOptions): Promise<ReadOutcome<LayerPage>> {
    const thread = context?.threadId;
    return this.read("layer.list", { limit: 50, ...(thread && { thread_id: thread }), ...(cursor && { cursor }) }, outcomeDecoder(raw => {
      const value = readLayerPage(raw, thread);
      return value ? { ok: true, value } : { ok: false, reason: "Invalid instruction layer page" };
    }), read, context);
  }
  writeInstruction(change: LayerWrite, dispatch: DispatchHooks): Promise<Outcome<Record<string, unknown>>> {
    const source = (input: Extract<LayerWrite, { source: unknown }>["source"]) => input.kind === "file" ? { file: input.path } : { text: input.text };
    const command = change.kind === "add" ? "layer.add" : change.kind === "remove" ? "layer.remove" : "layer.update";
    const args = change.kind === "add" ? { id: change.id, ...source(change.source) }
      : { ...layerTarget(change.row), ...(change.kind === "edit" ? source(change.source) : change.kind === "toggle" ? { enabled: change.enabled } : {}) };
    return this.mutate(command, args, outcomeDecoder(decodeRecord), { dispatch });
  }
  pendingHoldCut(context: ThreadContext, cancel: Cancel): Promise<ThreadReadOutcome<PendingHoldCut>> {
    return this.read("history.pending_cohort", { thread_id: context.threadId }, outcomeDecoder(value => {
      const pending = isObject(value) ? value.pending : undefined;
      if (!isObject(value) || !isObject(pending) || !Array.isArray(pending.items) ||
        typeof pending.total !== "number" || !Number.isSafeInteger(pending.total) || pending.total < pending.items.length ||
        typeof pending.total_exact !== "boolean") return { ok: false, reason: "Invalid pending cohort coverage" };
      const cut = decodePendingHold(value.read_sequence, pending.items, pending.total_exact && pending.total === pending.items.length);
      return cut ? { ok: true, value: cut } : { ok: false, reason: "Invalid pending cohort" };
    }), { cancel }, context);
  }
  historyWindow(context: ThreadContext, input: Omit<HistoryWindowArgs, "thread_id">, read?: ReadOptions): Promise<ThreadReadOutcome<HistoryWindowInput>> {
    const args = { ...input, thread_id: context.threadId };
    return this.read<HistoryWindowInput>("history.window", args, raw => {
      const decoded = HistoryWindowInput.decode(raw);
      return decoded.ok && decoded.value.thread_id !== context.threadId
        ? { ok: false, error: { kind: "invalid_response", diagnosticText: "History window belongs to a different Thread" } } : decoded;
    }, read, context,
      () => this.historyWindowSupported?.() ? undefined : { ok: false, error: { kind: "invalid_response", diagnosticText: "Core does not support positional history" } });
  }
  historyGet(context: ThreadContext, args: HistoryReadArgs, read?: ReadOptions): Promise<ThreadReadOutcome<HistoryBody>> {
    return this.read("history.read", args, outcomeDecoder(decodeBody), read, context);
  }
  shellList(context: ThreadContext, input: Omit<ShellListArgs, "thread_id">, read?: ReadOptions): Promise<ThreadReadOutcome<Page<ShellEntry, ShellListFilters>>> {
    const args = { ...input, thread_id: context.threadId };
    return this.read("shell.list", args, outcomeDecoder(raw => {
      const page = decodeShellPage(raw);
      return page.ok && (page.value.filters?.thread_id !== context.threadId || page.value.items.some(row => row.thread_id !== context.threadId))
        ? { ok: false, reason: "Shell page does not match its Thread" } : page;
    }), read, context);
  }
  private shellGet<T>(context: ThreadContext, executionId: string, project: (raw: Record<string, unknown>) => Decoded<T>, read?: ReadOptions): Promise<ThreadReadOutcome<T>> {
    return this.read("shell.get", { execution_id: executionId }, outcomeDecoder(raw => {
      if (!isObject(raw) || raw.execution_id !== executionId || raw.thread_id !== context.threadId)
        return { ok: false, reason: "shell.get did not return this Thread and execution" };
      return project(raw);
    }), read, context);
  }
  shellPlacement(context: ThreadContext, executionId: string, read?: ReadOptions): Promise<ThreadReadOutcome<Pick<ShellEntry, "execution_id" | "thread_id" | "state" | "exit_code" | "foreground">>> {
    return this.shellGet(context, executionId, raw => {
      if (typeof raw.state !== "string" || (raw.foreground != null && typeof raw.foreground !== "boolean")
        || (raw.exit_code != null && (typeof raw.exit_code !== "number" || !Number.isSafeInteger(raw.exit_code))))
        return { ok: false, reason: "shell.get did not return placement for this Thread and execution" };
      return { ok: true, value: { execution_id: executionId, thread_id: context.threadId, state: raw.state, foreground: raw.foreground, exit_code: raw.exit_code } };
    }, read);
  }
  shellCommand(context: ThreadContext, executionId: string, read?: ReadOptions): Promise<ThreadReadOutcome<string>> {
    return this.shellGet(context, executionId, raw =>
      typeof raw.command === "string" && raw.command.length > 0
        ? { ok: true, value: raw.command }
        : { ok: false, reason: "shell.get did not return the command for this execution" }, read);
  }
  /** A delegated call's full command from Core's display outline of its saved call node (Studio #571).
   * Fails unless the outline names this call once with a command Core did not cut. */
  savedCallCommand(context: ThreadContext, nodeId: string, callId: string, read?: ReadOptions): Promise<ThreadReadOutcome<string>> {
    return this.read("history.read", { node_id: nodeId, limit_bytes: 1_024, display: { position: { kind: "tail" } } } satisfies HistoryReadArgs, outcomeDecoder(raw => {
      const body = decodeBody(raw);
      if (!body.ok) return body;
      if (body.value.node_id !== nodeId) return { ok: false, reason: "history.read returned another node" };
      const blocks = (body.value.display as { outline?: { blocks?: unknown } } | undefined)?.outline?.blocks;
      if (!Array.isArray(blocks)) return { ok: false, reason: "history.read returned no display outline for the call" };
      const calls = blocks.filter(block => isObject(block) && block.role === "tool_call" && isObject(block.tool) && block.tool.call_id === callId);
      const command = calls.length === 1 ? (calls[0] as { tool: { command?: unknown } }).tool.command : undefined;
      return isObject(command) && typeof command.text === "string" && command.text.length > 0 && command.truncated === false
        ? { ok: true, value: command.text }
        : { ok: false, reason: "history.read did not return the full command for this call" };
    }), read, context);
  }
  shellRead(context: ThreadContext, args: ShellReadArgs, read?: ReadOptions): Promise<ThreadReadOutcome<ShellOutput>> {
    return this.read("shell.read", args, outcomeDecoder(decodeShellOutput), read, context);
  }
  shellBackground(executionId: string, operationId?: string): Promise<Outcome<Record<string, unknown>>> {
    return this.mutate("shell.background", { execution_id: executionId }, outcomeDecoder(decodeRecord), { operationId });
  }
  shellStop(executionId: string, operationId?: string): Promise<Outcome<Record<string, unknown>>> {
    return this.mutate("shell.stop", { execution_id: executionId }, outcomeDecoder(decodeRecord), { operationId });
  }

  /** Saved usage totals, or one page of a grouped scan when `group_by` is set. No provider call. */
  usageGet(context: ThreadContext, input: Omit<UsageGetArgs, "thread_id"> & { thread_id?: never }, read?: ReadOptions): Promise<ThreadReadOutcome<Record<string, unknown>>>;
  usageGet(context: undefined, input: Omit<UsageGetArgs, "thread_id"> & { thread_id?: never }, read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>>;
  usageGet(context: ThreadContext | undefined, input: Omit<UsageGetArgs, "thread_id"> & { thread_id?: never }, read?: ReadOptions): Promise<ReadOutcome<Record<string, unknown>>>;
  usageGet(context: ThreadContext | undefined, input: Omit<UsageGetArgs, "thread_id"> & { thread_id?: never }, read?: ReadOptions): Promise<ReadOutcome<Record<string, unknown>>> {
    const args = { ...input, ...(context && { thread_id: context.threadId }) };
    return this.read("usage.get", args, outcomeDecoder(context ? forThread(context.threadId, decodeRecord) : decodeRecord), read, context);
  }
  /** Compaction observations of one Thread, newest first. */
  compactList(context: ThreadContext, input: Omit<CompactListArgs, "thread_id">, read?: ReadOptions): Promise<ThreadReadOutcome<CompactListResult>> {
    const args = { ...input, thread_id: context.threadId };
    return this.read("compact.list", args, outcomeDecoder(raw => {
      if (!isObject(raw) || !Array.isArray(raw.items) || raw.items.some(row => !isObject(row) || row.thread_id !== context.threadId) || typeof raw.more !== "boolean" || Object.hasOwn(raw, "next_cursor")
        || !isObject(raw.period) || !isObject(raw.coverage) || !validPageFacts(raw, recordFilters.compactions(args.thread_id)))
        return { ok: false, reason: "invalid compaction report" };
      return { ok: true, value: raw as CompactListResult };
    }), read, context);
  }
  storageStatus(read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("storage.status", {}, outcomeDecoder(decodeRecord), read, undefined);
  }
  indexStatus(read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("index.status", {}, outcomeDecoder(decodeRecord), read, undefined);
  }
  /** `status --memory`: request-scoped cache/process facts; no separate capability is advertised. */
  memoryStatus(read?: ReadOptions): Promise<AdmittedRead<MemoryFacts, OwnerReadProvenance>> {
    return this.read("status", { memory: true }, outcomeDecoder(decodeMemoryStatus), read, undefined);
  }
  threadWork(context: ThreadContext, read?: ReadOptions): Promise<ThreadReadOutcome<Page<WorkItem, StatusFilters>>> {
    const threadId = context.threadId;
    const decode=decodeThreadWorkPage(threadId);
    const owned=(raw:unknown)=>captureDecode(raw,(value)=>{const out=decode(value);if(!out.ok)throw new InputCaptureError('invalid-input');
      Object.freeze(out.value.items); for(const item of out.value.items){if(item.response_nodes)Object.freeze(item.response_nodes);Object.freeze(item);} Object.freeze(out.value); return out.value;});
    return this.read("status", { thread_id: threadId, state: ["starting", "running", "stopping", "accepted", "held"], limit: 200 }, owned, read, context);
  }
  coreStatus(instance: string, cursor?: string, read?: ReadOptions): Promise<AdmittedRead<Page<WorkItem, StatusFilters>, OwnerReadProvenance>> {
    return this.read("status", { limit: ACTIVE_STATUS_PAGE_LIMIT, ...(cursor ? { cursor } : {}) }, outcomeDecoder(raw => {
      const page = workPage(raw);
      return isObject(raw) && raw.instance_id === instance && page.ok && page.value.items.length <= ACTIVE_STATUS_PAGE_LIMIT
        ? page : { ok: false, reason: "invalid work status for this Core instance" };
    }), read, undefined);
  }
  ownerShutdown(instance: string, operationId?: string): Promise<Outcome<true>> {
    return this.mutate("owner.shutdown", { instance_id: instance }, outcomeDecoder(raw =>
      isObject(raw) && raw.instance_id === instance && raw.state === "accepted" && raw.shutdown_complete === false
        ? { ok: true, value: true as const } : { ok: false, reason: "Invalid shutdown receipt from Core" }), { operationId });
  }
  statusSummary(read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("status", { limit: 1 }, outcomeDecoder(decodeRecord), read, undefined);
  }
  threadActive(instance: string, read?: ReadOptions): Promise<AdmittedRead<ActiveBaseline, OwnerReadProvenance>> {
    return this.read("thread.active", {}, outcomeDecoder<ActiveBaseline>(raw => {
      if (isObject(raw) && raw.coverage === "incomplete" && raw.items === undefined && raw.change_cursor === undefined) {
        return { ok: true, value: { coverage: "incomplete" } };
      }
      if (isObject(raw) && raw.coverage === "complete" && typeof raw.change_cursor === "string"
        && Array.isArray(raw.items) && raw.items.length <= ACTIVE_LIMIT) {
        const at = activePosition(raw.change_cursor, instance);
        if (at !== undefined) {
          const rows: ProvedActiveRow[] = [];
          const ids = new Set<string>();
          for (const item of raw.items as unknown[]) {
            if (!isObject(item) || item.active !== true) break;
            const decoded = decodeSummaryImage(item);
            if (!decoded || ids.has(decoded.thread_id)) break;
            const { active: _active, ...row } = decoded as ThreadSummary & { active: true };
            ids.add(row.thread_id);
            rows.push({ row, seq: at });
          }
          if (rows.length === raw.items.length) return { ok: true, value: { coverage: "complete", at, rows } };
        }
      }
      return { ok: false, reason: "Invalid Active baseline from Core" };
    }), { ...read, selectedInstance: instance }, undefined);
  }
  /** Asks the connection's endpoint for its model list (one GET). No conversation request. */
  modelList(args: ModelListArgs = {}, read?: ReadOptions): Promise<AdmittedRead<ModelListResult, OwnerReadProvenance>> {
    return this.read("model.list", args, outcomeDecoder(decodeModelList), read, undefined);
  }
  /** One field at a time. In particular, cwd and title must be standalone owner calls. */
  setThreadSetting(threadId: string, field: "cwd" | "agents" | "connection" | "model" | "effort" | "max_tokens" | "auto_compact_at" | "auto_compact_target_percent" | "summary_max_chars" | "spill", value: string, dispatch?: DispatchHooks): Promise<Outcome<ThreadDetails>> {
    return this.mutate("thread.set", { thread_id: threadId, [field]: value }, outcomeDecoder(decodeDetails), { dispatch });
  }
  /** Update only model settings for this Thread; owner validates values. */
  setThreadModel(threadId: string, changes: { model?: string; connection?: string; effort?: string; agents?: string; auto_compact_at?: string; max_tokens?: string }, dispatch?: DispatchHooks): Promise<Outcome<ThreadDetails>> {
    return this.mutate("thread.set", { thread_id: threadId, ...changes }, outcomeDecoder(decodeDetails), { dispatch });
  }
  /** One page of a Thread's family: ancestors, then breadth first. */
  threadBranches(context: ThreadContext, input: Omit<ThreadBranchesArgs, "thread_id">, read?: ReadOptions): Promise<ThreadReadOutcome<Record<string, unknown>>> {
    const args = { ...input, thread_id: context.threadId };
    return this.read("thread.branches", args, outcomeDecoder(raw => {
      const decoded = decodeRecord(raw);
      if (!decoded.ok) return decoded;
      const page = decoded.value;
      const validRevision = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
      if (page.thread_id !== context.threadId || !validPageFacts(page, recordFilters.thread(args.thread_id)) || !Array.isArray(page.items)
        || page.items.some(row => !isObject(row) || !validRevision(row.selection_revision)
          || (row.divergence != null && (!isObject(row.divergence) || !validRevision(row.divergence.parent_selection_revision))))
      ) return { ok: false, reason: "invalid branch page metadata or selection revision" };
      return decoded;
    }), read, context);
  }
  /** Read exact path marks for one revision-qualified viewport range. */
  historyRangeMarks(context: ThreadContext, revision: number, first: number, last: number, read?: ReadOptions): Promise<ThreadReadOutcome<readonly { ordinal: number; nodeId: string; branches: number }[] | null>> {
    return this.read("thread.branches", { thread_id: context.threadId, revision, range: { first_ordinal: first, last_ordinal: last } }, outcomeDecoder(raw => {
      const invalid = { ok: false as const, reason: "invalid viewport branch mark reply" };
      if (!isObject(raw) || raw.thread_id !== context.threadId || !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0) return invalid;
      if (raw.status === "stale") return raw.revision !== revision && !Object.hasOwn(raw, "marks") ? { ok: true, value: null } : invalid;
      if (raw.status !== "current" || raw.revision !== revision || !Array.isArray(raw.marks)) return invalid;
      const marks: { ordinal: number; nodeId: string; branches: number }[] = [];
      const seen = new Set<string>();
      let previous = first - 1;
      for (const mark of raw.marks) {
        if (!isObject(mark) || typeof mark.ordinal !== "number" || !Number.isSafeInteger(mark.ordinal) || mark.ordinal <= previous || mark.ordinal > last
          || typeof mark.node_id !== "string" || !mark.node_id || seen.has(mark.node_id) || (mark.role !== "fork" && mark.role !== "child")
          || typeof mark.alternatives_count !== "number" || !Number.isSafeInteger(mark.alternatives_count)
          || mark.alternatives_count < 1 || mark.alternatives_count > 0xffff_ffff) return invalid;
        previous = mark.ordinal;
        seen.add(mark.node_id);
        marks.push({ ordinal: mark.ordinal, nodeId: mark.node_id, branches: mark.alternatives_count });
      }
      return { ok: true, value: marks };
    }), read, context);
  }
  /** `dry_run`: runs in a rolled-back savepoint and writes nothing, so it carries no operation id. */
  threadRewindPreview(context: ThreadContext, input: Omit<ThreadRewindArgs, "thread_id">, read?: ReadOptions): Promise<ThreadReadOutcome<Record<string, unknown>>> {
    const args = { ...input, thread_id: context.threadId };
    return this.read("thread.rewind", { ...args, dry_run: true }, outcomeDecoder(forThread(context.threadId, decodeRecord)), read, context);
  }
  /** The bridge's own process memory, as the OS reports it. */
  bridgeMemory(read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("bridge.memory", {}, outcomeDecoder(decodeRecord), read, undefined);
  }
  /** The bridge's own: one Core page of a Thread's `shellboy-app:` artifacts, read through the owner. */
  appsList(context: ThreadContext, cursor?: string, read?: ReadOptions): Promise<ThreadReadOutcome<AppPage>>;
  appsList(context: undefined, cursor?: string, read?: ReadOptions): Promise<AdmittedRead<AppPage, OwnerReadProvenance>>;
  appsList(context: ThreadContext | undefined, cursor?: string, read?: ReadOptions): Promise<ReadOutcome<AppPage>>;
  appsList(context: ThreadContext | undefined, cursor?: string, read?: ReadOptions): Promise<ReadOutcome<AppPage>> {
    const thread = context?.threadId;
    return this.read("apps.list", { ...(thread === undefined ? {} : { thread }), ...(cursor === undefined ? {} : { cursor }) }, outcomeDecoder(raw => decodeAppPage(raw, thread)), read, context);
  }
  appsAvailability(context: ThreadContext, name: string, read?: ReadOptions) {
    return this.read("apps.availability", { name, thread: context.threadId }, outcomeDecoder(raw => {
      const decoded = decodeRecord(raw);
      const installed = decoded.ok ? decoded.value.installed : undefined;
      return typeof installed === "boolean" ? { ok: true as const, value: { installed } } : { ok: false as const, reason: "Invalid App availability" };
    }), read, context);
  }
  appsLaunchSpec(name: string, read?: ReadOptions): Promise<AdmittedRead<AppLaunchSpec, OwnerReadProvenance>> {
    return this.read("apps.launch.spec", { name }, outcomeDecoder(decodeAppLaunchSpec), read, undefined);
  }
  appsResolveLink(folder: string, read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("apps.link.resolve", { folder }, outcomeDecoder(decodeRecord), read, undefined);
  }
  /** A one-time URL that opens an app on its own origin. */
  appsOpen(name: string, params?: Readonly<Record<string, string>>, read?: ReadOptions, portable?: { folderKey: string; focusOnly?: boolean }): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("apps.open", { name, ...(params === undefined ? {} : { params }), ...(portable ? { folder_key: portable.folderKey, ...(portable.focusOnly ? { focus_only: true } : {}) } : {}) }, outcomeDecoder(decodeRecord), read, undefined);
  }
  /** Of these launches, the ones Studio still serves: only it knows (Studio issue 740). */
  appsLaunches(sessions: readonly string[], read?: ReadOptions) {
    return this.read("apps.launches", { sessions }, outcomeDecoder(raw => {
      const decoded = decodeRecord(raw);
      const standing = decoded.ok ? decoded.value.standing : undefined;
      return Array.isArray(standing) ? { ok: true as const, value: standing as readonly unknown[] } : { ok: false as const, reason: "Invalid App launches" };
    }), read, undefined);
  }
  /** One API call from the page of one launch. */
  appsCall(name: string, session: string, op: string, args: unknown, read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("apps.call", { name, op, args, session }, outcomeDecoder(decodeRecord), read, undefined);
  }
  /** `folderKey`: the folder a question's link resolved to, checked by the bridge's admission (Studio issue 743). */
  openLayoutApp(context: ThreadContext, name: string, params: Readonly<Record<string, string>>, read: ReadOptions, folderKey?: string): Promise<ThreadReadOutcome<Record<string, unknown>>> {
    return this.read("apps.open", { name, params, embedded_thread: context.threadId, folder_key: folderKey }, outcomeDecoder(decodeRecord), read, context);
  }
  retireLayoutApp(context: ThreadContext, name: string, session: string, instance: string): Promise<ThreadReadOutcome<Record<string, unknown>>> {
    return this.read("apps.embedded.retire", { name, session, thread: context.threadId }, outcomeDecoder(decodeRecord), { selectedInstance: instance }, context);
  }
  callLayoutApp(context: ThreadContext, name: string, session: string, op: string, args: unknown, read: ReadOptions): Promise<ThreadReadOutcome<Record<string, unknown>>> {
    return this.read("apps.call", { name, op, args, embedded_session: session }, outcomeDecoder(decodeRecord), read, context);
  }
  async mutationReceipt<T>(operationId: string, decode: Decoder<T>): Promise<Outcome<T>> {
    const found = await this.operationGet(operationId);
    if (!found.ok) return { ...found, operationId };
    return receiptOutcome(found.value, operationId, decode);
  }
  forkReceipt(id: string) { return this.mutationReceipt(id, decodeDetails); }
  rewindReceipt(id: string, args: ThreadRewindArgs) { return this.mutationReceipt(id, decodeRewind(args)); }
  /**
   * A send's receipt (Studio #618). Its saved result may have expired; the receipt still says whether it completed
   * (accepted, without its message ID) or failed (refused).
   */
  async sendReceipt(id: string, threadId: string): Promise<Outcome<MessageAccepted | "completed">> {
    const found = await this.operationGet(id);
    if (!found.ok) return { ...found, operationId: id };
    const receipt = found.value;
    if (receipt.result_expired && !receipt.result_uncertain) {
      if (receipt.state === "completed") return { ok: true, value: "completed", operationId: id };
      if (receipt.state === "failed") return { ok: false, error: { kind: "not_applied", diagnosticText: savedErrorMessage(receipt.outcome) ?? "Core refused this message" }, operationId: id };
    }
    return receiptOutcome(receipt, id, decodeSendFor(threadId));
  }
  operationGet(operationId: string): Promise<AdmittedRead<OperationReceiptDetails, OwnerReadProvenance>> {
    return this.read("operation.get", { operation_id: operationId }, outcomeDecoder(decodeOperationReceipt(operationId)), undefined, undefined);
  }

  // ---- mutations: pass `operationId` to retry the same logical mutation idempotently ----
  threadCreate(args: ThreadCreateArgs = {}, operationId?: string, dispatch?: DispatchHooks): Promise<Outcome<ThreadDetails>> {
    return this.mutate("thread.create", args, outcomeDecoder(decodeDetails), { operationId, dispatch });
  }
  /** Sender identity (`human`, `sender_label: "web"`) is set by the bridge, not here. */
  messageReceipt(context: ThreadContext, messageId: string, read?: ReadOptions): Promise<ThreadReadOutcome<MessageDetails>> {
    return this.read("message.get", { message_id: messageId }, outcomeDecoder(forThread(context.threadId, decodeMessageDetailsFor(messageId))), read, context);
  }
  messageGet(messageId: string, context: ThreadContext, read?: ReadOptions): Promise<ThreadReadOutcome<MessageDetails>> {
    const sourceThreadId = context.threadId;
    return this.read("message.get", { message_id: messageId, source_thread_id: sourceThreadId }, outcomeDecoder(forThread(context.threadId, decodeMessageDetailsFor(messageId))), read, context);
  }
  addPathAttachment(thread_id: string, path: string, kind: "image" | "file", dispatch: DispatchHooks, operationId?: string): Promise<Outcome<boolean>> {
    return this.mutate("attachment.add", { thread_id, paths: [path], kind }, outcomeDecoder(raw =>
      Array.isArray(raw) && raw.length === 1 && isObject(raw[0]) && typeof raw[0].attachment_id === "string"
        ? { ok: true, value: true } : { ok: false, reason: "Core did not confirm the attachment" }), { dispatch, operationId });
  }
  browsePath(instance_id: string, path: string | undefined, hidden: boolean): Promise<Outcome<PathListing>> {
    return this.mutate("bridge.path_browse", { instance_id, path, hidden }, outcomeDecoder(raw => {
      const entry = (value: unknown): value is PathEntry => isObject(value)
        && typeof value.name === "string" && typeof value.path === "string" && typeof value.folder === "boolean"
        && (value.folder ? value.kind === null : value.kind === "image" || value.kind === "file")
        && (value.bytes === null || typeof value.bytes === "number") && (value.modified === null || typeof value.modified === "number");
      if (!isObject(raw) || typeof raw.directory !== "string" || (raw.home !== null && typeof raw.home !== "string") || (raw.listing_status !== "complete" && raw.listing_status !== "truncated" && raw.listing_status !== "unavailable")
        || !Array.isArray(raw.ancestors) || !raw.ancestors.every(item => isObject(item) && typeof item.name === "string" && typeof item.path === "string")
        || (raw.file !== null && (!entry(raw.file) || raw.file.folder)) || !Array.isArray(raw.entries) || !raw.entries.every(entry)) {
        return { ok: false, reason: "Invalid path listing" };
      }
      return { ok: true, value: raw as unknown as PathListing };
    }), {});
  }
  draftImage(instance_id: string, draft_id: string, action: Record<string, unknown>): Promise<Outcome<Record<string, unknown>>> {
    return this.mutate("draft.image", { instance_id, draft_id, action }, outcomeDecoder(raw => isObject(raw) ? { ok: true, value: raw } : { ok: false, reason: "Invalid draft image result" }), {});
  }
  submitAttachmentDraft(thread_id: string, instance: string, draft: Record<string, unknown>, current: () => boolean, operationId: string): Promise<Outcome<MessageAccepted>> {
    return this.mutate("draft.submit", { thread_id, create: {}, deliver: "next", draft }, outcomeDecoder(decodeSendFor(thread_id)), { operationId, dispatch: { selectedInstance: instance, canSend: current, onSent() {} } });
  }
  askThread(thread_id: string, text: string, dispatch: DispatchHooks): Promise<Outcome<MessageAccepted>> {
    return this.mutate("message.ask", { thread_id, text }, outcomeDecoder(decodeSendFor(thread_id)), { dispatch });
  }
  askReplyBody(context: ThreadContext, nodeId: string, selectedInstance: string, cancel: Cancel): Promise<ThreadReadOutcome<HistoryBody>> {
    return this.read("history.read", { node_id: nodeId, limit_bytes: 16_384 }, outcomeDecoder(raw => {
      const body = decodeBody(raw);
      return !body.ok || (body.value.node_id === nodeId && body.value.kind === "assistant_response")
        ? body : { ok: false, reason: "Unexpected Ask reply node" };
    }), { selectedInstance, cancel }, context);
  }
  messageSend(args: MessageSendArgs, operationId?: string, dispatch?: DispatchHooks): Promise<Outcome<MessageAccepted>> {
    return this.mutate("message.send", args, outcomeDecoder(decodeSendFor(args.thread_id)), { operationId, dispatch });
  }
  messageRecipients(cursor?: string, read?: ReadOptions): Promise<AdmittedRead<Page<NamedRecipient, NameListFilters>, OwnerReadProvenance>> {
    return this.read("message.recipients", { limit: REPLY_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }, outcomeDecoder(raw => {
      const page = recipientPage(raw);
      if (page.ok && (page.value.items.length > REPLY_PAGE_SIZE || new Set(page.value.items.map(row => row.name)).size !== page.value.items.length))
        return { ok: false, reason: "invalid named recipient page" };
      return page;
    }), read, undefined);
  }
  namedReplyList(name: string, cursor?: string, read?: ReadOptions): Promise<AdmittedRead<Page<PendingReply, MessageListFilters>, OwnerReadProvenance>> {
    return this.read("message.list", this.replyListArgs({ to: name }, cursor), outcomeDecoder(replyPage({ to: name })), read, undefined);
  }
  namedHumanPage(cursor?: string, read?: ReadOptions): Promise<AdmittedRead<Page<PendingReply & NamedRow, MessageListFilters> & { changeCursor?: string }, OwnerReadProvenance>> {
    const direction = { to: "human" };
    const first = cursor === undefined;
    const decode = replyPage(direction);
    return this.read("message.list", { ...this.replyListArgs(direction, cursor), reply_state: "awaiting", ...(first && { include_change_cursor: true }) }, outcomeDecoder(raw => {
      const page = decode(raw);
      if (!page.ok) return page;
      if (!isObject(raw) || (first ? !isNamedCursor(raw.change_cursor) : raw.change_cursor !== undefined)
        || !page.value.items.every((row): row is PendingReply & NamedRow => "order_key" in row && isNamedOrder(row.order_key)))
        return { ok: false, reason: "invalid fenced human request page" };
      return { ok: true, value: { ...page.value, items: page.value.items, ...(first && { changeCursor: raw.change_cursor as string }) } };
    }), read, undefined);
  }
  messageList(scope: { thread: ThreadContext; side: "owed_by" | "asked_by" }, cursor?: string, read?: ReadOptions): Promise<ThreadReadOutcome<Page<PendingReply, MessageListFilters>>> {
    const direction: ReplyDirection = scope.side === "owed_by"
      ? { owed_by: scope.thread.threadId } : { asked_by: scope.thread.threadId };
    return this.read("message.list", this.replyListArgs(direction, cursor), outcomeDecoder(replyPage(direction)), read, scope.thread);
  }
  private replyListArgs(direction: ReplyDirection, cursor: string | undefined) {
    const selector = "owed_by" in direction ? { owed_by_thread_id: direction.owed_by }
      : "asked_by" in direction ? { asked_by_thread_id: direction.asked_by } : { to: direction.to };
    return { ...selector, limit: REPLY_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) };
  }
  messageReply(messageId: string, input: ReplyInput, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate("message.reply", { message_id: messageId, ...(typeof input === "string" ? { text: input } : input) }, outcomeDecoder(decodeReplyFor(messageId)), { operationId });
  }
  messageCancel(messageId: string, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate("message.cancel", { message_ids: [messageId] }, outcomeDecoder(decodeCancelFor(messageId)), { operationId });
  }
  runStop(runId: string, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate("run.stop", { run_id: runId }, outcomeDecoder(decodeRecord), { operationId });
  }
  turnInterrupt(turnId: string, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate("turn.interrupt", { turn_id: turnId }, outcomeDecoder(decodeRecord), { operationId });
  }
  runRetry(runId: string, operationId?: string): Promise<Outcome<MutationResult>> {
    return this.mutate("run.retry", { run_id: runId }, outcomeDecoder(decodeRecord), { operationId });
  }
  threadFork(args: ThreadForkArgs, operationId?: string, dispatch?: DispatchHooks): Promise<Outcome<ThreadDetails>> {
    return this.mutate("thread.fork", args, outcomeDecoder(decodeDetails), { operationId, dispatch });
  }
  guideSources(read: ReadOptions): Promise<AdmittedRead<readonly GuideSource[], OwnerReadProvenance>> {
    return this.read("docs.source.list", {}, outcomeDecoder(raw => {
      const record = decodeRecord(raw);
      const items = record.ok ? record.value.items : undefined;
      if (!Array.isArray(items)) return { ok: false, reason: "invalid source list" };
      const value: GuideSource[] = [];
      for (const row of items) {
        if (!row || typeof row.name !== "string" || typeof row.path !== "string" || !row.name || !row.path
          || (row.read_only !== undefined && typeof row.read_only !== "boolean")
          || (row.launch_provided !== undefined && typeof row.launch_provided !== "boolean")) return { ok: false, reason: "invalid source row" };
        value.push({ name: row.name, path: row.path, readOnly: row.read_only === true || row.launch_provided === true });
      }
      return { ok: true, value };
    }), read, undefined);
  }
  addGuideSource(name: string, path: string, dispatch: DispatchHooks): Promise<Outcome<{ kind: "accepted" }>> {
    return this.mutate("docs.source.add", { name, path }, outcomeDecoder<{ kind: "accepted" }>(raw => {
      if (!isObject(raw) || typeof raw.written !== "boolean" || !guideReceiptSource(raw.source, name))
        return { ok: false, reason: "invalid guide source add receipt" };
      return { ok: true, value: { kind: "accepted" } };
    }), { dispatch });
  }
  removeGuideSource(source: GuideSource, dispatch: DispatchHooks): Promise<Outcome<{ kind: "removed" | "changed" }>> {
    return this.mutate("docs.source.remove", { name: source.name, expected_path: source.path }, outcomeDecoder<{ kind: "removed" | "changed" }>(raw => {
      const identity = isObject(raw) && guideReceiptSource(raw.source, source.name);
      if (!identity || !isObject(raw) || typeof raw.removed !== "boolean" || raw.written !== raw.removed
        || (raw.removed && identity.path !== source.path)) return { ok: false, reason: "invalid guide source remove receipt" };
      return { ok: true, value: { kind: raw.removed ? "removed" : "changed" } };
    }), { dispatch });
  }
  /** `parent: ""` detaches. Needs an owner and bridge with the `thread.reparent` capability. */
  /** Needs an owner newer than v0.10.0; see `CAPABILITY_CONFIG`. */
  configGet(read?: ReadOptions): Promise<AdmittedRead<Record<string, unknown>, OwnerReadProvenance>> {
    return this.read("config.get", {}, outcomeDecoder(decodeRecord), read, undefined);
  }
  onConfigWrite?: (fields: readonly string[]) => ((result: Record<string, unknown>) => void) | undefined;
  /** Not cancellable: a started write finishes and is reported. A missing `value` removes the key. */
  async configSet(expectedHash: string, changes: { field: string; value?: unknown }[], operationId?: string, dispatch?: DispatchHooks): Promise<Outcome<Record<string, unknown>>> {
    const settle = this.onConfigWrite?.(changes.map(change => change.field));
    const out = await this.mutate("config.set", { expected_hash: expectedHash, changes }, outcomeDecoder(decodeRecord), { operationId, dispatch });
    if (out.ok) settle?.(out.value);
    return out;
  }
  /** One model-list GET against a saved connection or a candidate. Needs the `connection.setup` capability. */
  connectionTest(target: TestTarget, read?: ReadOptions): Promise<AdmittedRead<TestFacts, OwnerReadProvenance>> {
    return this.read("connection.test", encodeTest(target), outcomeDecoder(decodeTest), read, undefined);
  }
  settingsConnectionTest(connection: string, dispatch: DispatchHooks, expectedHash?: string): Promise<Outcome<TestFacts>> {
    return this.mutate("connection.test", { connection, ...(expectedHash !== undefined && { expected_hash: expectedHash }) }, outcomeDecoder(decodeTest), { dispatch });
  }
  agentConnectionTest(connection: string, dispatch: DispatchHooks, expectedHash?: string): Promise<Outcome<AgentCheckFacts>> {
    return this.mutate("connection.test", { connection, ...(expectedHash !== undefined && { expected_hash: expectedHash }) }, outcomeDecoder(decodeAgentCheck), { dispatch });
  }
  agentTryReply(connection: string, dispatch: DispatchHooks, expectedHash?: string): Promise<Outcome<AgentReplyResult>> {
    return this.mutate("connection.test", { connection, try_reply: true, ...(expectedHash !== undefined && { expected_hash: expectedHash }) }, outcomeDecoder(decodeAgentReply), { dispatch });
  }
  /** Write-only. The value is sent once and never returned. */
  credentialsSet(connection: string, value: string, operationId?: string): Promise<Outcome<CredentialsSetResult>> {
    return this.mutate("credentials.set", encodeCredentialsSet(connection, value), outcomeDecoder(decodeCredentialsSet), { operationId });
  }
  credentialsClear(connection: string, operationId?: string, guard?: { dispatch: DispatchHooks; expectedHash?: string }): Promise<Outcome<CredentialsClearResult>> {
    return this.mutate("credentials.clear", { ...encodeCredentialsClear(connection), ...(guard?.expectedHash !== undefined && { expected_hash: guard.expectedHash }) }, outcomeDecoder(decodeCredentialsClear), { operationId, dispatch: guard?.dispatch });
  }
  threadSetTitle(threadId: string, title: string, operationId?: string, dispatch?: DispatchHooks): Promise<Outcome<ThreadDetails>> {
    return this.mutate("thread.set", { thread_id: threadId, title }, outcomeDecoder(decodeDetails), { operationId, dispatch });
  }
  threadSetParent(threadId: string, parent: string, operationId?: string): Promise<Outcome<ThreadDetails>> {
    return this.mutate("thread.set", { thread_id: threadId, parent_thread_id: parent }, outcomeDecoder(decodeDetails), { operationId });
  }
  /** Add and remove tags on several Threads at once. Needs `thread.tags`. */
  threadTag(args: ThreadTagArgs, operationId?: string): Promise<Outcome<TagResult>> {
    return this.mutate("thread.tag", args, outcomeDecoder(decodeTagResult), { operationId });
  }
  threadRewind(args: ThreadRewindArgs, operationId?: string, dispatch?: DispatchHooks): Promise<Outcome<MutationResult>> {
    return this.mutate("thread.rewind", args, outcomeDecoder(decodeRewind(args)), { operationId, dispatch });
  }
  threadUnarchive(
    threadIds: string[],
    options: { descendants?: boolean } = {},
    operationId?: string,
  ): Promise<Outcome<ArchiveResult>> {
    const args: Record<string, unknown> = { thread_ids: threadIds };
    if (options.descendants) args.descendants = true;
    return this.mutate("thread.unarchive", args, outcomeDecoder(decodeRecord), { operationId });
  }
  threadDeleteSetPreview(threadIds: readonly string[]): Promise<AdmittedRead<ThreadDeleteSetPreview, OwnerReadProvenance>> {
    return this.read("thread.delete_set_preview", { thread_ids: threadIds }, outcomeDecoder(decodeDeleteSetPreview(threadIds)), undefined, undefined);
  }
  threadDeleteSet(threadIds: readonly string[], marker: DeleteMarker, operationId?: string): Promise<Outcome<{ accepted: true }>> {
    return this.mutate("thread.delete_set", { thread_ids: threadIds, preview_marker: marker }, outcomeDecoder(raw =>
      isObject(raw) && raw.accepted === true ? { ok: true, value: { accepted: true as const } } : { ok: false, reason: "missing delete acceptance" }), { operationId });
  }
  threadDeletePreview(context: ThreadContext): Promise<ThreadReadOutcome<ThreadDeletePreview>> {
    const threadId = context.threadId;
    return this.read("thread.delete_preview", { thread_id: threadId, descendants: false }, outcomeDecoder(forThread(threadId, decodeThreadDeletePreview)), undefined, context);
  }
  threadDelete(threadId: string, previewMarker: { thread_count: number; ids_hash: string }, operationId?: string): Promise<Outcome<Record<string, unknown>>> {
    return this.mutate("thread.delete", { thread_id: threadId, descendants: false, preview_marker: previewMarker }, outcomeDecoder(decodeRecord), { operationId });
  }

  threadArchive(
    threadIds: string[],
    options: { descendants?: boolean } = {},
    operationId?: string,
    dispatch?: DispatchHooks,
  ): Promise<Outcome<ArchiveResult>> {
    const args: Record<string, unknown> = { thread_ids: threadIds };
    if (options.descendants) args.descendants = true;
    return this.mutate("thread.archive", args, outcomeDecoder(decodeRecord), { operationId, dispatch });
  }
}

export type PathEntry = { name: string; path: string; bytes: number | null; modified: number | null }
  & ({ folder: true; kind: null } | { folder: false; kind: "image" | "file" });
export type PathListing = { directory: string; home: string | null; ancestors: { name: string; path: string }[]; file: PathEntry | null; listing_status: "complete" | "truncated" | "unavailable"; entries: PathEntry[] };
