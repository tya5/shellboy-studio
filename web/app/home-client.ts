import {
  HOME_DIGEST, HOME_SLUG, MAX_HOME_SELECTION_BYTES,
  type HomeCandidate, type HomeChoice, type HomeClient, type HomeRead, type HomeRecord, type HomeRefusal,
} from "../ui-core/src/home-choice";
import { MAX_HOME_PROFILE_BYTES, parseHomeProfile } from "../ui-core/src/home-profile";

// Every request names the directory the page was admitted to; the bridge compares it before anything else.
const selectionPath = (directory: string) => `/home-selection?${new URLSearchParams({ directory })}`;
// The largest response embeds the serialized kept record in a stale refusal.
const maxResponseBytes = MAX_HOME_SELECTION_BYTES + 64
  + '{"kind":"refused","reason":"stale","current":{"kind":"kept","revision":"","record":}}'.length;
const status: Record<HomeRefusal, number> = {
  unauthorized: 401, forbidden: 403, invalid_slug: 400, missing: 404, too_large: 413,
  invalid_format: 422, invalid_digest: 422, invalid_thread: 422, unavailable: 503, busy: 503, timed_out: 504, other_directory: 409,
};
const refused = <R extends HomeRefusal>(reason: R) => ({ kind: "refused", reason } as const);
const readValue = <T>(value: T) => ({ kind: "read", value } as const);
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const matches = (pattern: RegExp, value: unknown): value is string => typeof value === "string" && pattern.test(value);
const encoder = new TextEncoder();

export class BodyTooLarge extends Error {}
export async function boundedBody(response: Response, limit: number) {
  const bytes = new Uint8Array(limit);
  const reader = response.body?.getReader();
  let length = 0;
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (length + value.length > limit) {
          await reader.cancel();
          throw new BodyTooLarge();
        }
        bytes.set(value, length);
        length += value.length;
      }
    } finally { reader.releaseLock(); }
  }
  return bytes.subarray(0, length);
}
export const decode = (bytes: Uint8Array<ArrayBuffer>) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
const json = async (response: Response): Promise<unknown> => JSON.parse(decode(await boundedBody(response, maxResponseBytes)));
export function responseRefusal(value: unknown, code: number) {
  if (!isObject(value) || value.kind !== "refused" || typeof value.reason !== "string") return;
  const reason = value.reason as HomeRefusal;
  return Object.hasOwn(status, reason) && status[reason] === code ? refused(reason) : undefined;
}

function choice(value: unknown): HomeChoice | undefined {
  if (!isObject(value)) return;
  const { kind, revision, record } = value;
  if (kind === "standard" && revision === "standard") return { kind, revision };
  if (kind === "broken" && (revision === "unreadable" || matches(HOME_DIGEST, revision))) return { kind, revision };
  if (kind !== "kept" || !matches(HOME_DIGEST, revision) || !isObject(record)) return;
  const { version, slug, digest: expected, source, schedule_thread_id: thread } = record;
  if (version !== 1 || !matches(HOME_SLUG, slug) || !matches(HOME_DIGEST, expected) || typeof source !== "string"
    || Object.keys(record).length !== (thread === undefined ? 4 : 5)
    || encoder.encode(JSON.stringify(record)).length > MAX_HOME_SELECTION_BYTES) return;
  const bytes = encoder.encode(source);
  if (bytes.length > MAX_HOME_PROFILE_BYTES) return;
  const admission = parseHomeProfile(bytes);
  if (!admission.ok) return;
  const scheduled = admission.profile.sources.includes("schedule");
  if (scheduled ? typeof thread !== "string" || !thread : thread !== undefined) return;
  const admitted: HomeRecord = { version, slug, digest: expected, source, ...(typeof thread === "string" ? { schedule_thread_id: thread } : {}) };
  return { kind, revision, record: admitted, profile: admission.profile };
}

export function createHomeClient(fetcher: typeof fetch = fetch): HomeClient {
  const request = (path: string, init: RequestInit) => fetcher(path, { ...init, cache: "no-store", mode: "same-origin", redirect: "error" });
  const read = async (directory: string, signal?: AbortSignal): Promise<HomeRead<HomeChoice>> => {
    try {
      const response = await request(selectionPath(directory), { signal });
      const value = await json(response);
      if (!response.ok) return responseRefusal(value, response.status) ?? refused("unavailable");
      const current = choice(value);
      return current ? readValue(current) : refused("invalid_format");
    } catch { return refused("unavailable"); }
  };
  return {
    read,
    async tryOffer({ slug, digest: expected }, signal): Promise<HomeRead<HomeCandidate>> {
      if (!HOME_SLUG.test(slug)) return refused("invalid_slug");
      if (!HOME_DIGEST.test(expected)) return refused("invalid_digest");
      try {
        const response = await request(`/home-files/${slug}`, { signal });
        if (!response.ok) return responseRefusal(await json(response), response.status) ?? refused("unavailable");
        if (response.headers.get("etag") !== `"${expected}"`) {
          await response.body?.cancel();
          return refused("invalid_digest");
        }
        const bytes = await boundedBody(response, MAX_HOME_PROFILE_BYTES);
        const result = parseHomeProfile(bytes);
        return result.ok ? readValue({ slug, digest: expected, source: decode(bytes), profile: result.profile }) : refused(result.reason);
      } catch (error) { return refused(error instanceof BodyTooLarge ? "too_large" : "unavailable"); }
    },
    async write({ directory, ...write }, signal) {
      if (signal?.aborted) return refused("unavailable");
      try {
        const response = await request(selectionPath(directory), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(write), signal,
        });
        const value = await json(response);
        if (response.ok) {
          const saved = choice(value);
          if (saved) return { kind: "saved", choice: saved };
        } else if (response.status === 409 && isObject(value) && value.kind === "refused" && value.reason === "stale") {
          const current = choice(value.current);
          if (current) return { kind: "refused", reason: "stale", current };
        } else {
          const refusal = responseRefusal(value, response.status);
          if (refusal) return refusal;
        }
      } catch { /* The write may already have committed. */ }
      return { kind: "observed", read: await read(directory) };
    },
  };
}
