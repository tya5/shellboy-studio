import { expect, it } from "vitest";
import { RetainedBudget } from "../../data/src/retained-budget";
import { HistoryBodies, readHistoryBody, RetainedBodies } from "../src/history-bodies";
import { fixtureModel } from "./fixture";

it.each([false, true])("keeps one saved-body read alive when either interested view closes (%s)", async closeSecond => {
  const { model, t, data } = await fixtureModel({ ownerResponds: call => call.command !== "history.read" });
  const store = new RetainedBodies(new RetainedBudget());
  const first = new HistoryBodies(store), second = new HistoryBodies(store);
  const id = "shared-body";
  const options = { current: () => true, manual: false, onePage: true };
  const read = (view: HistoryBodies) => readHistoryBody(data.operations, data.threadContext("lead"), view,
    { nodeId: id, ordinal: undefined }, () => model.t.peek(), options);
  try {
    const sent = t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
    const a = read(first), b = read(second);
    const call = await sent;
    (closeSecond ? second : first).dispose();
    expect(t.wasCanceled(call.id)).toBe(false);
    expect(t.calls("history.read").filter(call => (call.args as { node_id?: string }).node_id === id)).toHaveLength(1);
    t.okRaw(call.id, { node_id: id, kind: "user", text: "Saved question" });
    await Promise.all([a, b]);
    expect((closeSecond ? first : second).get(id)?.text).toBe("Saved question");
  } finally { first.dispose(); second.dispose(); model.dispose(); data.stop(); }
});

it("cancels the shared read when the last interested view closes", async () => {
  const { model, t, data } = await fixtureModel({ ownerResponds: call => call.command !== "history.read" });
  const store = new RetainedBodies(new RetainedBudget());
  const first = new HistoryBodies(store), second = new HistoryBodies(store);
  const id = "abandoned-body";
  const read = (view: HistoryBodies) => readHistoryBody(data.operations, data.threadContext("lead"), view,
    { nodeId: id, ordinal: undefined }, () => model.t.peek(), { current: () => true, manual: false });
  try {
    const sent = t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
    const a = read(first), b = read(second);
    const call = await sent;
    first.dispose();
    expect(t.wasCanceled(call.id)).toBe(false);
    second.dispose();
    expect(t.wasCanceled(call.id)).toBe(true);
    await Promise.all([a, b]);
    expect(store.get(HistoryBodies.key(id))).toBeUndefined();
  } finally { first.dispose(); second.dispose(); model.dispose(); data.stop(); }
});

it("preserves the prefix and its charge on failure, then completes on Retry after a budget increase", async () => {
  const { model, t, data } = await fixtureModel({ ownerResponds: call => call.command !== "history.read" });
  const budget = new RetainedBudget();
  const bodies = new HistoryBodies(new RetainedBodies(budget));
  const id = "bounded-body";
  const unpin = bodies.pin(HistoryBodies.key(id));
  try {
    const read = async (manual: boolean, cursor: string | undefined, respond: (id: number) => void) => {
      const pending = t.request("history.read", call => {
        const target = call.args as { node_id?: string; cursor?: string };
        return target.node_id === id && target.cursor === cursor;
      });
      const body = readHistoryBody(data.operations, data.threadContext("lead"), bodies, { nodeId: id, ordinal: undefined },
        () => model.t.peek(), { current: () => true, manual, onePage: true });
      respond((await pending).id);
      await body;
    };
    const page = (text: string, next_cursor?: string) => (request: number) =>
      t.okRaw(request, { node_id: id, kind: "user", text, next_cursor });
    await read(false, undefined, page("Visible prefix", "next"));
    const charged = budget.usage.peek().pinned;
    budget.setLimit(charged);
    await read(true, "next", request => t.ownerError(request, "io_failed", "Could not read message"));
    expect(bodies.get(id)).toMatchObject({ text: "Visible prefix", error: expect.any(String), loading: false });
    expect(budget.usage.peek().pinned).toBe(charged);
    const rest = "x".repeat(4096);
    await read(true, "next", page(rest));
    expect(bodies.get(id)).toMatchObject({ text: "Visible prefix", error: model.t.peek()("work.textUnavailable"), loading: false });
    expect(budget.usage.peek().pinned).toBe(charged);
    budget.setLimit(charged + 8192);
    await read(true, "next", page(rest));
    expect(bodies.get(id)).toMatchObject({ text: "Visible prefix" + rest, error: undefined, loading: false, continuation: undefined });
  } finally { unpin(); bodies.dispose(); model.dispose(); data.stop(); }
});
