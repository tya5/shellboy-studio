// Settings editing: `config.get` and `config.set` (#266). Needs an owner newer than v0.10.0, so it
// sits behind a capability. Only fields the person changed are sent. Nothing the owner hid is ever
// sent back: a value containing the placeholder never becomes a change, here or on the owner.
import { batch, computed, signal, type Signal } from "@preact/signals-core";
import { Cancel, type OpError, type Operations, type AgentCheckFacts, type AgentReplyResult, type DispatchHooks, type TestFacts } from "../../data/src";
import { lastAcceptedPage, subjectState, type SubjectState } from "./accepted-page";
import type { ConfigKey } from "./resources";
import type { MessageKey } from "./i18n";

export const CAPABILITY_CONFIG = "config.edit";
const PLACEHOLDER = "[redacted";

export type ConfigKind = "text" | "int" | "float" | "bool" | "choice" | "name" | "kinds";

export interface ConfigFieldSpec {
  kind: ConfigKind;
  options?: readonly string[];
  /** A connection override may be removed to inherit the owner's value. */
  inherit?: boolean;
  inheritNote?: MessageKey;
}

/** Keys that aren't per connection: their path is the key. Bounds stay with the owner, which validates. */
export const CONFIG_FIELDS: Partial<Record<ConfigKey, ConfigFieldSpec>> = {
  default_connection: { kind: "choice" },
  default_model: { kind: "text" },
  "ui.language": { kind: "choice", options: ["en", "ja"] },
  "embedding.connection": { kind: "choice" },
  "embedding.model": { kind: "text" },
  "indexing.auto_history": { kind: "bool" },
  "indexing.auto_kinds": { kind: "kinds" },
  "limits.disk_free_min_bytes": { kind: "int" },
  "limits.attachment_file_bytes": { kind: "int" },
  "limits.attachment_request_bytes": { kind: "int" },
  "limits.shell_raw_bytes": { kind: "int" },
  "limits.tool_excerpt_bytes": { kind: "int" },
  "limits.shell_stdin_bytes": { kind: "int" },
  "limits.draft_bytes": { kind: "int" },
  "embedding.batch_max_inputs": { kind: "int" },
  "embedding.batch_max_chars": { kind: "int" },
  "indexing.split_chars": { kind: "int" },
  "indexing.concurrency": { kind: "int" },
  "shell.kind": { kind: "choice", options: ["bash", "powershell"] },
  "shell.executable": { kind: "text" },
  "limits.data_warning_bytes": { kind: "int" },
  "limits.data_max_bytes": { kind: "int" },
  "retention.tool_raw_days": { kind: "int" },
  "retention.tool_raw_bytes": { kind: "int" },
  "retention.clipboard_days": { kind: "int" },
  "retention.clipboard_bytes": { kind: "int" },
};

/** The rows of one connection. Each key also names its label under `config.conn.`. */
export const CONNECTION_FIELDS = [
  { key: "api", placement: "main", kind: "choice", options: ["responses", "chat_completions", "anthropic_messages"] },
  { key: "base_url", placement: "main", kind: "text" },
  { key: "api_key_env", placement: "main", kind: "name" },
  { key: "api_key_header", placement: "advanced", kind: "name" },
  { key: "default_effort", placement: "main", kind: "text" },
  { key: "max_tokens", placement: "main", kind: "int" },
  { key: "auto_at_tokens", placement: "advanced", kind: "int", inheritNote: "config.inherit.autoAtTokens" },
  { key: "summary_max_chars", placement: "advanced", kind: "int", inheritNote: "config.inherit.summaryMaxChars" },
  { key: "auto_compact_target_percent", placement: "advanced", kind: "int", inheritNote: "config.inherit.targetPercent" },
  { key: "spill", placement: "advanced", kind: "bool", inherit: true, inheritNote: "config.inherit.spill" },
  { key: "ssl_verify", placement: "advanced", kind: "bool" },
  { key: "response_header_timeout_ms", placement: "advanced", kind: "int" },
  { key: "stream_idle_timeout_ms", placement: "advanced", kind: "int" },
  { key: "request_timeout_ms", placement: "advanced", kind: "int" },
  { key: "response_max_retries", placement: "advanced", kind: "int" },
] as const satisfies readonly { key: string; placement: "main" | "advanced"; kind: ConfigKind; options?: readonly string[]; inherit?: boolean; inheritNote?: MessageKey }[];

/** Entries whose values the owner hides. `extra_body` values are JSON; the others are text. */
export const CONNECTION_SECRETS = [
  { key: "headers", placement: "advanced", json: false },
  { key: "extra_headers", placement: "advanced", json: false },
  { key: "extra_body", placement: "advanced", json: true },
] as const satisfies readonly { key: string; placement: "advanced"; json: boolean }[];

/** An entry whose name itself looked like a credential: it can't be addressed from here. */
export const isHiddenName = (name: string): boolean => name.includes(PLACEHOLDER);

export interface ConfigSide {
  present: boolean;
  contentHash: string;
  values: Record<string, unknown> | undefined;
  redacted: readonly string[];
  credentialSource?: Record<string, unknown> | undefined;
}

export type ConnectionKind = "agent" | "http";
/** The connections Core loaded, by name: their definition and kind (an absent kind is `http`). */
export function readLoadedConnections(loaded: ConfigSide | undefined) {
  const definitions = new Map<string, string>();
  const kinds = new Map<string, ConnectionKind>();
  const raw = loaded?.values?.connections;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [name, entry] of Object.entries(raw)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const { kind, definition_id } = entry as { kind?: unknown; definition_id?: unknown };
      if (typeof definition_id !== "string" || !definition_id.trim()) continue;
      if (kind === "agent" || kind === "http" || kind === undefined) {
        definitions.set(name, definition_id);
        kinds.set(name, kind ?? "http");
      }
    }
  }
  return { definitions, kinds };
}

export interface ConfigFacts {
  path: string | undefined;
  loaded: ConfigSide;
  file: ConfigSide & { valid: boolean; error: string | undefined };
  credentialSet: Record<string, boolean>;
  credentialsFile?: { path: string | undefined; present: boolean; valid: boolean; error: string | undefined } | undefined;
  differs: boolean;
  /** Undefined when the file is invalid and the owner can't compare. */
  differing: readonly string[] | undefined;
  restartAll: boolean;
}

const record = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function readConfigFacts(raw: Record<string, unknown>): ConfigFacts {
  const side = (v: unknown): ConfigSide => {
    const r = record(v) ?? {};
    return { present: r.present === true, contentHash: typeof r.content_hash === "string" ? r.content_hash : "", values: record(r.values), redacted: strings(r.redacted_fields), ...(record(r.credential_source) ? { credentialSource: record(r.credential_source) } : {}) };
  };
  const loaded = record(raw.loaded) ?? {};
  const file = record(raw.file) ?? {};
  const set: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(record(loaded.credential_env_set) ?? {})) if (typeof v === "boolean") set[k] = v;
  return {
    path: typeof raw.config_path === "string" ? raw.config_path : undefined,
    loaded: side(loaded),
    file: { ...side(file), valid: file.valid === true, error: typeof file.error === "string" ? file.error : undefined },
    credentialSet: set,
    ...(record(raw.credentials_file) ? { credentialsFile: { path: typeof record(raw.credentials_file)?.path === "string" ? record(raw.credentials_file)!.path as string : undefined, present: record(raw.credentials_file)?.present === true, valid: record(raw.credentials_file)?.valid === true, error: typeof record(raw.credentials_file)?.error === "string" ? record(raw.credentials_file)!.error as string : undefined } } : {}),
    differs: raw.differs === true,
    differing: Array.isArray(raw.differing_fields) ? strings(raw.differing_fields) : undefined,
    restartAll: record(raw.restart)?.all_fields_require_restart === true,
  };
}

/** One part of a TOML dotted key, quoted when it isn't a bare key. */
const part = (p: string): string => (/^[A-Za-z0-9_-]+$/.test(p) ? p : JSON.stringify(p));
export const fieldOf = (path: readonly string[]): string => path.map(part).join(".");

export function valueAt(values: Record<string, unknown> | undefined, path: readonly string[]): unknown {
  let at: unknown = values;
  for (const p of path) {
    const r = record(at);
    if (!r) return undefined;
    at = r[p];
  }
  return at;
}

/** Mirrors the owner's heuristic for credential-looking names (`looks_like_credential`): such a name is refused by `config.set`. */
const CREDENTIAL_PREFIXES = ["sk-", "sk_", "pk_", "rk_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-", "xoxb-", "xoxp-", "xoxa-", "xapp-", "hf_", "ya29.", "eyJ"];
export const looksLikeCredential = (v: string): boolean => {
  const hasDigit = /[0-9]/.test(v);
  const lower = v.toLowerCase();
  return (v.length >= 16 && hasDigit && CREDENTIAL_PREFIXES.some((p) => v.startsWith(p))) || (v.length >= 32 && hasDigit && /^[A-Za-z0-9]+$/.test(v)) || lower.startsWith("bearer ") || lower.startsWith("basic ");
};

/** Anything the owner hid, wherever it sits in the value. */
export const isHidden = (value: unknown): boolean => {
  if (value === undefined || value === null) return false;
  return JSON.stringify(value).includes(PLACEHOLDER);
};

interface SavedSetting {
  hash: string;
  field: string;
  path: readonly string[];
  undo: ConfigWrite[];
  restartRequired: boolean | undefined;
}

interface ConfigRead {
  loading: boolean;
  value: ConfigFacts | undefined;
  error: OpError | undefined;
}

/** A config read that ended without a cut and without an owner error (the connection moved under it). */
const CONFIG_READ_ENDED = "config-read-ended";

/**
 * The display state of a Settings section that shows the config read. Without the config capability nothing reads
 * it, so no cut is unavailable; with it, a read in flight before the first cut is loading, and no cut otherwise is a
 * failed read.
 */
export function configSubjectState(read: ConfigRead, canEdit: boolean): SubjectState {
  const loaded = read.value !== undefined;
  const firstLoading = canEdit && read.loading && !loaded && read.error === undefined;
  return subjectState({ loaded, firstLoading, readiness: !loaded && !canEdit ? "unavailable" : "ready",
    error: loaded || firstLoading || !canEdit ? read.error : read.error ?? CONFIG_READ_ENDED });
}

const parseInt10 = (raw: string): number | undefined => {
  if (!/^-?\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : undefined;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

type ConfigWriteOutcome = { kind: "admitted"; hash: string } | { kind: "refused"; error?: OpError } | { kind: "not-submitted" };
type ConfigWrite = { field: string; value?: unknown };
const configWrite = (field: string, value: unknown): ConfigWrite => value === undefined ? { field } : { field, value };

function settingValue(raw: string, kind: ConfigKind | "secret" | "secret-json"): { ok: true; value: unknown } | { ok: false; error: "placeholder" | "number" | "json" } {
  const sensitive = kind === "secret" || kind === "secret-json";
  let value: unknown = raw;
  let error: "placeholder" | "number" | "json" | undefined;
  if (raw.includes(PLACEHOLDER)) error = "placeholder";
  else if (kind === "int" || kind === "float") {
    value = !raw.trim() ? undefined : kind === "int" ? parseInt10(raw.trim()) : Number(raw);
    if (raw.trim() && (typeof value !== "number" || !Number.isFinite(value))) error = "number";
  } else if (kind === "bool") value = raw === "true";
  else if (kind === "kinds") value = raw ? raw.split(",").filter(Boolean) : [];
  else if (kind === "secret-json") {
    try { value = JSON.parse(raw); } catch { error = "json"; }
    if (isHidden(value)) error = "placeholder";
  } else if (!sensitive && !raw.trim()) value = undefined;
  return error ? { ok: false, error } : { ok: true, value };
}

export type ConnectionActionKind = "check" | "clear" | "remove" | "edit" | "undo" | "agent-save" | "agent-check" | "agent-try";
export type ConnectionAdmission = "ready" | "waiting" | "unavailable" | "expired" | "busy";
type ConnectionStamp = Readonly<{ owner: object; instance: string; hash: string; loadedHash: string; credential: unknown; agentDefinition?: string | undefined }>;
export type ConnectionIntent = Readonly<{
  kind: ConnectionActionKind;
  name: string;
  path: readonly string[];
  stamp: ConnectionStamp;
  undo?: ConnectionReceipt;
  handshake?: ConnectionReceipt;
  receipt: Signal<ConnectionReceipt | undefined>;
}>;
export type ConnectionReceipt = Readonly<{
  intent: ConnectionIntent;
  state: "queued" | "sent" | "notSent" | "expired" | "rejected" | "unconfirmed" | "confirmed";
  error?: OpError;
  validation?: "placeholder" | "number" | "json";
  check?: TestFacts;
  agentCheck?: AgentCheckFacts;
  agentReply?: AgentReplyResult;
  hash?: string;
  undo?: ConfigWrite;
}>;
/** How a receipt stands: still settling, or settled with its outcome (Studio issue 629). Only a settled receipt has words. */
export type ReceiptOutcome = "notSent" | "expired" | "rejected" | "unconfirmed" | "written" | "confirmed";
export type SettledReceipt = Readonly<{ kind: "settled"; outcome: ReceiptOutcome; receipt: ConnectionReceipt }>;
export type ReceiptProgress = Readonly<{ kind: "settling"; receipt: ConnectionReceipt }> | SettledReceipt;

type ConnectionAttempt = { intent: ConnectionIntent };
type AttemptSlot = { attempt: ConnectionAttempt; pending: boolean };
type CommandDraft = { intent: ConnectionIntent; value: string } | { name: string; expired: true };

export class ConfigEditor {
  readonly read: Signal<ConfigRead> = signal({ loading: false, value: undefined, error: undefined });
  readonly lastSaved: Signal<SavedSetting | undefined> = signal(undefined);
  readonly fieldError: Signal<{ field: string; reason: string } | undefined> = signal(undefined);
  readonly fieldSaving: Signal<boolean> = signal(false);
  private inFlight?: Cancel;
  private publication: Promise<void> | undefined;
  private readAgain = false;
  readonly pendingField: Signal<string | undefined> = signal(undefined);
  private shown = false;
  private session = 0;
  readonly changedElsewhere = signal<string | undefined>(undefined);
  private confirmation?: { field: string; expected: string; instance: string | undefined; observed?: string; saved?: SavedSetting; onConfirmed?: () => void };

  private readonly connectionGeneration = signal(0);

  /** A config mark or resync invalidates the shared configuration snapshot. */
  configChanged(): void {
    this.connectionGeneration.value++;
    if (this.shown) void this.refresh();
  }

  private confirmWrite(): void {
    const pending = this.confirmation;
    if (!pending?.saved || pending.observed === undefined || pending.instance !== this.acceptedInstance) return;
    this.confirmation = undefined;
    if (pending.observed === pending.saved.hash && this.read.peek().value?.file.contentHash === pending.saved.hash) {
      this.lastSaved.value = pending.saved;
    } else this.changedElsewhere.value = pending.field;
    this.pendingField.value = undefined;
    this.fieldSaving.value = false;
    if (this.lastSaved.peek() === pending.saved) pending.onConfirmed?.();
  }

  private pendingInstance: string | undefined;
  readonly pendingRestart = signal<readonly string[]>([]);
  observeInstance(instance: string): void {
    if (this.pendingInstance === instance) return;
    this.pendingInstance = instance;
    this.observeConfigInstance(instance);
    this.pendingRestart.value = [];
  }

  trackConfigWrite(fields: readonly string[]): ((result: Record<string, unknown>) => void) | undefined {
    const instance = this.pendingInstance;
    if (!instance) return;
    return result => {
      if (instance !== this.pendingInstance || result.written === false) return;
      const changed = Array.isArray(result.changes) ? result.changes.map(record) : [];
      const keys = fields.filter(field => {
        const exact = changed.find(change => change?.field === field)?.restart_required;
        return exact === true || (exact === undefined && result.restart_required === true);
      });
      if (keys.length) this.pendingRestart.value = [...new Set([...this.pendingRestart.peek(), ...keys])];
    };
  }

  constructor(private readonly ops: Pick<Operations, "configGet" | "configSet" | "agentConnectionTest" | "agentTryReply" | "settingsConnectionTest" | "credentialsClear">) {}

  private readonly agentContext = signal<{ instance: string; epoch: string }>();
  private configInstance: string | undefined;
  private acceptedInstance: string | undefined;
  private observeConfigInstance(instance: string): void {
    if (!instance || instance === this.configInstance) return;
    this.confirmation = undefined;
    this.pendingField.value = undefined;
    this.fieldSaving.value = false;
    this.lastSaved.value = undefined;
    this.fieldError.value = undefined;
    this.changedElsewhere.value = undefined;
    this.fileAttempt = undefined;
    this.configInstance = instance;
    this.acceptedInstance = undefined;
    this.inFlight?.cancel();
    this.inFlight = undefined;
    if (this.shown) void this.refresh();
  }
  observeAgentOwner(context?: { instance: string; epoch: string }): void {
    const before = this.agentContext.peek();
    if (context?.instance === before?.instance && context?.epoch === before?.epoch) return;
    this.agentContext.value = context;
  }
  agentDraftOwner(): string | undefined { return this.agentContext.value?.instance; }
  agentNameOccupied(name: string): boolean {
    return !!name && valueAt(this.read.value.value?.file.values, ["connections", name]) !== undefined;
  }
  agentWritable(hash: string): boolean {
    const context = this.agentContext.value;
    const facts = lastAcceptedPage(this.read.value);
    return !!context && this.acceptedInstance === context.instance
      && facts?.file.valid === true && facts.file.contentHash === hash;
  }
  async saveAgent(name: string, argv: string[], hash: string, adding: boolean, owner: string | undefined, onConfirmed?: () => void) {
    if (!adding) return;
    if (!owner || owner !== this.agentDraftOwner() || !this.agentWritable(hash) || !/^[A-Za-z0-9_-]+$/.test(name) || isHidden(argv) || looksLikeCredential(name)) return;
    const path = ["connections", name];
    const prior = valueAt(this.read.peek().value?.file.values, path);
    if (adding ? prior !== undefined : valueAt(this.read.peek().value?.file.values, [...path, "kind"]) !== "agent") return;
    const command = [...path, "handler", "command"];
    const changes = [...(adding ? [configWrite(fieldOf([...path, "kind"]), "agent")] : []), configWrite(fieldOf(command), argv)];
    const context = this.agentContext.peek();
    if (!context) return;
    return this.writeSetting(command, changes, false, [command], false, {
      selectedInstance: context.instance,
      canSend: () => this.agentContext.peek() === context && this.agentWritable(hash), onSent: () => {},
    }, onConfirmed && (() => {
      const values = this.read.peek().value?.file.values;
      if (valueAt(values, [...path, "kind"]) === "agent" && same(valueAt(values, command), argv)) onConfirmed();
    }));
  }

  // Keep a reference to the original attempt, not a second copy of its result.
  private readonly agentIntent = signal<ConnectionIntent>();

  agentReceipts(name: string): { check?: ConnectionReceipt; reply?: ConnectionReceipt } {
    const intent = this.agentIntent.value;
    if (!intent || intent.name !== name || this.connectionAdmission(name, intent.kind, intent, true) !== "ready") return {};
    const receipt = intent.receipt.value;
    if (intent.kind === "agent-check") return receipt ? { check: receipt } : {};
    const check = intent.handshake;
    if (!check || this.connectionAdmission(name, "agent-check", check.intent, true) !== "ready") return {};
    return { check, ...(receipt && { reply: receipt }) };
  }

  agentCwdSupported(name: string): boolean | undefined {
    const facts = this.agentReceipts(name).check?.agentCheck;
    return facts?.launchable && facts.protocolSupported ? facts.cwdChange : undefined;
  }

  async checkAgent(name: string): Promise<void> {
    const intent = this.openConnectionAction(name, "agent-check");
    if (intent) await this.submitConnectionAction(intent);
  }

  async tryAgentReply(name: string): Promise<void> {
    const intent = this.openConnectionAction(name, "agent-try");
    const handshake = this.agentReceipts(name).check;
    if (!intent || !handshake?.agentCheck?.launchable || !handshake.agentCheck.protocolSupported) return;
    await this.submitConnectionAction({ ...intent, handshake });
  }

  private readonly currentSlot = signal<AttemptSlot>();
  private readonly detachedSlot = signal<AttemptSlot>();
  readonly settingsReceipt = computed(() => this.currentSlot.value?.attempt.intent.receipt.value);
  private fileAttempt?: ConnectionAttempt;

  private releaseAttempt(attempt: ConnectionAttempt) {
    batch(() => {
      if (this.currentSlot.peek()?.attempt === attempt) this.currentSlot.value = { attempt, pending: false };
      if (this.detachedSlot.peek()?.attempt === attempt) {
        const current = this.currentSlot.peek();
        const settled = { attempt, pending: false };
        if (current?.pending && current.attempt.intent.stamp.owner !== this.settingsOwner.peek()) {
          // Keep the just-settled result visible while freeing the current owner to act.
          this.detachedSlot.value = current;
          this.currentSlot.value = settled;
          if (this.fileAttempt === current.attempt) { this.fileAttempt = undefined; this.fieldSaving.value = false; }
        } else this.detachedSlot.value = settled;
      }
      if (this.fileAttempt === attempt) { this.fileAttempt = undefined; this.fieldSaving.value = false; }

    });
  }

  readonly commandDraft = signal<CommandDraft>();
  readonly presentedConfirmation = signal<{ intent: ConnectionIntent; expired: boolean }>();

  changeCommandDraft(name: string, value: string): boolean {
    const draft = this.commandDraft.peek();
    if (draft && "expired" in draft && draft.name === name) return false;
    const intent = draft && "intent" in draft && draft.intent.name === name ? draft.intent
      : this.openConnectionAction(name, "agent-save", ["connections", name, "handler", "command"]);
    if (!intent || this.connectionAdmission(name, "agent-save", intent) !== "ready") return false;
    this.commandDraft.value = { intent, value };
    return true;
  }

  reopenCommandDraft(name: string): boolean {
    const draft = this.commandDraft.peek();
    if (draft && "expired" in draft && draft.name === name && this.connectionAdmission(name, "agent-save") === "ready") {
      this.commandDraft.value = undefined;
      return true;
    }
    return false;
  }

  discardCommandDraft(name: string): void {
    const draft = this.commandDraft.peek();
    if (draft && ("intent" in draft ? draft.intent.name : draft.name) === name) this.commandDraft.value = undefined;
  }

  saveCommandDraft(name: string, argv: string[]): void {
    if (!/^[A-Za-z0-9_-]+$/.test(name) || looksLikeCredential(name) || isHidden(argv)) return;
    const draft = this.commandDraft.peek();
    if (!draft || !("intent" in draft) || draft.intent.name !== name) return;
    void this.submitConnectionAction(draft.intent, undefined, () => {
      if (this.commandDraft.peek() === draft) this.commandDraft.value = undefined;
    }, argv);
  }

  presentConfirmation(intent: ConnectionIntent): boolean {
    if (this.presentedConfirmation.peek() || (intent.kind !== "clear" && intent.kind !== "remove")
      || this.connectionAdmission(intent.name, intent.kind, intent) !== "ready") return false;
    this.presentedConfirmation.value = { intent, expired: false };
    return true;
  }

  private retireOpeningIntents(): void {
    const agent = this.agentIntent.peek();
    if (agent && this.connectionAdmission(agent.name, agent.kind, agent, true) === "expired") this.agentIntent.value = undefined;
    const draft = this.commandDraft.peek();
    if (draft && "intent" in draft && this.connectionAdmission(draft.intent.name, "agent-save", draft.intent) === "expired") {
      this.commandDraft.value = { name: draft.intent.name, expired: true };
    }
    const confirmation = this.presentedConfirmation.peek();
    if (!confirmation || confirmation.expired) return;
    const { intent } = confirmation;
    const state = intent.receipt.peek()?.state;
    if (intent.stamp.owner !== this.settingsOwner.peek()
      || ((!state || state === "queued" || state === "notSent") && this.connectionAdmission(intent.name, intent.kind, intent) === "expired")) {
      this.presentedConfirmation.value = { intent, expired: true };
    }
  }

  private readonly settingsOwner = signal<{ instance: string; epoch: string }>();
  private settingsPublishedOwner: object | undefined;
  private readonly closedConnectionIntents = new WeakSet<ConnectionIntent>();

  closeConnectionAction(intent: ConnectionIntent): void {
    this.closedConnectionIntents.add(intent);
    if (this.presentedConfirmation.peek()?.intent === intent) this.presentedConfirmation.value = undefined;
  }

  confirmationPhase(intent: ConnectionIntent): "open" | "expired" | "settling" | "settled" {
    const receipt = intent.receipt.value;
    const progress = receipt && this.receiptProgress(receipt);
    const presented = this.presentedConfirmation.value;
    if (presented?.intent === intent && presented.expired || progress?.kind === "settled" && progress.outcome === "expired") return "expired";
    if (progress?.kind === "settling") return "settling";
    return progress && progress.outcome !== "notSent" ? "settled" : "open";
  }

  observeSettingsOwner(context?: { instance: string; epoch: string }): void {
    const before = this.settingsOwner.peek();
    if (before?.instance === context?.instance && before?.epoch === context?.epoch) return;
    batch(() => {
      this.settingsOwner.value = context;
      this.retireOpeningIntents();
      this.detachRetiredAttempt();
    });
    if (context && this.shown && this.configInstance === context.instance) {
      this.connectionGeneration.value++;
      void this.refresh();
    }
  }

  private detachRetiredAttempt() {
    const slot = this.currentSlot.peek();
    if (!slot || slot.attempt.intent.stamp.owner === this.settingsOwner.peek()) return;
    const { attempt, pending } = slot;
    const receipt = attempt.intent.receipt.peek();
    if (pending && receipt?.state === "sent") {
      if (this.detachedSlot.peek()?.pending) return;
      this.detachedSlot.value = slot;
    } else if (!pending && receipt && receipt.state !== "queued" && receipt.state !== "notSent") return;
    this.currentSlot.value = undefined;
    if (this.fileAttempt === attempt) { this.fileAttempt = undefined; this.fieldSaving.value = false; }
  }

  connectionAdmission(name: string, kind: ConnectionActionKind, intent?: ConnectionIntent, reserved = false): ConnectionAdmission {
    const owner = this.settingsOwner.value;
    const read = this.read.value;
    const facts = read.value;
    if (intent && (this.closedConnectionIntents.has(intent) || (this.presentedConfirmation.value?.intent === intent && this.presentedConfirmation.value.expired) || owner !== intent.stamp.owner || read.error)) return "expired";
    if (!owner || read.error) return "unavailable";
    if (this.settingsPublishedOwner !== owner) return "waiting";
    if (intent && (!facts || !this.matchesStamp(intent, facts))) return "expired";
    const path = ["connections", name];
    const target = valueAt(facts?.file.values ?? facts?.loaded.values, path);
    const targetKind = record(target)?.kind;
    const agent = kind.startsWith("agent-");
    const checkingAgent = kind === "agent-check" || kind === "agent-try";
    const context = this.agentContext.value;
    if (checkingAgent && (!facts || !this.loadedAgentDefinition(facts, name) || context?.instance !== owner.instance || context.epoch !== owner.epoch)) return intent ? "expired" : "unavailable";
    const loadedKind = valueAt(facts?.loaded.values, [...path, "kind"]);
    if (!facts?.file.contentHash || !target || (agent ? targetKind !== "agent" || kind !== "agent-save" && loadedKind !== "agent" : targetKind !== undefined && targetKind !== "http" && !(kind === "remove" && targetKind === "agent"))
      || (kind === "clear" && facts.loaded.credentialSource?.[name] !== "stored")
      || ((kind === "edit" || kind === "undo" || kind === "remove" || kind === "agent-save") && !facts.file.valid)) return intent ? "expired" : "unavailable";
    if (intent?.undo && (this.settingsReceipt.value !== intent.undo && !reserved || this.connectionReceiptState(intent.undo) !== "confirmed")) return "expired";
    if (!reserved && (this.fieldSaving.value || this.currentSlot.value?.pending)) return "busy";
    return "ready";
  }

  openConnectionAction(name: string, kind: ConnectionActionKind, path: readonly string[] = ["connections", name], undo?: ConnectionReceipt): ConnectionIntent | undefined {
    if (this.connectionAdmission(name, kind) !== "ready" || path[0] !== "connections" || path[1] !== name) return;
    const owner = this.settingsOwner.peek()!;
    const facts = this.read.peek().value!;
    if (kind === "undo" && (!undo?.undo || undo !== this.settingsReceipt.peek() || this.connectionReceiptState(undo) !== "confirmed" || undo.hash !== facts.file.contentHash)) return;
    return { kind, name, path: [...path], stamp: { owner, instance: owner.instance, hash: facts.file.contentHash, loadedHash: facts.loaded.contentHash, credential: facts.loaded.credentialSource?.[name], ...(kind === "agent-check" || kind === "agent-try" ? { agentDefinition: this.loadedAgentDefinition(facts, name) } : {}) }, ...(undo && { undo }), receipt: signal() };
  }

  bindConnectionField(intent: ConnectionIntent, path: readonly string[]): ConnectionIntent | undefined {
    if (intent.kind !== "edit" || this.connectionAdmission(intent.name, "edit", intent) !== "ready" || path[0] !== "connections" || path[1] !== intent.name) return;
    return { ...intent, path: [...path], receipt: signal() };
  }

  private loadedAgentDefinition(facts: ConfigFacts, name: string): string | undefined {
    const id = valueAt(facts.loaded.values, ["connections", name, "definition_id"]);
    return typeof id === "string" && id.trim() ? id : undefined;
  }

  private matchesStamp(intent: ConnectionIntent, facts: ConfigFacts) {
    return intent.stamp.hash === facts.file.contentHash && intent.stamp.loadedHash === facts.loaded.contentHash
      && intent.stamp.credential === facts.loaded.credentialSource?.[intent.name]
      && (intent.stamp.agentDefinition === undefined || intent.stamp.agentDefinition === this.loadedAgentDefinition(facts, intent.name));
  }

  connectionReceiptBelongs(receipt: ConnectionReceipt): boolean {
    if (receipt.intent.stamp.owner !== this.settingsOwner.value) return false;
    const facts = this.read.value.value;
    return !!facts && !this.read.value.error && (this.matchesStamp(receipt.intent, facts) || receipt.hash !== undefined && receipt.hash === facts.file.contentHash);
  }

  detachedConnectionReceipt(): ConnectionReceipt | undefined {
    return this.detachedSlot.value?.attempt.intent.receipt.value;
  }

  currentConnectionNotice(): ConnectionReceipt | undefined {
    const receipt = this.settingsReceipt.value;
    if (!receipt || receipt.state === "queued" || receipt.state === "notSent") return;
    const { kind, path } = receipt.intent;
    if (kind === "edit" && (path[2] === "headers" || path[2] === "extra_body")) return receipt;
    return this.connectionReceiptBelongs(receipt) ? undefined : receipt;
  }

  connectionCheckReceipt(name: string): ConnectionReceipt | undefined {
    const receipt = this.settingsReceipt.value;
    const facts = this.read.value.value;
    const owner = this.settingsOwner.value;
    return receipt?.intent.kind === "check" && receipt.intent.name === name && receipt.intent.stamp.owner === owner
      && facts && this.matchesStamp(receipt.intent, facts) ? receipt : undefined;
  }

  connectionReceiptState(receipt: ConnectionReceipt): ConnectionReceipt["state"] | "readback" | "written" {
    if (receipt.state !== "confirmed" || receipt.hash === undefined) return receipt.state;
    const owner = this.settingsOwner.value;
    const read = this.read.value;
    if (owner !== receipt.intent.stamp.owner || read.error) return "written";
    if (this.settingsPublishedOwner === owner && read.value?.file.contentHash === receipt.hash) return "confirmed";
    if (this.settingsPublishedOwner === owner && read.value?.file.contentHash !== receipt.intent.stamp.hash) return "written";
    return "readback";
  }

  /** The one classification of a receipt: queued, sent and an unread write are settling; every other state is an outcome. */
  receiptProgress(receipt: ConnectionReceipt): ReceiptProgress {
    const state = this.connectionReceiptState(receipt);
    switch (state) {
      case "queued": case "sent": case "readback": return { kind: "settling", receipt };
      default: return { kind: "settled", outcome: state, receipt };
    }
  }

  async submitConnectionAction(intent: ConnectionIntent, edit?: { raw: string; kind: ConfigKind | "secret" | "secret-json" }, consume?: () => void, agentArgv?: string[]): Promise<void> {
    const prior = intent.receipt.peek();
    if (prior && prior.state !== "notSent") return;
    const admission = this.connectionAdmission(intent.name, intent.kind, intent);
    const attempt = { intent };
    const publish = (next: Omit<ConnectionReceipt, "intent">) => {
      const receipt = { intent, ...next };
      intent.receipt.value = receipt;

    };
    if (admission !== "ready") { if (admission === "expired") consume?.(); publish({ state: admission === "expired" ? "expired" : "notSent" }); return; }
    const { stamp, kind, name, path } = intent;
    if (kind === "agent-try" && (!intent.handshake || this.agentReceipts(name).check !== intent.handshake)) return;
    const writesFile = kind === "remove" || kind === "edit" || kind === "undo" || kind === "agent-save";
    const before = valueAt(this.read.peek().value?.file.values, path);
    let value: unknown;
    if (edit) {
      const parsed = settingValue(edit.raw, edit.kind);
      if (!parsed.ok) { publish({ state: "notSent", validation: parsed.error }); return; }
      value = parsed.value;
      if (!edit.kind.startsWith("secret") && same(before, value)) return;
    }
    if (writesFile && !this.reserveGuardedWrite()) { publish({ state: "notSent" }); return; }
    if (writesFile) this.fileAttempt = attempt;
    batch(() => {
      publish({ state: "queued" });
      this.currentSlot.value = { attempt, pending: true };
      if (kind === "agent-check" || kind === "agent-try") this.agentIntent.value = intent;
    });
    const dispatch = { selectedInstance: stamp.instance,
      canSend: () => this.currentSlot.peek()?.attempt === attempt && intent.receipt.peek()?.state === "queued" && this.connectionAdmission(name, kind, intent, true) === "ready"
        && (kind !== "agent-try" || this.agentIntent.peek() === intent && this.agentReceipts(name).check === intent.handshake),
      onSent: () => { publish({ state: "sent" }); consume?.(); },
    };
    try {
      const change = kind === "undo" ? intent.undo?.undo : configWrite(fieldOf(path), kind === "agent-save" ? agentArgv : value);
      const out = kind === "check" ? await this.ops.settingsConnectionTest(name, dispatch, stamp.hash)
        : kind === "clear" ? await this.ops.credentialsClear(name, undefined, { dispatch, expectedHash: stamp.hash })
        : kind === "agent-check" ? await this.ops.agentConnectionTest(name, dispatch, stamp.hash)
        : kind === "agent-try" ? await this.ops.agentTryReply(name, dispatch, stamp.hash)
        : await this.ops.configSet(stamp.hash, [change!], undefined, dispatch);
      if (!out.ok) {
        const { error } = out;
        if (intent.receipt.peek()?.state !== "sent") {
          const expired = this.connectionAdmission(name, kind, intent, true) === "expired";
          if (expired) consume?.();
          publish({ state: expired ? "expired" : "notSent", error });
        } else if (error.kind === "owner" && record(error.details)?.reason === "expected_hash_changed" && record(error.details)?.request_may_have_been_applied === false) publish({ state: "expired" });
        else publish({ state: error.kind === "unconfirmed" || error.kind === "connection_lost" || error.kind === "invalid_response" ? "unconfirmed" : "rejected", error });
      } else if (kind === "check") publish({ state: "confirmed", check: out.value as TestFacts });
      else if (kind === "agent-check") publish({ state: "confirmed", agentCheck: out.value as AgentCheckFacts });
      else if (kind === "agent-try") publish({ state: "confirmed", agentReply: out.value as AgentReplyResult });
      else if (!writesFile) publish({ state: "confirmed" });
      else {
        const result = out.value as Record<string, unknown>;
        const hash = result.content_hash;
        if (result.written !== true || typeof hash !== "string") { publish({ state: result.written === false ? "rejected" : "unconfirmed" }); return; }
        const canUndo = kind === "edit" && !edit?.kind.startsWith("secret") && !isHidden(before)
          && !(Array.isArray(result.changes) && result.changes.some(entry => record(entry)?.sensitive === true));
        publish({ state: "confirmed", hash, ...(canUndo && { undo: configWrite(fieldOf(path), before) }) });
      }
    } finally {
      const receipt = intent.receipt.peek();
      if (!receipt || this.connectionReceiptState(receipt) !== "readback") this.releaseAttempt(attempt);
    }
  }

  /** The last accepted page decides (#532): a hint re-read changes nothing; a failed read or another owner does. */
  loadedConnections(instance: string) {
    const read = this.read.value;
    const loaded = instance === this.acceptedInstance ? read.value?.loaded : undefined;
    return {
      loaded,
      status: loaded && lastAcceptedPage(read) && this.settingsPublishedOwner === this.settingsOwner.value ? "ready" as const
        : read.loading ? "pending" as const : "unavailable" as const,
    };
  }

  /**
   * A connection's kind for display, from the last accepted read until the next one replaces it (also across a
   * Core restart or a failed read); undefined until a read names the connection. Lists and submitting stay on
   * `loadedConnections(instance)`.
   */
  connectionKind(name: string): ConnectionKind | undefined {
    return readLoadedConnections(this.read.value.value?.loaded).kinds.get(name);
  }

  /** Settings, the open Conversation and its model picker share one snapshot and read lifetime. */
  ensure(): void {
    if (this.shown) return;
    this.shown = true;
    void this.refresh();
  }

  /** Nobody is looking: the read stops. A write already sent finishes. */
  leave(): void {
    if (!this.shown) return;
    this.shown = false;
    this.session++;
    if (!this.currentSlot.peek()?.pending) this.currentSlot.value = undefined;
    if (!this.detachedSlot.peek()?.pending) this.detachedSlot.value = undefined;
    this.commandDraft.value = undefined;
    const presented = this.presentedConfirmation.peek();
    if (presented) this.closeConnectionAction(presented.intent);
    if (this.confirmation) this.fieldSaving.value = false;
    this.confirmation = undefined;
    this.pendingField.value = undefined;
    this.lastSaved.value = undefined;
    this.fieldError.value = undefined;
    this.changedElsewhere.value = undefined;
    this.inFlight?.cancel();
    this.inFlight = undefined;
    this.readAgain = false;
    if (this.read.peek().loading) this.read.value = { ...this.read.peek(), loading: false };
  }

  settleLoadedConnections() { return this.inFlight ? this.publication : undefined; }

  private refresh(): void {
    if (this.inFlight) {
      this.readAgain = true;
      return;
    }
    this.publication = this.readConnections();
  }

  private async readConnections(): Promise<void> {
    const cancel = (this.inFlight = new Cancel());
    do {
      this.readAgain = false;
      this.read.value = { ...this.read.peek(), loading: true };
      const instance = this.configInstance;
      const settingsOwner = this.settingsOwner.peek();
      const generation = this.connectionGeneration.peek();
      const out = await this.ops.configGet({ cancel });
      if (cancel.cancelled) return;
      if (generation !== this.connectionGeneration.peek() || settingsOwner !== this.settingsOwner.peek()) {
        if (!this.readAgain) this.read.value = { ...this.read.peek(), loading: false };
        continue;
      }
      if (out.ok) {
        const value = readConfigFacts(out.value);
        this.acceptedInstance = instance;
        this.settingsPublishedOwner = settingsOwner;
        const hash = value.file.contentHash;
        batch(() => {
          this.read.value = { loading: false, value, error: undefined };
          this.retireOpeningIntents();
        });
        const saved = this.lastSaved.peek();
        if (saved && hash !== saved.hash) this.lastSaved.value = undefined;
        const pending = this.confirmation;
        if (pending && pending.instance === instance && hash !== pending.expected) {
          pending.observed = hash;
          this.confirmWrite();
        }
      } else {
        batch(() => {
          this.read.value = { ...this.read.peek(), loading: false, error: out.error };
          this.retireOpeningIntents();
        });
      }
      const slot = this.currentSlot.peek();
      const attempt = slot?.pending ? slot.attempt : undefined;
      const receipt = attempt?.intent.receipt.peek();
      if (attempt && receipt?.state === "confirmed" && this.connectionReceiptState(receipt) !== "readback") this.releaseAttempt(attempt);
    } while (!cancel.cancelled && this.readAgain);
    if (this.inFlight === cancel) this.inFlight = undefined;
  }

  /** Save a single setting using the same write/read path as a model pair. */
  async saveField(path: readonly string[], raw: string, kind: ConfigKind | "secret" | "secret-json"): Promise<void> {
    if (this.fieldSaving.peek()) return;
    const field = fieldOf(path);
    const sensitive = kind === "secret" || kind === "secret-json";
    if (sensitive && !raw) return;
    const before = valueAt(this.read.peek().value?.file.values, path);
    const parsed = settingValue(raw, kind);
    if (!parsed.ok) { this.fieldError.value = { field, reason: parsed.error }; return; }
    const { value } = parsed;
    if (!sensitive && same(before, value)) return;
    await this.writeSetting(path, [configWrite(field, value)], !sensitive && !isHidden(before));
  }

  async saveModelPair(connectionPath: readonly string[], modelPath: readonly string[], connection: string, model: string): Promise<void> {
    if (isHidden(connection) || isHidden(model)) return;
    const values = this.read.peek().value?.file.values;
    if (valueAt(values, connectionPath) === connection && valueAt(values, modelPath) === model) return;
    await this.writeSetting(connectionPath, [configWrite(fieldOf(connectionPath), connection), configWrite(fieldOf(modelPath), model)], true, [connectionPath, modelPath]);
  }

  async removeField(path: readonly string[]): Promise<void> {
    await this.writeSetting(path, [{ field: fieldOf(path) }], false);
  }

  private reserveGuardedWrite() {
    const read = this.read.peek();
    if (this.fieldSaving.peek() || this.currentSlot.peek()?.pending || read.error || !read.value?.file.valid) return;
    this.fieldSaving.value = true;
    return read.value.file;
  }

  async applyChanges(hash: string, changes: readonly ConfigWrite[]): Promise<ConfigWriteOutcome> {
    if (this.read.peek().value?.file.contentHash !== hash || !changes.length) return { kind: "not-submitted" };
    return this.writeSetting(["connections.share"], [...changes], false, undefined, true);
  }

  async undoLast(): Promise<void> {
    const saved = this.lastSaved.peek();
    if (saved?.undo.length) await this.writeSetting(saved.path, saved.undo, false);
  }

  private async writeSetting(path: readonly string[], changes: ConfigWrite[], undoable: boolean, paths = [path], reportOutcome = false, dispatch?: DispatchHooks, onConfirmed?: () => void): Promise<ConfigWriteOutcome> {
    const file = this.reserveGuardedWrite();
    if (!file) return { kind: "not-submitted" };
    const field = fieldOf(path);
    const previous = paths.map((key) => configWrite(fieldOf(key), valueAt(file.values, key)));
    const undo = undoable && previous.every((change) => !isHidden(change.value)) ? previous : [];
    const session = this.session;
    const pending: NonNullable<ConfigEditor["confirmation"]> = { field, expected: file.contentHash, instance: this.acceptedInstance, onConfirmed };
    this.confirmation = pending;
    this.pendingField.value = field;
    this.lastSaved.value = undefined;
    this.fieldError.value = undefined;
    this.changedElsewhere.value = undefined;
    try {
      const out = await (dispatch ? this.ops.configSet(file.contentHash, changes, undefined, dispatch) : this.ops.configSet(file.contentHash, changes));
      if (!this.shown || session !== this.session || this.confirmation !== pending || this.configInstance !== pending.instance) return { kind: "refused" };
      if (!out.ok) {
        if (!reportOutcome) this.fieldError.value = { field, reason: out.error.message };
        return { kind: "refused", error: out.error };
      }
      if (out.value.written === false) return { kind: "refused" };
      const hash = out.value.content_hash;
      if (typeof hash !== "string" || !hash) return { kind: "refused" };
      const changed = Array.isArray(out.value.changes) ? out.value.changes.map(record).filter((change) => changes.some(({ field }) => change?.field === field)) : [];
      const exact = changed.map((change) => change?.restart_required).filter((value): value is boolean => typeof value === "boolean");
      const restartRequired = exact.length ? exact.some(Boolean) : typeof out.value.restart_required === "boolean" ? out.value.restart_required : undefined;
      pending.saved = { hash, field, path, restartRequired, undo: changed.some((change) => change?.sensitive === true) ? [] : undo };
      this.confirmWrite();
      return { kind: "admitted", hash };
    } finally {
      if (this.confirmation === pending && !pending.saved) {
        this.confirmation = undefined;
        this.pendingField.value = undefined;
        this.fieldSaving.value = false;
      }
    }
  }
}

/** How a value reads in a row. Hidden values never get here. */
export const showConfigValue = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));
