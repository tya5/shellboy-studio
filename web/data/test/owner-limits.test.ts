import { describe, expect, it } from "vitest";
import { Link } from "../src/link";
import { FakeOwnerDb, FakeTransport } from "./harness";
import { NATIVE_FRAME_BYTES, NATIVE_PROTOCOL_VERSION } from "./owner-limits";

function fixture() {
  const transport = new FakeTransport();
  const link = new Link(transport);
  const owner = new FakeOwnerDb();
  owner.history.t = Array.from({ length: 4 }, (_, ordinal) => ({ node_id: `n${ordinal}`, selection: { ordinal } }));
  link.start();
  transport.open();
  transport.onCall = call => {
    const result = owner.answer(call);
    if (result.ok) transport.ok(call.id, result.result);
    else transport.ownerError(call.id, result.code, result.message, result.details);
  };
  return { transport, link, owner };
}

const error = (code: string, message: string) => ({ ok: true, response: { ok: false, error: { code, message } } });

function send(link: Link, command: string, args: object) {
  return link.call(command, args).promise;
}

describe("fixture owner admission", () => {
  it("enforces requested positions before selecting rows or invoking a scenario override", async () => {
    const { link, owner, transport } = fixture();
    const tail = { thread_id: "t", before: 0, ordinal: 0, expect_node_id: "n0" };
    await expect(send(link, "history.window", { ...tail, after: 199 })).resolves.toMatchObject({ ok: true, response: { ok: true } });
    await expect(send(link, "history.window", { ...tail, after: 127, include_observation: true })).resolves.toMatchObject({ ok: true, response: { ok: true } });
    transport.onCall = () => { throw new Error("refused request reached the scenario override"); };
    for (const after of [128, 199]) {
      await expect(send(link, "history.window", { ...tail, after, include_observation: true })).resolves.toMatchObject(
        error("input_limit", "Selected observation exceeds its 128-node window bound"));
    }
    await expect(send(link, "history.window", { ...tail, after: 200, include_observation: true })).resolves.toMatchObject(
      error("invalid_argument", "before + after + 1 must be at most 200"));
    expect(owner.reads).toEqual(["history.window:t", "history.window:t"]);
  });

  it.each([
    ["message.list", { limit: 200 }, { limit: 201 }, "invalid_argument", "limit must be in 1..=200"],
    ["shell.list", { limit: 1 }, { limit: 0 }, "invalid_argument", "limit must be in 1..=200"],
    ["usage.get", { group_by: "day", limit: 168 }, { group_by: "day", limit: 169 }, "invalid_argument", "usage group limit must be 1..=168"],
    ["history.list", { excerpt_chars: 4096 }, { excerpt_chars: 4097 }, "invalid_argument", "excerpt-chars must be in 0..=4096"],
    ["history.read", { node_id: "n0", limit_bytes: 65536 }, { node_id: "n0", limit_bytes: 65537 }, "invalid_argument", "limit must be in 1..=65536"],
    ["attachment.list", { limit: 1, attachment_ids: ["a"] }, { limit: 1, attachment_ids: ["a", "b"] }, "input_limit", "attachment_ids exceeds the page limit"],
    ["history.read", { node_ids: ["\u00e9".repeat(128)] }, { node_ids: ["\u00e9".repeat(129)] }, "invalid_argument", "Expected a bounded list of distinct node IDs"],
    ["thread.list", { thread_ids: Array.from({ length: 200 }, (_, i) => `t-${i}`) }, { thread_ids: Array.from({ length: 201 }, (_, i) => `t-${i}`) }, "input_limit", "thread_ids accepts at most 200 IDs"],
    ["history.window", { include_observation: true, observe_node_ids: ["\u00e9".repeat(256)] }, { include_observation: true, observe_node_ids: ["\u00e9".repeat(257)] }, "invalid_argument", "observe_node_ids takes at most 128 nonempty node IDs"],
  ] as const)("enforces the pinned %s boundary", async (command, allowed, denied, code, message) => {
    const { transport, link } = fixture();
    transport.onCall = call => transport.ok(call.id, {});
    await expect(send(link, command, { ...allowed, thread_id: "t" })).resolves.toMatchObject({ ok: true, response: { ok: true } });
    await expect(send(link, command, { ...denied, thread_id: "t" })).resolves.toMatchObject(error(code, message));
    expect(transport.calls(command)).toHaveLength(1);
  });

  it("counts the serialized native request envelope and UTF-8 bytes before dispatch", async () => {
    const { transport, link } = fixture();
    transport.onCall = call => transport.ok(call.id, {});
    const shape = { protocol_version: NATIVE_PROTOCOL_VERSION, operation_id: "op", command: "message.send", args: { thread_id: "t", text: "" } };
    const budget = NATIVE_FRAME_BYTES - JSON.stringify(shape).length;
    const text = "\u00e9" + "a".repeat(budget - 2);
    await expect(send(link, shape.command, { thread_id: "t", text })).resolves.toMatchObject({ ok: true, response: { ok: true } });
    await expect(send(link, shape.command, { thread_id: "t", text: text + "a" })).resolves.toMatchObject(
      error("input_limit", "frame exceeds the byte limit"));
    expect(transport.calls(shape.command)).toHaveLength(1);
  });

  it("refuses an observed reply that cannot fit the native response frame", async () => {
    const { transport, link } = fixture();
    transport.onCall = call => transport.ok(call.id, { body: "a".repeat(NATIVE_FRAME_BYTES) });
    await expect(send(link, "history.window", { thread_id: "t", include_observation: true })).resolves.toMatchObject(
      error("input_limit", "Selected observation exceeds the frame limit; request a smaller window"));
  });
});
