// Wire adapter for the adopted Shellboy #269 protocol. Secret values are write-only.

export type Dialect = "responses" | "chat_completions" | "anthropic_messages";

/** What a failed test can say, in the owner's classes. Anything unknown becomes `other`. */
export type TestFailureClass = "auth" | "url" | "unreachable" | "timeout" | "tls" | "rate_limit" | "server" | "other";

export interface TestCandidate {
  baseUrl: string;
  api: Dialect;
  apiKeyEnv?: string;
  apiKeyHeader?: string;
  sslVerify?: boolean;
  /** Write-only: sent, never read back. */
  apiKey?: string;
}

export type TestTarget = { connection: string } | { candidate: TestCandidate };

export interface TestFacts {
  httpStatus: number | undefined;
  sent?: boolean;
  ok?: boolean;
  credentialSource?: string;
  credentialsFileError?: string | null;
  models: string[];
  /** The variable the owner looked at, and whether it has a value there. */
  env: { name: string; set: boolean } | undefined;
  failure: { kind: TestFailureClass; message: string | undefined } | undefined;
}

type Decoded<T> = { ok: true; value: T } | { ok: false; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type AgentLaunchFailure = { kind: "not_found" } | { kind: "not_executable" }
  | { kind: "exited"; code?: number; signal?: number };

function launchFailure(value: unknown): AgentLaunchFailure | undefined {
  if (!isObject(value)) return;
  if (value.kind === "not_found" || value.kind === "not_executable") return { kind: value.kind };
  if (value.kind !== "exited") return;
  const status = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= -2147483648 && n <= 2147483647 ? n : undefined;
  if ((value.code != null && status(value.code) === undefined) || (value.signal != null && status(value.signal) === undefined)) return;
  return { kind: "exited", code: status(value.code), signal: status(value.signal) };
}

export function agentLaunchFailure(details: unknown): AgentLaunchFailure | undefined {
  return isObject(details) ? launchFailure(details.launch_failure) : undefined;
}

export interface AgentCheckFacts {
  launchable: boolean;
  launchFailure?: AgentLaunchFailure;
  protocolSupported: boolean;
  auth: "signedIn" | "notSignedIn" | "unknown";
  authLabel?: string;
  resume: boolean;
  cwdChange: boolean;
}

export type AgentReplyResult = "received" | "failed" | "uncertain";
export function decodeAgentReply(v: unknown): Decoded<AgentReplyResult> {
  if (isObject(v) && v.stage === "reply") {
    if (v.disposition === "reported" && typeof v.received_reply === "boolean") return { ok: true, value: v.received_reply ? "received" : "failed" };
    if (v.disposition === "unavailable" || v.disposition === "uncertain") return { ok: true, value: v.disposition === "uncertain" ? "uncertain" : "failed" };
  }
  return { ok: false, reason: "invalid agent reply check result" };
}

export function decodeAgentCheck(v: unknown): Decoded<AgentCheckFacts> {
  if (isObject(v) && v.stage === "handshake" && v.disposition === "unavailable" && v.launchable === false) {
    const reason = agentLaunchFailure(v);
    if (reason) return { ok: true, value: { launchable: false, launchFailure: reason, protocolSupported: false,
      auth: "unknown", resume: false, cwdChange: false } };
  }
  if (isObject(v) && v.stage === "handshake" && v.disposition === "reported" && typeof v.launchable === "boolean" && typeof v.protocol_supported === "boolean"
    && (v.auth === "signed_in" || v.auth === "not_signed_in" || v.auth === "unknown")
    && isObject(v.capabilities) && typeof v.capabilities.resume === "boolean" && typeof v.capabilities.cwd_change === "boolean") {
    return { ok: true, value: { launchable: v.launchable, protocolSupported: v.protocol_supported,
      auth: v.auth === "signed_in" ? "signedIn" : v.auth === "not_signed_in" ? "notSignedIn" : "unknown",
      ...(typeof v.auth_label === "string" && { authLabel: v.auth_label }),
      resume: v.capabilities.resume, cwdChange: v.capabilities.cwd_change } };
  }
  return { ok: false, reason: "invalid agent connection.test result" };
}

export function encodeTest(target: TestTarget): Record<string, unknown> {
  if ("connection" in target) return { connection: target.connection };
  const c = target.candidate;
  return {
    base_url: c.baseUrl,
    api: c.api,
    ...(c.apiKeyEnv !== undefined && { api_key_env: c.apiKeyEnv }),
    ...(c.apiKeyHeader !== undefined && { api_key_header: c.apiKeyHeader }),
    ...(c.apiKey !== undefined && { api_key: c.apiKey }),
    ...(c.sslVerify !== undefined && { ssl_verify: c.sslVerify }),
  };
}

const CLASSES: Record<string, TestFailureClass> = {
  auth: "auth",
  authentication: "auth",
  unauthorized: "auth",
  forbidden: "auth",
  url: "url",
  not_found: "url",
  unreachable: "unreachable",
  connect: "unreachable",
  connection: "unreachable",
  timeout: "timeout",
  tls: "tls",
  certificate: "tls",
  rate_limit: "rate_limit",
  rate_limited: "rate_limit",
  server: "server",
  server_error: "server",
};

const failureClass = (raw: unknown): TestFailureClass => (typeof raw === "string" ? (CLASSES[raw.toLowerCase()] ?? "other") : "other");

export const decodeTest = (v: unknown): Decoded<TestFacts> => {
  if (!isObject(v)) return { ok: false, reason: "connection.test result is not an object" };
  const list = Array.isArray(v.models) ? v.models : [];
  const models = list.flatMap((m): string[] => (typeof m === "string" ? [m] : isObject(m) && typeof m.id === "string" ? [m.id] : []));
  const credential = isObject(v.credential) ? v.credential : undefined;
  const env = credential && typeof credential.api_key_env === "string" && typeof credential.env_set === "boolean" ? { name: credential.api_key_env, set: credential.env_set } : isObject(v.api_key_env) && typeof v.api_key_env.name === "string" && typeof v.api_key_env.set === "boolean" ? { name: v.api_key_env.name, set: v.api_key_env.set } : undefined;
  let failure: TestFacts["failure"];
  if (typeof v.failure === "string") failure = { kind: failureClass(v.failure), message: undefined };
  else if (isObject(v.failure)) failure = { kind: failureClass(v.failure.class), message: typeof v.failure.message === "string" ? v.failure.message : undefined };
  return { ok: true, value: { httpStatus: typeof v.http_status === "number" ? v.http_status : undefined, models, env, failure, ...(typeof v.sent === "boolean" ? { sent: v.sent } : {}), ...(typeof v.ok === "boolean" ? { ok: v.ok } : {}), ...(credential && typeof credential.source === "string" ? { credentialSource: credential.source } : {}), ...(credential && (credential.credentials_file_error === null || typeof credential.credentials_file_error === "string") ? { credentialsFileError: credential.credentials_file_error } : {}) } };
};

export const encodeCredentialsSet = (connection: string, value: string): Record<string, unknown> => ({ connection, value });
export const encodeCredentialsClear = (connection: string): Record<string, unknown> => ({ connection });

export interface CredentialChangeOrigin {
  instance_id: string;
  thread_id: string;
  run_id: string;
  turn_id: string;
  execution_id: string;
}

interface CredentialResult {
  connection: string;
  key_source: "env" | "stored" | "none";
  credentials_path: string;
  changed_by: CredentialChangeOrigin | null;
}

export interface CredentialsSetResult extends CredentialResult {
  stored: boolean;
  replaced: boolean;
  permissions_tightened: boolean;
  warning?: string;
}

export interface CredentialsClearResult extends CredentialResult {
  cleared: boolean;
}

function readCredentialResult(v: Record<string, unknown>): CredentialResult | undefined {
  const { connection, key_source, credentials_path, changed_by } = v;
  if (typeof connection !== "string" || typeof credentials_path !== "string"
    || (key_source !== "env" && key_source !== "stored" && key_source !== "none")) return;
  if (changed_by === null) return { connection, key_source, credentials_path, changed_by: null };
  if (!isObject(changed_by)) return;
  const { instance_id, thread_id, run_id, turn_id, execution_id } = changed_by;
  if (typeof instance_id !== "string" || typeof thread_id !== "string" || typeof run_id !== "string"
    || typeof turn_id !== "string" || typeof execution_id !== "string") return;
  return { connection, key_source, credentials_path, changed_by: { instance_id, thread_id, run_id, turn_id, execution_id } };
}

export function decodeCredentialsSet(v: unknown): Decoded<CredentialsSetResult> {
  if (isObject(v)) {
    const facts = readCredentialResult(v);
    const { stored, replaced, permissions_tightened, warning } = v;
    if (facts && typeof stored === "boolean" && typeof replaced === "boolean" && typeof permissions_tightened === "boolean"
      && (warning === undefined || typeof warning === "string")) {
      return { ok: true, value: { ...facts, stored, replaced, permissions_tightened, ...(warning !== undefined && { warning }) } };
    }
  }
  return { ok: false, reason: "invalid credentials.set result" };
}

export function decodeCredentialsClear(v: unknown): Decoded<CredentialsClearResult> {
  if (isObject(v)) {
    const facts = readCredentialResult(v);
    if (facts && typeof v.cleared === "boolean") return { ok: true, value: { ...facts, cleared: v.cleared } };
  }
  return { ok: false, reason: "invalid credentials.clear result" };
}
