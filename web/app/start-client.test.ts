import { expect, it, vi } from "vitest";
import { createStartClient } from "./start-client";

const at = "/start-selection?directory=%2Fdata%2Fa";
const record = { version: 1, artifact_id: "today", title: "Today" } as const;
const kept = { kind: "kept", revision: "a".repeat(64), record } as const;
const answered = (body: unknown, status = 200) => vi.fn<typeof fetch>().mockImplementation(async () => Response.json(body, { status }));

it("keeps an App against the revision it was shown, in the directory it was chosen for", async () => {
  const fetcher = answered(kept);
  const write = { kind: "keep", revision: "standard", record } as const;
  expect(await createStartClient(fetcher).write("/data/a", write)).toEqual({ kind: "saved", choice: kept });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(at, expect.objectContaining({ method: "POST", body: JSON.stringify(write), cache: "no-store" }));
});

it.each([
  ["a lost answer", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("lost")), { kind: "unconfirmed" }],
  ["an answer about something else", answered({ kind: "standard", revision: "standard" }), { kind: "unconfirmed" }],
  ["a stale revision", answered({ kind: "refused", reason: "stale", current: kept }, 409), { kind: "refused", reason: "stale", current: kept }],
  ["another directory's bridge", answered({ kind: "refused", reason: "other_directory" }, 409), { kind: "refused", reason: "other_directory" }],
] as const)("sends a write once and tells %s", async (_, fetcher, result) => {
  expect(await createStartClient(fetcher).write("/data/a", { kind: "keep", revision: "standard", record })).toEqual(result);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([
  ["kept", kept, kept],
  ["an unknown field", { ...kept, record: { ...record, query: "a=1" } }, { kind: "refused", reason: "invalid_format" }],
  ["a blank title", { ...kept, record: { ...record, title: " " } }, { kind: "refused", reason: "invalid_format" }],
  ["an oversized answer", { ...kept, record: { ...record, title: "x".repeat(5000) } }, { kind: "refused", reason: "unavailable" }],
] as const)("admits only a record of this shape: %s", async (_, body, result) => {
  expect(await createStartClient(answered(body)).read("/data/a")).toEqual(result);
});
