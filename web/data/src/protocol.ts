import type { NamedWatch } from "./named-request-cut";
import type { AnswerSchema, GivenAnswerFact, givenAnswerFact } from "./typed-answer";
import { startupProgress, type StartupProgressRecord } from "./startup-progress";
import { admitInputOperationId } from "./message-provenance";
import type { ArtifactScopeFilter, CompactListFilters } from "./record-pages";

// Wire types of the bridge's /ws envelope (src/envelope.rs) and the owner payloads the
// data layer reads. Hand-written until Shellboy publishes a JSON Schema (#244 D); every
// owner record keeps an index signature so fields added by the owner pass through.

export interface ApiError {
  code: string;
  message: string;
  hint?: string;
  details?: unknown;
}

export interface OwnerLocations { data_dir: string | null; config_path: string | null }

export interface OwnerInfo {
  owner_version?: string;
  protocol_version: number;
  instance_id: string | null;
  operation_epoch?: string | null;
  capabilities: string[];
  locations?: OwnerLocations;
}

export interface ProtocolRefusal {
  message: string;
  client_protocol_version: number;
  owner_protocol_version: number;
  owner_version: string | null;
  hint: string | null;
}

export type OwnerState = { state: "connected"; info: OwnerInfo } | { state: "unreachable" } | { state: "protocol_refused"; refusal: ProtocolRefusal };

export type OwnerEvent = "connected" | "unreachable" | "restarted";

export interface BridgeError {
  code: string;
  message: string;
  owner_error?: ApiError;
}

/** Owner `Response<Value>` passed through verbatim by the bridge. */
export interface OwnerResponse {
  protocol_version: number;
  operation_id: string;
  ok: boolean;
  result?: unknown;
  error?: ApiError;
}

export const STARTUP_STAGES = ["configuration", "owner_lock", "database", "database_pragmas", "database_migration", "database_validate", "database_foreign_keys", "database_quick_check", "interrupted_work", "control", "endpoint", "closing"] as const;
export type StartupStage = typeof STARTUP_STAGES[number];
const launcherPhases = ["starting", "running", "stopping", "stopped", "exited", "failed", "external"] as const;
const stopOutcomes = ["clean", "unconfirmed"] as const;
const launcherFailures = ["owner_failure", "protocol_mismatch", "exited_before_ready", "configuration"] as const;
export function decodeReleaseTag(value: unknown): string | undefined {
  return typeof value === "string" && /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value) ? value : undefined;
}

export interface ReleaseNoticeState { enabled: boolean; version: string | null }

export type MaintenanceAction = "clear_logs" | "vacuum";
const maintenancePhases = ["stopping", "running", "starting", "ready", "attached", "start_failed", "not_restarted", "exit_unconfirmed"] as const;
const noMaintenanceReport = ["not_run", "stop_unconfirmed", "spawn_failed", "unknown"] as const;
export type MaintenanceReport = { kind: "logs"; removed: string[]; failures: { path: string; reason: string }[] }
  | { kind: "vacuum"; bytes_freed: number; db_file_bytes_before: number; db_file_bytes_after: number; quick_check: string | null };
export type MaintenanceState = { attempt_id: string; action: MaintenanceAction; phase: typeof maintenancePhases[number]; outcome:
  null | { kind: typeof noMaintenanceReport[number] }
    | { kind: "exited"; success: boolean; status: string; report: MaintenanceReport | null; error: string | null; stderr: string; truncated: boolean } };

export function maintenanceActive(state: MaintenanceState | null | undefined): boolean {
  return state?.phase === "stopping" || state?.phase === "running" || state?.phase === "starting" || state?.phase === "exit_unconfirmed";
}

function validMaintenance(value: unknown): boolean {
  if (!isObject(value) || typeof value.attempt_id !== "string" || !value.attempt_id || (value.action !== "clear_logs" && value.action !== "vacuum")
    || !maintenancePhases.some(phase => phase === value.phase)) return false;
  const outcome = value.outcome;
  if (outcome === null) return value.phase === "stopping" || value.phase === "running";
  if (!isObject(outcome)) return false;
  if (noMaintenanceReport.some(kind => kind === outcome.kind)) return true;
  if (outcome.kind !== "exited" || typeof outcome.success !== "boolean" || typeof outcome.status !== "string" || typeof outcome.truncated !== "boolean"
    || typeof outcome.stderr !== "string" || !(outcome.error === null || typeof outcome.error === "string")) return false;
  const report = outcome.report;
  return report === null || (isObject(report) && (value.action === "clear_logs"
    ? report.kind === "logs" && Array.isArray(report.removed) && report.removed.every(path => typeof path === "string")
      && Array.isArray(report.failures) && report.failures.every(row => isObject(row) && typeof row.path === "string" && typeof row.reason === "string")
    : report.kind === "vacuum" && [report.bytes_freed, report.db_file_bytes_before, report.db_file_bytes_after].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0)
      && (report.quick_check === null || typeof report.quick_check === "string")));
}

export interface LauncherState {
  phase: typeof launcherPhases[number];
  instance_id: string | null;
  ready_at_ms: number | null;
  automatic_restart_available: boolean;
  restarted_after: string | null;
  maintenance?: MaintenanceState | null;
  stop_outcome?: typeof stopOutcomes[number] | null;
  startup_stage?: StartupStage | null;
  startup_diagnostic?: string | null;
  studio_log?: string | null;
  core_log?: string | null;
  setup_warning?: string | null;
  failure: { kind: Exclude<typeof launcherFailures[number], "protocol_mismatch">; message: string }
    | { kind: "protocol_mismatch"; message: ProtocolRefusal } | null;
}
export type LauncherAction = "start" | "stop" | "restart";

export const studioStorageGroups = ["reports", "rescue", "logs", "guides"] as const;
export type StudioStorageGroup = typeof studioStorageGroups[number];
export type StudioStorageTotal = { count: number; bytes: number; reason?: string };
export type StudioStorageTotals = Record<StudioStorageGroup, StudioStorageTotal | null>;
export type RescueRequest = { action: "open" } | { action: "close"; session: string };
export type RescueState = {
  starting: boolean; closing: boolean; session: string | null; thread: string | null;
  problem: string | null; seed_problem: { kind: "refused" | "unconfirmed"; reason: string } | null; totals: StudioStorageTotals | null;
};

export type ClientFrame =
  | { t: "call"; id: number; command: string; args?: unknown; operation_id?: string; selected_instance?: string }
  | { t: "watch"; thread_ids: string[]; list: boolean; named?: NamedWatch }
  | { t: "execution_select"; selection: number; thread_id: string | null }
  | { t: "cancel"; id: number }
  | { t: "launcher"; action: LauncherAction; instance_id?: string };

/** The OS file manager, as the bridge names it. */
export type RevealPlatform = "finder" | "explorer" | "folder";
export type PathBrowse = "available" | "remote_owner" | "rescue_session";

export type ThreadExecution = {
  thread_id: string;
  run_id: string | null;
  turn_id: string | null;
  recovering: boolean;
  recovery_reason?: string;
};

/** One call an external agent runs now; `id` only tells two calls apart, `received_at` is Core's clock. */
export type OpenCall = { id: string; name: string; display?: { description?: string; argument_excerpt?: string }; received_at: string };
/** One Thread's part of the latest list. `exact` is false when the list left a Thread out and does not name this one. */
export type ThreadOpenCalls = { readonly calls: readonly OpenCall[]; readonly omitted: number; readonly exact: boolean };
/** One Thread's open calls, oldest first; `omitted` more did not fit. */
export type OpenCalls = { thread_id: string; attempt_id: string; calls: OpenCall[]; omitted?: number };

/** `model_name` is the agent's own name for `model` when it reported; present only with `model`. */
export type ReportedSelection = { model?: string; model_name?: string; effort?: string };

export type ServerFrame =
  | { t: "named_requests"; offer: unknown }
  | { t: "hello"; bridge_version: string; listen?: string; data_dir?: string; owner_mark?: string; owner: OwnerState; desktop?: boolean; login_startup?: boolean; release_notice?: ReleaseNoticeState; bundled_services_version?: string; core_management?: boolean; path_browse?: PathBrowse; reveal_platform?: RevealPlatform | null; local_attachments?: boolean; enrolled_owner: string | null }
  | { t: "operation_id"; id: number; operation_id: string }
  | { t: "measurement_retired"; id: number }
  | { t: "result"; id: number; response?: OwnerResponse; error?: BridgeError }
  /** `history_unchanged`: keyed Threads whose change is the reservation commit that declared the reply, with the selected-path revision unmoved (#538). */
  | { t: "changed"; thread_ids: string[]; list: boolean; config_changed: boolean; index_changed?: boolean; retention_changed?: boolean; summaries?: unknown; history?: unknown; history_ends?: unknown; history_unchanged?: string[] }
  | { t: "pending_hold"; thread_id: string; update: unknown }
  | { t: "pending_hold_lost"; thread_ids: string[] }
  /** The calls external agents run now, as a whole (#765). `incomplete`: a Thread was left out, so one that is not in
   * `threads` may have calls. */
  | { t: "open_calls"; threads: OpenCalls[]; incomplete?: boolean }
  | { t: "execution_selection"; selection: number; owned: boolean }
  | { t: "execution"; selection: number; execution: ThreadExecution | null }
  | { t: "live"; thread_id: string; attempt_id: string; reply_id?: string; position?: ReplyPosition; position_superseded?: boolean; input_through_node_id?: string | null; input_operation_id?: string; gap: boolean; deltas: { offset: number; reasoning: boolean; text: string }[] }
  | { t: "shell_output"; thread_id: string; execution_id: string; seq: number; output_at: string }
  | { t: "shell_placement"; thread_id: string; execution_id: string; seq: number }
  | { t: "attempt_end"; thread_id: string; attempt_id: string; reply_id?: string; outcome: "adopted" | "not_adopted"; output_limit?: AttemptOutputLimit | null; seq: number }
  | { t: "live_end"; thread_id: string }
  | { t: "resync" }
  | { t: "owner_locations"; instance_id: string; operation_epoch: string; locations: OwnerLocations }
  | { t: "owner"; event: OwnerEvent; owner: OwnerState }
  | { t: "error"; error: BridgeError }
  | { t: "release_notice"; state: ReleaseNoticeState }
  | { t: "rescue_state"; state: RescueState }
  | { t: "launcher_state"; state: LauncherState }
  | { t: "startup_stage"; stage: StartupStage | null; progress?: StartupProgressRecord | null }
  | { t: "launcher_diagnostic"; message: string | null };

/** `call` names the client call a rejected result frame answers, so the caller still settles. */
export type ParsedFrame = { ok: true; frame: ServerFrame } | { ok: false; reason: string; code?: "frame_too_large"; call?: number };

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

const optionalString = (v: unknown) => v === undefined || typeof v === "string";
export const validReportedSelection = (v: unknown): v is ReportedSelection =>
  isObject(v) && optionalString(v.model) && optionalString(v.model_name) && optionalString(v.effort)
  && (v.model_name === undefined || v.model !== undefined);

const validOpenCall = (v: unknown): v is OpenCall => isObject(v) && typeof v.id === "string" && !!v.id && typeof v.name === "string"
  && typeof v.received_at === "string" && (v.display === undefined || (isObject(v.display)
    && optionalString(v.display.description) && optionalString(v.display.argument_excerpt)));
const validOpenCalls = (v: unknown): v is OpenCalls => isObject(v) && typeof v.thread_id === "string" && !!v.thread_id
  && typeof v.attempt_id === "string" && Array.isArray(v.calls) && v.calls.every(validOpenCall)
  && (v.omitted === undefined || (Number.isSafeInteger(v.omitted) && (v.omitted as number) >= 0));

function validProtocolRefusal(v: unknown): v is ProtocolRefusal {
  const version = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
  return isObject(v) && typeof v.message === "string"
    && version(v.client_protocol_version) && version(v.owner_protocol_version)
    && v.client_protocol_version !== v.owner_protocol_version
    && (v.owner_version === null || typeof v.owner_version === "string")
    && (v.hint === null || typeof v.hint === "string");
}

function validOwnerLocations(v: unknown): v is OwnerLocations {
  return isObject(v) && (v.data_dir === null || typeof v.data_dir === "string")
    && (v.config_path === null || typeof v.config_path === "string");
}

function validOwnerState(v: unknown): v is OwnerState {
  if (!isObject(v)) return false;
  if (v.state === "unreachable") return true;
  if (v.state === "protocol_refused") return validProtocolRefusal(v.refusal);
  return v.state === "connected" && isObject(v.info) && typeof v.info.protocol_version === "number"
    && (v.info.locations === undefined || validOwnerLocations(v.info.locations))
    && (v.info.owner_version === undefined || typeof v.info.owner_version === "string");
}

/** Strict enough to keep the state machine honest; unknown `t` is reported, not guessed. */
/** Client resource policy for ALL incoming frame kinds, not a Core method guarantee. */
export const MAX_SERVER_FRAME_BYTES = 8388660;
/** Fixed auxiliary memory; mirrors UTF8 replacement for isolated surrogates. */
export function exceedsServerFrameBytes(text: string): boolean {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit <= 0x7f) bytes++;
    else if (unit <= 0x7ff) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; }
    else bytes += 3;
    if (bytes > MAX_SERVER_FRAME_BYTES) return true;
  }
  return false;
}

function releaseNoticeState(v: unknown): ReleaseNoticeState | undefined {
  if (!isObject(v) || typeof v.enabled !== "boolean") return undefined;
  const version = v.version === null ? null : decodeReleaseTag(v.version);
  return version === undefined ? undefined : { enabled: v.enabled, version };
}

export function parseServerFrame(text: string): ParsedFrame {
  if (exceedsServerFrameBytes(text)) return { ok: false, reason: "frame too large", code: "frame_too_large" };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not JSON" };
  }
  if (!isObject(v) || typeof v.t !== "string") return { ok: false, reason: "missing t" };
  const bad = (why: string): ParsedFrame => ({ ok: false, reason: `${v.t} frame: ${why}` });
  switch (v.t) {
    case "hello":
      if (typeof v.bridge_version !== "string" || !validOwnerState(v.owner)
        || (v.owner_mark !== undefined && (typeof v.owner_mark !== "string" || !/^[0-9a-f]{64}$/.test(v.owner_mark) || typeof v.data_dir !== "string"))
        || (v.local_attachments !== undefined && typeof v.local_attachments !== "boolean")
        || (v.reveal_platform !== undefined && v.reveal_platform !== null && v.reveal_platform !== "finder" && v.reveal_platform !== "explorer" && v.reveal_platform !== "folder")
        || (v.login_startup !== undefined && typeof v.login_startup !== "boolean")
        || (v.enrolled_owner !== null && typeof v.enrolled_owner !== "string")
        || (v.path_browse !== undefined && v.path_browse !== "available" && v.path_browse !== "remote_owner" && v.path_browse !== "rescue_session")
        || (v.bundled_services_version !== undefined && typeof v.bundled_services_version !== "string")) return bad("bad fields");
      if (v.release_notice !== undefined) {
        const release = releaseNoticeState(v.release_notice);
        return release ? { ok: true, frame: { ...v, release_notice: release } as unknown as ServerFrame } : bad("bad fields");
      }
      return { ok: true, frame: v as unknown as ServerFrame };
    case "operation_id":
      if (typeof v.id !== "number" || typeof v.operation_id !== "string" || !v.operation_id) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "measurement_retired":
      if (!Number.isSafeInteger(v.id)) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "result":
      if (typeof v.id !== "number") return bad("bad fields");
      if (!isObject(v.response) && !isObject(v.error)) return { ...bad("bad fields"), ...(Number.isSafeInteger(v.id) && { call: v.id }) };
      return { ok: true, frame: v as unknown as ServerFrame };
    case "named_requests":
      if (!isObject(v.offer) || typeof v.offer.reset !== "boolean") return bad("bad named request offer");
      return { ok: true, frame: { t: "named_requests", offer: v.offer } };
    case "pending_hold":
      if (typeof v.thread_id !== "string" || !v.thread_id || !isObject(v.update)) return bad("bad fields");
      return { ok: true, frame: { t: "pending_hold", thread_id: v.thread_id, update: v.update } };
    case "pending_hold_lost":
      if (!isStrings(v.thread_ids)) return bad("bad fields");
      return { ok: true, frame: { t: "pending_hold_lost", thread_ids: v.thread_ids } };
    case "changed":
      if (!isStrings(v.thread_ids) || typeof v.list !== "boolean" || typeof v.config_changed !== "boolean"
        || (v.history_unchanged !== undefined && (!isStrings(v.history_unchanged)
          || !v.history_unchanged.every(id => (v.thread_ids as string[]).includes(id))))) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "open_calls":
      if (!Array.isArray(v.threads) || !v.threads.every(validOpenCalls)
        || (v.incomplete !== undefined && typeof v.incomplete !== "boolean")) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "execution_selection":
      if (!Number.isSafeInteger(v.selection) || typeof v.owned !== "boolean") return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "execution": {
      const e = v.execution;
      if (!Number.isSafeInteger(v.selection) || (e !== null && (!isObject(e)
        || typeof e.thread_id !== "string" || !e.thread_id || typeof e.recovering !== "boolean"
        || (e.run_id !== null && typeof e.run_id !== "string")
        || (e.turn_id !== null && typeof e.turn_id !== "string")
        || (e.recovery_reason !== undefined && typeof e.recovery_reason !== "string")))) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    }
    case "live":
      if (
        typeof v.thread_id !== "string" ||
        typeof v.attempt_id !== "string" ||
        (v.reply_id !== undefined && !admitInputOperationId(v.reply_id)) ||
        (v.position !== undefined && (v.reply_id === undefined || !isObject(v.position)
          || !Number.isSafeInteger(v.position.revision) || (v.position.revision as number) < 0
          || !Number.isSafeInteger(v.position.ordinal) || (v.position.ordinal as number) < 0)) ||
        (v.position_superseded !== undefined && (v.position_superseded !== true || v.reply_id === undefined || v.position !== undefined)) ||
        (v.input_operation_id !== undefined && !admitInputOperationId(v.input_operation_id)) ||
        (v.input_through_node_id != null && typeof v.input_through_node_id !== "string") ||
        typeof v.gap !== "boolean" ||
        !Array.isArray(v.deltas) ||
        !v.deltas.every(
          (d) => isObject(d) && Number.isSafeInteger(d.offset) && typeof d.reasoning === "boolean" && typeof d.text === "string",
        )
      )
        return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "shell_output":
      if (typeof v.output_at !== "string" || !v.output_at) return bad("bad fields");
      // Same owner-scoped identity as a placement event.
    case "shell_placement":
      if (typeof v.thread_id !== "string" || !v.thread_id || typeof v.execution_id !== "string" || !v.execution_id || !Number.isSafeInteger(v.seq)) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "attempt_end":
      if (typeof v.thread_id !== "string" || typeof v.attempt_id !== "string"
        || (v.reply_id !== undefined && !admitInputOperationId(v.reply_id))
        || (v.outcome !== "adopted" && v.outcome !== "not_adopted") || !Number.isSafeInteger(v.seq)
        || (v.output_limit !== undefined && v.output_limit !== null && !validAttemptOutputLimit(v.output_limit))) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "live_end":
      if (typeof v.thread_id !== "string") return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "resync":
      return { ok: true, frame: { t: "resync" } };
    case "release_notice": {
      const state = releaseNoticeState(v.state);
      return state ? { ok: true, frame: { t: "release_notice", state } } : bad("bad fields");
    }
    case "rescue_state": {
      const s = v.state;
      const total = (v: unknown) => isObject(v) && [v.count, v.bytes].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
        && (v.reason === undefined || typeof v.reason === "string");
      if (!isObject(s) || typeof s.starting !== "boolean" || typeof s.closing !== "boolean"
        || ![s.session, s.thread, s.problem].every(value => value === null || typeof value === "string")
        || !(s.seed_problem === null || (isObject(s.seed_problem) && (s.seed_problem.kind === "refused" || s.seed_problem.kind === "unconfirmed") && typeof s.seed_problem.reason === "string"))
        || !(s.totals === null || (isObject(s.totals) && studioStorageGroups.every(group => {
          const entry = (s.totals as Record<string, unknown>)[group];
          return entry === null || total(entry);
        })))) return bad("bad rescue state");
      return { ok: true, frame: v as unknown as ServerFrame };
    }
    case "launcher_state": {
      const state = v.state;
      if (!isObject(state) || !launcherPhases.some(phase => phase === state.phase)
        || ![state.instance_id, state.restarted_after].every(x => x === null || typeof x === "string")
        || !(state.ready_at_ms === null || Number.isSafeInteger(state.ready_at_ms))
        || !(state.failure === null || (isObject(state.failure)
          && launcherFailures.some(kind => isObject(state.failure) && kind === state.failure.kind)
          && (state.failure.kind === "protocol_mismatch" ? validProtocolRefusal(state.failure.message) : typeof state.failure.message === "string")))
        || ![state.startup_diagnostic, state.studio_log, state.core_log, state.setup_warning].every(x => x == null || typeof x === "string")
        || (state.maintenance != null && !validMaintenance(state.maintenance))
        || (state.stop_outcome != null && !stopOutcomes.some(outcome => outcome === state.stop_outcome))
        || (state.startup_stage != null && !STARTUP_STAGES.some(stage => stage === state.startup_stage))
        || typeof state.automatic_restart_available !== "boolean") return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    }
    case "startup_stage": {
      const stage = STARTUP_STAGES.find(stage => stage === v.stage) ?? null;
      return { ok: true, frame: { t: "startup_stage", stage, progress: startupProgress(v.progress) } };
    }
    case "launcher_diagnostic":
      if (v.message !== null && typeof v.message !== "string") return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "owner_locations":
      if (typeof v.instance_id !== "string" || !v.instance_id || typeof v.operation_epoch !== "string" || !v.operation_epoch
        || !validOwnerLocations(v.locations)) return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "owner":
      if (
        (v.event !== "connected" && v.event !== "unreachable" && v.event !== "restarted") ||
        !validOwnerState(v.owner)
      )
        return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    case "error":
      if (!isObject(v.error) || typeof v.error.code !== "string") return bad("bad fields");
      return { ok: true, frame: v as unknown as ServerFrame };
    default:
      return { ok: false, reason: `unknown frame ${String(v.t)}` };
  }
}

// ---- Owner records (protocol-5 candidate; release pin validation is separate) ----

export interface ContextCommand {
  name: string;
  command: string;
  timeout_ms: number;
}

export interface Page<T, Filters = unknown> {
  items: T[];
  next_cursor?: string;
  change_cursor?: string;
  limit?: number;
  filters?: Filters;
}

export interface CompactListResult extends Record<string, unknown> {
  items: unknown[];
  limit: number;
  filters: CompactListFilters;
  more: boolean;
  period: unknown;
  coverage: unknown;
}

/** Core #316 metadata. URIs are opaque here; this layer never opens them. */
export interface ArtifactVersionStamp {
  version: number;
  created_at: string;
}
export interface ArtifactVersion extends ArtifactVersionStamp {
  uri: string;
  title: string;
  mime: string | null;
}
interface ArtifactIdentity {
  artifact_id: string;
  thread_id: string;
  created_at: string;
  updated_at: string;
}
export interface ArtifactSummary extends ArtifactIdentity {
  latest: ArtifactVersion;
}
export interface ArtifactHistory extends ArtifactSummary {
  versions: Page<ArtifactVersionStamp, ArtifactScopeFilter>;
}
export interface ArtifactSelected extends ArtifactIdentity {
  version: ArtifactVersion;
}

/** Core #327, selected attachment metadata; this surface never reads file bytes. */
export interface AttachmentDetails {
  source_node_id: string;
  delivery_status: string;
  attachment_id: string;
  thread_id: string;
  path: string;
  kind: "file" | "image";
  selected: boolean;
  managed: boolean;
  unavailable_reason?: string;
}

export type ThreadTitleFallback = "not_sent" | "untitled" | "limited";

export interface ThreadSummary {
  title_fallback?: ThreadTitleFallback;
  /** Saved Thread-only settings revision; absent on older owners. */
  detail_revision?: number;
  thread_id: string;
  title: string;
  cwd: string;
  state: string;
  /** Owner activity phase word, e.g. idle, tools, retrying. Not recomputed here. */
  activity: string;
  updated_at: string;
  created_at?: string | null;
  excerpt: string;
  /** Whether this Thread has any direct children; Core #529. */
  has_children: boolean;
  parent_thread_id?: string;
  archived_at?: string;
  /** Sorted; absent when the Thread has none, and on an owner without tags. */
  tags?: string[];
  /** Latest completed answer node, from the existing list row. */
  last_end_message?: EndMessageMarker | null;
  latest_run_stop_reason?: string | null;
  awaiting_named_count?: number;
  /** False makes the reported count a lower bound. */
  awaiting_named_count_exact: boolean;
  awaiting_named_oldest_at?: string | null;
  awaiting_thread_count?: number;
  /** False means the total count was truncated to a lower bound. */
  awaiting_replies_count_exact: boolean;
  /** False means the Thread-directed count was truncated to a lower bound. */
  awaiting_thread_count_exact: boolean;
  /** False means the excerpt scan stopped before older selected history. */
  excerpt_complete?: boolean;
  [extra: string]: unknown;
}

export interface ReplyCount { count: number; exact: boolean }
export interface NamedRecipient { name: string; pending: ReplyCount }
export interface AwaitingOwnAsk { message_id: string; blocking_message_id: string }
export interface ReplySender {
  kind: "model" | "external_cli" | "human" | "unknown";
  thread_id?: string;
  label?: string;
}
export type ReplyDirection = { owed_by: string } | { asked_by: string } | { to: string };
export interface PendingReply {
  answer_schema?: AnswerSchema;
  message_id: string;
  created_at: string;
  asked_by: string | null;
  /** Saved-message Thread on named Inbox rows, independent of the sender. */
  thread_id?: string;
  sender: ReplySender;
  recipient: { kind: "name"; name: string } | { kind: "thread"; thread_id: string };
  excerpt: string;
}

/** A stop settlement failed and the Run is still `stopping`; cleared on successful settlement. */
export type RunStopSettlementFailure = "storage" | "invariant";

export interface EndMessageMarker { node_id: string | null; turn_id?: string }

export interface ThreadDetails {
  title_fallback?: ThreadTitleFallback;
  detail_revision?: number;
  summarizing?: boolean;
  last_end_message?: EndMessageMarker | null;
  max_tokens?: number | null;
  effective_max_tokens?: number;
  auto_compact_at?: number | null;
  effective_auto_compact_at?: number;
  auto_compact_target_percent?: number | null;
  effective_auto_compact_target_percent?: number;
  summary_max_chars?: number | null;
  effective_summary_max_chars?: number;
  /** On an agent connection, the agent's own context occupancy in tokens as reported at the end of its last Turn (Core #745). */
  agent_context?: { used: number; size: number };
  /** What the Thread's newest ended attempt reported; absent when it reported none (Core #763). */
  last_reported_selection?: ReportedSelection;
  spill?: boolean | null;
  effective_spill?: boolean;
  effort?: string;
  agents_path?: string;
  thread_id: string;
  title: string;
  cwd: string;
  connection: string;
  model: string;
  run_id?: string;
  turn_id?: string;
  parent_thread_id?: string;
  archived_at?: string;
  tags?: string[];
  shells_count: number;
  /** `awaiting_own_ask` (protocol 43) lists owed duties held open by this Thread's own ask; omitted when empty. */
  pending_replies?: { owed_by: ReplyCount; asked_by: ReplyCount; awaiting_own_ask?: AwaitingOwnAsk[] };
  [extra: string]: unknown;
}

/** One bounded status observation; it does not contain message text or shell commands. */
export interface ResponseNodeRef { ordinal: number; item_id?: string | null; kind: string; phase?: string | null; node_id: string }

export interface WorkItem {
  thread_title?: string;
  attempt_id?: string | null;
  turn_id?: string | null;
  response_nodes?: ResponseNodeRef[];
  response_nodes_truncated?: boolean;
  kind: string;
  id: string;
  state: string;
  thread_id: string;
  run_id?: string | null;
  execution_id?: string | null;
  /** Bounded owner-published labels on shell Work items. */
  description?: string;
  command_excerpt?: string;
  message_id?: string | null;
  started_at?: string | null;
  created_at?: string | null;
  /** Bounded history.read preview, absent when it could not be read. */
  excerpt?: string;
  /** Run items (protocol 44): the same saved fact run.get returns; Core includes it only while that Run is stopping. */
  stop_settlement_failure?: RunStopSettlementFailure | null;
}

/** A shell execution linked from a history node (`history.window`, observed at the pinned revision). */
export interface HistoryExecution {
  execution_id: string;
  command_excerpt?: string;
  command_truncated?: boolean;
  /** The model's one-line account of the call. Newer owners only. */
  description?: string;
  /** Saved native shell state: starting, running, stopping, exited, failed, stopped. */
  state?: string;
  call_state?: string;
  cwd?: string;
  [extra: string]: unknown;
}

/**
 * One selected-path history node. The owner does not type these fields yet (#244 follow-up), so they
 * are optional here and readers tolerate their absence; added fields pass through.
 */
/** Local rendering qualification; never serialized into an owner RPC. */
export interface AssistantPublication { state: "unknown" | "tool" | "message"; attemptId?: string; ordinal?: number; kind?: string; error?: boolean }
/** Core296 DTO source: 00328ddf660fdbeecaf383cf078107bd32983209; opt-in only. */
export type HistoryItemsUnavailableReason = 'source_budget' | 'response_budget' | 'legacy' | 'pruned' | 'opaque' | 'unsupported';
// Optional only for compatibility with installed owners preceding Core #298.
export type ToolFieldAvailability = 'available' | 'missing' | 'invalid' | 'field_budget' | 'not_applicable';
export interface ToolDescriptor {
  readonly call_id?: string;
  readonly call_id_state: ToolFieldAvailability;
  readonly name?: string;
  readonly name_state: ToolFieldAvailability;
}
export type ToolDetailAvailability = 'execution_linked' | 'unavailable';
/** Core #729: a delegated step's call carries its own description and main-argument excerpt (each at most 80 chars). */
export interface ToolCallDisplay { readonly description?: string; readonly argument_excerpt?: string }

export type HistorySavedItem =
  | { readonly kind: 'attachment'; readonly item_identity: string; readonly attachment_id: string }
  | { readonly kind: 'text'; readonly item_identity: string; readonly text: string; readonly text_complete: boolean }
  | { readonly kind: 'tool_call' | 'tool_result'; readonly item_identity: string; readonly execution_ids: readonly string[]; readonly descriptor?: ToolDescriptor; readonly detail_availability?: ToolDetailAvailability; readonly display?: ToolCallDisplay }
  | { readonly kind: 'reasoning_unavailable'; readonly item_identity: string }
  | { readonly kind: 'unavailable'; readonly item_identity: string; readonly reason: HistoryItemsUnavailableReason };
/** Existing Core942 public spill-local identities; no tool payload/detail fields. */
export interface SpillToolSource {
  readonly call_id: string;
  readonly execution_id?: string | null;
  readonly original_node_id?: string | null;
}
export interface SpillToolSources {
  readonly status: string;
  readonly items: readonly SpillToolSource[];
  readonly truncated: boolean;
}
/** Public Core302 structure only; never inferred from notification body text. */
export type NotificationDescriptor =
  | { kind: 'turn_started'; input_operation_id?: string }
  | { kind: 'recovery_resumed' }
  | { kind: 'agent_session_started_fresh'; start?: 'fresh' | 'handoff' }
  | { kind: 'reply_recovery_wait'; thread_id: string }
  | { kind: 'instructions_observed'; observation: 'first_seen' | 'updated' | 'removed' }
  | { kind: 'thread_settings_changed'; changed_fields: ('cwd' | 'connection' | 'model' | 'effort')[]; agent_background_ended?: true }
  | { kind: 'shell_ended'; execution_id: string; state: 'exited' | 'failed' | 'stopped'; exit_code?: number };

export type MessageProvenance =
  | {expect_reply:false;reply_to?:never;reply_action?:never}
  | {expect_reply:false;reply_to:string;reply_action?:"accept"|"decline"}
  | ({expect_reply:true;/** The form a typed question asks for, as saved; absent on a plain question. */answer_schema?:Readonly<Record<string,unknown>>}&(
    | {reply_state?:never;reply_node_id?:never}
    | {reply_state:'pending'|'awaiting_own_ask'|'ignored'|'cancelled';reply_node_id?:never}
    | {reply_state:'replied';reply_node_id:string}));

export type AttemptId = string & { readonly __attemptId: unique symbol };

export interface HistoryItem {
  [givenAnswerFact]?: GivenAnswerFact;
  /** Effective cwd recorded on the originating Turn (Core #611), absent for legacy history. */
  cwd?: string;
  spill_tools?: SpillToolSources | null;
  /** Absent on legacy owners/reads; null is a deferred whole node, never prose. */
  items?: readonly HistorySavedItem[] | null;
  items_unavailable_reason?: HistoryItemsUnavailableReason;
  /** Client-owned, carried only within the already bounded retained history window. */
  assistant_publication?: AssistantPublication;
  node_id?: string;
  /** user, assistant_response, tool_result, event, context, summary, ... */
  kind?: string;
  excerpt?: string;
  excerpt_omitted?: boolean;
  excerpt_truncated?: boolean;
  execution_count?: number;
  /** Absent on legacy owners; false means execution_count is a lower bound. */
  execution_count_exact?: boolean;
  executions?: HistoryExecution[];
  provenance?: { client_operation_id?: string; attempt_id?: AttemptId; notification?: NotificationDescriptor; message?: MessageProvenance; created_at?: string; output_limit?: SavedOutputLimit; sender?: { kind?: string; [extra: string]: unknown }; [extra: string]: unknown };
  /** Position on the Thread's selected path; `ordinal` ascends. */
  selection?: { ordinal?: number; [extra: string]: unknown };
  [extra: string]: unknown;
}

/** `history.read` page of one node's body. */
export interface HistoryBody {
  /** Effective cwd recorded for this node by Core, absent when not recorded. */
  cwd?: string;
  /** Same optional admitted provenance as list/window; older absence stays unknown. */
  provenance?: HistoryItem['provenance'];
  /** Explicit replacement sources; absent on older owners, empty is not coverage. */
  source_node_ids?: readonly string[];
  node_id: string;
  kind: string;
  text: string;
  next_cursor?: string;
  [extra: string]: unknown;
}

/** One `shell.list` item (saved facts of one execution). */
export interface ShellEntry {
  execution_id: string;
  state: string;
  thread_id?: string;
  run_id?: string | null;
  command_excerpt?: string;
  command_excerpt_truncated?: boolean;
  turn_id?: string;
  started_at?: string;
  ended_at?: string;
  exit_code?: number | null;
  /** Running items only: the current Turn waits on exactly this execution. */
  foreground?: boolean | null;
  [extra: string]: unknown;
}

/** `usage.get` arguments the UI uses. The owner rejects a grouped period over 31 days. */
export interface UsageGetArgs {
  /** Saved node timestamp, inclusive; mutually exclusive with since. Not an ordinal cut. */
  since_node_id?: string;
  group_by?: "day" | "hour" | "thread" | "model";
  /** `local`, `UTC` or a fixed `+HH:MM`/`-HH:MM`. */
  timezone?: string;
  since?: string;
  until?: string;
  thread_id?: string;
  limit?: number;
  cursor?: string;
}

export interface SavedOutputLimit {
  readonly stop: true;
  readonly sent_max_tokens?: number | null;
  readonly source?: AttemptOutputLimit["source"];
  readonly connection?: string;
}

export interface AttemptOutputLimit {
  stop: boolean;
  sent_max_tokens?: number | null;
  source?: "thread_override" | "connection" | "default" | "extra_body" | null;
  connection: string;
}

function validAttemptOutputLimit(value: unknown): value is AttemptOutputLimit {
  if (!isObject(value) || typeof value.stop !== "boolean" || typeof value.connection !== "string") return false;
  if (value.sent_max_tokens !== undefined && value.sent_max_tokens !== null
    && (!Number.isSafeInteger(value.sent_max_tokens) || (value.sent_max_tokens as number) < 0)) return false;
  return value.source === undefined || value.source === null
    || ["thread_override", "connection", "default", "extra_body"].includes(String(value.source));
}

export interface CompactListArgs {
  thread_id: string;
  since?: string;
  until?: string;
  /** 1 to 200. */
  limit: number;
}

export interface ThreadBranchesArgs {
  thread_id: string;
  /** 1 to 200. */
  limit?: number;
  cursor?: string;
}

export interface ThreadForkArgs {
  thread_id: string;
  node_id: string;
}

export interface ThreadRewindArgs {
  thread_id: string;
  node_id: string;
}

export type OperationReplayPolicy = "do_not_reexecute" | "operation_expired" | "return_saved_outcome";
export type OperationReceiptDownstream =
  | { kind: "message"; state: string; hold_reason?: string | null }
  | { kind: "compact"; state: string; outcome?: unknown; ended_at?: string | null; result_uncertain?: boolean | null };
export interface OperationReceiptDetails {
  operation_id: string;
  instance_id: string;
  created_at: string;
  current_instance: boolean;
  state: string;
  outcome: unknown | null;
  result_uncertain: boolean;
  result_expired: boolean;
  replay_policy: OperationReplayPolicy;
  targets: Record<string, string>;
  downstream?: OperationReceiptDownstream | null;
}

export type WaitCondition =
  | { type: "message_delivered"; message_id: string }
  | { type: "reply_received"; message_id: string }
  | { type: "thread_settled"; thread_ids: string[]; states: string[] }
  | { type: "run_ended"; run_id: string }
  | { type: "turn_completed"; turn_id: string }
  | { type: "shell_ended"; execution_id: string }
  | { type: "shell_output"; execution_id: string; cursor: string };
export interface WaitResult {
  status: "satisfied" | "timeout" | "interrupted" | "recovery_wait" | "unavailable";
  matched: unknown[];
  snapshot?: unknown;
}

export interface ModelListArgs {
  connection?: string;
  thread_id?: string;
}

export interface ModelListResult {
  connection: string;
  models: string[];
  /** The agent's own name for a model value, only for the values it named (Core #739). */
  names?: Record<string, string>;
  api?: string;
  unavailable_features?: string[];
  [extra: string]: unknown;
}

/** Offsets in Studio's decoded string, not Core's wire byte offsets. */
export interface StderrRange { start: number; end: number }

/** `shell.read` page. `cursor` continues after this page; `output_complete` ends it. */
export interface ShellOutput {
  execution_id: string;
  text: string;
  stderr?: readonly StderrRange[];
  cursor?: string;
  output_complete: boolean;
  [extra: string]: unknown;
}

export type ArchivedFilter = "exclude" | "include" | "only";
export type Deliver = "next" | "complete";

export interface ThreadListArgs {
  /** Return direct children of one Thread, independently paged. */
  parent?: string;
  /**
   * Only the rows that head their subtree inside this read's archive selection: the parent is absent,
   * deleted or outside it (Core #732). Not with `parent`, `count_only` or `thread_ids`.
   */
  roots?: boolean;
  /** Return exact summaries without paging. */
  thread_ids?: string[];
  order?: "updated" | "created";
  /** Current derived row state; requires updated order. */
  state?: "idle" | "live" | "stopping" | "preparing" | "running" | "waiting" | "recovery_wait" | "completed" | "stopped" | "failed";
  awaiting?: "human";
  limit?: number;
  cursor?: string;
  query?: string;
  archived?: ArchivedFilter;
  /** Needs the `thread.tags` capability. Every tag must match (AND); at most 64. */
  tags?: string[];
  /** Needs the `thread.cwds` capability. Exact, after the owner's own cleanup; an absolute path. */
  cwd?: string;
}

/** A page of names for `thread.tags` and `thread.cwds`. */
export interface NamesArgs {
  limit?: number;
  cursor?: string;
}
export interface ThreadTagArgs {
  thread_ids: string[];
  add?: string[];
  remove?: string[];
}
export interface TagResult {
  changed: string[];
  unchanged: string[];
  not_found: string[];
  add: string[];
  remove: string[];
  [extra: string]: unknown;
}
/** Character budget used by bounded positional history.window reads. */
export const HISTORY_WINDOW_EXCERPT_CHARS = 4096;
export const HISTORY_OBSERVATION_MAX_NODES = 128;
export interface ReplyPosition { readonly revision: number; readonly ordinal: number }

// Same bound as the own-send admission budget and the Core placement request.
export const OWN_SEND_CAPACITY = 8;
export interface SelectedInputPosition { readonly node_id: string; readonly ordinal: number }
export interface OutstandingInputPlacement { readonly client_operation_id: string; readonly position: SelectedInputPosition | null }
export type HistoryReplyTerminal = Readonly<{ reply_id: string } & (
  { state: "saved"; position: ReplyPosition | null } | { state: "not_kept" }
)>;
export interface HistoryWindowPlacement {
  readonly instance_id: string;
  readonly read_sequence: number;
  readonly terminal?: HistoryReplyTerminal;
  readonly outstanding_inputs: readonly OutstandingInputPlacement[];
  readonly live?: { readonly reply_id: string; readonly position: ReplyPosition };
}
export interface HistoryWindowArgs {
  include_placement?: boolean;
  terminal_reply_id?: string;
  outstanding_operation_ids?: readonly string[];
  include_observation?: boolean;
  items?: boolean;
  thread_id: string;
  /** With neither `ordinal` nor `node_id` the window ends at the last node. */
  ordinal?: number;
  node_id?: string;
  /** With `ordinal`: `cursor_expired` unless this node still sits there. */
  expect_node_id?: string;
  before?: number;
  after?: number;
  excerpt_chars?: number;
}
export interface HistoryWindowResult {
  thread_id: string;
  change_cursor?: string;
  /** Advances on append, rewind and compaction. */
  revision: number;
  /** One past the last ordinal. */
  total: number;
  /** selected-path items, ascending; `selection.ordinal` is the position. */
  items: HistoryItem[];
  observation?: { readonly ended_turn_ids: readonly string[] };
  placement?: HistoryWindowPlacement;
}
export interface HistoryReadArgs {
  /** Ask for the owner's display outline of the node's tail extent (Core's display read). */
  display?: { readonly position: { readonly kind: "tail" } };
  end_message_only?: boolean;
  parts?: boolean;
  encoding?: string;
  node_id: string;
  cursor?: string;
  limit_bytes?: number;
}
export interface ShellListArgs {
  thread_id: string;
  limit?: number;
}
export interface ShellReadArgs {
  execution_id: string;
  segments?: boolean;
  /** Read the final retained page without requiring a cursor. Not yet used by Studio. */
  tail?: boolean;
  cursor?: string;
  limit_bytes?: number;
}
export interface ThreadCreateArgs {
  cwd?: string;
  parent_thread_id?: string;
}
/** Wire acceptance for message.send and message.ask; the canonical node ID is message_id. */
export interface MessageAccepted {
  message_id: string;
  thread_id: string;
  [key: string]: unknown;
}
/** Pinned message.ask result schema; the browser bridge still denies Ask. */
export type MessageAskResult = MessageAccepted;
/** Public message.reply result; routed acceptance is nested and may be absent. */
export interface MessageReplied {
  message_id: string;
  reply_to: string;
  delivery?: MessageAccepted;
  [key: string]: unknown;
}

const messageHoldKinds = [
  "response_generation", "run_completion", "recovery_wait", "stopping", "previous_instance_interrupted",
  "terminal_before_path_admission", "uncertain_path_admission", "unknown",
] as const;
const messageHoldKindSet: ReadonlySet<unknown> = new Set(messageHoldKinds);
type MessageHoldKind = (typeof messageHoldKinds)[number];
const isMessageHoldKind = (kind: unknown): kind is MessageHoldKind => messageHoldKindSet.has(kind);

export type MessageHeldBy =
  | { kind: "foreground_shell"; execution_id: string }
  | { kind: MessageHoldKind };

export function decodeMessageHeldBy(value: unknown): MessageHeldBy | undefined {
  if (!isObject(value)) return;
  const { kind, execution_id } = value;
  if (kind === "foreground_shell") {
    if (typeof execution_id === "string" && execution_id) return { kind, execution_id };
  } else if (isMessageHoldKind(kind)) {
    return { kind };
  }
}

/** A reply state as a receipt states it. The answer schema stays with its History row. */
export type ReceivedAsk = Extract<MessageProvenance, { reply_state: string }> & { answer_schema?: never };

export interface MessageDetails {
  message_id: string;
  thread_id: string;
  delivery_status: string;
  held_by?: MessageHeldBy;
  receivedAsk?: ReceivedAsk;
  answerSchema?: import("./typed-answer").AnswerSchema;
  named_recipient?: string;
}

export interface MessageSendArgs {
  thread_id: string;
  resume_recovery?: true;
  text: string;
  deliver?: Deliver;
}
