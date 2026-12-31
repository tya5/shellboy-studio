import { expect, it, vi } from "vitest";
import { createKeysClient } from "./keys-client";

const valid = '{"version":1.0,"bindings":[{"command":"view.apps","scope":"everywhere","keys":["a"]}],"without":[]}';
const invalid = JSON.stringify({ version: 1, bindings: [{ command: "other.version", scope: "everywhere", keys: ["a"] }], without: [] });
const digest = "a".repeat(64);
const record = (source: string) => ({ version: 1 as const, slug: "work", digest, source });

it("reads the current proposal digest unless a specific offer was requested", async () => {
  const changed = "b".repeat(64);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(valid, { headers: { etag: `"${changed}"` } }));
  const client = createKeysClient(fetcher);
  expect(await client.proposal("work", digest)).toEqual({ kind: "refused", reason: "invalid_digest" });
  expect(await client.proposal("work")).toMatchObject({ kind: "proposal", record: { source: valid, digest: changed } });
});

it("does not send an invalid Keep or resend one with an unconfirmed result", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("connection lost"));
  const client = createKeysClient(fetcher);
  const keep = (source: string) => ({ kind: "keep" as const, revision: "standard", record: record(source) });
  expect(await client.write("/fixture", keep(invalid))).toMatchObject({ kind: "invalid" });
  expect(fetcher).not.toHaveBeenCalled();
  expect(await client.write("/fixture", keep(valid))).toEqual({ kind: "unconfirmed" });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith("/keys-selection?directory=%2Ffixture", expect.objectContaining({ method: "POST", body: JSON.stringify(keep(valid)) }));
});
