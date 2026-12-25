import { expect, it } from "vitest";
import { ownSendPresentation } from "../src/own-send-presentation";
import type { OwnSend } from "../src/model";

const row: OwnSend = { thread: "t", instance: "i1", place: "tail", operationId: "op", messageId: "own", text: "Original", kind: "plain", state: "accepted" };

it("keeps own text when the exact saved user body is deferred", () => {
  const result = ownSendPresentation([row], [{ node_id: "own", kind: "user", provenance: { client_operation_id: "op" }, items: null, items_unavailable_reason: "response_budget" }], []);
  expect(result.retire).toEqual([]);
  expect(result.tailRows.map(tail => tail.kind === "own" && tail.row)).toEqual([row]);
});

it("does not infer adoption from another node or from assistant text", () => {
  const result = ownSendPresentation([row], [{ node_id: "other", kind: "user", provenance: { client_operation_id: "different" } }, { node_id: "own", kind: "user" }, { node_id: "assistant", kind: "assistant_response", provenance: { client_operation_id: "op" } }], []);
  expect(result.retire).toEqual([]);
  expect(result.localRows).toEqual([row]);
});
