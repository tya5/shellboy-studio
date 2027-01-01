import { CONTENT_DIGEST, type ChoiceAnswer, type ChoiceClient, type ChoiceRefusal, type ChoiceWrite } from "../ui-core/src/studio-choice";

const status: Record<ChoiceRefusal, number> = {
  unauthorized: 401, forbidden: 403, invalid_slug: 400, missing: 404, too_large: 413,
  invalid_format: 422, invalid_digest: 422, unavailable: 503, busy: 503, timed_out: 504, other_directory: 409,
};
// The largest response embeds the serialized kept record in a stale refusal.
const ENVELOPE = 64 + '{"kind":"refused","reason":"stale","current":{"kind":"kept","revision":"","record":}}'.length;
export const refused = <R extends ChoiceRefusal>(reason: R) => ({ kind: "refused", reason } as const);
export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
export const isDigest = (value: unknown): value is string => typeof value === "string" && CONTENT_DIGEST.test(value);
export const ownRequest = (fetcher: typeof fetch, path: string, init?: RequestInit) =>
  fetcher(path, { ...init, cache: "no-store", mode: "same-origin", redirect: "error" });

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
export const boundedJson = async (response: Response, limit: number): Promise<unknown> => JSON.parse(decode(await boundedBody(response, limit)));
export function responseRefusal(value: unknown, code: number) {
  if (!isObject(value) || value.kind !== "refused" || typeof value.reason !== "string") return;
  const reason = value.reason as ChoiceRefusal;
  return Object.hasOwn(status, reason) && status[reason] === code ? refused(reason) : undefined;
}

type Unkept = { kind: "standard"; revision: "standard" } | { kind: "broken"; revision: string; reason: string };
/** One choice at its route. `admit` reads a kept record of this bridge; the other answers have one shape for every choice. */
export function choiceClient<K extends { kind: "kept" | "broken"; revision: string }, R>(route: string, recordLimit: number,
  admit: (record: Record<string, unknown>, revision: string) => K | undefined, fetcher: typeof fetch): ChoiceClient<K | Unkept, R> {
  const path = (directory: string) => `${route}?${new URLSearchParams({ directory })}`;
  const json = (response: Response) => boundedJson(response, recordLimit + ENVELOPE);
  const choice = (value: unknown): K | Unkept | undefined => {
    if (!isObject(value)) return;
    const { kind, revision, record, reason } = value;
    if (kind === "standard" && revision === "standard") return { kind, revision };
    if (kind === "broken" && (revision === "unreadable" || isDigest(revision))
      && (reason === "too_large" || reason === "version" || reason === "malformed" || reason === "not_a_file")) return { kind, revision, reason };
    return kind === "kept" && isDigest(revision) && isObject(record) ? admit(record, revision) : undefined;
  };
  return {
    async read(directory) {
      try {
        const response = await ownRequest(fetcher, path(directory)), value = await json(response);
        return response.ok ? choice(value) ?? refused("invalid_format") : responseRefusal(value, response.status) ?? refused("unavailable");
      } catch { return refused("unavailable"); }
    },
    async write(directory, write: ChoiceWrite<R>): Promise<ChoiceAnswer<K | Unkept>> {
      try {
        const response = await ownRequest(fetcher, path(directory), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(write) });
        const value = await json(response);
        if (response.ok) {
          const saved = choice(value);
          if (saved?.kind === (write.kind === "keep" ? "kept" : "standard")) return { kind: "saved", choice: saved };
        } else if (response.status === 409 && isObject(value) && value.kind === "refused" && value.reason === "stale") {
          const current = choice(value.current);
          if (current) return { kind: "refused", reason: "stale", current };
        } else {
          const refusal = responseRefusal(value, response.status);
          if (refusal) return refusal;
        }
      } catch { /* The write may already have committed; it is never sent again. */ }
      return { kind: "unconfirmed" };
    },
  };
}
