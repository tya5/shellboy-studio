import { signal } from "@preact/signals-core";
import { expect, it, vi } from "vitest";
import { summary } from "../../data/test/harness";
import { Cancel, type Operations } from "../../data/src";
import { LargeThreadReview } from "../src/large-threads";
import { fixtureModel } from "./fixture";

it.each([false, true])("stops without starting a successor (cancellation refused: %s)", async refused => {
  let finish!: (value: Awaited<ReturnType<Operations["threadSize"]>["promise"]>) => void;
  const held = new Promise<Awaited<ReturnType<Operations["threadSize"]>["promise"]>>(resolve => { finish = resolve; });
  const refusal = Promise.resolve({ ok: false, error: { kind: "owner", code: "invalid_state", message: "No operation with that ID is known" } } as const);
  const stop = vi.fn(() => refused ? refusal : undefined);
  let started!: () => void;
  const dispatch = new Promise<void>(resolve => { started = resolve; });
  const threadSize = vi.fn<Operations["threadSize"]>(() => {
    started();
    return { promise: held, stop };
  });
  const threadRows = signal(new Map([["first", summary("first")], ["second", summary("second")]]));
  const review = new LargeThreadReview({ threadSize }, { threadRows, readMeasurementPage: async () => ({ ok: true, value: { items: ["first", "second"] } }) }, "owner", "epoch", () => true);
  await review.page();
  expect(threadSize).not.toHaveBeenCalled();
  const attempt = review.measure(true);
  await dispatch;
  expect(threadSize).toHaveBeenCalledWith("first", "owner", "epoch", expect.anything());
  review.stop();
  await review.measure(true);
  expect(stop).toHaveBeenCalledOnce();
  expect(review.pending.value?.stopping).toBe(true);
  expect(review.pending.value?.finishBeforeStop).toBe(refused ? true : undefined);
  finish({ ok: true, value: refused ? { history: 1, total: 2, measuredAt: "2026-12-06T12:00:00Z" } : null });
  await attempt;
  expect(threadSize).toHaveBeenCalledTimes(1);
  expect(review.sizes.value.has("first")).toBe(false);
  expect(review.pending.value).toBeUndefined();
});

it("walks every page with exact IDs even if titles are not retained", async () => {
  const threadSize = vi.fn<Operations["threadSize"]>(() => ({
    promise: Promise.resolve({ ok: true, value: { history: 1, total: 2, measuredAt: "2026-12-06T12:00:00Z" } }), stop: () => {},
  }));
  const threadRows = signal(new Map([["first", summary("first")]]));
  const review = new LargeThreadReview({ threadSize }, { threadRows, readMeasurementPage: async cursor => ({ ok: true, value:
    cursor ? { items: ["second"] } : { items: ["first"], next_cursor: "second-page" } }) }, "owner", "epoch", () => true);
  await review.page(true);
  await review.measure(true);
  expect(threadSize.mock.calls.map(([thread]) => thread)).toEqual(["first", "second"]);
  expect(review.sizes.value.get("second")?.measuredAt).toBe("2026-12-06T12:00:00Z");
  expect(review.ids.value).toEqual(["second"]);
  expect(review.complete.value).toBe(true);
});

it("correlates Stop to the exact wire operation and awaits its cancelled result", async () => {
  const { t, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const sizeRequest = t.request("thread.size", () => true);
  const stopRequest = t.request("operation.cancel", () => true);
  const attempt = model.ops.threadSize("lead", "i1", "epoch", new Cancel());
  const size = await sizeRequest;
  const stopping = attempt.stop();
  const stop = await stopRequest;
  expect(stop.args).toEqual({ operation_id: size.operation_id });
  expect(stop.selected_instance).toBe(size.selected_instance);
  t.ok(stop.id, { operation_id: size.operation_id, cancel_requested: true });
  expect(await stopping).toMatchObject({ ok: true, value: { cancel_requested: true } });
  t.ok(size.id, { status: "cancelled", thread_id: "lead" });
  expect(await attempt.promise).toMatchObject({ ok: true, value: null });
  model.dispose();
});

it("rejects an overtaken measurement list page and projects accepted archive and delete facts", async () => {
  const { t, data, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const old = summary("stale-row");
  const held = t.request("thread.list", call => (call.args as { archived?: string }).archived === "include");
  const read = data.readMeasurementPage(undefined, new Cancel());
  const page = await held;
  t.push({ t: "changed", config_changed: false, list: true, thread_ids: [] });
  t.ok(page.id, { items: [old] });
  expect(await read).toMatchObject({ ok: false });
  expect(data.threadRows.peek().has(old.thread_id)).toBe(false);

  const initial = t.request("thread.list", call => (call.args as { archived?: string }).archived === "include");
  const current = data.readMeasurementPage(undefined, new Cancel());
  t.ok((await initial).id, { items: [old] });
  expect(await current).toMatchObject({ ok: true, value: { items: [old.thread_id] } });
  for (const items of [[{ ...old, archived_at: "2026-12-06T12:00:00Z" }], []]) {
    const exact = t.request("thread.list", call => (call.args as { thread_ids?: string[] }).thread_ids?.includes(old.thread_id) === true);
    const published = new Promise<void>(resolve => {
      const off = data.threadRows.subscribe(rows => {
        if (rows.get(old.thread_id)?.archived_at === items[0]?.archived_at && (rows.has(old.thread_id) === (items.length > 0))) {
          queueMicrotask(() => off());
          resolve();
        }
      });
    });
    t.push({ t: "changed", config_changed: false, list: true, thread_ids: [old.thread_id] });
    t.ok((await exact).id, { items });
    await published;
  }
  expect(t.calls("thread.size")).toEqual([]);
  model.dispose();
});
