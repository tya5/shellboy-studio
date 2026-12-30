export const MAX_HOME_PROFILE_BYTES = 4096;
export const HOME_SOURCES = ["questions", "schedule", "usage"] as const;
export type HomeSource = typeof HOME_SOURCES[number];
export type HomeProfile = { readonly version: 1; readonly title: string; readonly sources: readonly HomeSource[] };
export type HomeProfileAdmission = { ok: true; profile: HomeProfile } | { ok: false; reason: "too_large" | "invalid_format" };

// The accepted shape is flat. Count original key tokens before relying on the
// parsed object, so even differently escaped spellings of a key cannot repeat.
export function parseHomeProfile(bytes: Uint8Array): HomeProfileAdmission {
  const invalid = { ok: false, reason: "invalid_format" } as const;
  if (bytes.length > MAX_HOME_PROFILE_BYTES) return { ok: false, reason: "too_large" };
  let source: string;
  let parsed: unknown;
  try {
    // Keep a BOM in the decoded text so JSON admission rejects it, rather than stripping it.
    source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    parsed = JSON.parse(source);
  } catch { return invalid; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return invalid;
  const keys = [...source.matchAll(/("(?:[^"\\]|\\.)*")(\s*:\s*)?/g)].filter(match => match[2] !== undefined);
  const record = parsed as Record<string, unknown>;
  if (keys.length !== 3 || !["version", "title", "sources"].every(key => Object.hasOwn(record, key))) return invalid;
  const version = keys.find(match => JSON.parse(match[1]!) === "version");
  if (record.version !== 1 || !version || !/^1\s*[,}]/.test(source.slice(version.index + version[0].length))) return invalid;
  const { title, sources } = record;
  if (typeof title !== "string" || title.length === 0 || [...title].length > 64
    || /^\p{White_Space}|\p{White_Space}$/u.test(title)
    || /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(title)) return invalid;
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 3
    || sources.some(value => !HOME_SOURCES.some(entry => entry === value))
    || new Set(sources).size !== sources.length) return invalid;
  return { ok: true, profile: { version: 1, title, sources } };
}
