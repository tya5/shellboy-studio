import { translator as refusalTranslator } from "../src/i18n";
import { fixtureSource, fixtureThread } from "../../data/test/read-session";
import { expect, it, vi } from "vitest";
import { signalArrival } from "../../test-support/signal-arrival";
import { summary } from "../../data/test/harness";
import { Cancel, type Operations } from "../../data/src";
import { LargeThreadReview } from "../src/large-threads";
import { fixtureModel } from "./fixture";

const size = { history: 1, raw: 1, managed: 0, total: 2, measuredAt: "2026-12-06T12:00:00Z" };
const measurement = (context: ReturnType<typeof fixtureThread>) => ({ promise: Promise.resolve({ ok: true, source: { ...fixtureSource, thread: context }, value: { ...size, total: context.threadId.length } } as const), stop: () => undefined });

const page = (ids: string[], next_cursor?: string) => ({ ok: true, source: fixtureSource, value: { items: ids.map(id => summary(id)), ...(next_cursor ? { next_cursor } : {}) } } as const);
const until = async (test: () => boolean) => { const arrived = signalArrival(() => test() ? true : undefined); try { await arrived.promise; } finally { arrived.dispose(); } };

/** A review on the real store (instance i1, epoch "epoch"); its first page is read when it is made. */
async function open(ops: Partial<Pick<Operations, "threadList" | "threadSize">>) {
  const { t, data, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch" });
  const review = new LargeThreadReview(data, { threadContext: fixtureThread, threadList: ops.threadList ?? (async () => page([])), threadSize: ops.threadSize ?? measurement }, () => refusalTranslator("en"));
  await until(() => review.hasSnapshot.value || review.listError.value !== undefined);
  return { t, data, review, close: () => { review.retire(); model.dispose(); } };
}

it.each([false, true])("stops without starting a successor (cancellation refused: %s)", async refused => {
  let finish!: (value: Awaited<ReturnType<Operations["threadSize"]>["promise"]>) => void;
  const held = new Promise<Awaited<ReturnType<Operations["threadSize"]>["promise"]>>(resolve => { finish = resolve; });
  const refusal = Promise.resolve({ ok: false, error: { kind: "owner", code: "invalid_state", diagnosticText: "No operation with that ID is known" } } as const);
  const stop = vi.fn(() => refused ? refusal : undefined);
  let started!: () => void;
  const dispatch = new Promise<void>(resolve => { started = resolve; });
  const threadSize = vi.fn<Operations["threadSize"]>(() => {
    started();
    return { promise: held, stop };
  });
  const f = await open({ threadSize, threadList: async () => page(["first", "second"]) });
  const review = f.review;
  try {
    expect(threadSize).not.toHaveBeenCalled();
    const attempt = review.measure(true);
    await dispatch;
    expect(threadSize).toHaveBeenCalledWith(fixtureThread("first"), "i1", "epoch", expect.anything());
    review.stop();
    await review.measure(true);
    expect(stop).toHaveBeenCalledOnce();
    expect(review.pending.value?.stopping).toBe(true);
    if (refused) await until(() => review.pending.value?.finishBeforeStop === true);
    expect(review.pending.value?.finishBeforeStop).toBe(refused ? true : undefined);
    finish({ ok: true, source: { ...fixtureSource, thread: fixtureThread("first") }, value: refused ? { history: 1, raw: 1, managed: 0, total: 2, measuredAt: "2026-12-06T12:00:00Z" } : null });
    await attempt;
    expect(threadSize).toHaveBeenCalledTimes(1);
    expect(review.sizes.value.has("first")).toBe(refused);
    expect(review.pending.value).toBeUndefined();
  } finally { f.close(); }
});

it.each([false, true])("has one continuation for Measure all and Show more (stop during page: %s)", async stopping => {
  let admit!: (value: ReturnType<typeof page>) => void;
  let sent!: () => void;
  const requested = new Promise<void>(resolve => { sent = resolve; });
  const held = new Promise<ReturnType<typeof page>>(resolve => { admit = resolve; });
  const threadList = vi.fn<Operations["threadList"]>(async args => {
    if (!args?.cursor) return page(["first"], "second");
    if (args.cursor === "second") { sent(); return held; }
    return page(["third"]);
  });
  const threadSize = vi.fn<Operations["threadSize"]>(measurement);
  const f = await open({ threadList, threadSize });
  const review = f.review;
  try {
    review.select("first", true);
    const all = review.measure(true);
    await requested;
    if (stopping) review.stop();
    admit(page(["second"], "third"));
    await all;
    if (stopping) {
      expect(review.cursor.value).toBe("third");
      expect(threadSize.mock.calls.map(([context]) => context.threadId)).toEqual(["first"]);
      await review.more();
      expect(review.selected.value.has("first")).toBe(true);
    } else expect(threadSize.mock.calls.map(([context]) => context.threadId)).toEqual(["first", "second", "third"]);
    expect([...review.rows.value.keys()]).toEqual(["first", "second", "third"]);
    expect(review.complete.value).toBe(!stopping);
    expect(review.cursor.value).toBeUndefined();
    await review.more();
    expect(threadList.mock.calls.map(([args]) => args?.cursor)).toEqual([undefined, "second", "third"]);
  } finally { f.close(); }
});

it("correlates Stop to the exact measurement and accepts local retirement for both callers", async () => {
  const { t, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const sizeRequest = t.request("thread.size", call => call.selected_instance === "i1" && (call.args as { thread_id?: string }).thread_id === "lead");
  const attempt = model.ops.threadSize(model.data.threadContext("lead"), "i1", "epoch", new Cancel());
  const size = await sizeRequest;
  const stopRequest = t.request("bridge.thread_size.stop", call => call.selected_instance === "i1"
    && (call.args as { operation_id?: string }).operation_id === size.operation_id);
  const stopping = attempt.stop();
  const stop = await stopRequest;
  expect(stop.args).toEqual({ operation_id: size.operation_id });
  expect(stop.selected_instance).toBe(size.selected_instance);
  t.push({ t: "measurement_retired", id: stop.id });
  expect(await stopping).toMatchObject({ ok: true, value: { status: "retired" } });
  t.push({ t: "measurement_retired", id: size.id });
  expect(await attempt.promise).toMatchObject({ ok: true, value: null });
  model.dispose();
});

it("keeps Core's History, raw output and managed files amounts apart, and their exact sum as the total (Studio #671)", async () => {
  const { t, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const sizeRequest = t.request("thread.size", call => (call.args as { thread_id?: string }).thread_id === "lead");
  const attempt = model.ops.threadSize(model.data.threadContext("lead"), "i1", "epoch", new Cancel());
  const size = await sizeRequest;
  t.okRaw(size.id, { thread_id: "lead", status: "measured", measured_at: "2026-12-25T01:20:00Z",
    history: { own_bytes: 10_000_000, shared_bytes: 240_000 }, raw: { own_bytes: 1_500_000, shared_bytes: 0 }, managed: { own_bytes: 960_000, shared_bytes: 100_000 } });
  expect(await attempt.promise).toMatchObject({ ok: true, value: { history: 10_240_000, raw: 1_500_000, managed: 1_060_000, total: 12_800_000, measuredAt: "2026-12-25T01:20:00Z" } });
  model.dispose();
});

it("marks a missed deletion on resync without reading until Refresh, then restores sizes only for re-admitted IDs", async () => {
  const { t, data, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const threadSize = vi.fn<Operations["threadSize"]>(measurement);
  const matches = (cursor?: string) => (call: { args?: unknown }) => {
    const args = call.args as { archived?: string; order?: string; cursor?: string };
    return args.archived === "include" && args.order === "created" && args.cursor === cursor;
  };
  const first = t.request("thread.list", matches());
  const review = new LargeThreadReview(data, { threadContext: fixtureThread, threadList: model.ops.threadList.bind(model.ops), threadSize }, () => refusalTranslator("en"));
  try {
    const sent = await first;
    t.ok(sent.id, page(["gone", "retained"]).value);
    await until(() => review.hasSnapshot.value);
    expect(threadSize).not.toHaveBeenCalled();
    await review.measure(true);
    review.select("gone", true);
    const before = t.calls("thread.list").filter(matches()).length;
    const marked = new Promise<void>(resolve => {
      const unsubscribe = review.stale.subscribe(stale => { if (stale) { unsubscribe(); resolve(); } });
    });
    t.push({ t: "resync" });
    await marked;
    expect(t.calls("thread.list").filter(matches())).toHaveLength(before);
    expect(review.rows.value.has("gone")).toBe(true);
    const refresh = t.request("thread.list", matches());
    const refreshed = review.refresh();
    t.ok((await refresh).id, page(["new"], "next").value);
    await refreshed;
    expect(review.rows.value.has("gone")).toBe(false);
    expect(review.selected.value.has("gone")).toBe(false);
    expect(review.sizes.value.size).toBe(0);
    expect(review.stale.value).toBe(false);
    const second = t.request("thread.list", matches("next"));
    const more = review.more();
    t.ok((await second).id, page(["retained"]).value);
    await more;
    expect([...review.sizes.value.keys()]).toEqual(["retained"]);
    expect(threadSize.mock.calls.map(([context]) => context.threadId)).toEqual(["gone", "retained"]);
  } finally { review.retire(); model.dispose(); }
});

it("distinguishes an unavailable first page from a successful empty list", async () => {
  const threadList = vi.fn<Operations["threadList"]>();
  threadList.mockResolvedValueOnce({ ok: false, source: fixtureSource, error: { kind: "owner", code: "io_failed", diagnosticText: "List refused" } }).mockResolvedValueOnce(page([]));
  const f = await open({ threadList });
  try {
    expect(f.review.listError.value).toBe(refusalTranslator("en")("refusal.read"));
    expect(f.review.complete.value).toBe(false);
    await f.review.refresh();
    expect(f.review.listError.value).toBeUndefined();
    expect(f.review.complete.value).toBe(true);
  } finally { f.close(); }
});

it("holds the same owner's slot after losing a sent measurement receipt", async () => {
  const { t, model } = await fixtureModel({ desktop: true, operationEpoch: "epoch", ownerResponds: () => true });
  const request = t.request("thread.size", () => true);
  const attempt = model.ops.threadSize(model.data.threadContext("lead"), "i1", "epoch", new Cancel());
  await request;
  t.drop();
  expect(await attempt.promise).toMatchObject({ ok: false, error: { kind: "cancelled" }, source: { thread: model.data.threadContext("lead") } });
  t.open();
  expect(await model.ops.threadSize(model.data.threadContext("second"), "i1", "epoch", new Cancel()).promise).toMatchObject({ ok: false, error: { kind: "busy" } });
  expect(t.calls("thread.size")).toHaveLength(1);
  model.dispose();
});

it("restores later selection only on accepted membership and clears missing intent at full coverage", async () => {
  const threadList = vi.fn<Operations["threadList"]>()
    .mockResolvedValueOnce(page(["first"], "next"))
    .mockResolvedValueOnce(page(["later", "deleted", "omitted"]))
    // Refresh reads the loaded depth again: two pages, the list not yet complete.
    .mockResolvedValueOnce(page(["first"], "new-next")).mockResolvedValueOnce(page(["later"], "rest"))
    .mockResolvedValueOnce(page(["omitted"]))
    .mockResolvedValueOnce(page(["first"], "new-next")).mockResolvedValueOnce(page(["later"], "rest")).mockResolvedValueOnce(page([]));
  const threadSize = vi.fn<Operations["threadSize"]>(measurement);
  const f = await open({ threadList, threadSize });
  const review = f.review;
  try {
    await review.more();
    for (const id of ["later", "deleted", "omitted"]) review.select(id, true);
    await review.refresh();
    expect(threadList.mock.calls.slice(2).map(([args]) => args?.cursor)).toEqual([undefined, "new-next"]);
    expect([...review.selected.value]).toEqual(["later"]);
    await review.measure(false);
    expect(threadSize.mock.calls.map(([context]) => context.threadId)).toEqual(["later"]);
    review.remove("deleted");
    await review.more();
    expect([...review.selected.value]).toEqual(["later", "omitted"]);
    await review.refresh();
    expect([...review.selected.value]).toEqual(["later"]);
    expect([...review.sizes.value.keys()]).toEqual(["later"]);
  } finally { f.close(); }
});

it("does not let a held read undo an exact Archive or removal", async () => {
  let publish!: (value: ReturnType<typeof page>) => void;
  const held = new Promise<ReturnType<typeof page>>(resolve => { publish = resolve; });
  const threadList = vi.fn<Operations["threadList"]>().mockResolvedValueOnce(page(["archive", "deleted"])).mockReturnValueOnce(held);
  const f = await open({ threadList });
  const review = f.review;
  try {
    review.select("deleted", true);
    await review.measure(false);
    expect(review.sizes.value.has("deleted")).toBe(true);
    const refresh = review.refresh();
    review.settleArchive("deleted", { ok: false, error: { kind: "owner", code: "io_failed", diagnosticText: "refused" } });
    expect(review.error.value).toBe(refusalTranslator("en")("refusal.code.io_failed"));
    review.settleArchive("deleted", { ok: false, error: { kind: "unconfirmed", diagnosticText: "connection ended before a reply" } });
    expect(review.error.value).toBe(refusalTranslator("en")("refusal.kind.unconfirmed"));
    expect(review.rows.value.has("deleted")).toBe(true);
    expect(review.selected.value.has("deleted")).toBe(true);
    expect(review.sizes.value.has("deleted")).toBe(true);
    review.settleArchive("archive", { ok: true, value: { archived: ["archive"] } });
    review.settleArchive("deleted", { ok: false, error: { kind: "owner", code: "thread_not_found", diagnosticText: "gone" } });
    // The read began before both facts: its page may still list them as they were.
    publish(page(["archive", "deleted"]));
    await refresh;
    expect(review.rows.value.get("archive")?.archived).toBe(true);
    expect(review.rows.value.has("deleted")).toBe(false);
    expect(review.selected.value.has("deleted")).toBe(false);
    expect(review.sizes.value.has("deleted")).toBe(false);
    expect(review.error.value).toBe(refusalTranslator("en")("refusal.code.thread_not_found"));
  } finally { f.close(); }
});

it("does not treat an overtaken final page as authoritative absence", async () => {
  let publish!: (value: ReturnType<typeof page>) => void;
  const held = new Promise<ReturnType<typeof page>>(resolve => { publish = resolve; });
  const threadList = vi.fn<Operations["threadList"]>()
    .mockResolvedValueOnce(page(["selected"], "next")).mockReturnValueOnce(held)
    .mockResolvedValueOnce(page(["head"], "next")).mockResolvedValueOnce(page(["selected"]))
    .mockResolvedValueOnce(page(["head"])).mockResolvedValueOnce(page(["selected"]));
  const f = await open({ threadList });
  const review = f.review;
  try {
    review.select("selected", true);
    // Refresh starts a new sequence where the selected ID is not on the head.
    const refresh = review.refresh(); f.data.listHint.value++; publish(page(["head"])); await refresh;
    expect(review.selected.value.size).toBe(0);
    await review.refresh(); await review.more();
    expect([...review.selected.value]).toEqual(["selected"]);
    await review.refresh(); await review.refresh();
    expect(review.selected.value.size).toBe(0);
  } finally { f.close(); }
});

it("hands Consult only scoped observations and explicit unknowns without acquiring facts", async () => {
  const threadList = vi.fn<Operations["threadList"]>().mockResolvedValueOnce(page(["known", "unknown", "unreadable"], "next"));
  const threadSize = vi.fn<Operations["threadSize"]>(id => id.threadId === "known" ? measurement(id) : {
    promise: Promise.resolve({ ok: false, error: { kind: "owner", code: "io_failed", diagnosticText: "Unavailable" } }), stop() {},
  });
  const f = await open({ threadList, threadSize });
  const review = f.review;
  try {
    review.select("known", true); review.select("unreadable", true); await review.measure(false);
    f.data.listHint.value++;
    expect(review.consultFacts()).toEqual({ stale: true, more: true, complete: false, rows: [
      { id: "known", observation: { ...size, total: 5 }, unreadable: false },
      { id: "unknown", observation: undefined, unreadable: false },
      { id: "unreadable", observation: undefined, unreadable: true },
    ] });
    expect(threadList).toHaveBeenCalledOnce();
    expect(threadSize).toHaveBeenCalledTimes(2);
  } finally { f.close(); }
});

it("marks the children Core archived with their parent, in loaded rows and in a page still in flight (Studio issue 587)", async () => {
  let publish!: (value: ReturnType<typeof page>) => void;
  const held = new Promise<ReturnType<typeof page>>(resolve => { publish = resolve; });
  const threadList = vi.fn<Operations["threadList"]>().mockResolvedValueOnce(page(["parent", "child", "other"], "next")).mockReturnValueOnce(held);
  const f = await open({ threadList });
  const review = f.review;
  try {
    const more = review.more();
    review.settleArchive("parent", { ok: true, value: { archived: ["parent", "child", "late"], already: ["earlier"] } });
    publish(page(["late", "earlier", "unrelated"]));
    await more;
    expect([...review.rows.value.values()].filter(row => row.archived).map(row => row.thread_id)).toEqual(["parent", "child", "late", "earlier"]);
  } finally { f.close(); }
});
