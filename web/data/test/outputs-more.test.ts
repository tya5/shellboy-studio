import { expect, it } from "vitest";
import { readMoreOutputs } from "../src/outputs-more";
import type { Outcome } from "../src/errors";
import type { Page } from "../src/protocol";

type Result = Outcome<Page<{ path: string }>>;
const expired: Result = { ok: false, error: { kind: "owner", code: "cursor_expired", message: "Expired" } };
const next: Result = { ok: true, value: { items: [{ path: "/workspace/release-notes.txt" }], next_cursor: "new-attachment-cut" } };

it("returns the new first page from the same More press rather than surfacing expiration", async () => {
  const read = async (cursor?: string) => cursor === "held-attachment-cut" ? expired : next;
  expect(await readMoreOutputs("attachments", "held-attachment-cut", () => true, read)).toEqual(next);
});

it("does not restart a retired press or restart again if the first page fails", async () => {
  const failure: Result = { ok: false, error: { kind: "invalid_response", message: "Restart failed" } };
  const read = async (cursor?: string) => cursor === "held-attachment-cut" ? expired : failure;
  expect(await readMoreOutputs("attachments", "held-attachment-cut", () => false, read)).toEqual(expired);
  expect(await readMoreOutputs("attachments", "held-attachment-cut", () => true, read)).toEqual(failure);
  expect(await readMoreOutputs("artifacts", "held-attachment-cut", () => true, read)).toEqual(expired);
});
