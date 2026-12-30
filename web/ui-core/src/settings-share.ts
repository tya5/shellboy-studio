import { parse, stringify, TomlError, type TomlTable } from "smol-toml";
import { CONFIG_FIELDS, CONNECTION_FIELDS, CONNECTION_SECRETS, connectionWriteMode, fieldOf, isHidden, looksLikeCredential, type ConfigFacts } from "./config";

export const SETTINGS_FILE_LIMIT = 1024 * 1024;
type Table = Record<string, unknown>;
export type ImportScope = { sourcePath: string[]; label: string; wholeConnection: boolean };
type ImportOperation = { change: { field: string; value: unknown }; scope: ImportScope };
export type ImportedSettings = Table;
const globals = new Map(Object.entries(CONFIG_FIELDS).filter(([key]) => key !== "shell.executable"));
const connections = new Map<string, { kind: string; options?: readonly string[] }>([
  ...CONNECTION_FIELDS.filter(field => field.key !== "ssl_verify").map(field => [field.key, field] as const),
  ["models.include", { kind: "kinds" }], ["models.exclude", { kind: "kinds" }],
]);
const table = (value: unknown): Table | undefined => value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value)) ? value as Table : undefined;
const at = (source: unknown, key: string): unknown => key.split(".").reduce<unknown>((v, k) => {
  const obj = table(v);
  return obj && Object.hasOwn(obj, k) ? obj[k] : undefined;
}, source);
const validName = (value: string) => /^[A-Za-z0-9_-]{1,64}$/.test(value) && !isHidden(value);
const valid = (key: string, value: unknown, spec: { kind: string; options?: readonly string[] }): boolean => {
  if (isHidden(value)) return false;
  if (spec.kind === "bool") return typeof value === "boolean";
  if (spec.kind === "int" || spec.kind === "bytes") return Number.isSafeInteger(value);
  if (spec.kind === "float") return typeof value === "number" && Number.isFinite(value);
  if (spec.kind === "kinds") return Array.isArray(value) && value.every(v => typeof v === "string");
  if (typeof value !== "string" || (spec.options && !spec.options.includes(value))) return false;
  if (key === "api_key_env") return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
  if (key === "api_key_header") return /^[A-Za-z0-9-]+$/.test(value);
  if (key === "base_url") {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  }
  return true;
};
const same = (left: unknown, right: unknown) => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

/** Only the portable allowlist is emitted, never raw file content or redacted fields. */
export function exportableSettings(facts: ConfigFacts): { text: string; omitted: string[] } {
  const source = facts.file.values;
  if (!facts.file.valid || !source) throw new Error();
  const result: TomlTable = Object.create(null);
  const put = (target: TomlTable, key: string, value: unknown) => {
    const parts = key.split(".");
    const leaf = parts.pop()!;
    for (const part of parts) target = (target[part] ??= Object.create(null)) as TomlTable;
    target[leaf] = value as TomlTable[string];
  };
  for (const [key, spec] of globals) {
    const value = at(source, key);
    if (!facts.file.redacted.includes(key) && valid(key, value, spec)) put(result, key, value);
  }
  const omitted: string[] = [];
  for (const [name, raw] of Object.entries(table(source.connections) ?? {})) {
    if (!validName(name)) { omitted.push(name); continue; }
    const row: TomlTable = Object.create(null);
    for (const [key, spec] of connections) {
      const value = at(raw, key);
      if (!facts.file.redacted.includes(fieldOf(["connections", name, ...key.split(".")])) && valid(key, value, spec)) put(row, key, value);
    }
    // A masked or unsupported endpoint cannot produce an incomplete configuration.
    if (!row.base_url || !row.api) { omitted.push(name); continue; }
    ((result.connections ??= Object.create(null)) as TomlTable)[name] = row;
  }
  // Do not export a default whose connection could not be included.
  if (typeof result.default_connection === "string" && omitted.includes(result.default_connection)) {
    delete result.default_connection;
    delete result.default_model;
  }
  const embedding = result.embedding as TomlTable | undefined;
  if (typeof embedding?.connection === "string" && omitted.includes(embedding.connection)) {
    delete embedding.connection;
    delete embedding.model;
    if (!Object.keys(embedding).length) delete result.embedding;
  }
  return { text: stringify(result), omitted };
}

export type SettingsImportFailure =
  | { kind: "too_large" | "nothing_importable" | "read_failed" | "invalid_utf8" }
  | { kind: "syntax"; line: number; column: number }
  | { kind: "not_serializable"; field: string };

type SettingsImportResult = { ok: true; settings: ImportedSettings } | { ok: false; error: SettingsImportFailure };

function unrepresentable(value: unknown, path: string[] = []): string | undefined {
  const obj = table(value);
  if (obj) {
    for (const [key, item] of Object.entries(obj)) {
      const invalid = unrepresentable(item, [...path, key]);
      if (invalid !== undefined) return invalid;
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      const invalid = unrepresentable(item, path);
      if (invalid !== undefined) return invalid;
    }
  } else if (!["string", "boolean"].includes(typeof value) && !(typeof value === "number" && Number.isFinite(value))) {
    return displayField(path);
  }
  return undefined;
}

/** Read bounded TOML; the owner, not Studio, validates configuration keys and values. */
export async function parseSharedSettings(file: Blob): Promise<SettingsImportResult> {
  if (file.size > SETTINGS_FILE_LIMIT) return { ok: false, error: { kind: "too_large" } };
  let bytes: ArrayBuffer;
  try { bytes = await file.arrayBuffer(); }
  catch { return { ok: false, error: { kind: "read_failed" } }; }
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return { ok: false, error: { kind: "invalid_utf8" } }; }
  let settings: Table;
  try { settings = parse(text, { integersAsBigInt: "asNeeded" }); }
  catch (error) {
    if (!(error instanceof TomlError)) throw error;
    return { ok: false, error: { kind: "syntax", line: error.line, column: error.column } };
  }
  if (!Object.keys(settings).length) return { ok: false, error: { kind: "nothing_importable" } };
  const field = unrepresentable(settings);
  if (field !== undefined) return { ok: false, error: { kind: "not_serializable", field } };
  return { ok: true, settings };
}

const own = (source: unknown, key: string): unknown => {
  const obj = table(source);
  return obj && Object.hasOwn(obj, key) ? obj[key] : undefined;
};
const readPath = (source: unknown, path: string[]) => path.reduce(own, source);

function leaves(value: unknown, path: string[], visit: (value: unknown, path: string[]) => void): void {
  const entries = Object.entries(table(value) ?? {});
  if (!entries.length) visit(value, path);
  else for (const [key, item] of entries) leaves(item, [...path, key], visit);
}

const MASK = "[redacted]";
const sensitive = (text: string) => looksLikeCredential(text.trim()) || isHidden(text);
const displayName = (name: string) => sensitive(name) ? MASK : name;
const displayField = (path: string[]) => fieldOf(path.map(displayName));
const secretKey = (key: string) => /(?:^|[_-])(?:password|secret|token|authorization|credentials|api[_-]key)(?:$|[_-])|^cookie$/i.test(key);

export type ConfigPreviewValue = string | number | boolean | null | undefined | readonly ConfigPreviewValue[]
  | { readonly [key: string]: ConfigPreviewValue };

function previewValue(value: unknown, path: string[]): ConfigPreviewValue {
  if (value === undefined) return undefined;
  const insideConnection = path[0] === "connections" && path.length >= 3;
  if (path.some(sensitive) || (insideConnection && CONNECTION_SECRETS.some(({ key }) => key === path[2]))
    || (secretKey(path.at(-1) ?? "") && !(insideConnection && ["api_key_env", "api_key_header"].includes(path[2]!)))) return MASK;
  if (Array.isArray(value)) return value.map(item => previewValue(item, path));
  const obj = table(value);
  if (obj) return Object.fromEntries(Object.entries(obj).map(([key, item]) => [displayName(key), previewValue(item, [...path, key])]));
  if (typeof value !== "string") return value === null || typeof value === "boolean" || typeof value === "number" ? value : undefined;
  if (sensitive(value)) return MASK;
  if (insideConnection && path[2] === "base_url") {
    try {
      const url = new URL(value);
      if (url.username || url.password || url.search || url.hash || url.pathname.split("/").some(part => sensitive(decodeURIComponent(part)))) return url.origin;
    } catch { return MASK; }
  }
  return value;
}

// Published config.set wire bounds, not a second setting schema.
const MAX_CHANGES = 64;
const MAX_PATH_BYTES = 512;
const MAX_VALUE_BYTES = 128 * 1024;
export type SettingsImportLimit = { kind: "batch"; count: number } | { kind: "path" | "value"; field: string };

function importLimit(operations: ImportOperation[]): SettingsImportLimit | undefined {
  if (operations.length > MAX_CHANGES) return { kind: "batch", count: operations.length };
  const utf8 = new TextEncoder();
  for (const { change: { field, value }, scope: { label } } of operations) {
    if (utf8.encode(field).length > MAX_PATH_BYTES) return { kind: "path", field: label };
    if (utf8.encode(JSON.stringify(value)).length > MAX_VALUE_BYTES) return { kind: "value", field: label };
  }
  return undefined;
}

function filterSource(source: Table, removed: readonly (readonly string[])[]): Table {
  if (!removed.length) return source;
  return Object.fromEntries(Object.entries(source).flatMap(([key, value]) => {
    const scopes = removed.filter(path => path[0] === key);
    if (scopes.some(path => path.length === 1)) return [];
    const nested = table(value);
    if (!nested || !Object.keys(nested).length) return [[key, value]];
    const remaining = filterSource(nested, scopes.map(path => path.slice(1)));
    return Object.keys(remaining).length ? [[key, remaining]] : [];
  }));
}

export function settingsPreview(imported: ImportedSettings, facts: ConfigFacts, removed: readonly (readonly string[])[] = []) {
  const current = facts.file.values;
  const planned: { value: unknown; scope: ImportScope }[] = [];
  const write = (value: unknown, path: string[], wholeConnection = false) => {
    planned.push({ value, scope: { sourcePath: path, label: displayField(path), wholeConnection } });
  };
  const rows: { field: string; before: ConfigPreviewValue; value: ConfigPreviewValue }[] = [];
  const candidateRoutes = [];
  const warnings: { name: string; url: string; source: "stored" | "env" | "custom"; routing: typeof rows }[] = [];
  const added: string[] = [], replaced: string[] = [], connectionNames: string[] = [];
  const preview = (value: unknown, path: string[]) => {
    const before = readPath(current, path);
    rows.push({ field: displayField(path), before: previewValue(before, path), value: previewValue(value, path) });
  };
  const addLeaf = (value: unknown, path: string[]) => {
    if (same(readPath(current, path), value)) return;
    write(value, path);
    preview(value, path);
  };
  for (const [key, value] of Object.entries(filterSource(imported, removed))) {
    const definitions = key === "connections" ? table(value) : undefined;
    if (!definitions) { leaves(value, [key], addLeaf); continue; }
    // An empty table contributes no definitions; it does not replace the saved map.
    for (const [name, connection] of Object.entries(definitions)) {
      const path = ["connections", name];
      if (table(connection)) connectionNames.push(name);
      const prior = table(readPath(current, path));
      const active = table(readPath(facts.loaded.values, path));
      const whole = connectionWriteMode(facts, name) === "definition";
      const start = planned.length;
      if (whole) {
        write(connection, path, true);
        leaves(connection, path, preview);
        if (prior) leaves(prior, path, (_, oldPath) => {
          if (readPath(connection, oldPath.slice(path.length)) === undefined) preview(undefined, oldPath);
        });
      } else {
        leaves(connection, path, addLeaf);
      }
      if (start === planned.length) continue;
      (prior || active ? replaced : added).push(displayName(name));
      const sources = [own(facts.file.credentialSource, name), own(facts.loaded.credentialSource, name)];
      const source = sources.includes("stored") ? "stored" : sources.includes("env") ? "env"
        : [prior, active].some(side => isHidden(side?.headers) || isHidden(side?.extra_headers)) ? "custom" : undefined;
      if (!source) continue;
      const edits = planned.slice(start);
      const candidate = (key: string) => {
        if (whole) return { value: own(connection, key) };
        const edit = edits.find(({ scope: { sourcePath } }) => sourcePath.length === 3 && sourcePath[2] === key);
        return edit ? { value: edit.value } : undefined;
      };
      const route = ["base_url", "api", "api_key_header", "api_key_env"].flatMap(key => {
        const next = candidate(key);
        if (!next) return [];
        const previous = [prior, active].find(side => side && !same(own(side, key), next.value));
        return previous ? [{ key, before: own(previous, key), value: next.value }] : [];
      });
      if (route.length) {
        const nextUrl = candidate("base_url");
        const baseUrl = nextUrl ? nextUrl.value : (prior ?? active)?.base_url;
        candidateRoutes.push({ name, source, baseUrl, route });
        const url = previewValue(baseUrl, [...path, "base_url"]);
        const routing = route.map(({ key, before, value }) => ({ field: key, before: previewValue(before, [...path, key]), value: previewValue(value, [...path, key]) }));
        warnings.push({ name: displayName(name), url: typeof url === "string" ? url : "", source, routing });
      }
    }
  }
  const operations = planned.map(({ value, scope }) => ({ change: { field: fieldOf(scope.sourcePath), value }, scope }));
  return { operations, rows, canApply: operations.length > 0 || removed.length === 0, added, replaced, connectionNames, warnings,
    routingIdentity: candidateRoutes.length ? JSON.stringify([facts.file.contentHash, candidateRoutes]) : undefined,
    limit: importLimit(operations), hash: facts.file.contentHash };
}
