import { HOME_DIGEST, HOME_SLUG } from "../ui-core/src/home-choice";
import { MAX_KEYS_BYTES, parseKeptKeys, type KeysRecord, type KeysWrite } from "../ui-core/src/kept-keys";
import { BodyTooLarge, boundedBody, decode, responseRefusal } from "./home-client";

const LIMIT = 32 * 1024;
const RESPONSE_LIMIT = LIMIT + 64 + '{"kind":"refused","reason":"stale","current":{"kind":"kept","revision":"","record":}}'.length;
const object = (v: unknown): v is { [key: string]: unknown } => v !== null && typeof v === "object" && !Array.isArray(v);
const refused = <T extends string>(reason: T) => ({ kind: "refused", reason } as const);
const validRevision = (v: unknown): v is string => typeof v === "string" && HOME_DIGEST.test(v);

function choice(value: unknown) {
  if (!object(value)) return;
  const { kind, revision, record, reason } = value;
  if (kind === "standard" && revision === "standard") return { kind, revision } as const;
  if (kind === "broken" && (revision === "unreadable" || validRevision(revision)) &&
    (reason === "too_large" || reason === "version" || reason === "malformed" || reason === "not_a_file")) return { kind, revision, reason } as const;
  if (kind !== "kept" || !validRevision(revision) || !object(record)) return;
  const { version, slug, digest, source, label, thread_id } = record;
  if (version !== 1 || typeof slug !== "string" || !HOME_SLUG.test(slug) || !validRevision(digest) || typeof source !== "string" || Object.keys(record).some(key => !["version", "slug", "digest", "source", "label", "thread_id"].includes(key))) return;
  if (label !== undefined && (typeof label !== "string" || !label || [...label].length > 64) ||
    thread_id !== undefined && (typeof thread_id !== "string" || !thread_id || new TextEncoder().encode(thread_id).length > 256)) return;
  const validation = parseKeptKeys(source);
  if (!validation.ok) return { kind: "broken", revision, validation } as const;
  return { kind, revision, record: { version, slug, digest, source, ...(label === undefined ? {} : { label }), ...(thread_id === undefined ? {} : { thread_id }) } satisfies KeysRecord, rows: validation.rows } as const;
}

export function createKeysClient(fetcher: typeof fetch = fetch) {
  const path = (directory: string) => `/keys-selection?${new URLSearchParams({ directory })}`;
  const request = (url: string, init: RequestInit) => fetcher(url, { ...init, cache: "no-store", mode: "same-origin", redirect: "error" });
  const json = async (response: Response): Promise<unknown> => JSON.parse(decode(await boundedBody(response, RESPONSE_LIMIT)));
  return {
    async proposal(slug: string, expected?: string, signal?: AbortSignal) {
      if (!HOME_SLUG.test(slug)) return refused("invalid_slug");
      if (expected !== undefined && !validRevision(expected)) return refused("invalid_digest");
      try {
        const response = await request(`/keys-files/${slug}`, { signal });
        if (!response.ok) return responseRefusal(await json(response), response.status) ?? refused("unavailable");
        const digest = /^"([a-f0-9]{64})"$/.exec(response.headers.get("etag") ?? "")?.[1];
        if (!digest || expected !== undefined && digest !== expected) {
          await response.body?.cancel();
          return refused("invalid_digest");
        }
        const bytes = await boundedBody(response, MAX_KEYS_BYTES);
        let source: string;
        try { source = decode(bytes); } catch { return refused("invalid_format"); }
        const validation = parseKeptKeys(source);
        return validation.ok ? { kind: "proposal", record: { version: 1, slug, digest, source } satisfies KeysRecord, rows: validation.rows } as const
          : { kind: "invalid", validation } as const;
      } catch (error) { return refused(error instanceof BodyTooLarge ? "too_large" : "unavailable"); }
    },
    async read(directory: string, signal?: AbortSignal) {
      try {
        const response = await request(path(directory), { signal });
        const value = await json(response);
        return response.ok ? choice(value) ?? refused("invalid_format") : responseRefusal(value, response.status) ?? refused("unavailable");
      } catch { return refused("unavailable"); }
    },
    async write(directory: string, write: KeysWrite, signal?: AbortSignal) {
      if (signal?.aborted) return refused("unavailable");
      if (write.kind === "keep") {
        const validation = parseKeptKeys(write.record.source);
        if (!validation.ok) return { kind: "invalid", validation } as const;
      }
      try {
        const response = await request(path(directory), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(write), signal });
        const value = await json(response);
        if (response.ok) {
          const saved = choice(value);
          if (saved?.kind === (write.kind === "keep" ? "kept" : "standard")) return { kind: "saved", choice: saved } as const;
        } else if (response.status === 409 && object(value) && value.kind === "refused" && value.reason === "stale") {
          const current = choice(value.current);
          if (current) return { kind: "refused", reason: "stale", current } as const;
        } else {
          const refusal = responseRefusal(value, response.status);
          if (refusal) return refusal;
        }
      } catch { /* The write might have committed; never resend. */ }
      return { kind: "unconfirmed" } as const;
    },
  };
}
