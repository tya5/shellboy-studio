import { expect, it, vi } from "vitest";
import { createKeysClient } from "./keys-client";

const valid = JSON.stringify({ version: 1, bindings: [], without: [] });
const invalid = JSON.stringify({ version: 1, bindings: [{ command: "other.version", scope: "everywhere", keys: ["a"] }], without: [] });
const digest = "a".repeat(64);
const record = (source: string) => ({ version: 1 as const, slug: "work", digest, source });

it("validates both an offered source and a kept snapshot against the page catalogue", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(valid, { headers: { etag: `"${digest}"` } }))
    .mockResolvedValueOnce(Response.json({ kind: "kept", revision: digest, record: record(invalid) }));
  const client = createKeysClient(fetcher);
  expect(await client.proposal("work", digest)).toMatchObject({ kind: "proposal", record: record(valid) });
  expect(await client.read("/fixture/studio owner")).toMatchObject({ kind: "broken", revision: digest, validation: {
    diagnostics: [{ reason: "unknown_command", field: "bindings", index: 0 }],
  } });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/keys-files/work", "/keys-selection?directory=%2Ffixture%2Fstudio+owner"]);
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
