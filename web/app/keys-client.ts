import { PROPOSAL_SLUG } from "../ui-core/src/studio-choice";
import { MAX_KEYS_BYTES, parseKeptKeys, type KeysClient, type KeysChoice, type KeysRecord } from "../ui-core/src/kept-keys";
import { BodyTooLarge, boundedBody, boundedJson, choiceClient, decode, isDigest, ownRequest, refused, responseRefusal } from "./choice-http";

const FIELDS = ["version", "slug", "digest", "source", "label", "thread_id"];

function kept(value: Record<string, unknown>, revision: string): Exclude<KeysChoice, { kind: "standard" }> | undefined {
  const { version, slug, digest, source, label, thread_id } = value;
  if (version !== 1 || typeof slug !== "string" || !PROPOSAL_SLUG.test(slug) || !isDigest(digest) || typeof source !== "string" || Object.keys(value).some(key => !FIELDS.includes(key))) return;
  if (label !== undefined && (typeof label !== "string" || !label || [...label].length > 64) ||
    thread_id !== undefined && (typeof thread_id !== "string" || !thread_id || new TextEncoder().encode(thread_id).length > 256)) return;
  const validation = parseKeptKeys(source);
  if (!validation.ok) return { kind: "broken", revision, validation };
  return { kind: "kept", revision, record: { version, slug, digest, source, ...(label === undefined ? {} : { label }), ...(thread_id === undefined ? {} : { thread_id }) }, rows: validation.rows };
}

export function createKeysClient(fetcher: typeof fetch = fetch): KeysClient {
  const choice = choiceClient<Exclude<KeysChoice, { kind: "standard" }>, KeysRecord>("/keys-selection", 32 * 1024, kept, fetcher);
  return {
    async proposal(slug, expected, signal) {
      if (!PROPOSAL_SLUG.test(slug)) return refused("invalid_slug");
      if (expected !== undefined && !isDigest(expected)) return refused("invalid_digest");
      try {
        const response = await ownRequest(fetcher, `/keys-files/${slug}`, { signal });
        if (!response.ok) return responseRefusal(await boundedJson(response, MAX_KEYS_BYTES), response.status) ?? refused("unavailable");
        const digest = /^"([a-f0-9]{64})"$/.exec(response.headers.get("etag") ?? "")?.[1];
        if (!digest || expected !== undefined && digest !== expected) {
          await response.body?.cancel();
          return refused("invalid_digest");
        }
        const bytes = await boundedBody(response, MAX_KEYS_BYTES);
        let source: string;
        try { source = decode(bytes); } catch { return refused("invalid_format"); }
        const validation = parseKeptKeys(source);
        return validation.ok ? { kind: "proposal", record: { version: 1, slug, digest, source }, rows: validation.rows }
          : { kind: "invalid" };
      } catch (error) { return refused(error instanceof BodyTooLarge ? "too_large" : "unavailable"); }
    },
    read: choice.read,
    async write(directory, write) {
      if (write.kind === "keep" && !parseKeptKeys(write.record.source).ok) return { kind: "invalid" };
      return choice.write(directory, write);
    },
  };
}
