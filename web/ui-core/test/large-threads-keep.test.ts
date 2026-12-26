import { translator as refusalTranslator } from "../src/i18n";
import { expect, it, vi } from "vitest";
import { fixtureSource, fixtureThread } from "../../data/test/read-session";
import { flush, summary } from "../../data/test/harness";
import { signalArrival } from "../../test-support/signal-arrival";
import type { Operations } from "../../data/src";
import { LargeThreadReview } from "../src/large-threads";
import { fixtureModel } from "./fixture";

// Studio #670 (decision 8087861184): the Large Threads list is a kept run. Its rows, sizes and selection stay over a loss
// and a restart of the same data directory; nothing is acted on until the current instance confirms the rows; another
// data directory starts empty, its sizes and selection too.
const size = { history: 1, raw: 1, managed: 0, total: 2, measuredAt: "2026-12-06T12:00:00Z" };
const measurement = (context: ReturnType<typeof fixtureThread>) => ({ promise: Promise.resolve({ ok: true, source: { ...fixtureSource, thread: context }, value: size } as const), stop: () => undefined });
const until = async (test: () => boolean) => { const arrived = signalArrival(() => test() ? true : undefined); try { await arrived.promise; } finally { arrived.dispose(); } };
const listed = (call: { command: string; args?: unknown }) => { const args = call.args as { order?: string; archived?: string; limit?: number }; return call.command === "thread.list" && args.order === "created" && args.archived === "include" && args.limit === 50; };

async function kept(threadSize: Operations["threadSize"] = vi.fn(measurement)) {
  // The page's own reads are answered by the test; everything else the App reads is answered by the owner.
  const { t, data, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: call => !listed(call) });
  const hello = (instance = "i1", epoch = "epoch", dataDir = "/temp/owner-a") => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", desktop: true, core_management: true, data_dir: dataDir,
    owner: { state: "connected", info: { protocol_version: 5, instance_id: instance, operation_epoch: epoch, capabilities: ["history.window", "events.named_request_fence"] } } });
  const read = () => t.request("thread.list", listed);
  const first = read();
  const review = new LargeThreadReview(data, { threadContext: fixtureThread, threadList: model.ops.threadList.bind(model.ops), threadSize }, () => refusalTranslator("en"));
  const reads = () => t.calls("thread.list").filter(listed).length;
  const answer = async (call: { id: number }, ids: string[], next_cursor?: string) => {
    t.ok(call.id, { items: ids.map(id => summary(id)), ...(next_cursor ? { next_cursor } : {}) });
    await until(() => !review.loading.value && [...review.rows.value.keys()].join() === ids.join());
  };
  return { t, review, hello, read, first, reads, answer, threadSize, close: () => { review.retire(); model.dispose(); } };
}

it("keeps rows, sizes and selection over a loss, acts on nothing while lost, and reads once at the return", async () => {
  const f = await kept();
  try {
    await f.answer(await f.first, ["a", "b"]);
    await f.review.measure(true);
    f.review.select("b", true);
    f.t.drop();
    expect([...f.review.rows.value.keys()]).toEqual(["a", "b"]);
    expect([...f.review.sizes.value.keys()]).toEqual(["a", "b"]);
    expect([...f.review.selected.value]).toEqual(["b"]);
    expect(f.review.confirmed.value).toBe(false);
    await f.review.measure(true);
    expect(f.threadSize).toHaveBeenCalledTimes(2);
    expect(f.review.consultFacts()).toBeUndefined();
    const again = f.read();
    f.t.open(); f.hello();
    // A row gone from the new list goes; the same instance's sizes stay with the rows that remain.
    await f.answer(await again, ["a"]);
    expect(f.review.confirmed.value).toBe(true);
    expect([...f.review.sizes.value.keys()]).toEqual(["a"]);
    await flush();
    expect(f.reads()).toBe(2);
  } finally { f.close(); }
});

it("shows a new instance's rows unconfirmed with their sizes, and keeps the sizes of the rows its first page lists", async () => {
  const f = await kept();
  try {
    await f.answer(await f.first, ["a", "b"]);
    await f.review.measure(true);
    const again = f.read();
    f.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", operation_epoch: "epoch-2", capabilities: ["history.window", "events.named_request_fence"] } } });
    const confirming = await again;
    expect([...f.review.rows.value.keys()]).toEqual(["a", "b"]);
    expect([...f.review.sizes.value.keys()]).toEqual(["a", "b"]);
    expect(f.review.confirmed.value).toBe(false);
    await f.review.measure(true);
    expect(f.threadSize).toHaveBeenCalledTimes(2);
    await f.answer(confirming, ["a", "b"]);
    expect(f.review.confirmed.value).toBe(true);
    expect([...f.review.sizes.value.keys()]).toEqual(["a", "b"]);
    expect(f.threadSize).toHaveBeenCalledTimes(2);
  } finally { f.close(); }
});

it("shows a refused confirming read as the list's failure; the kept rows stay unconfirmed until Retry confirms them", async () => {
  const f = await kept();
  try {
    await f.answer(await f.first, ["a"], "next");
    const again = f.read();
    f.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", operation_epoch: "epoch-2", capabilities: ["history.window", "events.named_request_fence"] } } });
    f.t.ownerError((await again).id, "io_failed", "List refused");
    await until(() => f.review.listError.value === refusalTranslator("en")("refusal.code.io_failed"));
    expect([...f.review.rows.value.keys()]).toEqual(["a"]);
    expect(f.review.confirmed.value).toBe(false);
    expect(f.review.moreBlock.value).toBe("unavailable");
    await flush();
    expect(f.reads()).toBe(2);
    const retry = f.read();
    const retried = f.review.refresh();
    await f.answer(await retry, ["a"], "next");
    await retried;
    expect(f.review.snapshot).toMatchObject({ confirmed: true, listError: undefined, moreBlock: undefined });
  } finally { f.close(); }
});

it("starts empty for another data directory, its sizes, selection and messages too, even where it lists the same Thread IDs", async () => {
  const f = await kept();
  try {
    await f.answer(await f.first, ["a", "b"]);
    await f.review.measure(true);
    f.review.select("a", true);
    f.review.error.value = "refused in the old directory";
    const directory = f.review.directory.value;
    const again = f.read();
    f.hello("i3", "epoch-3", "/temp/owner-b");
    expect(f.review.rows.value.size).toBe(0);
    expect(f.review.hasSnapshot.value).toBe(false);
    await f.answer(await again, ["a", "b"]);
    expect(f.review.sizes.value.size).toBe(0);
    expect(f.review.selected.value.size).toBe(0);
    expect(f.review.complete.value).toBe(false);
    expect(f.review.error.value).toBeUndefined();
    expect(f.review.directory.value).not.toBe(directory);
  } finally { f.close(); }
});

it("retries the loaded depth, and a failed retry leaves rows, sizes, order and count as they were", async () => {
  const f = await kept();
  try {
    await f.answer(await f.first, ["a"], "next");
    const second = f.read();
    const more = f.review.more();
    f.t.ok((await second).id, { items: [summary("b")] });
    await more;
    await f.review.measure(true);
    const before = f.review.snapshot;
    const retry = f.read();
    const retried = f.review.refresh();
    const head = await retry;
    expect((head.args as { cursor?: string }).cursor).toBeUndefined();
    const tail = f.read();
    f.t.ok(head.id, { items: [summary("a")], next_cursor: "next" });
    f.t.ownerError((await tail).id, "io_failed", "List refused");
    await retried;
    expect(f.review.snapshot).toMatchObject({ rows: before.rows, sizes: before.sizes, cursor: before.cursor, listError: refusalTranslator("en")("refusal.code.io_failed") });
    expect([...f.review.rows.value.keys()]).toEqual(["a", "b"]);
  } finally { f.close(); }
});

it("ends a Measure all walk at a loss and does not start it again at the return", async () => {
  let finish!: (value: Awaited<ReturnType<Operations["threadSize"]>["promise"]>) => void;
  const held = new Promise<Awaited<ReturnType<Operations["threadSize"]>["promise"]>>(resolve => { finish = resolve; });
  const stop = vi.fn(() => undefined);
  const threadSize = vi.fn<Operations["threadSize"]>(() => ({ promise: held, stop }));
  const f = await kept(threadSize);
  try {
    await f.answer(await f.first, ["a", "b"]);
    const walk = f.review.measure(true);
    expect(threadSize).toHaveBeenCalledOnce();
    f.t.drop();
    expect(stop).toHaveBeenCalledOnce();
    finish({ ok: false, source: { ...fixtureSource, thread: fixtureThread("a") }, error: { kind: "cancelled", diagnosticText: "Connection lost" } });
    await walk;
    expect(f.review.snapshot).toMatchObject({ pending: undefined, error: undefined });
    const again = f.read();
    f.t.open(); f.hello();
    await f.answer(await again, ["a", "b"]);
    await flush();
    expect(threadSize).toHaveBeenCalledOnce();
    expect(f.review.sizes.value.size).toBe(0);
  } finally { f.close(); }
});
