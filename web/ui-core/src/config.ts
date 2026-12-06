// Settings editing: `config.get` and `config.set` (#266). Needs an owner newer than v0.10.0, so it
// sits behind a capability. Only fields the person changed are sent. Nothing the owner hid is ever
// sent back: a value containing the placeholder never becomes a change, here or on the owner.
import { batch, signal, type Signal } from "@preact/signals-core";
import { Cancel, type DispatchHooks, type OpError, type Operations, type TestFailureClass } from "../../data/src";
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

const parseInt10 = (raw: string): number | undefined => {
  if (!/^-?\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : undefined;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

type ConfigWriteOutcome = { kind: "admitted"; hash: string } | { kind: "refused"; error?: OpError; unconfirmed?: boolean } | { kind: "not-submitted" };
export type FieldDisposition = "preserve" | "confirmed" | "unconfirmed";

/** A refused-before-send draft is reusable; consuming a draft never keeps its secret. */
export function settleSecretDraft(raw: string, outcome: FieldDisposition): string {
  return outcome === "preserve" ? raw : "";
}

type ConfigWrite = { field: string; value?: unknown };
const configWrite = (field: string, value: unknown): ConfigWrite => value === undefined ? { field } : { field, value };

type ConnectionOperation = "check" | "clear" | "remove" | "edit" | "undo";
export type ConnectionIntent = { kind: ConnectionOperation; name: string; scope: object; basis: unknown; field?: string; saved?: SavedSetting };
export type ConnectionDecision = { intent: ConnectionIntent; reason?: never } | { intent?: never; reason: MessageKey };

type ConnectionLease = { intent: ConnectionIntent; phase: "queued" | "sent" | "retired"; replaced?: boolean };
type DispatchRefusal = { kind: "dispatch-refused"; reason: string };
type AttemptOutcome = { kind: "expired" } | DispatchRefusal | { kind: "sent" };
type RemovalOutcome = "removed" | "required" | "failed" | "unconfirmed" | "expired" | DispatchRefusal;
type ConnectionFeedback = { action: "check" | "clear"; name: string; state: "testing" | "ok" | "failed" | "clearing" | "cleared" | "unconfirmed" | "testUnavailable"; failure?: TestFailureClass; reason?: string; status?: number | undefined };

type ConfigReply = Awaited<ReturnType<Operations["configGet"]>>;
type ConfigPublication = (request: { cancel: Cancel; selectedInstance: string }, accept: (reply: ConfigReply) => void) => void;

export class ConfigEditor {
  readonly read: Signal<ConfigRead> = signal({ loading: false, value: undefined, error: undefined });
  private readonly feedback = signal<{ intent: ConnectionIntent; value: ConnectionFeedback }>();
  private readonly activeConnectionLease = signal<ConnectionLease>();
  getConnectionFeedback(name: string) {
    const feedback = this.feedback.value;
    return feedback?.intent.name === name && this.matchesConnectionProvenance(feedback.intent) ? feedback.value : undefined;
  }

  readonly lastSaved: Signal<SavedSetting | undefined> = signal(undefined);
  readonly fieldError: Signal<{ field: string; reason: string; preserveDraft?: boolean } | undefined> = signal(undefined);
  readonly fieldSaving: Signal<boolean> = signal(false);
  private inFlight?: Cancel;
  private readAgain = false;
  readonly pendingField: Signal<string | undefined> = signal(undefined);
  private shown = false;
  private session = 0;
  readonly changedElsewhere = signal<string | undefined>(undefined);
  private fileWrite?: object;
  private confirmation?: { reservation: object; field: string; expected: string; observed?: string; saved?: SavedSetting };

  /** A config mark or resync invalidates the shared configuration snapshot. */
  configChanged(): void {
    if (this.shown) void this.refresh();
  }

  private confirmWrite(): void {
    const pending = this.confirmation;
    if (!pending?.saved || pending.observed === undefined) return;
    this.confirmation = undefined;
    if (pending.observed === pending.saved.hash && this.read.peek().value?.file.contentHash === pending.saved.hash) {
      this.lastSaved.value = pending.saved;
    } else this.changedElsewhere.value = pending.field;
    this.pendingField.value = undefined;
    this.releaseFileWrite(pending.reservation);
  }

  private pendingInstance: string | undefined;
  private readonly authority = signal<{ instance?: string; edit: boolean; check: boolean }>({ edit: false, check: false });
  private acceptedScope?: object;
  private readonly scopeRevision = signal(0);
  get connectionScopeRevision() { return this.scopeRevision.value; }
  readonly pendingRestart = signal<readonly string[]>([]);

  observeInstance(instance: string | undefined, edit: boolean, check: boolean): void {
    const scope = this.authority.peek();
    if (scope.instance === instance && scope.edit === edit && scope.check === check) return;
    batch(() => {
      this.authority.value = { instance, edit, check };
      this.scopeRevision.value++;
      this.pendingInstance = instance;
      this.pendingRestart.value = [];
      this.acceptedScope = undefined;
      this.session++;
      this.confirmation = undefined;
      this.pendingField.value = undefined;
      this.fileWrite = undefined;
      this.fieldSaving.value = false;
      this.lastSaved.value = undefined;
      this.fieldError.value = undefined;
      this.changedElsewhere.value = undefined;
      this.feedback.value = undefined;
      this.activeConnectionLease.value = undefined;
      this.inFlight?.cancel();
      this.inFlight = undefined;
      this.readAgain = false;
      this.read.value = { ...this.read.peek(), loading: !!instance && edit, error: undefined };
      if (this.shown && instance && edit) void this.refresh();
    });
  }

  private connectionTarget(kind: ConnectionOperation, name: string, field?: string): ConnectionDecision {
    const scope = this.authority.value;
    const { value, error } = this.read.value;
    if (!scope.instance || !scope.edit) return { reason: "config.connectionUnavailable" };
    if (kind === "check" && !scope.check) return { reason: "config.action.testUnavailable" };
    if (error) return { reason: "config.readonlyError" };
    if (this.acceptedScope !== scope || !value) return { reason: "config.connectionWaiting" };
    const loaded = valueAt(value.loaded.values, ["connections", name]);
    const file = valueAt(value.file.values, ["connections", name]);
    if ((kind === "check" || kind === "clear") ? !loaded && !file : !file) return { reason: "config.connectionMissing" };
    if (kind === "clear" && value.loaded.credentialSource?.[name] !== "stored") return { reason: "config.connectionNoSavedKey" };
    if (kind !== "check" && kind !== "clear" && (!value.file.valid || !value.file.contentHash)) return { reason: "config.fileUnavailable" };
    if (kind === "remove" && [value.file.values, value.loaded.values].some(values => [valueAt(values, ["default_connection"]), valueAt(values, ["embedding", "connection"])].includes(name))) return { reason: "config.connectionInUse" };
    return { intent: { kind, name, scope, basis: this.connectionBasis(kind, name, value), field } };
  }

  private connectionBasis(kind: ConnectionOperation, name: string, value: ConfigFacts) {
    if (kind !== "check" && kind !== "clear") return value.file.contentHash;
    const loaded = valueAt(value.loaded.values, ["connections", name]);
    const file = valueAt(value.file.values, ["connections", name]);
    return [loaded, file, ...(kind === "check" ? [value.loaded.credentialSource?.[name]] : [])];
  }

  // Read status governs admission, not the identity of the last accepted target.
  matchesConnectionProvenance(intent: ConnectionIntent) {
    const scope = this.authority.value;
    const value = this.read.value.value;
    return scope === intent.scope && this.acceptedScope === scope && !!value && same(this.connectionBasis(intent.kind, intent.name, value), intent.basis);
  }

  connectionAdmission(kind: ConnectionOperation, name: string, path?: readonly string[]): ConnectionDecision {
    const target = this.connectionTarget(kind, name, path && fieldOf(path));
    if (!target.intent) return target;
    if (this.activeConnectionLease.value || this.fieldSaving.value) return { reason: "activity.actionPending" };
    if (kind === "undo") {
      const saved = this.lastSaved.value;
      if (!saved || saved.path[1] !== name || saved.field !== target.intent.field || !saved.undo.length) return { reason: "config.connectionExpired" };
      return { intent: { ...target.intent, saved } };
    }
    return target;
  }

  private qualifiesConnection(intent: ConnectionIntent) {
    return this.matchesConnectionProvenance(intent) && !!this.connectionTarget(intent.kind, intent.name, intent.field).intent;
  }

  connectionConfirmation(intent: ConnectionIntent): { expired: boolean; reason?: MessageKey } {
    const target = this.connectionTarget(intent.kind, intent.name);
    if (!this.matchesConnectionProvenance(intent) || (!target.intent && target.reason !== "config.readonlyError")) return { expired: true, reason: "config.connectionExpired" };
    return { expired: false, reason: this.connectionAdmission(intent.kind, intent.name).reason };
  }

  establishConnectionIntent(intent: ConnectionIntent): boolean {
    return this.qualifiesConnection(intent) && (intent.kind !== "undo" || !!intent.saved && intent.saved === this.lastSaved.peek()) && !this.activeConnectionLease.peek() && !this.fieldSaving.peek();
  }

  private beginConnection(intent: ConnectionIntent) {
    if (!this.establishConnectionIntent(intent)) return;
    const lease: ConnectionLease = { intent, phase: "queued" };
    this.activeConnectionLease.value = lease;
    return lease;
  }

  private releaseConnection(lease: ConnectionLease) {
    if (this.activeConnectionLease.peek() === lease) this.activeConnectionLease.value = undefined;
  }

  private dispatchConnection(lease: ConnectionLease): DispatchHooks {
    return { selectedInstance: this.authority.peek().instance,
      canSend: () => this.activeConnectionLease.peek() === lease && lease.phase === "queued" && this.qualifiesConnection(lease.intent),
      onSent: () => { lease.phase = "sent"; } };
  }

  private settleAttempt(lease: ConnectionLease, error?: OpError): AttemptOutcome {
    if (lease.phase === "sent") return { kind: "sent" };
    if (lease.phase === "retired" || !this.matchesConnectionProvenance(lease.intent)) return { kind: "expired" };
    return { kind: "dispatch-refused", reason: error?.message ?? "Command was not sent" };
  }

  private settleConnectionFeedback(lease: ConnectionLease, value: ConnectionFeedback, outcome: AttemptOutcome) {
    if (this.activeConnectionLease.peek() !== lease) return;
    batch(() => {
      this.feedback.value = outcome.kind !== "expired" && !lease.replaced && this.matchesConnectionProvenance(lease.intent)
        ? { intent: lease.intent, value: outcome.kind === "dispatch-refused" ? { action: value.action, name: value.name, state: lease.intent.kind === "check" ? "testUnavailable" : "failed", reason: outcome.reason } : value }
        : undefined;
      this.releaseConnection(lease);
    });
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

  constructor(private readonly ops: Pick<Operations, "configGet" | "configSet" | "connectionTest" | "credentialsClear">,
    private readonly requestConfig: ConfigPublication = (request, accept) => { void ops.configGet(request).then(accept); }) {}

  testConnection(intent: ConnectionIntent): Promise<void> | undefined {
    const lease = intent.kind === "check" && this.beginConnection(intent);
    if (!lease) return;
    const { name } = intent;
    this.feedback.value = { intent, value: { action: "check", name, state: "testing" } };
    return this.ops.connectionTest({ connection: name }, this.dispatchConnection(lease)).then(result => {
      this.settleConnectionFeedback(lease, !result.ok ? { action: "check", name, state: "testUnavailable" }
        : result.value.ok === true ? { action: "check", name, state: "ok" }
        : { action: "check", name, state: "failed", failure: result.value.failure?.kind ?? "other", status: result.value.httpStatus }, this.settleAttempt(lease, result.ok ? undefined : result.error));
    });
  }

  clearCredential(intent: ConnectionIntent): Promise<AttemptOutcome> | undefined {
    const lease = intent.kind === "clear" && this.beginConnection(intent);
    if (!lease) return;
    const { name } = intent;
    this.feedback.value = { intent, value: { action: "clear", name, state: "clearing" } };
    return this.ops.credentialsClear(name, undefined, this.dispatchConnection(lease)).then(result => {
      const uncertain = !result.ok && (result.error.kind === "unconfirmed" || result.error.kind === "connection_lost");
      const outcome = this.settleAttempt(lease, result.ok ? undefined : result.error);
      this.settleConnectionFeedback(lease, { action: "clear", name, state: result.ok ? "cleared" : uncertain ? "unconfirmed" : "failed" }, outcome);
      return outcome;
    });
  }

  /** Settings and the Conversation model picker share one snapshot and read lifetime. */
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
    if (this.confirmation?.saved) this.releaseFileWrite(this.confirmation.reservation);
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

  private refresh(): void {
    if (this.inFlight) {
      this.readAgain = true;
      return;
    }
    const scope = this.authority.peek();
    if (!scope.instance || !scope.edit) return;
    const cancel = (this.inFlight = new Cancel());
    this.readAgain = false;
    this.read.value = { ...this.read.peek(), loading: true };
    this.requestConfig({ cancel, selectedInstance: scope.instance }, out => {
      if (!this.settleConfigPublication(cancel, scope, out)) return;
      this.inFlight = undefined;
      if (this.readAgain) this.refresh();
    });
  }

  private settleConfigPublication(cancel: Cancel, scope: object, out: ConfigReply) {
    if (cancel.cancelled || this.inFlight !== cancel || scope !== this.authority.peek()) return false;
    batch(() => {
      if (out.ok) {
        const value = readConfigFacts(out.value);
        const hash = value.file.contentHash;
        this.acceptedScope = scope;
        this.read.value = { loading: false, value, error: undefined };
        const saved = this.lastSaved.peek();
        if (saved && hash !== saved.hash) this.lastSaved.value = undefined;
        const pending = this.confirmation;
        if (pending && hash !== pending.expected) {
          pending.observed = hash;
          this.confirmWrite();
        }
      } else {
        this.read.value = { ...this.read.peek(), loading: false, error: out.error };
      }
      if (out.ok) {
        const lease = this.activeConnectionLease.peek();
        if (lease?.phase === "queued" && !this.qualifiesConnection(lease.intent)) lease.phase = "retired";
        if (lease?.phase === "sent" && !this.matchesConnectionProvenance(lease.intent)) lease.replaced = true;
        const feedback = this.feedback.peek();
        if (feedback && !this.matchesConnectionProvenance(feedback.intent)) this.feedback.value = undefined;
      }
    });
    return true;
  }

  /** Save a single setting using the same write/read path as a model pair. */
  async saveField(path: readonly string[], raw: string, kind: ConfigKind | "secret" | "secret-json", intent?: ConnectionIntent): Promise<FieldDisposition> {
    if (!this.admitField(path, intent)) return "preserve";
    if (this.fieldSaving.peek()) return "preserve";
    const field = fieldOf(path);
    const sensitive = kind === "secret" || kind === "secret-json";
    if (sensitive && !raw) return "preserve";
    const before = valueAt(this.read.peek().value?.file.values, path);
    let value: unknown = raw;
    let error: string | undefined;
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
    if (error) { this.fieldError.value = { field, reason: error }; return "preserve"; }
    if (!sensitive && same(before, value)) return "preserve";
    const result = await this.writeSetting(path, [configWrite(field, value)], !sensitive && !isHidden(before), undefined, false, intent);
    return result.kind === "admitted" ? "confirmed" : result.kind === "refused" && result.unconfirmed ? "unconfirmed" : "preserve";
  }

  async saveModelPair(connectionPath: readonly string[], modelPath: readonly string[], connection: string, model: string): Promise<void> {
    if (isHidden(connection) || isHidden(model)) return;
    const values = this.read.peek().value?.file.values;
    if (valueAt(values, connectionPath) === connection && valueAt(values, modelPath) === model) return;
    await this.writeSetting(connectionPath, [configWrite(fieldOf(connectionPath), connection), configWrite(fieldOf(modelPath), model)], true, [connectionPath, modelPath]);
  }

  private admitField(path: readonly string[], intent?: ConnectionIntent) {
    return path[0] !== "connections" || !!intent && intent.kind === "edit" && intent.name === path[1] && intent.field === fieldOf(path) && this.establishConnectionIntent(intent);
  }

  async removeField(path: readonly string[], intent?: ConnectionIntent): Promise<void> {
    if (!this.admitField(path, intent)) return;
    await this.writeSetting(path, [{ field: fieldOf(path) }], false, undefined, false, intent);
  }

  private reserveGuardedWrite(reservation: object) {
    const read = this.read.peek();
    if (this.acceptedScope !== this.authority.peek() || this.fieldSaving.peek() || read.error || !read.value?.file.valid) return;
    this.fileWrite = reservation;
    this.fieldSaving.value = true;
    return read.value.file;
  }

  private releaseFileWrite(reservation: object) {
    if (this.fileWrite !== reservation) return;
    this.fileWrite = undefined;
    this.fieldSaving.value = false;
  }

  removeConnection(intent: ConnectionIntent): Promise<RemovalOutcome> | undefined {
    const lease = intent.kind === "remove" && this.beginConnection(intent);
    if (!lease) return;
    const { name } = intent;
    const file = this.reserveGuardedWrite(lease);
    if (!file) { this.releaseConnection(lease); return; }
    return this.ops.configSet(file.contentHash, [{ field: fieldOf(["connections", name]) }], undefined, this.dispatchConnection(lease)).then(out => {
      const attempt = this.settleAttempt(lease, out.ok ? undefined : out.error);
      if (attempt.kind === "expired") return "expired";
      if (attempt.kind !== "sent") return attempt;
      if (!out.ok && out.error.kind === "unconfirmed") return "unconfirmed";
      if (out.ok) return out.value.written === true ? "removed" : "failed";
      const error = out.error;
      if (error.kind === "owner" && error.code === "config_invalid"
        && error.message === "Cannot remove the default or embedding connection"
        && record(error.details)?.written === false) return "required";
      return "failed";
    }).finally(() => batch(() => { this.releaseFileWrite(lease); this.releaseConnection(lease); }));
  }

  async applyChanges(hash: string, changes: readonly ConfigWrite[]): Promise<ConfigWriteOutcome> {
    if (this.read.peek().value?.file.contentHash !== hash || !changes.length) return { kind: "not-submitted" };
    return this.writeSetting(["connections.share"], [...changes], false, undefined, true);
  }

  async undoLast(intent?: ConnectionIntent): Promise<void> {
    if (intent) {
      if (intent.kind === "undo" && intent.saved) await this.writeSetting(intent.saved.path, intent.saved.undo, false, undefined, false, intent);
      return;
    }
    const saved = this.lastSaved.peek();
    if (saved?.path[0] !== "connections" && saved?.undo.length) await this.writeSetting(saved.path, saved.undo, false);
  }

  private async writeSetting(path: readonly string[], changes: ConfigWrite[], undoable: boolean, paths = [path], reportOutcome = false, intent?: ConnectionIntent): Promise<ConfigWriteOutcome> {
    const lease = intent && this.beginConnection(intent);
    if (intent && !lease) return { kind: "not-submitted" };
    const reservation = lease || {};
    const file = this.reserveGuardedWrite(reservation);
    if (!file) {
      if (lease) this.releaseConnection(lease);
      return { kind: "not-submitted" };
    }
    const field = fieldOf(path);
    const previous = paths.map((key) => configWrite(fieldOf(key), valueAt(file.values, key)));
    const undo = undoable && previous.every((change) => !isHidden(change.value)) ? previous : [];
    const session = this.session;
    const scope = this.authority.peek();
    const pending: NonNullable<ConfigEditor["confirmation"]> = { reservation, field, expected: file.contentHash };
    this.confirmation = pending;
    this.pendingField.value = field;
    this.lastSaved.value = undefined;
    this.fieldError.value = undefined;
    this.changedElsewhere.value = undefined;
    try {
      let sent = false;
      const out = await this.ops.configSet(file.contentHash, changes, undefined, lease ? this.dispatchConnection(lease) : { selectedInstance: scope.instance, canSend: () => this.fileWrite === reservation && scope === this.authority.peek() && this.read.peek().value?.file.contentHash === file.contentHash, onSent() { sent = true; } });
      const uncertain = !out.ok && (lease ? lease.phase === "sent" : sent) && (out.error.kind === "unconfirmed" || out.error.kind === "connection_lost");
      if (!this.shown || session !== this.session) return { kind: "refused", unconfirmed: uncertain };
      if (lease) {
        const attempt = this.settleAttempt(lease, out.ok ? undefined : out.error);
        if (attempt.kind === "expired") { this.changedElsewhere.value = field; return { kind: "not-submitted" }; }
        if (attempt.kind === "dispatch-refused") {
          this.lastSaved.value = intent?.saved;
          this.fieldError.value = { field, reason: attempt.reason, preserveDraft: true };
          return { kind: "refused", error: out.ok ? undefined : out.error };
        }
      }
      if (!out.ok) {
        if (!reportOutcome && !lease?.replaced) this.fieldError.value = { field, reason: uncertain ? "write-unconfirmed" : out.error.message };
        return { kind: "refused", error: out.error, unconfirmed: uncertain };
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
      if (lease) this.releaseConnection(lease);
      if (this.confirmation === pending && !pending.saved) {
        this.confirmation = undefined;
        this.pendingField.value = undefined;
      }
      if (!pending.saved) this.releaseFileWrite(reservation);
    }
  }
}

/** How a value reads in a row. Hidden values never get here. */
export const showConfigValue = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));
