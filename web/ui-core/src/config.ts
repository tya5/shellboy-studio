// Settings editing: `config.get` and `config.set` (#266). Needs an owner newer than v0.10.0, so it
// sits behind a capability. Only fields the person changed are sent. Nothing the owner hid is ever
// sent back: a value containing the placeholder never becomes a change, here or on the owner.
import { signal, type Signal } from "@preact/signals-core";
import { Cancel, type OpError, type Operations, type TestFailureClass, type AgentCheckFacts, type AgentReplyResult, type DispatchHooks } from "../../data/src";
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
  settingsPrecondition?: string;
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
    ...(typeof raw.settings_precondition === "string" && raw.settings_precondition.trim() ? { settingsPrecondition: raw.settings_precondition } : {}),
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

type ConfigWriteOutcome = { kind: "admitted"; hash: string } | { kind: "refused"; error?: OpError } | { kind: "not-submitted" };
type ConfigWrite = { field: string; value?: unknown };
const configWrite = (field: string, value: unknown): ConfigWrite => value === undefined ? { field } : { field, value };

export class ConfigEditor {
  readonly read: Signal<ConfigRead> = signal({ loading: false, value: undefined, error: undefined });
  readonly connectionAction: Signal<{ name: string; state: "testing" | "ok" | "failed" | "clearing" | "cleared" | "unconfirmed" | "testUnavailable"; failure?: TestFailureClass; status?: number | undefined } | undefined> = signal(undefined);
  readonly lastSaved: Signal<SavedSetting | undefined> = signal(undefined);
  readonly fieldError: Signal<{ field: string; reason: string } | undefined> = signal(undefined);
  readonly fieldSaving: Signal<boolean> = signal(false);
  private inFlight?: Cancel;
  private readAgain = false;
  readonly pendingField: Signal<string | undefined> = signal(undefined);
  private shown = false;
  private session = 0;
  readonly changedElsewhere = signal<string | undefined>(undefined);
  private confirmation?: { field: string; expected: string; instance: string | undefined; observed?: string; saved?: SavedSetting; onConfirmed?: () => void };

  private readonly connectionGeneration = signal(0);
  private connectionPublished = -1;

  /** A config mark or resync invalidates the shared configuration snapshot. */
  configChanged(): void {
    this.connectionGeneration.value++;
    this.agentAction.value = undefined;
    this.retireUnsentReply();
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

  constructor(private readonly ops: Pick<Operations, "configGet" | "configSet" | "agentConnectionTest" | "agentTryReply" | "connectionTest" | "credentialsClear">) {}

  readonly agentAction = signal<{ name: string; hash: string; state: "checking" | "unavailable" | "refused" | AgentCheckFacts }>();
  readonly agentReply = signal<{ instance: string; name: string; state: "pending" | AgentReplyResult; sent: boolean }>();
  private retireUnsentReply(): void {
    const reply = this.agentReply.peek();
    if (reply?.state === "pending" && !reply.sent) this.agentReply.value = undefined;
  }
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
    this.agentReply.value = undefined;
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
    this.agentAction.value = undefined;
    this.retireUnsentReply();
  }
  agentDraftOwner(): string | undefined { return this.agentContext.value?.instance; }
  agentNameOccupied(name: string): boolean {
    return !!name && valueAt(this.read.value.value?.file.values, ["connections", name]) !== undefined;
  }
  agentWritable(hash: string): boolean {
    const context = this.agentContext.value;
    const read = this.read.value;
    return !!context && this.acceptedInstance === context.instance && !read.loading && !read.error
      && read.value?.file.valid === true && read.value.file.contentHash === hash;
  }
  async saveAgent(name: string, argv: string[], hash: string, adding: boolean, owner: string | undefined, onConfirmed?: () => void) {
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

  agentReady(name: string, hash: string): boolean {
    const read = this.read.value;
    const context = this.agentContext.value;
    return !!context && this.acceptedInstance === context.instance
      && !read.loading && !read.error && read.value?.file.contentHash === hash
      && valueAt(read.value.loaded.values, ["connections", name, "kind"]) === "agent"
      && valueAt(read.value.file.values, ["connections", name, "kind"]) === "agent";
  }
  agentCwdSupported(name: string): boolean | undefined {
    const receipt = this.agentAction.value;
    return receipt?.name === name && typeof receipt.state === "object" && receipt.state.launchable
      && receipt.state.protocolSupported && this.agentReady(name, receipt.hash) ? receipt.state.cwdChange : undefined;
  }
  async checkAgent(name: string, hash: string): Promise<void> {
    if (!this.agentReady(name, hash) || (this.agentAction.peek()?.state === "checking" || this.agentReply.peek()?.state === "pending")) return;
    const context = this.agentContext.peek();
    if (!context) return;
    const pending = { name, hash, state: "checking" as const };
    this.agentAction.value = pending;
    const result = await this.ops.agentConnectionTest(name, { selectedInstance: context.instance, canSend: () => this.agentAction.peek() === pending && this.agentReady(name, hash), onSent: () => {} });
    if (this.agentAction.peek() !== pending) return;
    this.agentAction.value = this.agentReady(name, hash)
      ? { ...pending, state: result.ok ? result.value : result.error.kind === "owner" ? "refused" : "unavailable" } : undefined;
  }

  async tryAgentReply(name: string, hash: string): Promise<void> {
    const context = this.agentContext.peek();
    const handshake = this.agentAction.peek();
    if (!context || !this.agentReady(name, hash) || handshake?.name !== name || handshake.hash !== hash
      || typeof handshake.state !== "object" || !handshake.state.launchable || !handshake.state.protocolSupported
      || this.agentReply.peek()?.state === "pending") return;
    const pending = { instance: context.instance, name, state: "pending" as const, sent: false };
    this.agentReply.value = pending;
    const result = await this.ops.agentTryReply(name, {
      selectedInstance: context.instance,
      canSend: () => this.agentReply.peek() === pending && this.agentAction.peek() === handshake && this.agentReady(name, hash),
      onSent: () => { pending.sent = true; },
    });
    if (this.agentReply.peek() !== pending) return;
    this.agentReply.value = { ...pending,
      state: result.ok ? result.value : pending.sent && result.error.kind !== "owner" ? "uncertain" : "failed",
    };
  }

  async testConnection(name: string): Promise<void> {
    if (["testing", "clearing"].includes(this.connectionAction.peek()?.state ?? "")) return;
    this.connectionAction.value = { name, state: "testing" };
    const result = await this.ops.connectionTest({ connection: name });
    this.connectionAction.value = !result.ok ? { name, state: "testUnavailable" }
      : result.value.ok === true ? { name, state: "ok" }
      : { name, state: "failed", failure: result.value.failure?.kind ?? "other", status: result.value.httpStatus };
  }

  async clearCredential(name: string): Promise<void> {
    if (["testing", "clearing"].includes(this.connectionAction.peek()?.state ?? "")) return;
    this.connectionAction.value = { name, state: "clearing" };
    const result = await this.ops.credentialsClear(name);
    const uncertain = !result.ok && (result.error.kind === "unconfirmed" || result.error.kind === "connection_lost");
    this.connectionAction.value = { name, state: result.ok ? "cleared" : uncertain ? "unconfirmed" : "failed" };
  }

  loadedConnections(instance: string) {
    const read = this.read.value;
    const current = this.connectionGeneration.value;
    const loaded = instance === this.acceptedInstance ? read.value?.loaded : undefined;
    return {
      loaded,
      status: loaded && !read.error && this.connectionPublished === current ? "ready" as const
        : read.loading ? "pending" as const : "unavailable" as const,
    };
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

  private async refresh(): Promise<void> {
    if (this.inFlight) {
      this.readAgain = true;
      return;
    }
    const cancel = (this.inFlight = new Cancel());
    do {
      this.readAgain = false;
      this.read.value = { ...this.read.peek(), loading: true };
      const instance = this.configInstance;
      const generation = this.connectionGeneration.peek();
      const out = await this.ops.configGet({ cancel });
      if (cancel.cancelled) return;
      if (generation !== this.connectionGeneration.peek()) continue;
      if (out.ok) {
        this.connectionPublished = generation;
        const value = readConfigFacts(out.value);
        this.acceptedInstance = instance;
        const hash = value.file.contentHash;
        this.read.value = { loading: false, value, error: undefined };
        const saved = this.lastSaved.peek();
        if (saved && hash !== saved.hash) this.lastSaved.value = undefined;
        const pending = this.confirmation;
        if (pending && pending.instance === instance && hash !== pending.expected) {
          pending.observed = hash;
          this.confirmWrite();
        }
      } else {
        this.read.value = { ...this.read.peek(), loading: false, error: out.error };
      }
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
    if (error) { this.fieldError.value = { field, reason: error }; return; }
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
    if (this.fieldSaving.peek() || read.error || !read.value?.file.valid) return;
    this.fieldSaving.value = true;
    return read.value.file;
  }

  async removeConnection(name: string): Promise<"removed" | "required" | "failed" | "unconfirmed"> {
    const file = this.reserveGuardedWrite();
    if (!file) return "failed";
    try {
      const out = await this.ops.configSet(file.contentHash, [{ field: fieldOf(["connections", name]) }]);
      if (out.ok) return out.value.written === true ? "removed" : "failed";
      const error = out.error;
      if (error.kind === "unconfirmed") return "unconfirmed";
      // Pinned Core has no dedicated discriminator for the running-use refusal.
      if (error.kind === "owner" && error.code === "config_invalid"
        && error.message === "Cannot remove the default or embedding connection"
        && record(error.details)?.written === false) return "required";
      return "failed";
    } finally {
      this.fieldSaving.value = false;
    }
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
