import { commands, type CommandId } from "./commands";
import type { HomeRefusal } from "./home-choice";
import { customKey, defaultShortcuts, shortcutViews } from "./shortcut-map";

export const MAX_KEYS_BYTES = 4096;
type Scope = "everywhere" | typeof shortcutViews[number];
export type KeysRow = { command: CommandId; scope: Scope; keys?: string[] };
export type KeysRecord = { version: 1; slug: string; digest: string; source: string; label?: string; thread_id?: string };
export type KeptKeys = { kind: "kept"; revision: string; record: KeysRecord; rows: KeysRow[] };
export type KeysChoice = KeptKeys | { kind: "standard"; revision: "standard" }
  | { kind: "broken"; revision: string; reason?: string; validation?: { reason: string } };
export type KeysWrite = { kind: "keep"; revision: string; record: KeysRecord } | { kind: "reset"; revision: string };
type Refused = { kind: "refused"; reason: HomeRefusal };
export interface KeysClient {
  proposal(slug: string, digest?: string, signal?: AbortSignal): Promise<{ kind: "proposal"; record: KeysRecord; rows: KeysRow[] } | Refused | { kind: "invalid" }>;
  read(directory: string): Promise<KeysChoice | Refused>;
  write(directory: string, write: KeysWrite): Promise<{ kind: "saved"; choice: KeysChoice } | Refused
    | { kind: "refused"; reason: "stale"; current: KeysChoice } | { kind: "unconfirmed" | "invalid" }>;
}

type RowRef = { field: "bindings" | "without"; index: number };
type Diagnostic = RowRef & { reason: string; other?: RowRef | CommandId };
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const commandId = (v: unknown): v is CommandId => typeof v === "string" && Object.hasOwn(commands, v) && commands[v as CommandId].scope !== "composer";
const scopeId = (v: unknown): v is Scope => v === "everywhere" || shortcutViews.some(view => view === v);

export function parseKeptKeys(source: string) {
  const fail = (reason: "too_large" | "invalid_format" | "unsupported_version") => ({ ok: false, reason } as const);
  if (new TextEncoder().encode(source).length > MAX_KEYS_BYTES) return fail("too_large");
  let value: unknown;
  try { value = JSON.parse(source); } catch { return fail("invalid_format"); }
  if (!object(value) || typeof value.version !== "number") return fail("invalid_format");
  if (value.version !== 1) return fail("unsupported_version");
  if (Object.keys(value).length !== 3 || !Array.isArray(value.bindings) || !Array.isArray(value.without)) return fail("invalid_format");
  const diagnostics: Diagnostic[] = [];
  const rows: (KeysRow & { ref: RowRef })[] = [];
  for (const [field, entries] of [["bindings", value.bindings], ["without", value.without]] as const) {
    for (const [index, row] of entries.entries()) {
      const ref = { field, index };
      const report = (reason: string) => diagnostics.push({ ...ref, reason });
      if (!object(row) || Object.keys(row).length !== (field === "bindings" ? 3 : 2)) { report("invalid_row"); continue; }
      const { command, scope, keys } = row;
      if (!commandId(command)) { report("unknown_command"); continue; }
      if (!scopeId(scope) || commands[command].scope === "conversation" && scope !== "conversation") { report("invalid_scope"); continue; }
      if (field === "bindings" && !(Array.isArray(keys) && keys.length >= 1 && keys.length <= 2 && keys.every((key, i) => customKey(key, i === 0 && keys.length === 2)))) { report("reserved_or_invalid_key"); continue; }
      const binding = commands[command].binding;
      if (field === "without" && (!binding || scope !== (commands[command].scope === "studio" ? "everywhere" : "conversation"))) { report("not_a_default"); continue; }
      const duplicate = rows.find(other => other.ref.field === field && other.command === command && other.scope === scope);
      if (duplicate) {
        diagnostics.push({ ...duplicate.ref, reason: "duplicate_row", other: ref });
        diagnostics.push({ ...ref, reason: "duplicate_row", other: duplicate.ref });
      }
      rows.push({ command, scope, keys: field === "bindings" ? keys as string[] : undefined, ref });
    }
  }
  const effective = rows.flatMap(row => row.keys ? [{ ...row, keys: row.keys, owner: row.ref as RowRef | CommandId, ref: row.ref as RowRef | undefined }] : []);
  for (const row of defaultShortcuts) {
    if (commands[row.command].scope === "composer" || rows.some(other => !other.keys && other.command === row.command && other.scope === row.scope)) continue;
    effective.push({ ...row, owner: row.command, ref: undefined });
  }
  for (const [index, a] of effective.entries()) for (const b of effective.slice(index + 1)) {
    if (a.scope !== b.scope && a.scope !== "everywhere" && b.scope !== "everywhere") continue;
    if (a.keys[0] !== b.keys[0]) continue;
    const prefix = a.keys.length !== b.keys.length;
    if (!prefix && (a.scope !== b.scope || a.keys[1] !== b.keys[1] || a.command === b.command)) continue;
    const reason = prefix ? "prefix_collision" : "duplicate_chord";
    if (a.ref) diagnostics.push({ ...a.ref, reason, other: b.owner });
    if (b.ref) diagnostics.push({ ...b.ref, reason, other: a.owner });
  }
  return diagnostics.length ? { ok: false, reason: "invalid_rows", diagnostics } as const
    : { ok: true, rows: rows.map(({ command, scope, keys }): KeysRow => ({ command, scope, keys })) } as const;
}
