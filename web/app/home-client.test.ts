import { expect, it, vi } from "vitest";
import { createHomeClient } from "./home-client";
import source from "../test/fixtures/home/valid/three.json?raw";

const hash = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, "0")).join("");
const standard = { kind: "standard", revision: "standard" } as const;
const inA = "/home-selection?directory=%2Fdata%2Fa";
const broken = { kind: "broken", revision: "unreadable" } as const;
const kept = async () => {
  const record = { version: 1, slug: "morning", digest: await hash(source), source, schedule_thread_id: "thread-id" } as const;
  return { kind: "kept", revision: await hash(JSON.stringify(record)), record } as const;
};

it("gets and admits the offered exact bytes, and posts the same bytes on Keep", async () => {
  const current = await kept();
  const { slug, digest } = current.record;
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(source, { headers: { ETag: `"${digest}"` } }))
    .mockResolvedValueOnce(Response.json(current));
  const client = createHomeClient(fetcher);
  const trial = await client.tryOffer({ slug, digest, label: "Daily review" });
  expect(trial).toMatchObject({ kind: "read", value: { slug, digest, source, profile: { version: 1 } } });
  if (trial.kind !== "read") throw new Error("Expected the admitted offer");
  const write = { kind: "keep", directory: "/data/a", revision: standard.revision, record: { ...current.record, source: trial.value.source } } as const;
  expect(await client.write(write)).toMatchObject({ kind: "saved", choice: current });
  expect(fetcher.mock.calls.map(([path, init]) => [path, init?.method ?? "GET", init?.cache])).toEqual([
    ["/home-files/morning", "GET", "no-store"], [inA, "POST", "no-store"],
  ]);
  const { directory: _, ...body } = write;
  expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual(body);
});

it.each(['"different"', undefined])("refuses a nonmatching or missing bridge ETag (%s)", async tag => {
  const digest = await hash(source);
  const client = createHomeClient(async () => new Response(source, { headers: tag === undefined ? {} : { ETag: tag } }));
  expect(await client.tryOffer({ slug: "morning", digest, label: "Daily review" })).toEqual({ kind: "refused", reason: "invalid_digest" });
});

it("refuses an oversized stream even when it lies about its advertised length", async () => {
  const digest = await hash(source);
  const client = createHomeClient(async () => new Response("x".repeat(4097), { headers: { ETag: `"${digest}"`, "Content-Length": "1" } }));
  expect(await client.tryOffer({ slug: "morning", digest, label: "Daily review" })).toEqual({ kind: "refused", reason: "too_large" });
});

it.each([
  '{"version":1,"title":"Daily review","sources":["questions","questions"]}',
  `\uFEFF${source}`,
])("refuses exact bytes that match the digest but fail profile admission", async invalid => {
  const digest = await hash(invalid);
  const client = createHomeClient(async () => new Response(invalid, { headers: { ETag: `"${digest}"` } }));
  expect(await client.tryOffer({ slug: "morning", digest, label: "Daily review" })).toEqual({ kind: "refused", reason: "invalid_format" });
});

it("returns the bridge's current selection with a stale refusal rather than issuing a second request", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ kind: "refused", reason: "stale", current: broken }, { status: 409 }));
  expect(await createHomeClient(fetcher).write({ kind: "reset", directory: "/data/a", revision: "standard" })).toEqual({ kind: "refused", reason: "stale", current: broken });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([false, true])("observes the current selection once after a lost write reply, including when the read fails (%s)", async failed => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError("lost write reply"));
  if (failed) fetcher.mockRejectedValueOnce(new TypeError("lost read reply"));
  else fetcher.mockResolvedValueOnce(Response.json(standard));
  const result = await createHomeClient(fetcher).write({ kind: "reset", directory: "/data/a", revision: "unreadable" });
  expect(result).toEqual({ kind: "observed", read: failed ? { kind: "refused", reason: "unavailable" } : { kind: "read", value: standard } });
  expect(fetcher.mock.calls.map(([path, init]) => [path, init?.method ?? "GET"])).toEqual([[inA, "POST"], [inA, "GET"]]);
});

it("reads a kept choice without reading the proposal again", async () => {
  const current = await kept();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(current));
  expect(await createHomeClient(fetcher).read("/data/a")).toMatchObject({ kind: "read", value: current });
  expect(fetcher.mock.calls.map(([path]) => path)).toEqual([inA]);
});

it("takes another directory's refusal as an answer, not as a lost reply", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ kind: "refused", reason: "other_directory" }, { status: 409 }));
  const client = createHomeClient(fetcher);
  expect(await client.write({ kind: "reset", directory: "/data/a", revision: "unreadable" })).toEqual({ kind: "refused", reason: "other_directory" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await client.read("/data/a")).toEqual({ kind: "refused", reason: "other_directory" });
});
