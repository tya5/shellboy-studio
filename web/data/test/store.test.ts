import { signalArrival } from "../../test-support/signal-arrival";
import { effect, signal } from "@preact/signals-core";
import { LIST_READ_SCOPE, ReadLease } from "../src/read-cache";
import { HumanInbox } from "../src/human-inbox";
import { NamedInbox } from "../src/named-inbox";
import { DEFAULT_RETAINED_BYTES, RetainedBudget } from "../src/retained-budget";
import type { Outcome } from "../src/errors";
const nextOrdinal = () => { let ordinal = 0; return () => ++ordinal; };
import { describe, expect, it } from "vitest";
import { type Preview } from "../src/live";
import { PAGE_LIMIT, MAX_WATCHED_THREADS, ShellboyData, childPageKey, type ListFilter, type StoreListReader } from "../src/store";
import { Cancel } from "../src/operations";
import { INDEX_RETENTION_REFUSAL } from "../src/store-index";
import type { ThreadListArgs, ThreadSummary } from "../src/protocol";

import { capable, endpoint, fixture as enrolledFixture, ready } from "./enrolled-tree-fixture";
import { watchReady } from "../../test-support/enrolled-watch";
import { activeBaseline, activeCursor, connected, details, FakeOwnerDb, FakeTransport, flush, pendingReply, respondAsOwner, settle, summary } from "./harness";

/** The 1000-row bound the pin and list reads once had. */
const FORMER_LIST_CAP = 1000;
/** Core's created order: row i is the i-th newest (Studio issue 587: a reread stops at the last shown row by this order). */
const createdAt = (i: number) => new Date(Date.UTC(2026, 0, 1) - i * 60_000).toISOString();

async function setup(opts: { owner?: boolean; capabilities?: string[]; flat?: true } = {}) {
  const t = new FakeTransport();
  if (opts.flat) t.flatThreadList = true;
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t, newId: () => "id" });
  const db = new FakeOwnerDb();
  data.start();
  t.open();
  if (opts.owner !== false) {
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: opts.capabilities ? { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: opts.capabilities } } : connected });
    await flush();
  }
  return { t, data, db };
}

it("keeps accepted sidebar child totals during a held refresh and partial failure", async () => {
  const { data, t, db } = await setup();
  respondAsOwner(t, db);
  const key = childPageKey("parent", "exclude");
  const totals = () => data.childTotals.value.get(key);
  const count = (state?: string) => t.request("thread.list", call => {
    const args = call.args as { parent?: string; state?: string; count_only?: boolean };
    return args.parent === "parent" && args.count_only === true && args.state === state;
  });
  const first = count(), firstRunning = count("running");
  const ready = signalArrival(() => totals()?.count === 3 && totals()?.running === 2 ? true : undefined);
  const sidebar = data.trackThreadList();
  const demand = data.trackChildTotals(data.threadContext("parent"), "exclude");
  let observe = () => {};
  const updated = signalArrival(() => totals()?.running === 0 ? true : undefined);
  try {
    t.ok((await first).id, { items: [], total: 3 });
    t.ok((await firstRunning).id, { items: [], total: 2 });
    await ready.promise;
    let lostCount = false, lostRunning = false;
    observe = effect(() => {
      const value = totals();
      if (value?.count === undefined) lostCount = true;
      if (value?.running === undefined) lostRunning = true;
    });
    const held = count(), nextRunning = count("running");
    t.push({ t: "changed", list: false, index_changed: true, config_changed: false, thread_ids: [] });
    const request = await held;
    expect(totals()).toMatchObject({ count: 3, running: 2 });
    t.push({ t: "result", id: request.id, error: { code: "unavailable", message: "fixture refusal" } });
    const running = await nextRunning;
    expect(totals()).toMatchObject({ count: 3, running: 2 });
    t.ok(running.id, { items: [], total: 0 });
    await updated.promise;
    expect(totals()).toMatchObject({ count: 3, running: 0 });
    expect(lostCount).toBe(false);
    expect(lostRunning).toBe(false);
  } finally { observe(); ready.dispose(); updated.dispose(); demand.close(); sidebar.close(); data.stop(); }
});

type IndexBand = "main" | "archive" | "pinned";
const indexBand = (band: IndexBand) => (call: ReturnType<FakeTransport["calls"]>[number]) => {
  const args = call.args as { order?: string; archived?: string; tags?: string[]; parent?: string };
  return args.order === "created" && !args.parent && (band === "pinned" ? args.tags?.includes("pin")
    : band === "archive" ? args.archived === "only" : !args.archived) === true;
};
const reserveIndex = (t: FakeTransport, band: IndexBand, cursor?: string) =>
  t.request("thread.list", call => indexBand(band)(call) && (call.args as { cursor?: string }).cursor === cursor);

const childRead = (call: { args?: unknown }) => {
  const args = call.args as Pick<ThreadListArgs, "parent"> & { count_only?: boolean };
  return args.parent === "parent" && !args.count_only;
};
const childKey = childPageKey("parent", "exclude");
const firstChild = summary("child", { parent_thread_id: "parent", state: "running" });
const notifyChild = (t: FakeTransport) => t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["child"] });

type ListWitness = (data: ShellboyData, t: FakeTransport) => {
  read: () => ReturnType<FakeTransport["request"]>;
  shown: () => boolean;
  open?: () => { close(): void };
  args?: Partial<ThreadListArgs>;
};
type ListWitnessKind = StoreListReader | "filtered" | "enrolled";
const cases = {
  list: (d, t) => ({ read: () => reserveIndex(t, "main"), shown: () => d.threadList.value.items.some(r => r.thread_id === "row"), args: { roots: true } }),
  archive: (d, t) => ({ read: () => reserveIndex(t, "archive"), shown: () => d.archivedList.value.items.some(r => r.thread_id === "row"), args: { roots: true, archived: "only" } }),
  pinned: (d, t) => ({ read: () => reserveIndex(t, "pinned"), shown: () => d.pinnedThreads.value.some(r => r.thread_id === "row"), args: { tags: ["pin"] } }),
  filtered: (d, t) => {
    d.setListFilter({ query: "Venue" });
    return { read: () => t.request("thread.list", c => indexBand("main")(c) && (c.args as ThreadListArgs).query === "Venue"),
      shown: () => d.threadList.value.items.some(r => r.thread_id === "row"), args: { query: "Venue" } };
  },
  children: (d, t) => ({ read: () => t.request("thread.list", childRead), shown: () => d.childLists.value.get(childKey)?.items.includes("child") === true,
    open: () => d.trackParentChildren(d.threadContext("parent"), "exclude"), args: { parent: "parent" } }),
  active: (d, t) => ({ read: () => t.request("thread.active", () => true), shown: () => d.activeThreadIds.value.includes("row") }),
  enrolled: async () => {
    const f = enrolledFixture();
    const row = summary("row", { title: "Venue" });
    try {
      (await f.awaitCall("changes")).reply(capable("opening"));
      const first = await f.tree("roots");
      let watch = await f.awaitCall("changes", 1);
      for (const cursor of ["first", "second", "third"]) {
        const result = watchReady(endpoint, cursor);
        const next = f.awaitCall("changes", f.calls.indexOf(watch) + 1);
        watch.reply({ ...result, page: { ...result.page, thread_ids: ["child"] } });
        watch = await next;
      }
      const next = f.tree("roots", f.calls.indexOf(first) + 1);
      first.reply(ready({ ...first.body, items: [row] }));
      await next;
      expect(f.data.threadList.value.items.map(r => r.thread_id)).toEqual(["row"]);
    } finally { f.close(); }
  },
} satisfies Record<Exclude<ListWitnessKind, "enrolled">, ListWitness> & Record<"enrolled", () => Promise<void>>;

it.each(Object.keys(cases) as ListWitnessKind[])("accepts the first %s read while committed changes arrive faster than the reply", async kind => {
  if (kind === "enrolled") return cases.enrolled();
  const { t, data, db } = await setup({ owner: false });
  respondAsOwner(t, db);
  const witness: ListWitness = cases[kind];
  const { read, shown, open, args } = witness(data, t);
  const first = read();
  const list = data.trackThreadList();
  const lease = open?.();
  t.push({ t: "hello", bridge_version: "0.1.0", enrolled_owner: null,
    owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["thread.tags"] } } });
  try {
    const request = await first;
    if (args) expect(request.args).toMatchObject(args);
    const next = read();
    const row = kind === "children" ? firstChild : summary("row", { title: "Venue", ...(kind === "archive" && { archived_at: createdAt(0) }), ...(kind === "pinned" && { tags: ["pin"] }) });
    for (const title of ["Working", "Still working", "Almost done"]) {
      db.threads.child = { ...firstChild, title };
      notifyChild(t);
    }
    t.ok(request.id, kind === "active" ? activeBaseline([row]) : { items: [row] });
    const follow = await next;
    expect(shown()).toBe(true);
    t.ok(follow.id, kind === "active" ? activeBaseline([row], 3) : { items: [row] });
  } finally { lease?.close(); list.close(); data.stop(); }
});

it.each(["reply first", "disconnect", "close"])("settles a child page after %s", async order => {
  const { t, data, db } = await setup({ owner: false });
  respondAsOwner(t, db);
  const hello = () => t.push({ t: "hello", bridge_version: "0.1.0", enrolled_owner: null, owner: connected });
  const open = () => data.trackParentChildren(data.threadContext("parent"), "exclude");
  const first = t.request("thread.list", childRead);
  const list = data.trackThreadList();
  let lease = open();
  hello();
  const rows = () => data.childLists.value.get(childKey)?.rows;
  const named = (title: string) => signalArrival(() => rows()?.find(row => row.title === title));
  const shown = named("Current child");
  try {
    const request = await first;
    const next = t.request("thread.list", childRead);
    const currentChild = { ...firstChild, title: "Current child" };
    if (order === "reply first") {
      const initial = named(firstChild.title);
      try { t.ok(request.id, { items: [firstChild] }); await initial.promise; } finally { initial.dispose(); }
      db.threads.child = currentChild;
      notifyChild(t);
      expect(rows()?.[0]?.thread_id).toBe("child");
    } else if (order === "disconnect") {
      t.drop(); t.open(); hello();
    } else {
      lease.close(); lease = open();
    }
    const fresh = await next;
    t.ok(fresh.id, { items: [currentChild] });
    await shown.promise;
  } finally { shown.dispose(); lease.close(); list.close(); data.stop(); }
});

it("coalesces a hint burst behind held Thread detail and Running Work replies", async () => {
  const { data, t, db } = await setup();
  respondAsOwner(t, db);
  const forLead = (call: ReturnType<typeof t.calls>[number]) => (call.args as { thread_id?: string }).thread_id === "lead";
  const detailRequest = () => t.request("thread.get", forLead);
  const workRequest = () => t.request("status", forLead);
  const firstDetail = detailRequest(), firstWork = workRequest();
  const opened = data.openThread(data.threadContext("lead"), nextOrdinal());
  if (!opened.ok) throw new Error(opened.error.diagnosticText);
  const thread = opened.value;
  const detailTitles = new Set<string>(), workIds = new Set<string>();
  const observe = effect(() => {
    const title = thread.detail.value.value?.title;
    if (title) detailTitles.add(title);
    for (const item of thread.work.value.value?.items ?? []) workIds.add(item.id);
  });
  const current = signalArrival(() => thread.detail.value.value?.title === "Current detail"
    && thread.work.value.value?.items.some(item => item.id === "current") ? true : undefined);
  const counts = () => [t.calls("thread.get").filter(forLead).length, t.calls("status").filter(forLead).length];
  try {
    thread.setWorkActive(true);
    const [detail, work] = await Promise.all([firstDetail, firstWork]);
    const nextDetail = detailRequest(), nextWork = workRequest();
    const run = (id: string) => ({ kind: "run" as const, id, state: "running", thread_id: "lead" });
    for (let i = 0; i < 3; i++) t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["lead"] });
    expect(counts()).toEqual([1, 1]);
    t.ok(detail.id, details("lead", { title: "Superseded detail" }));
    t.ok(work.id, { items: [run("obsolete")] });
    const [detailFollowUp, workFollowUp] = await Promise.all([nextDetail, nextWork]);
    t.ok(detailFollowUp.id, details("lead", { title: "Current detail" }));
    t.ok(workFollowUp.id, { items: [run("current")] });
    await current.promise;
    expect(counts()).toEqual([2, 2]);
    expect(t.cancels()).not.toContain(detail.id);
    expect(t.cancels()).not.toContain(work.id);
    expect(thread.captureDetail()?.value.title).toBe("Current detail");
    expect(detailTitles).toEqual(new Set(["Current detail"]));
    expect(workIds).toEqual(new Set(["current"]));
  } finally { current.dispose(); observe(); thread.close(); data.stop(); }
});

describe("deferred Inbox row refresh IDs", () => {
  it("keeps the awaiting cut and held rows over a Core restart until the new instance's reads replace or remove them, and drops the rest of the cache (Studio issues 587, 590)", async () => {
    const { t, data, db } = await setup();
    const exactRead = (call: { args?: unknown }) => !!(call.args as { thread_ids?: string[] } | undefined)?.thread_ids;
    const awaitingRead = (call: { args?: unknown }) => (call.args as { awaiting?: string } | undefined)?.awaiting === "human";
    db.threads.gone = summary("gone", { title: "Gone", awaiting_named_count: 1 });
    db.threads.kept = summary("kept", { title: "Kept", awaiting_named_count: 1 });
    db.threads.cold = summary("cold", { title: "Cold" });
    // The fake owner does not filter by awaiting; the cold row is not part of the question.
    const awaiting = () => data.awaitingHuman.state.value.items.map(row => row.thread_id).filter(id => id !== "cold").sort();
    const demand = data.trackAwaitingHuman();
    void data.holdThreadRows(["cold"]);
    await settle(t, db);
    void data.holdThreadRows([]);
    const close = data.trackThreadRows(() => ["gone", "kept"]);
    try {
      await settle(t, db);
      expect(data.threadRows.value.get("cold")?.title).toBe("Cold");
      expect(awaiting()).toEqual(["gone", "kept"]);
      // Deleted while the owner was down.
      delete db.threads.gone;
      const list = t.request("thread.list", awaitingRead);
      const reread = t.request("thread.list", exactRead);
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "successor", capabilities: ["history.window"] } } });
      const calls = await Promise.all([reread, list]);
      // Nothing holds the cold row, so it goes at once; held names and the mark's cut stay until replaced.
      expect(data.threadRows.value.has("cold")).toBe(false);
      expect(data.threadRows.value.get("gone")?.title).toBe("Gone");
      expect(awaiting()).toEqual(["gone", "kept"]);
      expect(data.awaitingHuman.state.value.stale).toBe(true);
      for (const call of calls) {
        const out = db.answer(call);
        if (!out.ok) throw new Error("unexpected fake owner error");
        db.answered.add(call.id);
        t.ok(call.id, out.result);
        await flush();
      }
      await settle(t, db);
      expect(data.threadRows.value.has("gone")).toBe(false);
      expect(data.threadRows.value.get("kept")?.title).toBe("Kept");
      expect(awaiting()).toEqual(["kept"]);
      expect(data.awaitingHuman.state.value.stale).toBe(false);
    } finally { close(); demand.close(); data.stop(); }
  });

  it("keeps a held ID to read when a list-only hint discards its read, and reads it again", async () => {
    const { t, data } = await setup();
    const exact = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list"
      && (call.args as { thread_ids?: string[] }).thread_ids?.join() === "a";
    const listOnly = () => t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    try {
      void data.holdThreadRows(["a"]); await flush();
      const first = t.calls().filter(exact).at(-1)!;
      listOnly(); await flush();
      t.ok(first.id, { items: [summary("a", { title: "discarded" })] }); await flush();
      expect(data.threadRows.value.has("a")).toBe(false);
      const again = t.calls().filter(exact).at(-1)!;
      expect(again.id).not.toBe(first.id);
      t.ok(again.id, { items: [summary("a", { title: "current" })] }); await flush();
      expect(data.threadRows.value.get("a")?.title).toBe("current");
      // Accepted: a later list-only hint has nothing of it left to read.
      const reads = t.calls().filter(exact).length;
      listOnly(); await flush();
      expect(t.calls().filter(exact)).toHaveLength(reads);
    } finally { data.stop(); }
  });

  it("reads the awaiting rows with archived Threads and keeps their membership while a reread brings the same members (Studio issue 587)", async () => {
    const { t, data } = await setup();
    const awaitingRead = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list"
      && (call.args as { awaiting?: string }).awaiting === "human";
    const demand = data.trackAwaitingHuman();
    const answer = async (...rows: ReturnType<typeof summary>[]) => {
      const call = t.calls().filter(awaitingRead).at(-1)!;
      expect(call.args).toEqual({ order: "created", limit: PAGE_LIMIT, awaiting: "human", archived: "include" });
      t.ok(call.id, { items: rows }); await flush();
      return call.id;
    };
    const reread = async () => { t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false }); await flush(); };
    try {
      await flush();
      const first = await answer(summary("a", { awaiting_named_count: 1 }));
      const rows = data.awaitingMembership.value;
      expect(rows.map(row => row.thread_id)).toEqual(["a"]);
      await reread();
      expect(await answer(summary("a", { awaiting_named_count: 1 }))).not.toBe(first);
      expect(data.awaitingMembership.value).toBe(rows);
      await reread();
      await answer(summary("a", { awaiting_named_count: 1 }), summary("b", { awaiting_named_count: 1, archived_at: "2026-12-01T00:00:00Z" }));
      expect(data.awaitingMembership.value.map(row => row.thread_id)).toEqual(["a", "b"]);
    } finally { demand.close(); data.stop(); }
  });

  it("reads only the IDs a hold adds", async () => {
    const { t, data, db } = await setup();
    for (const id of ["a", "b", "c"]) db.threads[id] = summary(id);
    const asked = () => t.calls("thread.list").flatMap(call => (call.args as { thread_ids?: string[] }).thread_ids ?? []);
    void data.holdThreadRows(["a", "b"]);
    await settle(t, db);
    const before = asked().length;
    void data.holdThreadRows(["a", "b", "c"]);
    await settle(t, db);
    expect(asked().slice(before)).toEqual(["c"]);
    data.stop();
  });

  it("reports a row when the store accepts it, not on a read of the held row, and again after the budget dropped it (Studio issue 610)", async () => {
    const { t, data, db } = await setup();
    db.threads.a = summary("a", { title: "A" });
    const entered: string[][] = [];
    const stop = data.observeEnteredRows(rows => entered.push(rows.map(row => row.thread_id)));
    let close = data.trackThreadRows(() => ["a"]);
    await settle(t, db);
    db.threads.a = summary("a", { title: "A again" });
    t.push({ t: "changed", thread_ids: ["a"], list: true, config_changed: false });
    await settle(t, db);
    expect(data.threadRows.value.get("a")?.title).toBe("A again");
    expect(entered).toEqual([["a"]]);
    close();
    await settle(t, db);
    data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
    expect(data.threadRows.value.has("a")).toBe(false);
    data.retainedBudget.setLimit(DEFAULT_RETAINED_BYTES);
    close = data.trackThreadRows(() => ["a"]);
    await settle(t, db);
    expect(entered).toEqual([["a"], ["a"]]);
    close(); stop(); data.stop();
  });

  it("holds the union of what open screens name, reads it again from a new Core, and releases a closed screen's rows", async () => {
    const { t, data, db } = await setup();
    data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
    db.threads.a = summary("a", { title: "A" });
    db.threads.b = summary("b", { title: "B" });
    const closeA = data.trackThreadRows(() => ["a"]);
    const closeB = data.trackThreadRows(() => ["a", "b"]);
    await settle(t, db);
    expect([...data.threadRows.value.keys()].sort()).toEqual(["a", "b"]);
    db.threads.b = summary("b", { title: "B on the new Core" });
    t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "successor", capabilities: ["history.window"] } } });
    await settle(t, db);
    expect(data.threadRows.value.get("b")?.title).toBe("B on the new Core");
    closeB();
    await settle(t, db);
    expect([...data.threadRows.value.keys()]).toEqual(["a"]);
    closeA();
    expect(data.heldThreadIds.value).toEqual([]);
    data.stop();
  });

  it("rereads Inbox titles on a sender-set change or resync, not on a page publication", async () => {
    const { t, data, db } = await setup();
    db.threads.a = summary("a", { title: "Before" });
    db.threads.b = summary("b");
    db.threads.c = summary("c");
    const accepted = signal(["a", "b"]);
    const close = data.trackThreadRows(() => accepted.value);
    const reads = () => t.calls("thread.list").filter(call => (call.args as { thread_ids?: string[] }).thread_ids);
    try {
      await settle(t, db);
      expect(reads()).toHaveLength(1);
      accepted.value = ["b", "a", "a"];
      await settle(t, db);
      expect(reads()).toHaveLength(1);
      accepted.value = ["a", "c"];
      await settle(t, db);
      expect(reads()).toHaveLength(2);
      db.threads.a = summary("a", { title: "After" });
      t.push({ t: "resync" });
      await settle(t, db);
      expect(reads()).toHaveLength(3);
      expect(data.threadRows.peek().get("a")?.title).toBe("After");
    } finally { close(); data.stop(); }
  });

  it("coalesces an in-flight read to the latest displayed ID set", async () => {
    const { t, data, db } = await setup();
    db.threads.old = summary("old");
    db.threads.latestA = summary("latestA");
    db.threads.latestB = summary("latestB");

    const first = data.holdThreadRows(["old"]);
    await flush();
    const read = (except?: number) => t.calls("thread.list").find(call => call.id !== except && (call.args as { thread_ids?: string[] }).thread_ids);
    const firstCall = read()!;
    expect((firstCall.args as { thread_ids: string[] }).thread_ids).toEqual(["old"]);

    const second = data.holdThreadRows(["latestA", "latestB"]);
    await flush();
    const firstResult = db.answer(firstCall);
    if (!firstResult.ok) throw new Error("unexpected fake owner error");
    t.ok(firstCall.id, firstResult.result);
    await flush();

    const nextCall = read(firstCall.id)!;
    expect((nextCall.args as { thread_ids: string[] }).thread_ids).toEqual(["latestA", "latestB"]);
    const nextResult = db.answer(nextCall);
    if (!nextResult.ok) throw new Error("unexpected fake owner error");
    t.ok(nextCall.id, nextResult.result);
    await Promise.all([first, second]);
    expect([...data.threadRows.peek().keys()].sort()).toEqual(["latestA", "latestB", "old"]);
    data.stop();
  });
});

describe("Activity status publication", () => {
  function historyRead(t: FakeTransport, nodeId: string, except?: number) {
    return t.calls("history.read").find(call => call.id !== except
      && (call.args as { node_id?: string }).node_id === nodeId);
  }
  function replyOk(t: FakeTransport, db: FakeOwnerDb, call: ReturnType<FakeTransport["calls"]>[number]): void {
    const result = db.answer(call);
    if (!result.ok) throw new Error("fake owner read failed");
    t.ok(call.id, result.result);
  }

  it("retires the Core Work continuation and its page pin on last watcher release", async () => {
    const { t, data } = await setup({ owner: false });
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "fixture", core_management: true, owner: connected });
    const firstWatcher = data.watchCoreStatus();
    const lastWatcher = data.watchCoreStatus();
    try {
      const first = t.calls("status")[0]!;
      const continuation = new Promise<number>(resolve => {
        t.onCall = call => { if (call.command === "status" && (call.args as { cursor?: string }).cursor === "tail") resolve(call.id); };
      });
      t.ok(first.id, { instance_id: "i1", items: [], next_cursor: "tail" });
      const tail = await continuation;
      const pinned = data.retainedBudget.usage.peek().pinned;
      expect(pinned).toBeGreaterThan(0);
      expect(data.coreWork.value.snapshot).toBeUndefined();
      firstWatcher.close();
      expect(t.cancels()).not.toContain(tail);
      lastWatcher.close();
      expect(t.cancels()).toContain(tail);
      expect(data.retainedBudget.usage.peek().pinned).toBeLessThan(pinned);
      const nextRoot = new Promise<number>(resolve => {
        t.onCall = call => { if (call.command === "status" && !(call.args as { cursor?: string }).cursor) resolve(call.id); };
      });
      const successor = data.watchCoreStatus();
      try {
        t.ok(tail, { instance_id: "i1", items: [{ kind: "shell", id: "retired", state: "running" }] });
        const next = await nextRoot;
        expect(data.coreWork.value.snapshot).toBeUndefined();
        let stop: (() => void) | undefined;
        const published = new Promise<void>(resolve => {
          stop = effect(() => { if (data.coreWork.value.snapshot?.complete) resolve(); });
        });
        try {
          t.ok(next, { instance_id: "i1", items: [] });
          await published;
          expect(data.coreWork.value.snapshot?.rows).toEqual([]);
        } finally { stop?.(); }
      } finally { successor.close(); }
    } finally { firstWatcher.close(); lastWatcher.close(); data.stop(); }
  });

  it("accepts at most four pages of Core work, and a repeated cursor, as an incomplete list", async () => {
    for (const [next, pages] of [[(n: number) => `page-${n}`, 4], [() => "same", 2]] as const) {
      const { t, data } = await setup({ owner: false });
      let asked = 0;
      t.onCall = call => { if (call.command === "status") queueMicrotask(() => t.ok(call.id, { instance_id: "i1", items: [{ kind: "shell", id: `s${asked}`, thread_id: "lead", state: "running" }], next_cursor: next(++asked) })); };
      const settled = new Promise<void>(resolve => {
        const stop = effect(() => { if (data.coreWork.value.proof) { resolve(); queueMicrotask(() => stop()); } });
      });
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "fixture", core_management: true, owner: connected });
      const watcher = data.watchCoreStatus();
      await settled;
      expect([asked, data.coreWork.value.snapshot?.rows.length, data.coreWork.value.snapshot?.complete]).toEqual([pages, pages, false]);
      watcher.close(); data.stop();
    }
  });

  it("replaces Work membership before replacement excerpts settle", async () => {
    const { t, data, db } = await setup();
    db.work.lead = [{ kind: "message", id: "old", message_id: "old", thread_id: "lead", state: "held" }];
    db.bodies.old = "Old excerpt";
    db.bodies.next = "New excerpt";
    const opened = data.openThread(data.threadContext("lead"), nextOrdinal());
    if (!opened.ok) throw new Error("could not open Thread");
    const handle = opened.value;
    handle.setWorkActive(true);
    await flush();
    const statuses = () => t.calls("status").filter(call => (call.args as { thread_id?: string }).thread_id === "lead");
    const first = statuses().at(-1)!;
    replyOk(t, db, first);
    await flush();
    const oldExcerpt = historyRead(t, "old")!;
    expect(oldExcerpt).toBeDefined();
    replyOk(t, db, oldExcerpt);
    await flush();
    expect(handle.work.value.value?.items.map(item => item.message_id)).toEqual(["old"]);
    expect(handle.workBodies.value.get("old")).toBe("Old excerpt");
    db.work.lead = [{ kind: "message", id: "next", message_id: "next", thread_id: "lead", state: "accepted" }];
    t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await flush();
    const replacement = statuses().at(-1)!;
    expect(replacement.id).not.toBe(first.id);
    replyOk(t, db, replacement);
    await flush();
    expect(handle.work.value.value?.items.map(item => item.message_id)).toEqual(["next"]);
    expect(handle.workBodies.value.has("old")).toBe(false);
    expect(handle.workBodies.value.has("next")).toBe(false);
    const replacementExcerpt = historyRead(t, "next");
    expect(replacementExcerpt).toBeDefined();
    replyOk(t, db, replacementExcerpt!);
    await flush();
    expect(handle.work.value.value?.items.map(item => item.message_id)).toEqual(["next"]);
    expect(handle.workBodies.value.get("next")).toBe("New excerpt");
    handle.close(); data.stop();
  });

  it("keeps a read message body across a settled Work page and reads only ids without one", async () => {
    const { t, data, db } = await setup();
    db.work.lead = [{ kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "accepted" }];
    db.bodies.m = "Pending text";
    db.bodies.n = "Second text";
    const handle = mustOpen(data.openThread(data.threadContext("lead"), nextOrdinal()));
    handle.setWorkActive(true);
    await flush();
    const statuses = () => t.calls("status").filter(call => (call.args as { thread_id?: string }).thread_id === "lead");
    replyOk(t, db, statuses().at(-1)!);
    await flush();
    replyOk(t, db, historyRead(t, "m")!);
    await flush();
    expect(handle.workBodies.value.get("m")).toBe("Pending text");

    const published: (string | undefined)[] = [];
    let recording = true;
    const stop = effect(() => { const text = handle.workBodies.value.get("m"); if (recording) published.push(text); });
    try {
      const before = statuses().length;
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await flush();
      expect(statuses().length).toBe(before + 1);
      db.work.lead = [...db.work.lead, { kind: "message", id: "n", message_id: "n", thread_id: "lead", state: "held" }];
      replyOk(t, db, statuses().at(-1)!);
      await flush();
      expect(handle.work.value.value?.items.map(item => item.message_id)).toEqual(["m", "n"]);
      expect(handle.workBodies.value.get("m")).toBe("Pending text");
      expect(handle.workBodies.value.has("n")).toBe(false);
      expect(t.calls("history.read").filter(call => (call.args as { node_id?: string }).node_id === "m")).toHaveLength(1);
      replyOk(t, db, historyRead(t, "n")!);
      await flush();
      expect(handle.workBodies.value.get("n")).toBe("Second text");

      recording = false;
      db.work.lead = [db.work.lead[1]!];
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await flush();
      replyOk(t, db, statuses().at(-1)!);
      await flush();
      expect(handle.workBodies.value.has("m")).toBe(false);
      expect(handle.workBodies.value.get("n")).toBe("Second text");
    } finally { stop(); }
    expect(published.length).toBeGreaterThan(0);
    expect(published.every(text => text === "Pending text")).toBe(true);
    handle.close(); data.stop();
  });

  it("retires a disqualified label observation when the owner session closes", async () => {
    const { t, data, db } = await setup();
    db.work.lead = [
      { kind: "message", id: "held", message_id: "held", thread_id: "lead", state: "held" },
      { kind: "message", id: "next", message_id: "next", thread_id: "lead", state: "accepted" },
    ];
    db.bodies.held = "Held excerpt";
    db.bodies.next = "Next excerpt";
    const handle = mustOpen(data.openThread(data.threadContext("lead"), nextOrdinal()));
    await settle(t, db);
    handle.setWorkActive(true);
    await flush();
    const status = t.calls("status").filter(call => (call.args as { thread_id?: string }).thread_id === "lead").at(-1)!;
    replyOk(t, db, status);
    await flush();
    const heldRead = historyRead(t, "held")!;
    const nextRead = historyRead(t, "next")!;
    expect(heldRead).toBeDefined();
    expect(nextRead).toBeDefined();
    replyOk(t, db, heldRead);
    await flush();
    expect(handle.workBodies.value.get("held")).toBeUndefined();
    const pinnedWithRead = data.retainedBudget.usage.peek().pinned;

    t.drop();
    expect(handle.workBodies.value.has("held")).toBe(false);
    expect(data.retainedBudget.usage.peek().pinned).toBeLessThan(pinnedWithRead);

    replyOk(t, db, nextRead);
    await flush();
    expect(handle.workBodies.value.has("held")).toBe(false);
    handle.close(); data.stop();
  });
});

it("routes decoded bridge diagnostics and capabilities to the public facts", () => {
  const t = new FakeTransport();
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t });
  data.start();
  t.open();
  t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", listen: "fixture", owner: { state: "connected", info: {
    protocol_version: 5, instance_id: "a", capabilities: ["live_text"],
  } } });
  expect(data.bridgeVersion.value).toBe("test");
  expect(data.listen.value).toBe("fixture");
  expect(data.capabilities.value).toEqual(["live_text"]);
  t.push({ t: "error", error: { code: "invalid_watch", message: "too many" } });
  t.handlers!.onInvalidFrame("unknown frame");
  expect(data.bridgeError.value).toEqual({ code: "invalid_watch", message: "too many" });
  expect(data.invalidFrames.value).toEqual({ count: 1, last: "unknown frame" });
  expect(t.calls()).toEqual([]);
  data.stop();
});

describe("shared subscription", () => {
  it("writes one coalesced subscription and replays it immediately after reopen", () => {
    const t = new FakeTransport();
    const deferred: Array<() => void> = [];
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t,
      deferWatch: callback => deferred.push(callback) });
    const frame = (thread_ids: string[], list: boolean) => ({ thread_ids: new Set(thread_ids), list });
    const watches = () => t.watches().map(watch => frame(watch.thread_ids, watch.list));
    const tick = () => {
      expect(deferred).toHaveLength(1);
      deferred.shift()!();
    };
    data.start();
    t.open(); // no Core owner or response drain
    const list = data.trackThreadList();
    const a = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    const b = mustOpen(data.openThread(data.threadContext("b"), nextOrdinal()));
    const a2 = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    expect(watches()).toEqual([frame([], false)]);
    tick();
    expect(watches()).toEqual([frame([], false), frame(["a", "b"], true)]);
    a.close();
    expect(t.watches()).toHaveLength(2);
    t.drop();
    t.open();
    expect(watches()).toEqual([frame([], false), frame(["a", "b"], true), frame(["a", "b"], true)]);
    const retained = data.reads.store(LIST_READ_SCOPE, "shown list", [], 0);
    a2.close();
    b.close();
    list.close();
    tick();
    expect(watches().at(-1)).toEqual(frame([], true)); // the retained list still needs hints
    retained.release();
    data.reads.invalidate(LIST_READ_SCOPE);
    tick();
    expect(watches().at(-1)).toEqual(frame([], false));
    data.stop();
  });

  it("invalidates the evicted cold hint at the wire limit without dropping an open Thread", () => {
    const t = new FakeTransport();
    const deferred: Array<() => void> = [];
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t,
      deferWatch: callback => deferred.push(callback) });
    data.start();
    t.open();
    let invalidations = 0;
    const cold = data.watchHints("cold", () => { invalidations++; })!;
    cold.cool();
    const handles = Array.from({ length: MAX_WATCHED_THREADS - 1 }, (_, i) => mustOpen(data.openThread(data.threadContext(`active-${i}`), nextOrdinal())));
    const next = mustOpen(data.openThread(data.threadContext("next"), nextOrdinal()));
    expect(invalidations).toBe(1);
    expect(deferred).toHaveLength(1);
    deferred.shift()!();
    const watched = new Set(t.watches().at(-1)?.thread_ids);
    expect(watched.has("next")).toBe(true);
    expect(handles.every(handle => watched.has(handle.threadId))).toBe(true);
    expect(watched.has("cold")).toBe(false);
    next.close();
    cold.close();
    for (const handle of handles) handle.close();
    deferred.shift()!();
    data.stop();
  });

  it("reuses a cold detail without rereading and invalidates it on an owner hint", async () => {
    const { t, data, db } = await setup();
    db.details.a = details("a", { title: "cold detail" });
    try {
      const first = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
      await settle(t, db);
      expect(first.detail.peek().value?.title).toBe("cold detail");
      first.close();
      await flush();
      expect(t.watches().at(-1)?.thread_ids).toEqual(["a"]);
      const reads = t.calls("thread").length;
      const second = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
      expect(second.detail.peek()).toMatchObject({ value: { title: "cold detail" }, stale: false });
      await settle(t, db);
      expect(t.calls("thread")).toHaveLength(reads);
      second.close();
      t.push({ t: "changed", thread_ids: ["a"], list: false, config_changed: false });
      const third = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
      expect(third.detail.peek().value).toBeUndefined();
      await settle(t, db);
      expect(third.detail.peek().value?.title).toBe("cold detail");
      third.close();
    } finally { data.stop(); }
  });

  it("bounds open Threads", async () => {
    const { data } = await setup();
    for (let i = 0; i < MAX_WATCHED_THREADS; i++) mustOpen(data.openThread(data.threadContext(`t${i}`), nextOrdinal()));
    expect(data.openThread(data.threadContext("one-too-many"), nextOrdinal())).toMatchObject({ ok: false, error: { kind: "busy" } });
    mustOpen(data.openThread(data.threadContext("t0"), nextOrdinal())); // already open: fine
  });
});

describe("history capability is required", () => {
  it("fails closed before both current and removed RPCs when capability is absent", async () => {
    const { t, data, db } = await setup({ capabilities: [] });
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await settle(t, db);
    const out = await h.readWindow({ before: 0, after: 0 }, new Cancel());
    expect(out).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    expect(t.calls("history.list")).toHaveLength(0);
    expect(t.calls("history.window")).toHaveLength(0);
    h.close(); data.stop();
  });
});

describe("resync, restart and loss", () => {
  it("refreshes a disconnected child scope on hello and dispatches its explicit Retry", async () => {
    const { data, t, db } = await setup();
    respondAsOwner(t, db);
    const key = childPageKey("parent", "exclude");
    const page = () => data.childLists.value.get(key);
    const first = () => t.request("thread.list", ({ args }) => {
      const query = args as { parent?: string; archived?: string; cursor?: string };
      return query.parent === "parent" && query.archived === "exclude" && query.cursor === undefined;
    });
    const accept = async (reserved: ReturnType<typeof first>, id: string, cursor?: string) => {
      const call = await reserved;
      const arrived = signalArrival(() => page()?.items.includes(id) ? true : undefined);
      try { t.ok(call.id, { items: [summary(id, { parent_thread_id: "parent" })], next_cursor: cursor }); await arrived.promise; }
      finally { arrived.dispose(); }
    };
    const list = data.trackThreadList();
    const initial = first();
    const parent = data.threadContext("parent");
    const children = data.trackParentChildren(parent, "exclude");
    try {
      const interrupted = await initial;
      t.drop();
      expect(page()).toMatchObject({ loaded: false, loading: false, action: "offline", error: undefined });
      const firstHello = first();
      t.open();
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: connected });
      t.ok(interrupted.id, { items: [summary("obsolete-first")] });
      await accept(firstHello, "prefix", "more-children");
      expect(page()?.parent).toBe(parent);
      expect(page()).toMatchObject({ items: ["prefix"], partial: true, action: "more", nextCursor: "more-children" });

      const foreign = { ...parent, owner: { ...parent.owner } };
      expect(await data.loadMoreParentChildren(foreign, "exclude")).toBeUndefined();
      expect(t.calls("thread.list").filter(call => {
        const query = call.args as { parent?: string; cursor?: string };
        return query.parent === parent.threadId && query.cursor === "more-children";
      })).toHaveLength(0);
      expect(page()).toMatchObject({ action: "more", nextCursor: "more-children" });

      const refresh = first();
      t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
      const current = await refresh;
      const refusal = signalArrival(() => page()?.error);
      try { t.ownerError(current.id, "io_failed"); await refusal.promise; }
      finally { refusal.dispose(); }
      expect(page()).toMatchObject({ items: ["prefix"], partial: true, nextCursor: "more-children",
        action: "more", loading: false, loadingMore: false, error: { kind: "owner", code: "io_failed" } });

      t.drop();
      expect(page()).toMatchObject({ items: ["prefix"], action: "offline" });
      expect(await data.loadMoreParentChildren(data.threadContext("parent"), "exclude")).toBeUndefined();
      const reconnect = first();
      t.open();
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: connected });
      const reconnectCall = await reconnect;
      const rejected = signalArrival(() => page()?.error);
      try { t.ownerError(reconnectCall.id, "io_failed"); await rejected.promise; }
      finally { rejected.dispose(); }
      const retry = first();
      const retried = data.loadMoreParentChildren(data.threadContext("parent"), "exclude", "retry-read");
      await accept(retry, "retried");
      expect(await retried).toEqual(["retried"]);
      expect(page()).toMatchObject({ items: ["retried"], partial: false, error: undefined });

    } finally { children.close(); list.close(); data.stop(); }
  });

  it("settles every dispatched child page across socket replacement, cache clear, owner replacement and an unreadable reply", async () => {
    // Invariant (#392): a child page that shows loading has an unanswered call on the current socket;
    // otherwise it shows rows, Retry, or the reconnect status. Never a pending read nobody will answer.
    const { data, t, db } = await setup();
    respondAsOwner(t, db);
    const key = childPageKey("parent", "exclude");
    const page = () => data.childLists.value.get(key);
    const answered = new Set<number>();
    const push = t.push.bind(t);
    t.push = frame => { if (frame.t === "result") answered.add(frame.id); push(frame); };
    let socketStart = 0;
    const live = () => t.sent.slice(socketStart).filter((frame): frame is Extract<typeof frame, { t: "call" }> => {
      const args = frame.t === "call" ? frame.args as { parent?: string; count_only?: boolean } : undefined;
      return frame.t === "call" && args?.parent === "parent" && !args.count_only && !answered.has(frame.id) && !t.cancels().includes(frame.id);
    });
    const settledOrLive = (step: string) => {
      const state = page();
      if (state?.loading) expect(live().length, `${step}: loading without a live call`).toBeGreaterThan(0);
      else expect(state?.loaded && !state.error || !!state?.error || state?.action === "retry" || state?.action === "offline", `${step}: ${JSON.stringify(state)}`).toBe(true);
    };
    const next = () => t.request("thread.list", ({ args }) => (args as { parent?: string; count_only?: boolean }).parent === "parent" && !(args as { count_only?: boolean }).count_only);
    const reopen = (owner = connected) => { t.open(); socketStart = t.sent.length; t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner }); };
    const list = data.trackThreadList();
    let reserved = next();
    const children = data.trackParentChildren(data.threadContext("parent"), "exclude");
    try {
      await reserved; await flush(); settledOrLive("dispatched");

      reserved = next(); t.drop(); await flush(); settledOrLive("socket closed");
      reopen(); await reserved; await flush(); settledOrLive("replacement socket");

      reserved = next(); t.push({ t: "resync" }); await reserved; await flush(); settledOrLive("cache cleared");

      reserved = next();
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: [] } } });
      const replaced = await reserved; await flush(); settledOrLive("owner replaced");

      answered.add(replaced.id);
      t.pushRaw(JSON.stringify({ t: "result", id: replaced.id, response: null }));
      await flush(); settledOrLive("unreadable reply");
      expect(page()).toMatchObject({ loading: false, error: { kind: "invalid_response" } });

      reserved = next();
      const retried = data.loadMoreParentChildren(data.threadContext("parent"), "exclude", "retry-read");
      const retry = await reserved; settledOrLive("retry dispatched");
      t.ok(retry.id, { items: [summary("child", { parent_thread_id: "parent" })] });
      expect(await retried).toEqual(["child"]);
      settledOrLive("accepted");
      expect(page()).toMatchObject({ items: ["child"], loading: false, error: undefined });
    } finally { children.close(); list.close(); data.stop(); }
  });

  it("keeps one accepted child page until both inspector and sidebar release it", async () => {
    const { t, data, db } = await setup();
    db.threads.child = summary("child", { parent_thread_id: "parent" });
    const list = data.trackThreadList();
    const context = data.threadContext("parent");
    const sidebar = data.trackParentChildren(context, "exclude");
    const inspector = data.trackParentChildren(context, "exclude");
    const accepted = () => [...data.childLists.value.values()].find(page => page.parent === context);
    try {
      await settle(t, db);
      expect(accepted()?.items).toEqual(["child"]);
      expect(t.calls("thread.list").filter(call => (call.args as { parent?: string }).parent === "parent")).toHaveLength(1);
      sidebar.close();
      sidebar.close();
      expect(accepted()?.items).toEqual(["child"]);
      inspector.close();
      expect(accepted()).toBeUndefined();
    } finally { sidebar.close(); inspector.close(); list.close(); data.stop(); }
  });

  it("reduces committed Active facts, including a page racing the baseline, without another baseline", async () => {
    const { t, data, db } = await setup();
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const initial = t.request("thread.active", () => true);
    const list = data.trackThreadList();
    const entered = summary("entrant", { activity: "idle" });
    const settled = summary("settled", { activity: "running", archived_at: "2026-02-01T00:00:00Z" });
    const push = (from: number, to: number, changes: { thread_id: string; seq: number; summary?: unknown; active?: boolean; active_unchanged?: boolean }[]) =>
      t.push({ t: "changed", list: false, config_changed: false, thread_ids: changes.map(change => change.thread_id),
        summaries: { from: activeCursor(from), to: activeCursor(to), changes } });
    try {
      const held = await initial;
      const visible = signalArrival(() => data.activeThreadIds.value.includes("entrant") ? true : undefined);
      push(4, 6, [{ thread_id: "entrant", seq: 5, summary: { ...entered, active: true } }, { thread_id: "settled", seq: 6, active: false }]);
      t.ok(held.id, activeBaseline([settled], 4));
      try { await visible.promise; } finally { visible.dispose(); }
      expect(data.activeThreadIds.value).toEqual(["entrant"]);
      expect(data.threadRows.value.get("entrant")?.title).toBe(entered.title);
      push(6, 7, []);
      push(7, 9, [{ thread_id: "entrant", seq: 8, active_unchanged: true }, { thread_id: "settled", seq: 9, summary: { ...settled, active: true } }]);
      expect(data.activeThreadIds.value).toEqual(["entrant", "settled"]);
      push(9, 10, [{ thread_id: "entrant", seq: 10, summary: { ...entered, activity: "running", active: false } }]);
      expect(data.activeThreadIds.value).toEqual(["settled"]);
      expect(data.activePartial.value).toBe(false);
      expect(data.threadRows.value.get("entrant")?.title).toBe(entered.title);
    } finally { list.close(); data.stop(); }
  });

  it.each(["page", "baseline", "ordinary pin"])("qualifies a net Active replacement at the limit: %s", async source => {
    const { t, data, db } = await setup();
    const old = summary("a", { title: "Before" });
    const next = { ...old, thread_id: "b", title: "After!" };
    if (source === "ordinary pin") db.threads.a = old;
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const baseline = () => t.request("thread.active", () => true);
    const initial = baseline();
    const list = data.trackThreadList();
    const ready = signalArrival(() => data.activeThreadIds.value.includes("a")
      && (source !== "ordinary pin" || data.threadList.value.items.some(row => row.thread_id === "a")) ? true : undefined);
    const replacement = signalArrival(() => data.activeThreadIds.value.includes("b") && !data.activePartial.value
      ? data.threadRows.value.get("b") : undefined);
    try {
      t.ok((await initial).id, activeBaseline([old], 3));
      await ready.promise;
      data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
      if (source === "baseline") {
        const fresh = baseline();
        t.push({ t: "resync" });
        t.ok((await fresh).id, activeBaseline([next], 5));
      } else {
        const recovery = source === "ordinary pin" ? baseline() : undefined;
        t.push({ t: "changed", config_changed: false, thread_ids: ["a", "b"], list: false,
          summaries: { from: activeCursor(3), to: activeCursor(5), changes: [
            { thread_id: "a", seq: 4, active: false },
            { thread_id: "b", seq: 5, summary: { ...next, active: true } },
          ] } });
        if (recovery) {
          const held = await recovery;
          expect(data.activePartial.value).toBe(true);
          expect(data.activeThreadIds.value).toEqual(["a"]);
          expect(data.threadRows.value.get("a")?.title).toBe(old.title);
          expect(data.threadRows.value.get("b")).toBeUndefined();
          t.ok(held.id, activeBaseline([next], 5));
          return;
        }
      }
      expect((await replacement.promise).title).toBe(next.title);
      expect(data.activeThreadIds.value).toEqual(["b"]);
    } finally { ready.dispose(); replacement.dispose(); list.close(); data.stop(); }
  });

  it("keeps the previous Active title and membership when a page cannot charge all rows", async () => {
    const { t, data, db } = await setup();
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const initial = t.request("thread.active", () => true);
    const list = data.trackThreadList();
    const original = summary("member", { title: "Old title" });
    const renamed = { ...original, title: "New title" };
    const entrant = summary("entrant");
    const shown = signalArrival(() => data.activeThreadIds.value.includes("member") ? true : undefined);
    const replaced = signalArrival(() => data.activeThreadIds.value.includes("entrant") && !data.activePartial.value ? true : undefined);
    try {
      t.ok((await initial).id, activeBaseline([original], 3));
      await shown.promise;
      const recovery = t.request("thread.active", () => true);
      data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
      t.push({ t: "changed", config_changed: false, thread_ids: ["member", "entrant"], list: false,
        summaries: { from: activeCursor(3), to: activeCursor(5), changes: [
          { thread_id: "member", seq: 4, summary: { ...renamed, active: true } },
          { thread_id: "entrant", seq: 5, summary: { ...entrant, active: true } },
        ] } });
      const next = await recovery;
      expect(data.activePartial.value).toBe(true);
      expect(data.activeThreadIds.value).toEqual(["member"]);
      expect(data.threadRows.value.get("member")?.title).toBe(original.title);
      expect(data.threadRows.value.get("entrant")).toBeUndefined();
      data.retainedBudget.setLimit(DEFAULT_RETAINED_BYTES);
      t.ok(next.id, activeBaseline([renamed, entrant], 5));
      await replaced.promise;
      expect(data.threadRows.value.get("member")?.title).toBe(renamed.title);
      expect(data.threadRows.value.get("entrant")?.title).toBe(entrant.title);
    } finally { shown.dispose(); replaced.dispose(); list.close(); data.stop(); }
  });

  it("uses the retained budget for racing pages and recovers uncovered evidence", async () => {
    const { t, data, db } = await setup();
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const initial = t.request("thread.active", () => true);
    const list = data.trackThreadList();
    const shown = signalArrival(() => data.activeThreadIds.value.includes("entrant") && !data.activePartial.value
      ? data.threadRows.value.get("entrant") : undefined);
    try {
      const held = await initial;
      const recovery = t.request("thread.active", () => true);
      const budget = data.retainedBudget;
      budget.setLimit(0);
      t.push({ t: "changed", config_changed: false, thread_ids: ["entrant"], list: false,
        summaries: { from: activeCursor(3), to: activeCursor(4), changes: [
          { thread_id: "entrant", seq: 4, summary: { ...summary("entrant", { title: "racing image" }), active: true } },
        ] } });
      budget.setLimit(DEFAULT_RETAINED_BYTES);
      t.ok(held.id, activeBaseline([summary("member")], 3));
      const next = await recovery;
      expect(data.activeThreadIds.value).toEqual(["member"]);
      expect(data.activePartial.value).toBe(true);
      t.ok(next.id, activeBaseline([summary("entrant", { title: "replacement baseline" })], 4));
      expect((await shown.promise).title).toBe("replacement baseline");
    } finally { shown.dispose(); list.close(); data.stop(); }
  });

  it("rebaselines a membership-only entrant with no display row, not an exact hydration", async () => {
    const { t, data, db } = await setup();
    respondAsOwner(t, db, call => {
      if (call.command === "thread.list" && (call.args as ThreadListArgs).thread_ids?.includes("entrant")) {
        throw new Error("An Active-only entrant does not authorize an exact row read");
      }
      return call.command !== "thread.active";
    });
    const initial = t.request("thread.active", () => true);
    const list = data.trackThreadList();
    const visible = (id: string) => signalArrival(() => data.activeThreadIds.value.includes(id) ? data.threadRows.value.get(id) : undefined);
    const member = visible("member"), entrant = visible("entrant");
    try {
      t.ok((await initial).id, activeBaseline([summary("member")], 3));
      await member.promise;
      const recovery = t.request("thread.active", () => true);
      t.push({ t: "changed", config_changed: false, thread_ids: ["entrant"], list: false,
        summaries: { from: activeCursor(3), to: activeCursor(4), changes: [{ thread_id: "entrant", seq: 4, active: true }] } });
      const held = await recovery;
      expect(data.activeThreadIds.value).toEqual(["member"]);
      expect(data.activePartial.value).toBe(true);
      expect(data.threadRows.value.get("entrant")).toBeUndefined();
      t.ok(held.id, activeBaseline([summary("member"), summary("entrant")], 4));
      expect((await entrant.promise).title).toBe(summary("entrant").title);
      expect(data.activePartial.value).toBe(false);
    } finally { member.dispose(); entrant.dispose(); list.close(); data.stop(); }
  });

  it("publishes a racing baseline despite an unfenced hint, then accepts fenced zero on resync", async () => {
    const { t, data, db } = await setup();
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const initial = t.request("thread.active", () => true);
    const list = data.trackThreadList();
    const member = signalArrival(() => data.activeThreadIds.value.includes("member") ? data.threadRows.value.get("member") : undefined);
    let published = false;
    const zero = signalArrival(() => !data.activePartial.value && !data.activeThreadIds.value.length && published ? true : undefined);
    try {
      const held = await initial;
      const recovery = t.request("thread.active", () => true);
      t.push({ t: "changed", config_changed: false, thread_ids: ["member"], list: false });
      t.ok(held.id, activeBaseline([summary("member")], 3));
      await member.promise;
      published = true;
      expect(data.activePartial.value).toBe(true);
      const rebaseline = await recovery;
      t.push({ t: "changed", config_changed: false, thread_ids: ["member"], list: false });
      expect(data.activeThreadIds.value).toEqual(["member"]);
      const latest = signalArrival(() => data.activeThreadIds.value.includes("latest") ? true : undefined);
      t.ok(rebaseline.id, activeBaseline([summary("latest")], 5));
      try { await latest.promise; } finally { latest.dispose(); }
      expect(data.activePartial.value).toBe(true);
      const replacement = t.request("thread.active", () => true);
      t.push({ t: "resync" });
      t.ok((await replacement).id, activeBaseline([], 8));
      await zero.promise;
    } finally { member.dispose(); zero.dispose(); list.close(); data.stop(); }
  });

  // Studio issue 587: a change during the read does not discard it; it is accepted, then one read reconciles it.
  it("accepts a held ordinary page, then reconciles it with one read", async () => {
    const { t, data, db } = await setup();
    const running = summary("lead", { title: "Old title", activity: "running" });
    const idle = summary("lead", { title: "Exact title", activity: "idle" });
    db.threads.lead = running;
    respondAsOwner(t, db);
    const active = t.request("thread.active", () => true);
    const initial = reserveIndex(t, "main");
    const list = data.trackThreadList();
    const accepted = new Set<string>();
    const observe = effect(() => { for (const row of data.threadList.value.items) accepted.add(row.title!); });
    const current = signalArrival(() => data.threadList.value.items[0]?.title === idle.title ? true : undefined);
    try {
      t.ok((await active).id, activeBaseline([], 0));
      const held = await initial;
      const reconcile = reserveIndex(t, "main");
      db.threads.lead = idle;
      t.push({ t: "changed", list: false, thread_ids: ["lead"], config_changed: false });
      expect(t.cancels()).not.toContain(held.id);
      t.ok(held.id, { items: [running] });
      t.ok((await reconcile).id, { items: [idle] });
      await current.promise;
      expect(accepted).toEqual(new Set([running.title, idle.title]));
      expect(t.calls("thread.list").filter(indexBand("main"))).toHaveLength(2);
      expect(data.activeThreadIds.value).not.toContain("lead");
    } finally { current.dispose(); observe(); list.close(); data.stop(); }
  });

  it("invalidates the retained list before synchronous resync observers read it", async () => {
    const { t, data, db } = await setup();
    const displayed = new ReadLease(true);
    const refresh = new ReadLease(true);
    const read = (lease: ReadLease) => data.operations.messageRecipients(undefined, { retain: { scope: LIST_READ_SCOPE, lease } });
    const before = data.configChanged.peek();
    let reread: ReturnType<typeof read> | undefined;
    const stop = effect(() => { if (data.configChanged.value !== before) reread = read(refresh); });
    try {
      db.replies = [pendingReply("request", "lead", { kind: "name", name: "mika" }, "Review this")];
      const first = read(displayed);
      await settle(t, db);
      const shown = await first;
      expect(shown.ok && shown.value.items.map(row => row.name)).toEqual(["mika"]);

      db.replies = [];
      t.push({ t: "resync" });
      await settle(t, db);
      const refreshed = await reread;
      expect(refreshed?.ok && refreshed.value.items).toEqual([]);
    } finally { stop(); refresh.close(); displayed.close(); data.stop(); }
  });

  it("renews same-owner Active display after resync and preserves an independently newer row", async () => {
    const { t, data, db } = await setup({ capabilities: ["events.thread_summary"] });
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const baseline = () => t.request("thread.active", () => true);
    const exact = () => t.request("thread.list", call => (call.args as ThreadListArgs).thread_ids?.includes("member") === true);
    const row = (title: string) => summary("member", { title });
    const shown = (title: string) => signalArrival(() => data.activeThreadIds.value.includes("member")
      && data.threadRows.value.get("member")?.title === title && !data.activePartial.value ? true : undefined);
    const initial = baseline();
    const list = data.trackThreadList();
    const first = shown("original"), renamed = shown("renamed");
    try {
      t.ok((await initial).id, activeBaseline([row("original")], 4));
      await first.promise;
      const sameOwner = baseline();
      t.push({ t: "resync" });
      t.ok((await sameOwner).id, activeBaseline([row("renamed")], 6));
      await renamed.promise;

      const replacement = baseline();
      t.push({ t: "resync" });
      const reply = await replacement;
      const independent = exact();
      const read = data.holdThreadRows(["member"]);
      t.ok((await independent).id, { items: [row("newer independent")], change_cursor: activeCursor(10) });
      await read;
      expect(data.threadRows.value.get("member")?.title).toBe("newer independent");
      // The page covers a later membership frontier, not a later image for member.
      t.push({ t: "changed", config_changed: false, thread_ids: [], list: false,
        summaries: { from: activeCursor(9), to: activeCursor(12), changes: [] } });
      const newMember = signalArrival(() => data.activeThreadIds.value.includes("other") ? true : undefined);
      try {
        t.ok(reply.id, activeBaseline([row("older snapshot"), summary("other")], 9));
        await newMember.promise;
        expect(data.threadRows.value.get("member")?.title).toBe("newer independent");
        expect(data.activePartial.value).toBe(false);
      } finally { newMember.dispose(); }
    } finally { first.dispose(); renamed.dispose(); list.close(); data.stop(); }
  });

  it("fences a held exact row on restart plus resync and reads it once more", async () => {
    const { t, data } = await setup();
    const exact = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list"
      && (call.args as { thread_ids?: string[] }).thread_ids?.join() === "a";
    try {
      const settled = data.holdThreadRows(["a"]);
      const old = t.calls().find(exact)!;
      t.push({ t: "owner", event: "restarted", owner: connected });
      t.push({ t: "resync" });
      expect(t.cancels()).not.toContain(old.id);
      const successor = new Promise<number>(resolve => {
        t.onCall = call => { if (exact(call)) resolve(call.id); };
      });
      t.ok(old.id, { items: [summary("a", { title: "old result" })] });
      const next = await successor;
      expect(data.threadRows.value.has("a")).toBe(false);
      t.ok(next, { items: [summary("a", { title: "new result" })] });
      await settled;
      expect(data.threadRows.value.get("a")?.title).toBe("new result");
      expect(t.calls().filter(exact).map(call => call.id)).toEqual([old.id, next]);
    } finally { data.stop(); }
  });

  it("keeps held row names over a Core restart and clears them for another data directory (Studio issue 590)", async () => {
    const { t, data } = await setup();
    const answer = (title: string) => {
      const call = t.calls().filter(c => c.command === "thread.list" && (c.args as { thread_ids?: string[] }).thread_ids?.join() === "a").at(-1)!;
      t.ok(call.id, { items: [summary("a", { title })] });
    };
    const owner = (instance_id: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id, capabilities: [] } });
    try {
      const first = data.holdThreadRows(["a"]); await flush(); answer("Asker"); await first;
      t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
      t.push({ t: "owner", event: "restarted", owner: owner("i2") }); await flush();
      expect(data.heldThreadIds.value).toEqual(["a"]);
      expect(data.threadRows.value.get("a")?.title).toBe("Asker");
      answer("Renamed"); await flush();
      expect(data.threadRows.value.get("a")?.title).toBe("Renamed");
      t.drop(); t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", data_dir: "/other", owner: owner("i3") }); await flush();
      // The hold stays as demand; the row of the other directory is read anew.
      expect(data.threadRows.value.has("a")).toBe(false);
      answer("Elsewhere"); await flush();
      expect(data.threadRows.value.get("a")?.title).toBe("Elsewhere");
    } finally { data.stop(); }
  });

  it.each([false, true])("#642 retains the model while qualifying a new owner (committed=%s)", async (committed) => {
    const { t, data, db } = await setup();
    db.threads.a = summary("a", { detail_revision: 1 });
    db.details.a = details("a", { detail_revision: 1, model: "first model" });
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    let seen = () => {};
    try {
      await settle(t, db);
      const initial = h.captureSavedSettings();
      expect(initial?.isCurrent()).toBe(true);
      if (committed) initial!.commit(details("a", { detail_revision: 2, model: "committed model" }));
      const old = h.captureSavedSettings();
      expect(old?.isCurrent()).toBe(true);
      const prior = h.savedSettings.value;
      const values: (string | undefined)[] = [];
      seen = effect(() => { values.push(h.savedSettings.value?.model); });
      const detail = t.request("thread.get", call => (call.args as { thread_id?: string }).thread_id === "a");
      const row = t.request("thread.list", call => (call.args as { thread_ids?: string[] }).thread_ids?.join() === "a");
      const owner = { state: "connected" as const, info: { protocol_version: 5, instance_id: "i2", capabilities: [] } };
      t.push({ t: "owner", event: "restarted", owner });
      expect(h.savedSettings.value).toBe(prior);
      expect(old?.isCurrent()).toBe(false);
      expect(h.captureSavedSettings()).toBeUndefined();
      old!.commit(details("a", { detail_revision: 99, model: "late commit" }));
      const detailAccepted = signalArrival(() => h.detail.value.value?.model === "new model" ? true : undefined);
      try {
        t.ok((await detail).id, details("a", { detail_revision: 0, model: "new model" }));
        await detailAccepted.promise;
      } finally { detailAccepted.dispose(); }
      expect(h.savedSettings.value).toBe(prior);
      expect(h.captureSavedSettings()).toBeUndefined();
      const published = signalArrival(() => h.savedSettings.value?.model === "new model" ? true : undefined);
      try {
        t.ok((await row).id, { items: [summary("a", { detail_revision: 0 })] });
        await published.promise;
      } finally { published.dispose(); }
      expect(values).toEqual([prior?.model, "new model"]);
      expect(h.captureSavedSettings()?.isCurrent()).toBe(true);
      expect(old?.isCurrent()).toBe(false);
      t.drop(); t.open();
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", data_dir: "/other",
        owner: { ...owner, info: { ...owner.info, instance_id: "i3" } } });
      expect(h.savedSettings.value).toBeUndefined();
      expect(h.captureSavedSettings()).toBeUndefined();
    } finally { seen(); h.close(); data.stop(); }
  });

  it("owner unreachable keeps values but marks them stale; recovery re-reads", async () => {
    const { t, data, db } = await setup();
    db.details.a = details("a");
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await settle(t, db);
    t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
    expect(data.owner.value).toEqual({ state: "unreachable" });
    expect(h.detail.value).toMatchObject({ stale: true, value: { thread_id: "a" } });
    expect(data.capabilities.value).toEqual([]);

    t.push({ t: "owner", event: "connected", owner: connected });
    t.push({ t: "resync" });
    await settle(t, db);
    expect(h.detail.value.stale).toBe(false);
  });

  it("socket close marks stale and forgets the owner; hello after reconnect re-reads", async () => {
    const { t, data, db } = await setup();
    db.details.a = details("a");
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await settle(t, db);
    t.drop();
    expect(data.owner.value).toEqual({ state: "unknown" });
    expect(h.detail.value.stale).toBe(true);
    db.reads.length = 0;
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: connected });
    await settle(t, db);
    expect(db.reads.sort()).toEqual(["thread.get:a", "thread.list"]);
    expect(h.detail.value.stale).toBe(false);
  });

  it("a failed re-read keeps the old value, flags it stale and records the error", async () => {
    const { t, data, db } = await setup();
    db.details.a = details("a");
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await settle(t, db);
    delete db.details.a;
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: false });
    await settle(t, db);
    expect(h.detail.value).toMatchObject({
      stale: true,
      value: { thread_id: "a" },
      error: { kind: "owner", code: "not_found" },
    });
  });

  it("does not read before the owner is known to be connected", async () => {
    const { t, data, db } = await setup({ owner: false });
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await settle(t, db);
    expect(t.calls()).toEqual([]);
    db.details.a = details("a");
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: connected });
    await settle(t, db);
    expect(h.detail.value.value).toMatchObject({ thread_id: "a" });
  });

  it("rejects a held History window after switching handles and accepts the replacement", async () => {
    const { t, data } = await setup({ capabilities: ["history.window"] });
    const old = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    const detail = t.calls("thread.get")[0]!;
    const reads = () => t.calls("history.window");
    const oldWindow = old.readWindow({ before: 0, after: 0 }, new Cancel());
    const sent = reads()[0]!;
    expect(sent.args).toMatchObject({ thread_id: "a", before: 0, after: 0 });
    old.close();
    expect(t.cancels()).toContain(detail.id);
    expect(t.cancels()).not.toContain(sent.id);
    const replacement = mustOpen(data.openThread(data.threadContext("b"), nextOrdinal()));
    try {
      const nextSent = new Promise<number>(resolve => {
        t.onCall = call => { if (call.command === "history.window") resolve(call.id); };
      });
      const newWindow = replacement.readWindow({ before: 0, after: 0 }, new Cancel());
      t.ok(detail.id, details("a"));
      t.ok(sent.id, { thread_id: "a", revision: 1, total: 0, items: [] });
      expect(await oldWindow).toMatchObject({ ok: false, error: { kind: "cancelled" } });
      const id = await nextSent;
      expect(reads()[1]).toMatchObject({ id, args: { thread_id: "b", before: 0, after: 0 } });
      t.ok(id, { thread_id: "b", revision: 2, total: 0, items: [] });
      expect(await newWindow).toMatchObject({ ok: true, value: { thread_id: "b", revision: 2 } });
      expect(old.detail.value.value).toBeUndefined();
      expect(reads()).toHaveLength(2);
    } finally { replacement.close(); data.stop(); }
  });

  it.each(["service", "schedule"] as const)("coalesces Thread hints behind one in-flight %s read", async kind => {
    const { t, data, db } = await setup();
    const command = `${kind}.list`;
    respondAsOwner(t, db, call => call.command !== command);
    const handle = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    const next = () => t.request(command, call => JSON.stringify(call.args) === '{"thread_id":"a"}');
    const opening = next();
    const release = handle.observeDefinitions();
    try {
      const first = await opening;
      const followup = next();
      for (const list of [false, true, false]) t.push({ t: "changed", thread_ids: ["a"], list, config_changed: false });
      expect(t.calls(command).map(call => call.id)).toEqual([first.id]);
      expect(t.cancels()).not.toContain(first.id);
      t.ok(first.id, { thread_id: "a", items: [] });
      const fresh = await followup;
      let stop!: () => void;
      const published = new Promise<void>(resolve => {
        stop = effect(() => {
          if (handle.definitions[kind].value.value?.get("final")?.description === "Final accepted definition") resolve();
        });
      });
      try {
        t.ok(fresh.id, { thread_id: "a", items: [{ [`${kind}_id`]: "final", enabled: false, cwd: "/fixture", command: "echo test", latest: null, description: "Final accepted definition" }] });
        await published;
        expect(t.calls(command).map(call => [call.id, call.args])).toEqual([[first.id, { thread_id: "a" }], [fresh.id, { thread_id: "a" }]]);
        expect(t.cancels()).not.toContain(first.id);
        expect(t.cancels()).not.toContain(fresh.id);
      } finally { stop(); }
    } finally { release(); handle.close(); data.stop(); }
  });

  it("does not cache a retired definition reply for a new observer of the same Thread", async () => {
    const { t, data } = await setup();
    const handle = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    const detail = t.calls("thread.get")[0]!;
    t.ok(detail.id, details("a"));
    let sent!: (id: number) => void;
    const nextSchedule = () => new Promise<number>(resolve => { sent = resolve; });
    t.onCall = call => {
      if (call.command === "schedule.list") sent(call.id);
      else if (call.command === "service.list") queueMicrotask(() => t.ok(call.id, { thread_id: "a", items: [] }));
    };
    const reply = (id: number, schedule_id: string) => t.ok(id, { thread_id: "a", items: [
      { schedule_id, enabled: true, command: "fixture", cwd: "/", latest: null },
    ] });
    const first = nextSchedule();
    const release = handle.observeDefinitions();
    const old = await first;
    release();
    const successor = nextSchedule();
    const releaseSuccessor = handle.observeDefinitions();
    try {
      reply(old, "retired");
      const replacement = await successor;
      expect(replacement).not.toBe(old);
      expect(handle.definitions.schedule.value).toMatchObject({ loading: true, value: undefined, error: undefined });
      let stop: (() => void) | undefined;
      const published = new Promise<void>(resolve => {
        stop = effect(() => { if (handle.definitions.schedule.value.value?.has("new")) resolve(); });
      });
      try {
        reply(replacement, "new");
        await published;
        expect([...handle.definitions.schedule.value.value!.keys()]).toEqual(["new"]);
      } finally { stop?.(); }
    } finally { releaseSuccessor(); handle.close(); data.stop(); }
  });

  it("sends no History window for a closed handle even when a sibling keeps its entry open", async () => {
    const { t, data } = await setup({ capabilities: ["history.window"] });
    const old = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    const sibling = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    old.close();
    try {
      expect(await old.readWindow({ before: 0, after: 0 }, new Cancel())).toMatchObject({ ok: false, error: { kind: "cancelled" } });
      expect(t.calls("history.window")).toEqual([]);
      const live = sibling.readWindow({ before: 0, after: 0 }, new Cancel());
      const [call] = t.calls("history.window");
      expect(call?.args).toMatchObject({ thread_id: "a" });
      t.ok(call!.id, { thread_id: "a", revision: 1, total: 0, items: [] });
      expect(await live).toMatchObject({ ok: true });
    } finally { sibling.close(); data.stop(); }
  });
});

describe("operation IDs", () => {
  it("fresh sends omit browser IDs and use the matching Core announcement", async () => {
    const { t, data } = await setup();
    const sent = data.operations.messageSend({ thread_id: "a", text: "x" });
    await flush();
    const call = t.calls("message.send")[0]!;
    expect(call.operation_id).toBeUndefined();
    t.announce(call.id, "i1:core-receipt-1");
    t.ok(call.id, { message_id: "m", thread_id: "a" });
    expect(await sent).toMatchObject({ ok: true, operationId: "i1:core-receipt-1" });
    data.stop();
  });
  it("same-socket fresh writes accept a new announced receipt without an epoch event", async () => {
    const { t, data } = await setup();
    const sent = data.operations.messageSend({ thread_id: "a", text: "x" });
    await flush();
    const call = t.calls("message.send")[0]!;
    expect(call.operation_id).toBeUndefined();
    t.announce(call.id, "i1.1:rolled-core-receipt");
    t.ok(call.id, { message_id: "m", thread_id: "a" });
    expect(await sent).toMatchObject({ ok: true, operationId: "i1.1:rolled-core-receipt" });
    expect(data.owner.peek()).toMatchObject({ state: "connected", info: { instance_id: "i1" } });
    data.stop();
  });
  it("preserves a supplied replay ID unchanged", async () => {
    const { t, data } = await setup();
    const sent = data.operations.messageSend({ thread_id: "a", text: "x" }, "i0:kept");
    await flush();
    const call = t.calls("message.send")[0]!;
    expect(call.operation_id).toBe("i0:kept");
    t.ok(call.id, { message_id: "m", thread_id: "a" });
    expect(await sent).toMatchObject({ ok: true, operationId: "i0:kept" });
    data.stop();
  });
});

describe("paging", () => {
  it("requests creation ordering for constrained membership reads", () => {
    for (const filter of [{ query: "x" }, { tags: ["pin"] }, { cwd: "/tmp" }, { awaiting: "human" }] satisfies ListFilter[]) {
      const t = new FakeTransport();
      const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t });
      data.setListFilter(filter);
      data.start();
      t.open();
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", owner: connected });
      const list = data.trackThreadList();
      expect(t.calls("thread.list")[0]?.args).toMatchObject({ ...filter, order: "created" });
      list.close();
      data.stop();
    }
  });

  it("changing the list filter re-reads with the new filter", async () => {
    const { t, data, db } = await setup();
    data.trackThreadList();
    await settle(t, db);
    data.setListFilter({ query: "x", archived: "only" });
    await settle(t, db);
    expect(t.calls("thread.list").at(-1)!.args).toEqual({ limit: 50, query: "x", archived: "only", order: "created" });
  });
});

describe("the sidebar Archive band (#126)", () => {
  const archivedAt = { archived_at: "2026-01-01T00:00:00Z" };
  it("reads archived Threads with the list filter, including Awaiting", async () => {
    const { t, data, db } = await setup({ capabilities: ["thread.tags"] });
    db.threads = { a: summary("a"), z: summary("z", archivedAt), p: summary("p", { ...archivedAt, tags: ["pin"] }) };
    data.trackThreadList();
    await settle(t, db);
    expect(data.threadList.value.items.map(row => row.thread_id)).toEqual(["a"]);
    expect(data.archivedList.value.items.map(row => row.thread_id)).toEqual(["z", "p"]);
    expect(data.archivedThreadIds.value).toEqual(["z", "p"]);
    expect(data.pinnedThreadIds.value).toEqual([]);
    data.setListFilter({ query: "z" });
    await settle(t, db);
    expect(t.calls("thread.list").map(call => call.args)).toContainEqual({ query: "z", archived: "only", order: "created", limit: PAGE_LIMIT });
    const reads = t.calls("thread.list").length;
    data.setListFilter({ awaiting: "human" });
    await settle(t, db);
    expect(t.calls("thread.list").slice(reads).map(call => call.args)).toContainEqual(expect.objectContaining({ archived: "only", awaiting: "human", order: "created" }));
  });

  it("keeps every All row in the one row cache past the former cap and Archive adds a page", async () => {
    const { t, data, db } = await setup();
    const listed: ThreadSummary[] = Array.from({ length: FORMER_LIST_CAP + PAGE_LIMIT }, (_, i) => summary(`t${i}`, { created_at: createdAt(i) }));
    const archived: ThreadSummary[] = Array.from({ length: PAGE_LIMIT * 2 }, (_, i) => summary(`z${i}`, { ...archivedAt, created_at: createdAt(i) }));
    const answer = db.answer.bind(db);
    db.answer = (c) => {
      const a = (c.args ?? {}) as { archived?: string; cursor?: string; thread_ids?: string[]; state?: string };
      if (c.command !== "thread.list" || a.thread_ids || a.state) return answer(c);
      const rows = a.archived === "only" ? archived : listed;
      const start = a.cursor ? Number(a.cursor) : 0, end = start + PAGE_LIMIT;
      return { ok: true, result: { items: rows.slice(start, end), ...(end < rows.length ? { next_cursor: String(end) } : {}) } };
    };
    data.trackThreadList();
    await settle(t, db);
    while (data.canLoadMoreThreads()) {
      const more = data.readThreadListAction("main", "more");
      await settle(t, db);
      await more;
    }
    expect(data.listThreadIds.value).toHaveLength(listed.length);
    expect(data.archivedList.value.items).toHaveLength(PAGE_LIMIT);
    expect(data.threadList.value.items).toHaveLength(listed.length);
    // Archive's next page arrives last in the cache, after the full All list: no listed row may give way.
    const more = data.readThreadListAction("archive", "more");
    await settle(t, db);
    await more;
    expect(data.archivedList.value.items).toHaveLength(PAGE_LIMIT * 2);
    expect(data.threadList.value.items.map(row => row.thread_id)).toEqual(data.listThreadIds.value);
    expect(data.threadList.value.items).toHaveLength(listed.length);
  });

  it("pages archived Threads like the list and rereads up to the last shown row when one is archived", async () => {
    const { t, data, db } = await setup();
    const archived: ThreadSummary[] = Array.from({ length: 120 }, (_, i) => summary(`z${i}`, { ...archivedAt, created_at: createdAt(i) }));
    const answer = db.answer.bind(db);
    db.answer = (c) => {
      const a = (c.args ?? {}) as { archived?: string; cursor?: string; thread_ids?: string[]; limit?: number };
      if (c.command !== "thread.list" || a.archived !== "only") return answer(c);
      const start = a.cursor ? Number(a.cursor) : 0, end = start + (a.limit ?? PAGE_LIMIT);
      return { ok: true, result: { items: archived.slice(start, end), ...(end < archived.length ? { next_cursor: String(end) } : {}) } };
    };
    data.trackThreadList();
    await settle(t, db);
    expect(data.archivedList.value.items).toHaveLength(50);
    expect(data.archivedList.value.nextCursor).toBe("50");
    expect(data.canLoadMoreArchived()).toBe(true);
    const more = data.readThreadListAction("archive", "more");
    await settle(t, db);
    await more;
    expect(data.archivedList.value.items).toHaveLength(100);
    expect(t.calls("thread.list").at(-1)!.args).toEqual({ roots: true, archived: "only", order: "created", limit: PAGE_LIMIT, cursor: "50" });
    const before = t.calls("thread.list").filter(call => (call.args as { archived?: string }).archived === "only").length;
    db.threads.fresh = summary("fresh", { ...archivedAt, created_at: createdAt(-1) });
    archived.unshift(db.threads.fresh as ThreadSummary);
    t.push({ t: "changed", config_changed: false, thread_ids: ["fresh"], list: true });
    await settle(t, db);
    // Studio issue 587: reread until the last shown row (z99) is reached, asking for the rows still missing: 50, 50, 1.
    const rereads = t.calls("thread.list").filter(call => (call.args as { archived?: string }).archived === "only").slice(before);
    expect(rereads.map(call => (call.args as { limit?: number }).limit)).toEqual([PAGE_LIMIT, PAGE_LIMIT, 1]);
    expect(data.archivedList.value.items[0]!.thread_id).toBe("fresh");
    expect(data.archivedList.value.items).toHaveLength(101);
    expect(data.archivedList.value.items.at(-1)!.thread_id).toBe("z99");
  });
});

describe("live text preview", () => {
  type Delta = { offset: number; reasoning: boolean; text: string };
  const d = (offset: number, text: string, reasoning = false): Delta => ({ offset, reasoning, text });
  const live = (deltas: Delta[], attempt_id = "a1", gap = false, thread_id = "a") => ({ t: "live" as const, thread_id, attempt_id, gap, deltas });
  const end = (thread_id = "a") => ({ t: "live_end" as const, thread_id });
  /** A hand-driven animation frame: nothing is published until `frame()`. */
  const frames = () => {
    const queue: (() => void)[] = [];
    return { schedule: (cb: () => void) => void queue.push(cb), frame: () => queue.splice(0).forEach((cb) => cb()), count: () => queue.length };
  };
  const asst = (node_id: string, excerpt: string) => ({ node_id, kind: "assistant_response", excerpt });
  async function open(saved: Record<string, unknown>[] = []) {
    const f = frames();
    const t = new FakeTransport();
    const owner = new FakeOwnerDb();
    owner.history["a"] = saved;
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t, newId: () => "op", schedule: f.schedule });
    data.start();
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0", owner: connected });
    await settle(t, owner);
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await settle(t, owner);
    return { t, owner, data, h, f };
  }
  const text = (h: { preview: { value: Preview } }) => (h.preview.value.kind === "live" ? h.preview.value.text : undefined);

  it("retains a visible response when a change arrives before its persisted body", async () => {
    const { t, owner, h, f } = await open([asst("older", "earlier")]);
    t.push(live([d(0, "VISIBLE_HANDOFF_BODY")]));
    f.frame();
    t.push(end());
    await settle(t, owner);
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: false });
    await settle(t, owner);
    expect(h.preview.value).toMatchObject({ kind: "live", attemptId: "a1", text: "VISIBLE_HANDOFF_BODY", ending: true });
  });

  it("does not identify an unrelated saved node as this attempt's persisted body", async () => {
    const { t, owner, h, f } = await open([asst("older", "earlier")]);
    t.push(live([d(0, "VISIBLE_HANDOFF_BODY")]));
    f.frame();
    t.push(end());
    owner.history.a = [asst("unrelated", "unrelated response")];
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: false });
    await settle(t, owner);
    expect(h.preview.value).toMatchObject({ kind: "live", attemptId: "a1", text: "VISIBLE_HANDOFF_BODY" });
  });

  it("a baseline starts from the retained tail and says it is incomplete", async () => {
    const { t, h, f } = await open();
    t.push(live([d(5, "tail")]));
    f.frame();
    expect(h.preview.value).toMatchObject({ kind: "live", attemptId: "a1", text: "tail", incomplete: true, ending: false });
  });

  it("deltas append, several frames publish once per animation frame, and only open Threads show text", async () => {
    const { t, h, f } = await open();
    t.push(live([d(0, "Hel")]));
    t.push(live([d(3, "lo")]));
    t.push(live([d(5, " wörld😀")]));
    t.push(live([d(0, "ignored")], "x", false, "other"));
    expect(text(h), "nothing is published between animation frames").toBeUndefined();
    expect(f.count()).toBe(1);
    f.frame();
    expect(h.preview.value).toMatchObject({ kind: "live", text: "Hello wörld😀", incomplete: false });
  });

  it("reasoning advances the offset but is not shown; a repeated or overlapping delta is not doubled", async () => {
    const { t, h, f } = await open();
    t.push(live([d(0, "ab"), d(2, "think", true), d(7, "cd")]));
    t.push(live([d(7, "cd"), d(8, "de")]));
    f.frame();
    expect(h.preview.value).toMatchObject({ text: "abcde", incomplete: false });
  });

  it("a gap discards first, then shows the tail as incomplete; a missing stretch inside an attempt does too", async () => {
    const { t, h, f } = await open();
    t.push(live([d(0, "abc")]));
    f.frame();
    t.push(live([d(40, "after")], "a1", true));
    f.frame();
    expect(h.preview.value).toMatchObject({ text: "after", incomplete: true });
    t.push(live([d(45, "x"), d(99, "y")]));
    f.frame();
    expect(h.preview.value).toMatchObject({ text: "afterxy", incomplete: true });
  });

  it("a new attempt starts a fresh preview", async () => {
    const { t, h, f } = await open();
    t.push(live([d(0, "first")]));
    t.push(live([d(0, "second")], "a2"));
    f.frame();
    expect(h.preview.value).toMatchObject({ attemptId: "a2", text: "second", incomplete: false });
  });

  it("a newest node without exact references cannot resolve the attempt", async () => {
    const { t, owner, h, f } = await open([asst("n1", "earlier")]);
    t.push(live([d(0, "Hello")]));
    f.frame();
    t.push(end());
    expect(h.preview.value).toMatchObject({ kind: "live", text: "Hello", ending: true });
    await settle(t, owner);
    expect(h.preview.value.kind, "no saved message yet, so the text stays").toBe("live");
    owner.history["a"] = [asst("n1", "earlier"), asst("n2", "Hello there")];
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: false });
    await settle(t, owner);
    expect(h.preview.value).toMatchObject({ kind: "live", ending: true });
  });

  it("a newest node already read does not establish this attempt identity", async () => {
    const { t, owner, h, f } = await open([asst("n1", "earlier")]);
    t.push(live([d(0, "Hello")]));
    f.frame();
    owner.history["a"] = [asst("n1", "earlier"), asst("n2", "Hello")];
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: false });
    await settle(t, owner);
    expect(text(h), "the live text is still the attempt's own until it ends").toBe("Hello");
    t.push(end());
    expect(h.preview.value).toMatchObject({ kind: "live", ending: true });
  });

  it("a stopped attempt without authoritative body remains confirming", async () => {
    const { t, owner, h, f } = await open([asst("n1", "earlier")]);
    t.push(live([d(0, "partial")]));
    f.frame();
    t.push(end());
    await settle(t, owner);
    expect(text(h)).toBe("partial");
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: false });
    await settle(t, owner);
    expect(h.preview.value).toMatchObject({ kind: "live", ending: true });
  });

  it("a Thread with no held text shows nothing and a stray end changes nothing", async () => {
    const { t, h, f } = await open();
    t.push(end());
    f.frame();
    expect(h.preview.value).toEqual({ kind: "none" });
  });

  it("stages the full replay on resync and clears on owner or socket lifetime loss", async () => {
    for (const [push, reason] of [
      [(t: FakeTransport) => t.push({ t: "owner", event: "restarted", owner: connected }), "owner_restarted"],
      [(t: FakeTransport) => t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }), "owner_unreachable"],
      [(t: FakeTransport) => t.drop(), "connection_closed"],
    ] as const) {
      const { t, h, f } = await open();
      t.push(live([d(0, "abc")]));
      f.frame();
      push(t);
      expect(h.preview.value, reason).toEqual({ kind: "none", discarded: reason });
    }
    const { t, h, f } = await open();
    t.push(live([d(0, "abc")]));
    f.frame();
    t.push({ t: "resync" });
    t.push(live([d(0, "abcdef")]));
    f.frame();
    expect(h.handoff.peek()[0]?.text).toBe("abc");
    expect(h.captureHandoffReplacement()?.[0]?.text).toBe("abcdef");
    h.commitHandoffReplacement();
    expect(h.preview.value).toMatchObject({ text: "abcdef", incomplete: false });
  });

  it("settles an already-held attempt after terminal dedup runs out of budget", async () => {
    const { t, h, f, data } = await open();
    t.push(live([d(0, "held")]));
    f.frame();
    const pinned = data.retainedBudget.usage.peek().pinned;
    expect(h.handoff.peek()).toHaveLength(1);
    data.retainedBudget.setLimit(pinned);
    t.push({ t: "attempt_end", thread_id: "a", attempt_id: "unheld", outcome: "not_adopted", seq: 1 });
    expect(h.handoffOverflow.peek()).toBe(true);
    const attempt = h.handoff.peek()[0]!.attemptId;
    t.push({ t: "attempt_end", thread_id: "a", attempt_id: attempt, outcome: "not_adopted", seq: 2 });
    expect(h.handoff.peek()).toEqual([]);
    expect(data.retainedBudget.usage.peek().pinned).toBeLessThan(pinned);
    t.push(live([d(0, "late")], attempt));
    f.frame();
    expect(h.handoff.peek()).toEqual([]);
  });

  it("keeps the admitted preview under byte pressure and reports the gap", async () => {
    const { t, h, f, data } = await open();
    data.retainedBudget.setLimit(4096);
    t.push(live([d(0, "prefix")]));
    f.frame();
    t.push(live([d(6, "界".repeat(4096))]));
    f.frame();
    expect(h.preview.value).toMatchObject({ kind: "live", text: "prefix", incomplete: true });
    expect(h.handoffOverflow.value).toBe(true);
  });
});

describe("the Thread list stays bounded however many Threads exist", () => {
  async function listed(pages: number) {
    const t = new FakeTransport();
    const db = new FakeOwnerDb();
    const all: ThreadSummary[] = Array.from({ length: pages * PAGE_LIMIT }, (_, i) => summary(`t${i}`, { created_at: createdAt(i) }));
    const answer = db.answer.bind(db);
    db.answer = (c) => {
      if (c.command === "thread.active") return { ok: true, result: activeBaseline(all.filter(row => row.activity === "tools"), 0, c.selected_instance) };
      if (c.command !== "thread.list") return answer(c);
      const a = (c.args ?? {}) as { thread_ids?: string[]; cursor?: string; order?: string; state?: string; query?: string; tags?: string[]; cwd?: string; awaiting?: string; limit?: number };
      if (a.state) return answer(c);
      if (a.thread_ids) return { ok: true, result: { items: a.thread_ids.flatMap(id => all.filter(row => row.thread_id === id)) } };
      expect(a.order).toBe("created");
      const start = a.cursor ? Number(a.cursor) : 0;
      const end = start + (a.limit ?? PAGE_LIMIT);
      return { ok: true, result: { items: all.slice(start, end), ...(end < all.length ? { next_cursor: String(end) } : {}) } };
    };
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t, newId: () => "x" });
    data.trackThreadList();
    data.start();
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0", owner: connected });
    await settle(t, db);
    return { t, db, data, all };
  }
  const more = async (x: Awaited<ReturnType<typeof listed>>) => {
    const p = x.data.readThreadListAction("main", "more");
    await settle(x.t, x.db);
    await p;
  };
  it("settles a held initial Sidebar read before refreshing once after a hint burst", async () => {
    const { data, t, db } = await setup();
    respondAsOwner(t, db);
    const main = (call: ReturnType<typeof t.calls>[number]) => {
      const args = call.args as { archived?: string; state?: string; cursor?: string; thread_ids?: string[] };
      return !args.archived && !args.state && !args.cursor && !args.thread_ids;
    };
    const first = t.request("thread.list", main);
    const accepted = new Set<string>();
    const observe = effect(() => { for (const row of data.threadList.value.items) accepted.add(row.thread_id); });
    const current = signalArrival(() => data.threadList.value.items.some(row => row.thread_id === "fresh") ? true : undefined);
    const sidebar = data.trackThreadList();
    try {
      const held = await first;
      const next = t.request("thread.list", main);
      for (let i = 0; i < 3; i++) t.push({ t: "changed", list: false, index_changed: true, config_changed: false, thread_ids: [] });
      expect(t.calls("thread.list").filter(main)).toHaveLength(1);
      t.ok(held.id, { items: [summary("obsolete")] });
      const followUp = await next;
      t.ok(followUp.id, { items: [summary("fresh")] });
      await current.promise;
      expect(t.calls("thread.list").filter(main)).toHaveLength(2);
      expect(t.cancels()).not.toContain(held.id);
      // A change during the read neither discards nor replaces it: it is accepted, then one read follows (Studio issue 587).
      expect(accepted).toEqual(new Set(["obsolete", "fresh"]));
    } finally { current.dispose(); observe(); sidebar.close(); data.stop(); }
  });
  it("delivers a publication-edge hint once per Main, Archive and Pinned slot", async () => {
    const { data, t, db } = await setup({ capabilities: ["thread.tags"] });
    respondAsOwner(t, db);
    const first = reserveIndex(t, "main");
    const latest = signalArrival(() => data.listThreadIds.value.includes("after-hint") ? true : undefined);
    const bands = signalArrival(() => data.archivedThreadIds.value.includes("archive-current")
      && data.pinnedThreadIds.value.includes("pin-current") ? true : undefined);
    let hinted = false;
    const observe = effect(() => {
      if (!hinted && data.listThreadIds.value.includes("before-hint")) {
        hinted = true;
        t.push({ t: "changed", list: false, index_changed: true, config_changed: false, thread_ids: [] });
      }
    });
    const sidebar = data.trackThreadList();
    try {
      const initial = await first;
      const next = reserveIndex(t, "main");
      const archive = reserveIndex(t, "archive");
      const pinned = reserveIndex(t, "pinned");
      t.ok(initial.id, { items: [summary("before-hint")] });
      const [followUp, heldArchive, heldPinned] = await Promise.all([next, archive, pinned]);
      t.ok(heldArchive.id, { items: [summary("archive-current", { archived_at: "2026-02-01T00:00:00Z" })] });
      t.ok(heldPinned.id, { items: [summary("pin-current", { tags: ["pin"] })] });
      await bands.promise;
      t.ok(followUp.id, { items: [summary("after-hint")] });
      await latest.promise;
      expect(t.calls("thread.list").filter(indexBand("main"))).toEqual([initial, followUp]);
      expect(t.calls("thread.list").filter(indexBand("archive"))).toEqual([heldArchive]);
      expect(t.calls("thread.list").filter(indexBand("pinned"))).toEqual([heldPinned]);
      expect(t.cancels()).not.toContain(initial.id);
      expect(t.cancels()).not.toContain(heldArchive.id);
      expect(t.cancels()).not.toContain(heldPinned.id);
    } finally { latest.dispose(); bands.dispose(); observe(); sidebar.close(); data.stop(); }
  });

  // Studio issue 587: a change during Show more neither discards nor replans it; it is accepted with its older
  // hint, then exactly one read follows, to the end of the now complete list.
  it.each(["main", "archive"] as const)("finishes %s Show more across a list-only hint, then reads once more", async band => {
    const { data, t, db } = await setup();
    respondAsOwner(t, db);
    const initial = reserveIndex(t, band);
    const ids = band === "archive" ? data.archivedThreadIds : data.listThreadIds;
    const view = band === "archive" ? data.archivedList : data.threadList;
    const page = Array.from({ length: PAGE_LIMIT }, (_, i) => summary(`r${i}`, { created_at: createdAt(i) }));
    const tail = summary("tail", { created_at: createdAt(PAGE_LIMIT) });
    const first = signalArrival(() => ids.value.includes("r0") ? true : undefined);
    const sidebar = data.trackThreadList();
    try {
      t.ok((await initial).id, { items: page, next_cursor: "old-cursor" });
      await first.promise;
      const continuation = reserveIndex(t, band, "old-cursor");
      const more = band === "archive" ? data.readThreadListAction("archive", "more") : data.readThreadListAction("main", "more");
      const held = await continuation;
      const reread = reserveIndex(t, band);
      t.push({ t: "changed", list: false, index_changed: true, config_changed: false, thread_ids: [] });
      expect(view.value).toMatchObject({ action: "more", actionBusy: true });
      expect(t.cancels()).not.toContain(held.id);
      t.ok(held.id, { items: [tail] });
      await more;
      expect(ids.value).toEqual([...page.map(row => row.thread_id), "tail"]);
      const again = await reread;
      expect((again.args as { limit?: number }).limit).toBe(PAGE_LIMIT);
      const rest = reserveIndex(t, band, "next");
      t.ok(again.id, { items: page, next_cursor: "next" });
      const last = await rest;
      // Show more reached the end, so the list was complete: the reread goes on until the cursor ends.
      expect((last.args as { limit?: number }).limit).toBe(PAGE_LIMIT);
      t.ok(last.id, { items: [tail] });
      const settled = signalArrival(() => !view.value.loading && !view.value.loadingMore && ids.value.length === PAGE_LIMIT + 1 ? true : undefined);
      try { await settled.promise; } finally { settled.dispose(); }
      expect(t.calls("thread.list").filter(indexBand(band))).toHaveLength(4);
      expect(ids.value).toEqual([...page.map(row => row.thread_id), "tail"]);
    } finally { first.dispose(); sidebar.close(); data.stop(); }
  });

  // A flat list: a roots list's first read goes on to a page of rows, and a complete one has no Show more.
  it("uses the reconciled cursor rather than the old boundary when the head changes", async () => {
    const { data, t, db } = await setup({ flat: true });
    respondAsOwner(t, db);
    const initial = reserveIndex(t, "main");
    const bootstrap = reserveIndex(t, "archive");
    const archiveReady = signalArrival(() => data.archivedList.value.loaded ? true : undefined);
    const first = signalArrival(() => data.listThreadIds.value.includes("old-head") ? true : undefined);
    const reconciled = signalArrival(() => data.listThreadIds.value.includes("new-head") ? true : undefined);
    const complete = signalArrival(() => data.listThreadIds.value.includes("between-boundaries") ? true : undefined);
    const sidebar = data.trackThreadList();
    try {
      const page = await initial;
      t.ok(page.id, { items: [summary("old-head")], next_cursor: "old-cursor" });
      await first.promise;
      t.ok((await bootstrap).id, { items: [] });
      await archiveReady.promise;
      const replacement = reserveIndex(t, "main");
      t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["new-head"] });
      const freshPage = await replacement;
      t.ok(freshPage.id, { items: [summary("new-head")], next_cursor: "fresh-cursor" });
      await reconciled.promise;
      expect(data.threadList.value.nextCursor).toBe("fresh-cursor");
      expect(data.threadList.value.action).toBe("more");
      const next = reserveIndex(t, "main", "fresh-cursor");
      const more = data.readThreadListAction("main", "more");
      const tail = await next;
      t.ok(tail.id, { items: [summary("between-boundaries"), summary("old-head")] });
      await complete.promise;
      await more;
      expect(data.listThreadIds.value).toEqual(["new-head", "between-boundaries", "old-head"]);
    } finally { archiveReady.dispose(); first.dispose(); reconciled.dispose(); complete.dispose(); sidebar.close(); data.stop(); }
  });
  // Studio issue 587: a reread goes on until it has reached the last row shown before, so a new row pushes none out.
  it("a hint rereads up to the last shown row: one new row leaves the list one row longer", async () => {
    const x = await listed(4);
    await more(x);
    await more(x);
    expect(x.data.threadList.value.items).toHaveLength(150);
    respondAsOwner(x.t, x.db);
    const refreshed = signalArrival(() => x.data.threadList.value.items[0]?.thread_id === "fresh" ? x.data.threadList.value : undefined);
    try {
      x.all[60] = { ...x.all[60]!, title: "moved up" };
      x.all.unshift(summary("fresh", { created_at: createdAt(-1) }));
      x.t.push({ t: "changed", config_changed: false, thread_ids: ["fresh"], list: false });
      const cut = await refreshed.promise;
      const items = cut.items;
      expect(items).toHaveLength(151);
      expect(items.at(-1)?.thread_id).toBe("t149");
      expect(items.find(row => row.thread_id === "t60")?.title).toBe("moved up");
      expect(new Set(items.map(row => row.thread_id)).size).toBe(items.length);
      await x.data.readThreadListAction("main", "more");
      const extended = x.data.threadList.value.items;
      expect(extended.slice(151).map(row => row.thread_id)).toEqual(x.all.slice(151, 201).map(row => row.thread_id));
    } finally { refreshed.dispose(); x.data.stop(); }
  });
  it("refreshes activity and human reply facts for a changed Thread on page two", async () => {
    const x = await listed(3);
    x.all[60] = { ...x.all[60]!, activity: "completed" };
    await more(x);
    const current = () => x.data.threadList.value.items.find(row => row.thread_id === "t60");
    expect(current()?.activity).toBe("completed");
    const reads = x.t.calls("thread.list").length;
    for (const [activity, count] of [["awaiting_model", 0], ["tools", 0], ["completed", 1]] as const) {
      x.all[60] = { ...x.all[60]!, activity, awaiting_named_count: count };
      x.t.push({ t: "changed", config_changed: false, thread_ids: ["t60"], list: true });
      await settle(x.t, x.db);
      expect(current()).toMatchObject({ activity, awaiting_named_count: count });
    }
    expect(x.t.calls("thread.list").filter(call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("t60")).length).toBe(3);
    expect(x.data.threadList.value.items.map(row => row.thread_id)).toEqual(x.all.slice(0, 100).map(row => row.thread_id));
  });
  it("a changed search starts over", async () => {
    const x = await listed(3);
    await more(x);
    x.data.setListFilter({ query: "q" });
    await settle(x.t, x.db);
    expect(x.data.threadList.value.items).toHaveLength(PAGE_LIMIT);
  });
  it("publishes the next rendered page even when its pins exceed budget", async () => {
    const x = await listed(3);
    const budget = x.data.retainedBudget;
    const limit = budget.usage.peek().pinned;
    budget.setLimit(limit);
    const before = x.t.calls("thread.list").length;
    await more(x);
    expect(x.data.threadList.value.items).toEqual(x.all.slice(0, PAGE_LIMIT * 2));
    expect(x.data.threadList.value.error).toBeUndefined();
    expect(x.t.calls("thread.list")).toHaveLength(before + 1);
    expect(budget.usage.peek().pinned).toBeGreaterThan(limit);
  });
  it("replaces the first-page pin on repeated shape hints", async () => {
    const x = await listed(3);
    await more(x);
    const ids = x.data.listThreadIds.peek();
    const pinned = x.data.retainedBudget.usage.peek().pinned;
    const shapeReads = () => x.t.calls("thread.list").filter(call => {
      const args = call.args as { thread_ids?: string[]; cursor?: string; order?: string; archived?: string };
      return args.archived === undefined && args.order === "created" && !args.thread_ids && args.cursor === undefined;
    }).length;
    const before = shapeReads();
    for (const parent of ["t1", undefined, "t1", undefined]) {
      x.all[3] = summary("t3", { created_at: createdAt(3), parent_thread_id: parent });
      x.t.push({ t: "changed", config_changed: false, thread_ids: ["t3"], list: true });
      await settle(x.t, x.db);
      expect(x.data.listThreadIds.peek()).toEqual(ids);
    }
    expect(shapeReads()).toBe(before + 4);
    expect(x.data.retainedBudget.usage.peek().pinned).toBe(pinned);
  });

  it("a hint that changed nothing keeps the rows, the active list and the list as they were (#171)", async () => {
    const x = await listed(1);
    x.all[3] = summary("t3", { created_at: createdAt(3), activity: "tools" });
    x.t.push({ t: "changed", config_changed: false, thread_ids: ["t3"], list: true });
    await settle(x.t, x.db);
    expect(x.data.activeThreadIds.value).toContain("t3");
    const rows = x.data.threadRows.value;
    const active = x.data.activeThreadIds.value;
    const list = x.data.threadList.value;
    for (const id of ["t3", "t5"]) {
      x.t.push({ t: "changed", config_changed: false, thread_ids: [id], list: true });
      await settle(x.t, x.db);
    }
    expect(x.data.threadRows.value).toBe(rows);
    expect(x.data.activeThreadIds.value).toBe(active);
    expect(x.data.threadList.value).toEqual(list);
    // A changed field is still seen, with the same updated_at.
    x.all[3] = summary("t3", { created_at: createdAt(3), activity: "idle" });
    x.t.push({ t: "changed", config_changed: false, thread_ids: ["t3"], list: true });
    await settle(x.t, x.db);
    expect(x.data.threadRows.value.get("t3")?.activity).toBe("idle");
    expect(x.data.activeThreadIds.value).not.toContain("t3");
  });
  it("keeps an open Thread's row past the bound and re-reads it on its own hints (#103)", async () => {
    const x = await listed(30);
    x.all.push(summary("old", { activity: "recovery" }));
    const open = mustOpen(x.data.openThread(x.data.threadContext("old"), nextOrdinal()));
    await settle(x.t, x.db);
    expect(x.data.threadRows.value.get("old")?.activity).toBe("recovery");
    for (let i = 0; i < 25; i++) await more(x);
    // A list hint re-reads the loaded rows, which are then newer than the open Thread's row.
    x.t.push({ t: "resync" });
    await settle(x.t, x.db);
    // Every listed row is held, and so is the open Thread's: nothing listed gives way to it.
    expect(x.data.threadRows.value.size).toBe(26 * PAGE_LIMIT + 1);
    expect(x.data.threadList.value.items).toHaveLength(26 * PAGE_LIMIT);
    expect(x.data.threadRows.value.get("old")?.activity).toBe("recovery");
    x.all[x.all.length - 1] = summary("old", { activity: "tools" });
    x.t.push({ t: "changed", config_changed: false, thread_ids: ["old"], list: false });
    await settle(x.t, x.db);
    expect(x.data.threadRows.value.get("old")?.activity).toBe("tools");
    open.close();
  });
});

describe("reads nobody needs are cancelled", () => {
  async function opened() {
    const t = new FakeTransport();
    const db = new FakeOwnerDb();
    db.details.a = details("a");
    db.history.a = Array.from({ length: 450 }, (_, i) => ({ node_id: `n${i}`, kind: "user", excerpt: "x", provenance: { created_at: `2026-11-07T00:00:${String(i % 60).padStart(2, "0")}+00:00` }, selection: { ordinal: i } }));
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t, newId: () => "x" });
    data.start();
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0", owner: connected });
    await flush();
    const h = mustOpen(data.openThread(data.threadContext("a"), nextOrdinal()));
    await flush();
    return { t, db, data, h };
  }
  it("closing a Thread cancels what's on the wire and starts nothing more", async () => {
    const { t, h } = await opened();
    const sent = t.calls().filter((c) => c.command === "thread.get");
    expect(sent.length).toBeGreaterThan(0);
    h.close();
    await flush();
    expect(t.cancels()).toEqual(expect.arrayContaining(sent.map((c) => c.id)));
    const before = t.calls("history.window").length;
    await flush();
    expect(t.calls("history.window").length).toBe(before);
  });
  it("a new search cancels the read for the old one, and reads again even if that was still queued", async () => {
    const t = new FakeTransport();
    const db = new FakeOwnerDb();
    const data = new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => t, newId: () => "x" });
    data.trackThreadList();
    data.start();
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0", owner: connected });
    await flush();
    const first = t.calls("thread.list")[0]!;
    data.setListFilter({ query: "q" });
    await flush();
    expect(t.cancels()).toContain(first.id);
    await settle(t, db);
    const ordinary = t.calls("thread.list").find(call => (call.args as { query?: string }).query === "q");
    expect(ordinary?.args).toMatchObject({ query: "q" });
    expect(ordinary?.args).toHaveProperty("order", "created");
    expect(data.threadList.value.loaded).toBe(true);
  });
});

describe("pinned set", () => {
  it("walks the pin tag past the old count cap without falsely reporting a partial set", async () => {
    const { t, data, db } = await setup({ capabilities: ["history.window", "thread.tags"] });
    for (let n = 0; n < FORMER_LIST_CAP + 1; n++) db.threads[`p${n}`] = summary(`p${n}`, { tags: ["pin"] });
    data.trackThreadList();
    const pinReads = t.calls("thread.list").filter(call => (call.args as { tags?: string[] }).tags?.includes("pin"));
    expect(pinReads.every(call => (call.args as { order?: string }).order === "created")).toBe(true);
    for (let round = 0; round < 4; round++) await settle(t, db).catch(() => undefined);
    expect(data.pinnedThreadIds.value).toHaveLength(FORMER_LIST_CAP + 1);
    delete db.threads.p0;
    t.push({ t: "changed", config_changed: false, thread_ids: [], list: false, index_changed: true });
    for (let round = 0; round < 4; round++) await settle(t, db).catch(() => undefined);
    expect(data.pinnedThreadIds.value).toHaveLength(FORMER_LIST_CAP);
  }, 15000);

  it("displays the tagged band even when it exceeds the budget", async () => {
    const { t, data, db } = await setup({ capabilities: ["history.window", "thread.tags"] });
    db.threads.p = summary("p", { tags: ["pin"], title: "Pinned Thread" });
    const budget = data.retainedBudget;
    const limit = budget.usage.peek().pinned;
    budget.setLimit(limit);
    const sidebar = data.trackThreadList();
    await settle(t, db);
    expect(data.pinnedThreads.value.map(row => row.title)).toEqual(["Pinned Thread"]);
    expect(data.pinnedError.value).toBeUndefined();
    expect(budget.usage.peek().pinned).toBeGreaterThan(limit);
    sidebar.close();
    data.stop();
  });

  it("updates a visible summary from a hint while display pins exceed the budget", async () => {
    const { t, data, db } = await setup();
    db.threads.a = summary("a", { title: "Before" });
    const sidebar = data.trackThreadList();
    await settle(t, db);
    const budget = data.retainedBudget;
    budget.setLimit(budget.usage.peek().pinned);
    db.threads.a = summary("a", { title: "Updated with a longer title" });
    t.push({ t: "changed", config_changed: false, thread_ids: ["a"], list: true });
    await settle(t, db);
    expect(data.threadList.value.items.map(row => row.title)).toEqual(["Updated with a longer title"]);
    sidebar.close(); data.stop();
  });

  it("admits a member outside the Sidebar pages by evicting cold data", async () => {
    const { t, data, db } = await setup();
    respondAsOwner(t, db, call => call.command !== "thread.active");
    const initial = t.request("thread.active", () => true);
    const sidebar = data.trackThreadList();
    const promoted = summary("promoted", { activity: "running", archived_at: "2026-02-01T00:00:00Z" });
    const ready = signalArrival(() => data.activeThreadIds.value.includes("member") ? true : undefined);
    const shown = signalArrival(() => data.activeThreadIds.value.includes("promoted") ? data.threadRows.value.get("promoted") : undefined);
    const budget = data.retainedBudget;
    let evicted = false;
    const cold = budget.reserve(8192, () => { evicted = true; });
    try {
      t.ok((await initial).id, activeBaseline([summary("member")], 3));
      await ready.promise;
      budget.setLimit(budget.usage.peek().used);
      t.push({ t: "changed", config_changed: false, thread_ids: ["promoted"], list: false,
        summaries: { from: activeCursor(3), to: activeCursor(4), changes: [
          { thread_id: "promoted", seq: 4, summary: { ...promoted, active: true } },
        ] } });
      expect((await shown.promise).activity).toBe("running");
      expect(evicted).toBe(true);
    } finally { cold?.release(); ready.dispose(); shown.dispose(); sidebar.close(); data.stop(); }
  });

  it.each([
    { observation: "newer title", titles: ["newer title", "tail title"] },
    { observation: "exact absence under pressure", titles: ["tail title"] },
    { observation: "no exact observation", titles: ["page title", "tail title"] },
  ])("settles Pinned after $observation without publishing a partial cut", async ({ observation, titles }) => {
    const { t, data } = await setup({ capabilities: ["thread.tags"] });
    const isPin = (call: ReturnType<FakeTransport["calls"]>[number]) =>
      call.command === "thread.list" && (call.args as { tags?: string[] }).tags?.includes("pin");
    const replyOther = (call: ReturnType<FakeTransport["calls"]>[number]) => t.ok(call.id, { items: [] });
    const sidebar = data.trackThreadList();
    try {
      const pinnedSent = new Promise<number>(resolve => {
        t.onCall = call => { if (isPin(call)) resolve(call.id); else replyOther(call); };
      });
      for (const call of t.calls()) replyOther(call);
      const pinned = await pinnedSent;
      const tailSent = new Promise<number>(resolve => {
        t.onCall = call => {
          if (isPin(call) && (call.args as { cursor?: string }).cursor === "tail") resolve(call.id);
          else replyOther(call);
        };
      });
      const first = summary("p", { title: "page title", tags: ["pin"] });
      t.ok(pinned, { items: [first], next_cursor: "tail" });
      const tail = await tailSent;
      expect(data.pinnedThreadIds.value).toEqual([]);
      expect(data.pinnedThreads.value).toEqual([]);
      if (observation !== "no exact observation") {
        t.onCall = undefined;
        const exact = data.holdThreadRows(["p"]);
        const call = t.calls("thread.list").find(call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("p"))!;
        if (observation === "exact absence under pressure") {
          // Release Inbox demand while its uncancelled exact receipt is in flight, so the optional tombstone cannot reserve.
          void data.holdThreadRows([]);
          data.retainedBudget.setLimit(0);
        }
        t.ok(call.id, { items: observation === "newer title" ? [summary("p", { title: "newer title", tags: ["pin"] })] : [] });
        await exact;
        if (observation === "exact absence under pressure") expect(data.retainedBudget.usage.value.used).toBe(data.retainedBudget.usage.value.pinned);
      }
      let stop: (() => void) | undefined;
      const admitted = new Promise<void>(resolve => {
        stop = effect(() => { if (data.pinnedThreadIds.value.includes("tail")) resolve(); });
      });
      try {
        t.ok(tail, { items: [summary("tail", { title: "tail title", tags: ["pin"] })] });
        await admitted;
        expect(data.pinnedThreads.value.map(row => row.title)).toEqual(titles);
        expect(data.pinnedThreadIds.value).toEqual(titles.length === 1 ? ["tail"] : ["p", "tail"]);
        if (observation === "newer title") {
          const budget = data.retainedBudget;
          const replaceAtLimit = async (title: string) => {
            void data.holdThreadRows([]);
            const sent = new Promise<number>(resolve => {
              t.onCall = call => {
                if (call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids?.includes("p")) resolve(call.id);
                else replyOther(call);
              };
            });
            const settled = data.holdThreadRows(["p"]);
            const id = await sent;
            const pinned = budget.usage.peek().pinned;
            budget.setLimit(pinned);
            expect(budget.usage.peek()).toEqual({ used: pinned, pinned });
            t.ok(id, { items: [summary("p", { title, tags: ["pin"] })] });
            await settled;
            return pinned;
          };
          const pinned = await replaceAtLimit("final title");
          expect(budget.usage.peek()).toEqual({ used: pinned, pinned });
          expect(data.pinnedThreads.value.map(row => row.title)).toEqual(["final title", "tail title"]);
          expect(data.pinnedError.value).toBeUndefined();
          const oversized = "a title that cannot fit without growing the charge";
          await replaceAtLimit(oversized);
          expect(data.threadRows.value.get("p")?.title).toBe(oversized);
          expect(data.pinnedThreads.value.map(row => row.title)).toEqual(["final title", "tail title"]);
          expect(data.pinnedError.value?.kind).toBe("busy");
        }
        const pinnedBytes = data.retainedBudget.usage.value.pinned;
        sidebar.close();
        expect(data.retainedBudget.usage.value.pinned).toBeLessThan(pinnedBytes);
      } finally { stop?.(); }
    } finally { sidebar.close(); data.stop(); }
  });

  it("settles held Archive and Pinned reads before refreshing them after a list-only hint", async () => {
    const { t, data, db } = await setup({ capabilities: ["thread.tags"] });
    respondAsOwner(t, db);
    const main = reserveIndex(t, "main");
    const archive = reserveIndex(t, "archive");
    const pinned = reserveIndex(t, "pinned");
    const acceptedArchive = new Set<string>(), acceptedPins = new Set<string>();
    const observe = effect(() => {
      data.archivedThreadIds.value.forEach(id => acceptedArchive.add(id));
      data.pinnedThreadIds.value.forEach(id => acceptedPins.add(id));
    });
    const current = signalArrival(() => data.archivedThreadIds.value.includes("freshArchive")
      && data.pinnedThreadIds.value.includes("freshPin") ? true : undefined);
    const sidebar = data.trackThreadList();
    try {
      t.ok((await main).id, { items: [] });
      const [heldArchive, heldPinned] = await Promise.all([archive, pinned]);
      const nextArchive = reserveIndex(t, "archive");
      const nextPinned = reserveIndex(t, "pinned");
      t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
      expect(t.calls("thread.list").filter(indexBand("archive"))).toEqual([heldArchive]);
      expect(t.calls("thread.list").filter(indexBand("pinned"))).toEqual([heldPinned]);
      for (const held of [heldArchive, heldPinned]) {
        expect(t.cancels()).not.toContain(held.id);
        t.ok(held.id, { items: [summary("obsolete")] });
      }
      const [freshArchive, freshPin] = await Promise.all([nextArchive, nextPinned]);
      t.ok(freshArchive.id, { items: [summary("freshArchive", { archived_at: "2026-02-01T00:00:00Z" })] });
      t.ok(freshPin.id, { items: [summary("freshPin", { tags: ["pin"] })] });
      await current.promise;
      // Accepted with its older hint, then one read follows (Studio issue 587).
      expect(acceptedArchive).toEqual(new Set(["obsolete", "freshArchive"]));
      expect(acceptedPins).toEqual(new Set(["obsolete", "freshPin"]));
      expect(t.calls("thread.list").filter(indexBand("archive"))).toEqual([heldArchive, freshArchive]);
      expect(t.calls("thread.list").filter(indexBand("pinned"))).toEqual([heldPinned, freshPin]);
    } finally { current.dispose(); observe(); sidebar.close(); data.stop(); }
  });

  it("admits displayed Inbox summary IDs without marking active Status incomplete", async () => {
    const { t, data, db } = await setup();
    const budget = data.retainedBudget;
    budget.setLimit(budget.usage.peek().pinned);
    db.threads.inbox = summary("inbox", { title: "Needs a reply" });
    db.replies = [{ message_id: "duty", thread_id: "inbox", asked_by: "inbox", sender: { kind: "model", thread_id: "inbox" }, recipient: { kind: "name", name: "human" }, excerpt: "Question", created_at: "2026-01-01T00:00:00Z" }];
    const inbox = new HumanInbox(data);
    inbox.observe();
    await settle(t, db);
    expect(data.threadRows.value.get("inbox")?.title).toBe("Needs a reply");
    expect(data.activePartial.value).toBe(false);
    db.replies = [];
    // Retry reads the list again; a list hint no longer does (Studio issue 620).
    inbox.retry();
    await settle(t, db);
    expect(inbox.items.value).toEqual([]);
    expect(data.threadRows.value.has("inbox")).toBe(false);
    inbox.close();
    data.stop();
  });

  it("retains pins on same-scope refusal but clears them after a scope change", async () => {
    const { t, data, db } = await setup({ capabilities: ["history.window", "thread.tags"] });
    db.threads.p = summary("p", { tags: ["pin"] });
    data.trackThreadList();
    await settle(t, db);
    expect(data.pinnedThreadIds.value).toEqual(["p"]);
    const answer = db.answer.bind(db);
    db.answer = call => (call.command === "thread.list" && (call.args as { tags?: string[] }).tags?.includes("pin"))
      ? { ok: false, code: "invalid", message: "refused constrained list" }
      : answer(call);
    // The same owner comes back: every band of the list is read again in one round.
    t.drop();
    t.open();
    t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["history.window", "thread.tags"] } } });
    await settle(t, db);
    expect(data.pinnedThreadIds.value).toEqual(["p"]);
    expect(data.pinnedError.value?.diagnosticText).toBe("refused constrained list");
    data.setListFilter({ query: "p" });
    await settle(t, db);
    expect(data.pinnedThreadIds.value).toEqual([]);
    expect(data.pinnedError.value?.diagnosticText).toBe("refused constrained list");
    data.setListFilter({ awaiting: "human" });
    await settle(t, db);
    expect(data.pinnedError.value?.diagnosticText).toBe("refused constrained list");
    expect(data.pinnedThreadIds.value).toEqual([]);
    data.stop();
  });
});

function mustOpen<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error(result.error.diagnosticText);
  return result.value;
}

it("publishes sidebar Empty only for the settled complete accepted cut", async () => {
  const { data, t, db } = await setup();
  respondAsOwner(t, db);
  const first = reserveIndex(t, "main");
  const sidebar = data.trackThreadList();
  const view = () => data.threadList.value;
  const empty = signalArrival(() => view().emptyAllowed ? true : undefined);
  try {
    t.ok((await first).id, { items: [] });
    await empty.promise;
    // Studio issue 587: an empty reply with a cursor is not a page; the same read goes on, and the shown Empty stays.
    const refresh = reserveIndex(t, "main");
    // The owner says its index changed: the list is read again.
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    await refresh;
    expect(view()).toMatchObject({ loading: true, loaded: true, complete: true, emptyAllowed: true });
    const tail = reserveIndex(t, "main", "empty-prefix");
    t.ok((await refresh).id, { items: [], next_cursor: "empty-prefix" });
    const continued = await tail;
    expect(view()).toMatchObject({ loading: true, complete: true, emptyAllowed: true });
    // A request of the read fails: nothing of it is accepted, the shown cut stays with the error.
    const failed = signalArrival(() => view().error);
    t.ownerError(continued.id, "cursor_expired", "Expired");
    try { await failed.promise; } finally { failed.dispose(); }
    expect(view()).toMatchObject({ loaded: true, complete: true, items: [], nextCursor: undefined });
    expect(view().error).toBeDefined();
  } finally { empty.dispose(); sidebar.close(); data.stop(); }
});

it("publishes a joined sidebar image without a list read and reconciles a lost segment", async () => {
  const { data, t, db } = await setup({ capabilities: ["events.thread_summary"], flat: true });
  const idle = summary("lead", { activity: "idle" });
  db.threads.lead = idle;
  const exact = (call: ReturnType<FakeTransport["calls"]>[number]) =>
    call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids?.includes("lead") === true;
  const childRead = (call: ReturnType<FakeTransport["calls"]>[number]) =>
    call.command === "thread.list" && (call.args as { parent?: string }).parent === "other";
  let holdMain = false;
  let holdBaseline = true;
  respondAsOwner(t, db, call => !(holdBaseline && exact(call)) && !childRead(call) && !(holdMain && indexBand("main")(call)));
  const baseline = t.request("thread.list", exact);
  const list = data.trackThreadList();
  const firstChild = t.request("thread.list", childRead);
  const children = data.trackParentChildren(data.threadContext("other"), "exclude");
  const sidebar = (activity: string) => signalArrival(() => data.threadList.value.items[0]?.activity === activity ? true : undefined);
  let stop = () => {};
  try {
    const base = await baseline;
    const initial = sidebar("idle");
    holdBaseline = false;
    t.ok(base.id, { items: [idle], change_cursor: activeCursor(1) });
    await initial.promise;
    const child = await firstChild;
    expect(data.threadList.value.items).toMatchObject([{ thread_id: "lead", activity: "idle" }]);
    const publications: string[] = [];
    stop = effect(() => {
      const cut = data.threadList.value;
      publications.push(cut.loading ? "loading" : cut.items[0]?.activity ?? "empty");
    });
    const reads = () => t.calls("thread.list").filter(call => exact(call) || indexBand("main")(call)).length;
    const before = reads();
    const image = (from: number, to: number, activity: string) => t.push({
      t: "changed", thread_ids: ["lead"], list: false, config_changed: false,
      summaries: { from: activeCursor(from), to: activeCursor(to), changes: [{ thread_id: "lead", seq: to, summary: { ...idle, activity, active: activity !== "idle" } }] },
    });
    const running = sidebar("running");
    const replanChild = t.request("thread.list", childRead);
    db.threads.lead = { ...idle, activity: "running" };
    image(1, 2, "running");
    await running.promise;
    expect(publications).toEqual(["idle", "running"]);
    expect(reads()).toBe(before);
    t.ok(child.id, { items: [] });
    t.ok((await replanChild).id, { items: [] });
    holdMain = true;
    db.threads.lead = { ...idle, activity: "tools" };
    const recovery = reserveIndex(t, "main");
    image(3, 4, "tools");
    const requested = await recovery;
    expect(data.threadList.value.items[0]?.activity).toBe("running");
    const settled = sidebar("tools");
    t.ok(requested.id, { items: [{ ...idle, activity: "tools" }] });
    await settled.promise;
    expect(data.threadList.value.items[0]?.activity).toBe("tools");
  } finally { stop(); children.close(); list.close(); data.stop(); }
});

// Human questions follow their named units, not the keyed change (Studio issue 620); named groups still read again on it.
it("reconciles named requests even when Main admits the Thread image", async () => {
  const { data, t, db } = await setup({ capabilities: ["events.thread_summary"], flat: true });
  const row = summary("lead", { activity: "idle" });
  db.threads.lead = row;
  db.replies = [pendingReply("reviewer", "lead", { kind: "name", name: "reviewer" }, "Question for reviewer")];
  respondAsOwner(t, db);
  const baseline = t.request("thread.list", call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("lead") === true);
  const sidebar = data.trackThreadList();
  const named = new NamedInbox(data);
  const closeNamed = named.observe();
  const before = signalArrival(() => named.group("reviewer")?.state.value.items.some(item => item.message_id === "reviewer") ? true : undefined);
  const sidebarUpdated = signalArrival(() => data.threadList.value.items[0]?.activity === "running" ? true : undefined);
  const after = signalArrival(() => named.group("reviewer")?.state.value.items[0]?.message_id === "next-review" ? true : undefined);
  try {
    t.ok((await baseline).id, { items: [row], change_cursor: activeCursor(1) });
    await before.promise;
    const next = { ...row, activity: "running" };
    db.threads.lead = next;
    db.replies = [pendingReply("next-review", "lead", { kind: "name", name: "reviewer" }, "New question")];
    const mainReads = t.calls("thread.list").filter(indexBand("main"));
    t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["lead"],
      summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ seq: 2, thread_id: "lead", summary: { ...next, active: true } }] } });
    await Promise.all([sidebarUpdated.promise, after.promise]);
    expect(t.calls("thread.list").filter(indexBand("main"))).toEqual(mainReads);
  } finally { before.dispose(); after.dispose(); sidebarUpdated.dispose(); closeNamed(); sidebar.close(); data.stop(); }
});

it("reconciles filtered membership when an image has the same truncated title", async () => {
  const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] });
  const row = summary("lead", { title: "Shared prefix", title_truncated: true });
  const query = "suffix beyond the returned prefix";
  const filtered = (call: ReturnType<FakeTransport["calls"]>[number]) =>
    call.command === "thread.list" && indexBand("main")(call) && (call.args as { query?: string }).query === query;
  db.threads[row.thread_id] = row;
  respondAsOwner(t, db, call => !filtered(call));
  data.setListFilter({ query });
  const first = t.request("thread.list", filtered);
  const list = data.trackThreadList();
  const ready = signalArrival(() => data.threadList.value.items.some(item => item.thread_id === row.thread_id) ? true : undefined);
  try {
    t.ok((await first).id, { items: [row] });
    await ready.promise;
    expect(data.threadList.value.items).toMatchObject([row]);

    const reconcile = t.request("thread.list", filtered);
    t.push({ t: "changed", list: false, config_changed: false, thread_ids: [row.thread_id],
      summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ seq: 2, thread_id: row.thread_id, summary: { ...row, active: false } }] } });
    const request = await reconcile;
    expect(data.threadList.value.items).toMatchObject([row]);
    const empty = signalArrival(() => data.threadList.value.emptyAllowed ? true : undefined);
    try { t.ok(request.id, { items: [] }); await empty.promise; }
    finally { empty.dispose(); }
  } finally { ready.dispose(); list.close(); data.stop(); }
});

it("shares a pending exact baseline between accepted Main and direct-child cuts", async () => {
  const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] });
  const row = summary("lead", { parent_thread_id: "parent" });
  db.threads[row.thread_id] = row;
  const exact = (call: ReturnType<FakeTransport["calls"]>[number]) =>
    (call.args as { thread_ids?: string[] }).thread_ids?.includes(row.thread_id) === true;
  respondAsOwner(t, db, call => !exact(call));
  const baseline = t.request("thread.list", exact);
  const list = data.trackThreadList();
  const children = data.trackParentChildren(data.threadContext("parent"), "exclude");
  const ready = signalArrival(() => data.childLists.value.get(childPageKey("parent", "exclude"))?.rows.some(item => item.thread_id === row.thread_id) ? true : undefined);
  try {
    const request = await baseline;
    await ready.promise;
    expect(data.threadList.value.items).toMatchObject([row]);
    expect(t.calls("thread.list").filter(exact)).toHaveLength(1);
    t.ok(request.id, { items: [row], change_cursor: "baseline" });
  } finally { ready.dispose(); children.close(); list.close(); data.stop(); }
});

it("reconciles filtered main when an unfiltered child admits the image", async () => {
  const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] });
  const query = "Before rename";
  const row = summary("lead", { title: query, parent_thread_id: "parent" });
  const renamed = { ...row, title: "After rename" };
  db.threads[row.thread_id] = row;
  const scope = (call: ReturnType<FakeTransport["calls"]>[number]) => call.args as { parent?: string; query?: string; thread_ids?: string[]; count_only?: boolean };
  const exact = (call: ReturnType<FakeTransport["calls"]>[number]) => scope(call).thread_ids?.includes(row.thread_id) === true;
  const filteredMain = (call: ReturnType<FakeTransport["calls"]>[number]) => indexBand("main")(call) && scope(call).query === query;
  const child = (call: ReturnType<FakeTransport["calls"]>[number]) => scope(call).parent === row.parent_thread_id && !scope(call).count_only;
  let baselinePending = true;
  respondAsOwner(t, db, call => !filteredMain(call) && !(baselinePending && exact(call)));
  data.setListFilter({ query });
  const initialMain = t.request("thread.list", filteredMain);
  const baseline = t.request("thread.list", exact);
  const list = data.trackThreadList();
  const children = data.trackParentChildren(data.threadContext("parent"), "exclude");
  const initial = signalArrival(() => data.threadList.value.items.some(item => item.thread_id === row.thread_id) ? true : undefined);
  const childRows = () => data.childLists.value.get(childPageKey("parent", "exclude"))?.rows;
  const initialChild = signalArrival(() => childRows()?.some(row => row.title === query) ? true : undefined);
  try {
    const main = await initialMain;
    const base = await baseline;
    baselinePending = false;
    t.ok(base.id, { items: [row], change_cursor: activeCursor(1) });
    t.ok(main.id, { items: [row] });
    await Promise.all([initialChild.promise, initial.promise]);
    expect(data.threadList.value.items).toMatchObject([row]);
    const countChildReads = () => t.calls("thread.list").filter(child).length;
    const before = countChildReads();
    const opened = mustOpen(data.openThread(data.threadContext(row.thread_id), nextOrdinal()));
    const independent = signalArrival(() => data.threadRows.value.get(row.thread_id)?.title === renamed.title ? true : undefined);
    const reconcile = t.request("thread.list", filteredMain);
    const replaced = signalArrival(() => childRows()?.some(row => row.title === renamed.title) ? true : undefined);
    const empty = signalArrival(() => data.threadList.value.emptyAllowed ? true : undefined);
    try {
      db.threads[row.thread_id] = renamed;
      t.push({ t: "changed", list: true, config_changed: false, thread_ids: [row.thread_id],
        summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ seq: 2, thread_id: row.thread_id, summary: { ...renamed, active: false } }] } });
      await Promise.all([replaced.promise, independent.promise]);
      const request = await reconcile;
      expect(data.threadList.value.items).toMatchObject([row]);
      t.ok(request.id, { items: [] });
      await empty.promise;
      expect(countChildReads()).toBe(before);
    } finally { independent.dispose(); opened.close(); replaced.dispose(); empty.dispose(); }
  } finally { initial.dispose(); initialChild.dispose(); children.close(); list.close(); data.stop(); }
});

describe("summary chain (Studio issue 593)", () => {
  const listRead = (call: ReturnType<FakeTransport["calls"]>[number]) => {
    const args = call.args as { thread_ids?: string[]; count_only?: boolean };
    return call.command === "thread.list" && !args.thread_ids && !args.count_only;
  };
  const exactRead = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list" && !!(call.args as { thread_ids?: string[] }).thread_ids;
  const totalRead = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list" && (call.args as { count_only?: boolean }).count_only === true;

  // Lists one committed row decides: a flat list (filtered, or an enrolled Studio's). All read with `roots` is
  // decided by Core alone (Studio issue 587); its own cases are under "roots lists".
  // `roots`: All and Archive read with `roots`, as on this Studio's owner; `build` replaces the Threads, in Core's
  // created order (newest first), and only All is tracked.
  async function sidebar(opts: { roots?: true; build?: (db: FakeOwnerDb) => void } = {}) {
    const { data, t, db } = await setup({ capabilities: ["events.thread_summary", "thread.tags"], ...(!opts.roots && { flat: true }) });
    let clock = 1;
    const answer = db.answer.bind(db);
    db.answer = call => {
      const result = answer(call);
      if (result.ok && call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids) {
        return { ...result, result: { ...(result.result as object), change_cursor: activeCursor(clock) } };
      }
      return result;
    };
    const at = (day: number) => `2026-01-0${day}T00:00:00Z`;
    if (opts.build) opts.build(db);
    else {
      db.threads.p = summary("p", { created_at: at(5) });
      db.threads.c = summary("c", { created_at: at(4), parent_thread_id: "p" });
      db.threads.pin1 = summary("pin1", { created_at: at(3), tags: ["pin"] });
      db.threads.arch = summary("arch", { created_at: at(2), archived_at: at(2) });
      db.threads.lead = summary("lead", { created_at: at(1) });
    }
    const handles = opts.build ? [data.trackThreadList()]
      : [data.trackThreadList(), data.trackParentChildren(data.threadContext("p"), "exclude"), data.trackChildTotals(data.threadContext("p"), "exclude")];
    await settle(t, db);
    let seq = 1;
    // `image: false`: the change carries no image (the page names the key only); `config`: the page is not applied.
    // A row not yet in the owner is placed first, as the newest Thread in Core's created order.
    const send = (changes: { id: string; row?: ThreadSummary; image?: false }[], from = seq, to = from + 1, config = false) => {
      seq = to;
      clock = to;
      for (const { id, row } of changes) {
        if (!row) delete db.threads[id];
        else if (db.threads[id]) db.threads[id] = row;
        else db.threads = { [id]: row, ...db.threads };
      }
      t.push({ t: "changed", list: false, config_changed: config, thread_ids: changes.map(change => change.id),
        summaries: { from: activeCursor(from), to: activeCursor(to), changes: changes.map(({ id, row, image }) => ({ thread_id: id, seq: to, ...(row && image !== false && { summary: { ...row, active: false } }) })) } });
    };
    const push = (...args: Parameters<typeof send>) => { send(...args); return settle(t, db); };
    /** Commits that land in Core without their page yet: reads by ID see this position. */
    const tick = (to: number) => { clock = to; };
    const reads = () => ({ lists: t.calls().filter(listRead).length, exact: t.calls().filter(exactRead).length, totals: t.calls().filter(totalRead).length });
    const ids = () => ({
      main: data.threadList.value.items.map(row => row.thread_id),
      archive: data.archivedList.value.items.map(row => row.thread_id),
      pinned: data.pinnedThreads.value.map(row => row.thread_id),
      child: data.childLists.value.get(childPageKey("p", "exclude"))?.rows.map(row => row.thread_id),
    });
    return { data, t, db, at, send, push, tick, reads, ids, close: () => { for (const handle of handles) handle.close(); data.stop(); } };
  }

  it("applies content-only images to every list without a read, empty pages included", async () => {
    const f = await sidebar();
    try {
      expect(f.ids()).toEqual({ main: ["p", "c", "pin1", "lead"], archive: ["arch"], pinned: ["pin1"], child: ["c"] });
      const before = f.reads();
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, activity: "running" } }]);
      await f.push([]);
      await f.push([{ id: "c", row: { ...f.db.threads.c!, title: "child renamed" } }]);
      await f.push([{ id: "pin1", row: { ...f.db.threads.pin1!, excerpt: "pinned excerpt" } }]);
      await f.push([{ id: "arch", row: { ...f.db.threads.arch!, title: "archived renamed" } }]);
      expect(f.reads()).toEqual(before);
      const row = (rows: readonly ThreadSummary[] | undefined, id: string) => rows?.find(item => item.thread_id === id);
      expect(row(f.data.threadList.value.items, "lead")?.activity).toBe("running");
      expect(row(f.data.threadList.value.items, "c")?.title).toBe("child renamed");
      expect(row(f.data.childLists.value.get(childPageKey("p", "exclude"))?.rows, "c")?.title).toBe("child renamed");
      expect(row(f.data.pinnedThreads.value, "pin1")?.excerpt).toBe("pinned excerpt");
      expect(row(f.data.archivedList.value.items, "arch")?.title).toBe("archived renamed");
    } finally { f.close(); }
  });

  it("publishes only the changed row on a content-only commit; every membership keeps its object", async () => {
    const f = await sidebar();
    try {
      const memberships = () => [f.data.listMembership.value, f.data.archiveMembership.value, f.data.pinnedMembership.value, f.data.childMembership.value];
      const before = memberships();
      const lead = f.data.listedRow("main", "lead");
      const child = f.data.listedRow(childPageKey("p", "exclude"), "c");
      await f.push([{ id: "c", row: { ...f.db.threads.c!, title: "child renamed" } }]);
      memberships().forEach((membership, index) => expect(membership).toBe(before[index]));
      expect(f.data.listedRow(childPageKey("p", "exclude"), "c")?.title).toBe("child renamed");
      expect(f.data.listedRow("main", "c")?.title).toBe("child renamed");
      expect(f.data.listedRow(childPageKey("p", "exclude"), "c")).not.toBe(child);
      expect(f.data.listedRow("main", "lead")).toEqual(lead);
      // A membership change publishes a new membership.
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, archived_at: f.at(7) } }]);
      expect(f.data.listMembership.value).not.toBe(before[0]);
      expect(f.data.listMembership.value.members?.map(member => member.thread_id)).toEqual(["p", "c", "pin1"]);
      expect(f.data.archiveMembership.value.members?.map(member => member.thread_id)).toEqual(["arch", "lead"]);
    } finally { f.close(); }
  });

  it("applies create, archive and move by each list's predicate and reads only the totals they change", async () => {
    const f = await sidebar();
    try {
      const before = f.reads();
      await f.push([{ id: "new", row: summary("new", { created_at: f.at(6) }) }]);
      expect(f.ids().main).toEqual(["new", "p", "c", "pin1", "lead"]);
      // A row this tab never held has no previous parent to compare: every tracked total is read once.
      expect(f.reads()).toEqual({ ...before, totals: before.totals + 2 });
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, archived_at: f.at(7) } }]);
      expect(f.ids()).toMatchObject({ main: ["new", "p", "c", "pin1"], archive: ["arch", "lead"] });
      // Archive's has_children is relative to its archived filter: a row entering it reads it again. Its rows
      // equal the held rows, which keep their positions, so no read by ID follows.
      const archived = { ...before, lists: before.lists + 1 };
      expect(f.reads()).toEqual({ ...archived, totals: before.totals + 2 });
      await f.push([{ id: "c", row: { ...f.db.threads.c!, parent_thread_id: undefined } }]);
      expect(f.ids()).toMatchObject({ main: ["new", "p", "c", "pin1"], child: [] });
      expect(f.reads()).toEqual({ ...archived, totals: before.totals + 4 });
      await f.push([{ id: "pin1", row: { ...f.db.threads.pin1!, tags: [] } }]);
      expect(f.ids().pinned).toEqual([]);
      expect(f.reads()).toEqual({ ...archived, totals: before.totals + 4 });
    } finally { f.close(); }
  });

  it("rereads the awaiting rows when a row changes its human count, parent or archived state, not on content", async () => {
    const f = await sidebar();
    const demand = f.data.trackAwaitingHuman();
    const awaitingReads = () => f.t.calls().filter(call => call.command === "thread.list" && (call.args as { awaiting?: string }).awaiting === "human").length;
    try {
      await settle(f.t, f.db);
      const before = awaitingReads();
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, title: "content only" } }]);
      expect(awaitingReads()).toBe(before);
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, awaiting_named_count: 1 } }]);
      expect(awaitingReads()).toBe(before + 1);
      // Archiving an asking Thread is no named fact, but its mark moves to Archive.
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, archived_at: f.at(7) } }]);
      expect(awaitingReads()).toBe(before + 2);
    } finally { demand.close(); f.close(); }
  });

  // REVISE #1 decision 1 (must 2): a read that sets a fence applies its row in the same step.
  it("applies the row a baseline read returns, so a page that read already passed changes nothing", async () => {
    const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] });
    db.threads.a = summary("a", { activity: "running" });
    const finished = { ...db.threads.a, activity: "idle" };
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command !== "thread.list" || !(call.args as { thread_ids?: string[] }).thread_ids) return answer(call);
      // Commit 2 lands after the list read and before the baseline read.
      db.threads.a = finished;
      const result = answer(call);
      return result.ok ? { ...result, result: { ...(result.result as object), change_cursor: activeCursor(2) } } : result;
    };
    const list = data.trackThreadList();
    try {
      await settle(t, db);
      t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["a"],
        summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ thread_id: "a", seq: 2, summary: { ...finished, active: false } }] } });
      await settle(t, db);
      expect(data.threadList.value.items.find(row => row.thread_id === "a")?.activity).toBe("idle");
    } finally { list.close(); data.stop(); }
  });

  // REVISE #1 decision 1 (must 3): a read by ID that was not accepted applied nothing; it is a gap.
  it("reads the lists again when a read by ID for a page's key fails", async () => {
    const f = await sidebar();
    try {
      const answer = f.db.answer;
      f.db.answer = call => call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids
        ? { ok: false, code: "busy", message: "busy" } : answer(call);
      const before = f.reads();
      await f.push([{ id: "lead" }]);
      expect(f.ids().main).toEqual(["p", "c", "pin1"]);
      expect(f.reads().lists).toBe(before.lists + 4);
    } finally { f.close(); }
  });

  // REVISE #1 decision 2 (must 1): has_children is relative to the list's archived filter.
  it("keeps an archived parent's children reachable in Archive", async () => {
    const f = await sidebar();
    try {
      const archivedAt = f.at(7);
      // Core reports has_children per the request's archive mode; the committed row counts only live children.
      f.db.threads.c = { ...f.db.threads.c!, archived_at: archivedAt };
      f.db.threads.p = { ...f.db.threads.p!, archived_at: archivedAt, has_children: true };
      f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["c", "p"], summaries: { from: activeCursor(1), to: activeCursor(2), changes: [
        { thread_id: "c", seq: 2, summary: { ...f.db.threads.c!, active: false } },
        { thread_id: "p", seq: 2, summary: { ...f.db.threads.p!, has_children: false, active: false } }] } });
      await settle(f.t, f.db);
      expect(f.data.archivedList.value.items.find(row => row.thread_id === "p")?.has_children).toBe(true);
      expect(f.ids().archive).toEqual(["p", "c", "arch"]);
    } finally { f.close(); }
  });

  // REVISE #1 decision 4: an older image never replaces a newer row a list read returned.
  it("defers an image for a row a new list holds only from its page to a read by ID", async () => {
    const f = await sidebar();
    try {
      await f.push([{ id: "q", row: summary("q", { created_at: f.at(8), has_children: true }) }]);
      // This tab never held d. Commit 3 (v3) is in Core when the new child page is read; the page for commit 2 (v2) comes after.
      f.db.threads.d = summary("d", { created_at: f.at(9), parent_thread_id: "q", title: "v3" });
      const handle = f.data.trackParentChildren(f.data.threadContext("q"), "exclude");
      const childRows = () => f.data.childLists.value.get(childPageKey("q", "exclude"))?.rows;
      try {
        await flush();
        const read = f.t.calls("thread.list").find(call => (call.args as { parent?: string }).parent === "q" && !f.db.answered.has(call.id))!;
        f.db.answered.add(read.id);
        f.t.ok(read.id, (f.db.answer(read) as { result: unknown }).result);
        await flush();
        expect(childRows()?.map(row => row.title)).toEqual(["v3"]);
        f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["d"], summaries: { from: activeCursor(2), to: activeCursor(3),
          changes: [{ thread_id: "d", seq: 3, summary: { ...f.db.threads.d!, title: "v2", active: false } }] } });
        await flush();
        expect(childRows()?.map(row => row.title)).toEqual(["v3"]);
        await settle(f.t, f.db);
        expect(childRows()?.map(row => row.title)).toEqual(["v3"]);
      } finally { handle.close(); }
    } finally { f.close(); }
  });

  // REVISE #1 decision 5: archive then restore of a partial list's last row shows it again.
  it("places a restored row at the end of a partial list's read", async () => {
    const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] , flat: true});
    const ids = Array.from({ length: PAGE_LIMIT + 5 }, (_, i) => `r${String(i).padStart(2, "0")}`);
    ids.forEach((id, i) => { db.threads[id] = summary(id, { created_at: `2026-01-01T00:${String(59 - i).padStart(2, "0")}:00Z` }); });
    const answer = db.answer.bind(db);
    let clock = 1;
    db.answer = call => {
      const result = answer(call);
      return result.ok && call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids
        ? { ...result, result: { ...(result.result as object), change_cursor: activeCursor(clock) } } : result;
    };
    const list = data.trackThreadList();
    const last = ids[PAGE_LIMIT - 1]!;
    const push = (row: ThreadSummary) => {
      db.threads[row.thread_id] = row;
      t.push({ t: "changed", list: false, config_changed: false, thread_ids: [row.thread_id],
        summaries: { from: activeCursor(clock), to: activeCursor(clock + 1), changes: [{ thread_id: row.thread_id, seq: clock + 1, summary: { ...row, active: false } }] } });
      clock++;
      return settle(t, db);
    };
    try {
      await settle(t, db);
      expect(data.listThreadIds.value).toHaveLength(PAGE_LIMIT);
      await push({ ...db.threads[last]!, archived_at: "2026-02-01T00:00:00Z" });
      expect(data.listThreadIds.value.includes(last)).toBe(false);
      await push({ ...db.threads[last]!, archived_at: undefined });
      expect(data.listThreadIds.value.at(-1)).toBe(last);
    } finally { list.close(); data.stop(); }
  });

  // REVISE #2 rule 1: a held row of an earlier epoch does not stand over the row a list page brings.
  it("shows the row a list read brings after a resync during which the row changed", async () => {
    const f = await sidebar();
    try {
      await f.push([]);
      f.db.threads.lead = { ...f.db.threads.lead!, title: "changed while away" };
      f.t.push({ t: "resync" });
      await settle(f.t, f.db);
      expect(f.data.threadList.value.items.find(row => row.thread_id === "lead")?.title).toBe("changed while away");
    } finally { f.close(); }
  });

  // REVISE #2 rules 1 and 2: a failed read by ID restarts the chain; the reread lists show the page's row, and an
  // older read that returns afterwards is dropped and read again.
  it("shows a changed row after its read by ID failed, also when an older read returns afterwards", async () => {
    const f = await sidebar();
    try {
      await f.push([]);
      const lead = () => f.data.threadList.value.items.find(row => row.thread_id === "lead")?.title;
      // An older read of lead (position 2) is in flight.
      void f.data.holdThreadRows(["lead"]);
      await flush();
      const older = f.t.calls("thread.list").find(call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("lead") && !f.db.answered.has(call.id))!;
      f.db.answered.add(older.id);
      const olderResult = { ...(f.db.answer(older) as { result: object }).result, change_cursor: activeCursor(2) };
      const answer = f.db.answer;
      let failures = 1;
      f.db.answer = call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("lead") && failures-- > 0
        ? { ok: false, code: "busy", message: "busy" } : answer(call);
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, title: "v3" }, image: false }]);
      expect(lead()).toBe("v3");
      f.t.ok(older.id, olderResult);
      await settle(f.t, f.db);
      expect(lead()).toBe("v3");
      expect(f.data.threadRows.value.get("lead")?.title).toBe("v3");
    } finally { f.close(); }
  });

  // REVISE #2 rule 2: a keyed page that is not applied is a gap; a page without keys extends the chain.
  it("ends the chain at a keyed page it does not apply, and keeps it over a page without keys", async () => {
    const f = await sidebar();
    try {
      // Rows no list and no screen holds (archived, and left out of every list read), each with a fence.
      const answer = f.db.answer;
      f.db.answer = call => {
        const out = answer(call);
        if (call.command !== "thread.list" || (call.args as { thread_ids?: string[] }).thread_ids || !out.ok) return out;
        const result = out.result as { items: ThreadSummary[] };
        return { ...out, result: { ...result, items: result.items.filter(row => !row.thread_id.startsWith("loose")) } };
      };
      for (const id of ["loose1", "loose4"]) f.db.threads[id] = summary(id, { archived_at: f.at(1) });
      const fence = async (id: string, at: number) => {
        f.tick(at);
        void f.data.holdThreadRows([id]);
        await settle(f.t, f.db);
        void f.data.holdThreadRows([]);
      };
      await f.push([]);
      await fence("loose1", 2);
      await f.push([], 2, 3, true);
      const asked = () => f.t.calls().filter(exactRead).flatMap(call => (call.args as { thread_ids: string[] }).thread_ids);
      // A page without keys kept the chain: an image for a row positioned inside it is applied without a read by ID.
      const kept = asked().length;
      await f.push([{ id: "loose1", row: { ...f.db.threads.loose1!, title: "kept" } }], 3, 4);
      expect(asked().slice(kept)).not.toContain("loose1");
      expect(f.data.threadRows.value.get("loose1")?.title).toBe("kept");
      await fence("loose4", 5);
      // loose4's fence (5) lies inside the next page (4 to 7); loose1's (4) is older. Neither is current after it.
      await f.push([{ id: "p", row: { ...f.db.threads.p!, title: "config page" } }], 4, 7, true);
      const before = asked().length;
      await f.push([{ id: "loose1", row: { ...f.db.threads.loose1!, title: "one" } }, { id: "loose4", row: { ...f.db.threads.loose4!, title: "four" } }]);
      expect(asked().slice(before)).toEqual(expect.arrayContaining(["loose1", "loose4"]));
      expect(f.data.threadRows.value.get("loose4")?.title).toBe("four");
    } finally { f.close(); }
  });

  // REVISE #2 rule 3: counts are decided when a page names a key, never by a read by ID.
  it.each([
    ["the running commit's own page", (c: ThreadSummary) => ({ ...c, state: "running" as const }), false],
    ["a page merged with a later title change", (c: ThreadSummary) => ({ ...c, state: "running" as const }), true],
    ["a new question", (c: ThreadSummary) => ({ ...c, awaiting_named_count: 1 }), false],
  ])("reads the parent's totals and the awaiting rows when a read by ID on opening a child passed the commit: %s", async (_, change, merged) => {
    const f = await sidebar();
    const awaiting = f.data.trackAwaitingHuman();
    const awaitingReads = () => f.t.calls().filter(call => call.command === "thread.list" && (call.args as { awaiting?: string }).awaiting === "human").length;
    try {
      await f.push([]);
      const changed = change(f.db.threads.c!);
      f.db.threads.c = changed;
      f.tick(3);
      const open = f.data.observeThread(f.data.threadContext("c"));
      await settle(f.t, f.db);
      const before = { ...f.reads(), awaiting: awaitingReads() };
      const last = merged ? { ...changed, title: "renamed" } : changed;
      await f.push([{ id: "c", row: last }], 2, merged ? 4 : 3);
      expect(f.reads().totals).toBe(before.totals + 2);
      expect(awaitingReads()).toBe(before.awaiting + 1);
      if (open.ok) open.value.close();
    } finally { awaiting.close(); f.close(); }
  });

  // REVISE #2 rule 1: a list whose copy has no position takes a read at the held row's position.
  it("positions a second list's copy with a read at an equal position, so the next commit costs no read", async () => {
    const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] , flat: true});
    db.threads.p = summary("p", { has_children: true, created_at: "2026-01-02T00:00:00Z" });
    db.threads.c = summary("c", { parent_thread_id: "p", created_at: "2026-01-01T00:00:00Z" });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const result = answer(call);
      return result.ok && call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids
        ? { ...result, result: { ...(result.result as object), change_cursor: activeCursor(1) } } : result;
    };
    const exactCalls = () => t.calls().filter(call => call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids);
    const list = data.trackThreadList();
    try {
      // The main list's baseline read (sent first) stays in flight.
      for (let i = 0; i < 20 && !exactCalls().length; i++) {
        const todo = t.calls().filter(call => !db.answered.has(call.id) && !(call.args as { thread_ids?: string[] }).thread_ids);
        for (const call of todo) { db.answered.add(call.id); const r = db.answer(call); if (r.ok) t.ok(call.id, r.result); }
        await flush();
      }
      const baseline = exactCalls()[0]!;
      db.answered.add(baseline.id);
      const baselineResult = (db.answer(baseline) as { result: object }).result;
      // A later read of c returns first, at the same position.
      void data.holdThreadRows(["c"]);
      await settle(t, db);
      const children = data.trackParentChildren(data.threadContext("p"), "exclude");
      await settle(t, db);
      t.ok(baseline.id, baselineResult);
      await settle(t, db);
      const before = exactCalls().length;
      db.threads.c = { ...db.threads.c!, title: "committed" };
      t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["c"],
        summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ thread_id: "c", seq: 2, summary: { ...db.threads.c, active: false } }] } });
      await settle(t, db);
      expect(data.childLists.value.get(childPageKey("p", "exclude"))?.rows.map(row => row.title)).toEqual(["committed"]);
      expect(exactCalls().length).toBe(before);
      children.close();
    } finally { list.close(); data.stop(); }
  });

  // REVISE #2 rule 2: a gap reads the rows open Threads hold, also outside every list.
  it("reads an open Thread's row again after a gap when no list holds it", async () => {
    const f = await sidebar();
    try {
      await f.push([]);
      // No list holds lone, as beyond a partial page.
      const answer = f.db.answer;
      f.db.answer = call => {
        const out = answer(call);
        if (call.command !== "thread.list" || (call.args as { thread_ids?: string[] }).thread_ids || !out.ok) return out;
        const result = out.result as { items: ThreadSummary[] };
        return { ...out, result: { ...result, items: result.items.filter(row => row.thread_id !== "lone") } };
      };
      f.db.threads.lone = summary("lone", { archived_at: f.at(1), title: "before" });
      const open = f.data.observeThread(f.data.threadContext("lone"));
      await settle(f.t, f.db);
      expect(f.data.threadRows.value.get("lone")?.title).toBe("before");
      expect([...f.ids().main, ...f.ids().archive]).not.toContain("lone");
      f.db.threads.lone = { ...f.db.threads.lone!, title: "after" };
      await f.push([], 10);
      expect(f.data.threadRows.value.get("lone")?.title).toBe("after");
      if (open.ok) open.value.close();
    } finally { f.close(); }
  });

  // REVISE #3 rule 1: a key always goes to every list, with the newer of the image and the held row.
  it.each([
    ["leaves All when it is archived", "lead", (row: ThreadSummary) => ({ ...row, archived_at: "2026-01-07T00:00:00Z" }), false],
    ["enters All when it is restored", "arch", (row: ThreadSummary) => ({ ...row, archived_at: undefined }), true],
  ])("a Thread %s while a list read is in flight and a read by ID passed the commit", async (_, id, change, member) => {
    const f = await sidebar();
    const mainRead = (call: ReturnType<FakeTransport["calls"]>[number]) => {
      const args = call.args as { thread_ids?: string[]; count_only?: boolean; parent?: string; tags?: string[]; archived?: string; awaiting?: string };
      return call.command === "thread.list" && !args.thread_ids && !args.count_only && !args.parent && !args.tags && args.archived !== "only" && !args.awaiting;
    };
    try {
      await f.push([]);
      // A gap reads every list again; the main list's read takes its snapshot now and stays in flight.
      f.tick(6);
      f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: [], summaries: { from: activeCursor(5), to: activeCursor(6), changes: [] } });
      await flush();
      const read = f.t.calls().find(call => mainRead(call) && !f.db.answered.has(call.id))!;
      f.db.answered.add(read.id);
      const snapshot = (f.db.answer(read) as { result: unknown }).result;
      await settle(f.t, f.db);
      // Commit 7 changes the Thread's membership; a read by ID passes it before the main list's read returns.
      const next = change(f.db.threads[id]!);
      f.db.threads[id] = next;
      f.tick(7);
      void f.data.holdThreadRows([id]);
      await settle(f.t, f.db);
      f.t.ok(read.id, snapshot);
      await settle(f.t, f.db);
      await f.push([{ id, row: next }], 6, 7);
      expect(f.ids().main.includes(id)).toBe(member);
    } finally { f.close(); }
  });

  // REVISE #3 rule 3: a read this unit asks for is owed until its answer is accepted.
  it.each(["total", "awaiting", "open row"] as const)("asks again for a failed %s on the next keyed page, and for nothing once it succeeded", async kind => {
    const f = await sidebar();
    const awaiting = f.data.trackAwaitingHuman();
    const awaitingRead = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list" && (call.args as { awaiting?: string }).awaiting === "human";
    const lone = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list" && !!(call.args as { thread_ids?: string[] }).thread_ids?.includes("lone");
    const asked = { total: totalRead, awaiting: awaitingRead, "open row": lone }[kind];
    const count = () => f.t.calls().filter(asked).length;
    const answer = f.db.answer;
    let failing = false;
    f.db.answer = call => {
      if (failing && asked(call)) return { ok: false, code: "busy", message: "busy" };
      const out = answer(call);
      // lone is held by no list (as beyond a partial page).
      if (call.command !== "thread.list" || (call.args as { thread_ids?: string[] }).thread_ids || !out.ok) return out;
      const result = out.result as { items: ThreadSummary[] };
      return { ...out, result: { ...result, items: result.items.filter(row => row.thread_id !== "lone") } };
    };
    f.db.threads.lone = summary("lone", { archived_at: f.at(1), title: "before" });
    const open = kind === "open row" ? f.data.observeThread(f.data.threadContext("lone")) : undefined;
    const key = childPageKey("p", "exclude");
    const shown = () => kind === "total" ? f.data.childTotals.value.get(key)?.running
      : kind === "awaiting" ? f.data.awaitingHuman.state.value.items.find(row => row.thread_id === "c")?.awaiting_named_count
        : f.data.threadRows.value.get("lone")?.title;
    try {
      await settle(f.t, f.db);
      await f.push([]);
      const before = shown();
      failing = true;
      if (kind === "total") await f.push([{ id: "c", row: { ...f.db.threads.c!, state: "running", activity: "running" } }]);
      else if (kind === "awaiting") await f.push([{ id: "c", row: { ...f.db.threads.c!, awaiting_named_count: 1 } }]);
      else {
        f.db.threads.lone = { ...f.db.threads.lone!, title: "after" };
        await f.push([], 10);
      }
      const failed = count();
      expect(failed).toBeGreaterThan(0);
      expect(shown()).toEqual(before);
      failing = false;
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, title: "another Thread" } }]);
      expect(count()).toBeGreaterThan(failed);
      expect(shown()).not.toEqual(before);
      const settled = count();
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, title: "once more" } }]);
      expect(count()).toBe(settled);
    } finally {
      if (open?.ok) open.value.close();
      awaiting.close(); f.close();
    }
  });

  // REVISE #3 code point 1: an equal page row keeps the held row's receipt.
  it("reads nothing by ID for a list read whose rows equal the held rows", async () => {
    const f = await sidebar();
    try {
      await f.push([]);
      const before = f.reads();
      // Archive is read again when a row enters it; arch and lead are both held current.
      await f.push([{ id: "lead", row: { ...f.db.threads.lead!, archived_at: f.at(7) } }]);
      expect(f.ids().archive).toEqual(["arch", "lead"]);
      expect(f.reads()).toMatchObject({ lists: before.lists + 1, exact: before.exact });
    } finally { f.close(); }
  });

  // REVISE #3 code point 2: a row the Active read moved has no position of its own, so its count effect is unknown.
  it("reads the parent's total for a merged page after the Active read moved the row", async () => {
    const f = await sidebar();
    try {
      await f.push([]);
      const running = { ...f.db.threads.c!, state: "running" as const, activity: "running" };
      const answer = f.db.answer;
      f.db.answer = call => call.command === "thread.active" ? { ok: true, result: activeBaseline([running], 3) } : answer(call);
      // A page whose change has no active fact cannot extend Active: the Active read follows and brings c running.
      f.db.threads.c = running;
      f.db.threads.lead = { ...f.db.threads.lead!, title: "lead renamed" };
      f.tick(3);
      f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["lead"], summaries: { from: activeCursor(2), to: activeCursor(3),
        changes: [{ thread_id: "lead", seq: 3, summary: f.db.threads.lead }] } });
      await settle(f.t, f.db);
      expect(f.data.threadRows.value.get("c")?.state).toBe("running");
      const before = f.reads();
      await f.push([{ id: "c", row: { ...running, title: "merged" } }], 3, 5);
      expect(f.reads().totals).toBe(before.totals + 2);
    } finally { f.close(); }
  });

  // Unit 2 rebase, point 1: a refused memory charge is a failure owed to the next keyed page, never a read loop.
  it("ends a list read whose row charge is refused as a failure, and asks for it once on the next keyed page", async () => {
    const f = await sidebar();
    try {
      await f.push([]);
      const budget = f.data.retainedBudget;
      const limit = budget.usage.peek().used;
      // Memory is full: lead's longer title cannot be charged to the lists that show it.
      f.db.threads.lead = { ...f.db.threads.lead!, title: "lead ".repeat(400) };
      budget.setLimit(limit);
      const before = f.reads();
      void f.data.holdThreadRows(["lead"]);
      await settle(f.t, f.db);
      expect(f.data.threadList.value.error).toEqual(INDEX_RETENTION_REFUSAL);
      expect(f.reads().lists).toBe(before.lists);
      budget.setLimit(limit * 4);
      await f.push([{ id: "p", row: { ...f.db.threads.p!, title: "another Thread" } }]);
      expect(f.data.threadList.value.error).toBeUndefined();
      expect(f.data.threadList.value.items.find(row => row.thread_id === "lead")?.title).toBe("lead ".repeat(400));
      const asked = f.reads().lists;
      await f.push([{ id: "p", row: { ...f.db.threads.p!, title: "once more" } }]);
      expect(f.reads().lists).toBe(asked);
    } finally { f.close(); }
  });

  // Unit 2 rebase, point 1: an equal row read by ID takes the list's own copy as its position, with no new charge.
  it("positions a list's copy with an equal row read by ID while memory is full", async () => {
    const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] , flat: true});
    db.threads.p = summary("p", { has_children: true, created_at: "2026-01-02T00:00:00Z" });
    db.threads.c = summary("c", { parent_thread_id: "p", created_at: "2026-01-01T00:00:00Z" });
    const answer = db.answer.bind(db);
    db.answer = call => {
      const result = answer(call);
      return result.ok && call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids
        ? { ...result, result: { ...(result.result as object), change_cursor: activeCursor(1) } } : result;
    };
    const exactCalls = () => t.calls().filter(call => call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids);
    const childReads = () => t.calls().filter(call => call.command === "thread.list" && (call.args as { parent?: string; count_only?: boolean }).parent === "p"
      && !(call.args as { count_only?: boolean }).count_only).length;
    const list = data.trackThreadList();
    try {
      // The main list's baseline read (sent first) stays in flight.
      for (let i = 0; i < 20 && !exactCalls().length; i++) {
        const todo = t.calls().filter(call => !db.answered.has(call.id) && !(call.args as { thread_ids?: string[] }).thread_ids);
        for (const call of todo) { db.answered.add(call.id); const r = db.answer(call); if (r.ok) t.ok(call.id, r.result); }
        await flush();
      }
      const baseline = exactCalls()[0]!;
      db.answered.add(baseline.id);
      const baselineResult = (db.answer(baseline) as { result: object }).result;
      void data.holdThreadRows(["c"]);
      await settle(t, db);
      const children = data.trackParentChildren(data.threadContext("p"), "exclude");
      await settle(t, db);
      const child = () => data.childLists.value.get(childPageKey("p", "exclude"));
      const reads = childReads();
      // Memory is full when the baseline brings c's equal row: the child list's copy takes it without a charge.
      data.retainedBudget.setLimit(data.retainedBudget.usage.peek().used);
      t.ok(baseline.id, baselineResult);
      await settle(t, db);
      expect(child()?.error).toBeUndefined();
      expect(childReads()).toBe(reads);
      children.close();
    } finally { list.close(); data.stop(); }
  });

  it("reads a key without an image by ID and requalifies the lists once after a gap", async () => {
    const f = await sidebar();
    try {
      const before = f.reads();
      // A deletion carries no image: one read by ID removes the row; without two rows to compare, every tracked total is read.
      await f.push([{ id: "lead" }]);
      expect(f.ids().main).toEqual(["p", "c", "pin1"]);
      expect(f.reads()).toEqual({ ...before, exact: before.exact + 1, totals: before.totals + 2 });
      // A key without an image that this tab never held: read by ID, inserted by the predicate.
      f.db.threads.gone = summary("gone", { created_at: f.at(6) });
      f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["gone"],
        summaries: { from: activeCursor(2), to: activeCursor(3), changes: [{ thread_id: "gone", seq: 3 }] } });
      await settle(f.t, f.db);
      expect(f.ids().main).toEqual(["gone", "p", "c", "pin1"]);
      expect(f.reads()).toEqual({ ...before, exact: before.exact + 2, totals: before.totals + 4 });
      const gap = f.reads();
      await f.push([{ id: "p", row: { ...f.db.threads.p!, title: "after the gap" } }], 20);
      const requalified = f.reads();
      // Main, Archive, Pinned and the child page, once each.
      expect(requalified.lists).toBe(gap.lists + 4);
      await f.push([{ id: "p", row: { ...f.db.threads.p!, title: "chained again" } }]);
      expect(f.reads()).toEqual(requalified);
      expect(f.data.threadList.value.items.find(row => row.thread_id === "p")?.title).toBe("chained again");
    } finally { f.close(); }
  });

  // Studio issue 587 part B (decisions 8020476014, 8020594345): All and Archive read with `roots`. Only Core knows
  // who is top-level, and it examines at most 200 Threads per request, so one read may take several requests.
  describe("roots lists", () => {
    const rootsRead = (call: ReturnType<FakeTransport["calls"]>[number]) => listRead(call) && indexBand("main")(call) && (call.args as { roots?: boolean }).roots === true;
    const sentArgs = (f: { t: FakeTransport }, from: number) => f.t.calls().filter(rootsRead).slice(from).map(call => {
      const { cursor, limit } = call.args as { cursor?: string; limit?: number };
      return { cursor, limit };
    });
    /** Threads in Core's created order: `[id, parent]`, newest first. */
    const build = (rows: readonly (readonly [string, string?])[]) => (db: FakeOwnerDb) => {
      db.threads = {};
      rows.forEach(([id, parent], i) => { db.threads[id] = summary(id, { created_at: createdAt(i), ...(parent && { parent_thread_id: parent }) }); });
    };
    const children = (parent: string, n: number, prefix = "c") => Array.from({ length: n }, (_, i) => [`${prefix}${i}`, parent] as const);
    /** What All showed at each publication, as its row IDs. */
    const shown = (data: ShellboyData) => {
      const seen: string[][] = [];
      const stop = effect(() => { const list = data.threadList.value; if (list.loaded) seen.push(list.items.map(row => row.thread_id)); });
      return { seen, stop };
    };

    it("reads past 201 children to the first root, and accepts the read in one step", async () => {
      // The root is the oldest Thread: Core's first window holds only its children and answers an empty page.
      const f = await sidebar({ roots: true, build: build([...children("r", 201), ["r"]]) });
      try {
        expect(f.ids().main).toEqual(["r"]);
        expect(sentArgs(f, 0)).toEqual([{ cursor: undefined, limit: PAGE_LIMIT }, { cursor: "roots:200", limit: PAGE_LIMIT }]);
        expect(f.data.threadList.value.nextCursor).toBeUndefined();
      } finally { f.close(); }
    });

    it("keeps a root at the window's edge when a new child pushes it into the next window", async () => {
      // 200 Threads: A, 198 of its children, R; one window and no cursor. A new child moves R to position 201.
      const f = await sidebar({ roots: true, build: build([["A"], ...children("A", 198), ["R"]]) });
      const view = shown(f.data);
      try {
        expect(f.ids().main).toEqual(["A", "R"]);
        const from = f.t.calls().filter(rootsRead).length;
        await f.push([{ id: "N", row: summary("N", { created_at: createdAt(-1), parent_thread_id: "A" }) }]);
        expect(f.ids().main).toEqual(["A", "R"]);
        // The list was complete: the reread goes on until the cursor ends.
        expect(sentArgs(f, from)).toEqual([{ cursor: undefined, limit: PAGE_LIMIT }, { cursor: "roots:200", limit: PAGE_LIMIT }]);
        expect(view.seen.every(ids => ids.includes("R"))).toBe(true);
      } finally { view.stop(); f.close(); }
    });

    it("goes on through a run of children for Show more, and accepts the page in one step", async () => {
      const roots = Array.from({ length: PAGE_LIMIT }, (_, i) => [`r${i}`] as const);
      const f = await sidebar({ roots: true, build: build([...roots, ...children("r0", 250), ["Z"]]) });
      const view = shown(f.data);
      try {
        expect(f.ids().main).toHaveLength(PAGE_LIMIT);
        const from = f.t.calls().filter(rootsRead).length, published = view.seen.length;
        const more = f.data.readThreadListAction("main", "more");
        await settle(f.t, f.db);
        await more;
        expect(f.ids().main).toEqual([...roots.map(([id]) => id), "Z"]);
        expect(sentArgs(f, from)).toEqual([{ cursor: "roots:50", limit: PAGE_LIMIT }, { cursor: "roots:250", limit: PAGE_LIMIT }]);
        // Nothing between the two requests was shown.
        expect(view.seen.slice(published).map(ids => ids.length).filter(n => n !== PAGE_LIMIT)).toEqual([PAGE_LIMIT + 1]);
        expect(f.data.threadList.value.nextCursor).toBeUndefined();
      } finally { view.stop(); f.close(); }
    });

    it("accepts a read that a change meets part way, then reads exactly once more; a new root leaves old + 1", async () => {
      const f = await sidebar({ roots: true, build: build([...children("r", 201), ["r"]]) });
      try {
        respondAsOwner(f.t, f.db);
        const from = f.t.calls().filter(rootsRead).length;
        const held = f.t.request("thread.list", call => rootsRead(call) && (call.args as { cursor?: string }).cursor === "roots:200");
        // A new child starts a reread; its second request is held while a new root arrives.
        f.send([{ id: "n1", row: summary("n1", { created_at: createdAt(-1), parent_thread_id: "r" }) }]);
        const second = await held;
        f.send([{ id: "n2", row: summary("n2", { created_at: createdAt(-2) }) }]);
        await flush();
        expect(f.t.cancels()).not.toContain(second.id);
        expect(sentArgs(f, from)).toHaveLength(2);
        const answer = f.db.answer(second);
        f.db.answered.add(second.id);
        if (answer.ok) f.t.ok(second.id, answer.result);
        await settle(f.t, f.db);
        expect(f.ids().main).toEqual(["n2", "r"]);
        // The held read, then one read for what came meanwhile, each to the end of the complete list.
        expect(sentArgs(f, from)).toEqual([
          { cursor: undefined, limit: PAGE_LIMIT }, { cursor: "roots:200", limit: PAGE_LIMIT },
          { cursor: undefined, limit: PAGE_LIMIT }, { cursor: "roots:200", limit: PAGE_LIMIT },
        ]);
      } finally { f.close(); }
    });

    it("accepts nothing of a read whose second request fails; the shown rows stay and Retry reads again", async () => {
      const f = await sidebar({ roots: true, build: build([...children("r", 201), ["r"]]) });
      try {
        respondAsOwner(f.t, f.db);
        const held = f.t.request("thread.list", call => rootsRead(call) && (call.args as { cursor?: string }).cursor !== undefined);
        f.send([{ id: "n1", row: summary("n1", { created_at: createdAt(-1) }) }]);
        f.t.ownerError((await held).id, "io_failed");
        await settle(f.t, f.db);
        // n1 came in the first request; nothing of the failed read is shown.
        expect(f.ids().main).toEqual(["r"]);
        expect(f.data.threadList.value.error).toMatchObject({ kind: "owner", code: "io_failed" });
        await f.data.readThreadListAction("main", "retry");
        await settle(f.t, f.db);
        expect(f.ids().main).toEqual(["n1", "r"]);
        expect(f.data.threadList.value.error).toBeUndefined();
      } finally { f.close(); }
    });

    it("asks for no read of All when a held child changes only its content", async () => {
      const f = await sidebar({ roots: true });
      try {
        expect(f.ids()).toEqual({ main: ["p", "pin1", "lead"], archive: ["arch"], pinned: ["pin1"], child: ["c"] });
        const from = f.t.calls().filter(rootsRead).length;
        await f.push([{ id: "c", row: { ...f.db.threads.c!, title: "child renamed", activity: "running" } }]);
        expect(f.t.calls().filter(rootsRead).length).toBe(from);
        await f.push([{ id: "lead", row: { ...f.db.threads.lead!, title: "root renamed" } }]);
        expect(f.t.calls().filter(rootsRead).length).toBe(from);
        expect(f.data.childLists.value.get(childPageKey("p", "exclude"))?.rows.find(row => row.thread_id === "c")?.title).toBe("child renamed");
        expect(f.data.threadList.value.items.find(row => row.thread_id === "lead")?.title).toBe("root renamed");
      } finally { f.close(); }
    });

    /** Roots p and lead, archived arch, and the oldest Thread `old`, archived when `archived`. */
    const banded = (archived: boolean) => (db: FakeOwnerDb) => {
      db.threads = {};
      (["p", "arch", "lead", "old"] as const).forEach((id, i) => {
        db.threads[id] = summary(id, { created_at: createdAt(i), ...((id === "arch" || id === "old" && archived) && { archived_at: createdAt(i) }) });
      });
    };
    const archivedIds = (data: ShellboyData) => data.archivedList.value.items.map(row => row.thread_id);

    it("shows a Thread archived older than every archived one in Archive", async () => {
      const f = await sidebar({ roots: true, build: banded(false) });
      try {
        expect([f.ids().main, archivedIds(f.data)]).toEqual([["p", "lead", "old"], ["arch"]]);
        await f.push([{ id: "old", row: { ...f.db.threads.old!, archived_at: "2026-02-01T00:00:00Z" } }]);
        expect([f.ids().main, archivedIds(f.data)]).toEqual([["p", "lead"], ["arch", "old"]]);
      } finally { f.close(); }
    });

    it("shows a Thread unarchived older than every root in All", async () => {
      const f = await sidebar({ roots: true, build: banded(true) });
      try {
        expect([f.ids().main, archivedIds(f.data)]).toEqual([["p", "lead"], ["arch", "old"]]);
        const { archived_at: _, ...old } = f.db.threads.old!;
        await f.push([{ id: "old", row: old }]);
        expect([f.ids().main, archivedIds(f.data)]).toEqual([["p", "lead", "old"], ["arch"]]);
      } finally { f.close(); }
    });

    it("keeps a complete All with older children complete after a reread", async () => {
      // 201 Threads: r1, r2 and r1's 199 children; the last child is past the first window.
      const f = await sidebar({ roots: true, build: build([["r1"], ["r2"], ...children("r1", 199)]) });
      try {
        expect(f.data.threadList.value).toMatchObject({ complete: true, nextCursor: undefined });
        await f.push([{ id: "n", row: summary("n", { created_at: createdAt(-1) }) }]);
        expect(f.ids().main).toEqual(["n", "r1", "r2"]);
        expect(f.data.threadList.value).toMatchObject({ complete: true, nextCursor: undefined });
      } finally { f.close(); }
    });

    it("rereads a list with a cursor in two requests when 30 new roots arrive", async () => {
      const roots = Array.from({ length: 60 }, (_, i) => [`r${i}`] as const);
      const f = await sidebar({ roots: true, build: build(roots) });
      try {
        expect(f.ids().main).toHaveLength(PAGE_LIMIT);
        expect(f.data.threadList.value.nextCursor).toBe("roots:50");
        const from = f.t.calls().filter(rootsRead).length;
        await f.push(Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, row: summary(`n${i}`, { created_at: createdAt(-1 - i) }) })));
        // The first request has 30 new rows and 20 shown ones; the second asks for the 30 shown rows still missing.
        expect(sentArgs(f, from)).toEqual([{ cursor: undefined, limit: PAGE_LIMIT }, { cursor: "roots:50", limit: 30 }]);
        expect(f.ids().main).toHaveLength(80);
        expect(f.ids().main.at(-1)).toBe("r49");
      } finally { f.close(); }
    });

    it("reads another data directory's list as a first read", async () => {
      const f = await sidebar({ roots: true, build: build([["r"]]) });
      try {
        expect(f.data.threadList.value.complete).toBe(true);
        const from = f.t.calls().filter(rootsRead).length;
        build(Array.from({ length: 60 }, (_, i) => [`o${i}`] as const))(f.db);
        f.t.drop(); f.t.open();
        f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0", data_dir: "/other",
          owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["events.thread_summary", "thread.tags"] } } });
        await settle(f.t, f.db);
        // The old complete cut says nothing about the new data: one page, and Show more for the rest.
        expect(sentArgs(f, from)).toEqual([{ cursor: undefined, limit: PAGE_LIMIT }]);
        expect(f.ids().main).toHaveLength(PAGE_LIMIT);
        expect(f.data.threadList.value.nextCursor).toBe("roots:50");
      } finally { f.close(); }
    });

    it("never places a child row from a summary page in All; a new root leaves old + 1", async () => {
      const f = await sidebar({ roots: true });
      const view = shown(f.data);
      try {
        const from = f.t.calls().filter(rootsRead).length;
        // A new child, and a root that becomes a child: Core's reread decides, each one read.
        await f.push([{ id: "c2", row: summary("c2", { created_at: f.at(6), parent_thread_id: "p" }) }]);
        await f.push([{ id: "lead", row: { ...f.db.threads.lead!, parent_thread_id: "p" } }]);
        expect(f.ids().main).toEqual(["p", "pin1"]);
        expect(view.seen.some(ids => ids.includes("c2") || ids.includes("c"))).toBe(false);
        expect(f.t.calls().filter(rootsRead).length).toBe(from + 2);
        await f.push([{ id: "new", row: summary("new", { created_at: f.at(7) }) }]);
        expect(f.ids().main).toEqual(["new", "p", "pin1"]);
        expect(sentArgs(f, from + 2)).toEqual([{ cursor: undefined, limit: PAGE_LIMIT }]);
      } finally { view.stop(); f.close(); }
    });
  });

  // Studio issue 614 (decision 8027325852): one change can move a Thread in several bands. While the round of reads
  // it owes runs, every band keeps the places it shows; when the last read ends, every accepted place moves at once.
  describe("one step for one change", () => {
    type Sidebar = Awaited<ReturnType<typeof sidebar>>;
    /** Root Threads in Core's created order, newest first. */
    const build = (rows: readonly string[]) => (db: FakeOwnerDb) => {
      db.threads = {};
      rows.forEach((id, i) => { db.threads[id] = summary(id, { created_at: createdAt(i) }); });
    };
    const ids = (members?: readonly { thread_id: string }[]) => members?.map(member => member.thread_id).join(",") ?? "-";
    /** Every distinct set of places the bands published, in order. */
    const places = (data: ShellboyData, parent = "p") => {
      const seen: string[] = [];
      const stop = effect(() => {
        const view = `main=${ids(data.listMembership.value.members)} archive=${ids(data.archiveMembership.value.members)} `
          + `pinned=${ids(data.pinnedMembership.value)} ${parent}=${ids(data.childMembership.value.get(childPageKey(parent, "exclude"))?.rows)}`;
        if (seen.at(-1) !== view) seen.push(view);
      });
      return { seen, stop, last: () => seen.at(-1)! };
    };
    const rootsBand = (band: "main" | "archive") => (call: ReturnType<FakeTransport["calls"]>[number]) =>
      listRead(call) && indexBand(band)(call) && (call.args as { roots?: boolean }).roots === true;
    const hold = (f: Sidebar, band: "main" | "archive") => f.t.request("thread.list", rootsBand(band));
    const reply = (f: Sidebar, call: Awaited<ReturnType<typeof hold>>) => {
      f.db.answered.add(call.id);
      const out = f.db.answer(call);
      if (out.ok) f.t.ok(call.id, out.result);
      else f.t.ownerError(call.id, out.code);
    };
    /** Send one change with All and Archive held; the replies come in `order`, and the places move once. */
    const moveInOneStep = async (f: Sidebar, view: ReturnType<typeof places>, change: Parameters<Sidebar["send"]>[0], order: readonly ("main" | "archive")[]) => {
      const before = view.last(), from = view.seen.length;
      const held = { main: hold(f, "main"), archive: hold(f, "archive") };
      f.send(change);
      const calls = { main: await held.main, archive: await held.archive };
      await flush();
      expect(view.last()).toBe(before);
      reply(f, calls[order[0]!]);
      await flush();
      expect(view.last()).toBe(before);
      reply(f, calls[order[1]!]);
      await settle(f.t, f.db);
      expect(view.seen.length).toBe(from + 1);
      return view.last();
    };

    for (const order of [["main", "archive"], ["archive", "main"]] as const) {
      it(`moves a Thread under an open parent and out again in one step each, ${order.join(" then ")} answering first`, async () => {
        const f = await sidebar({ roots: true });
        const view = places(f.data);
        try {
          respondAsOwner(f.t, f.db);
          expect(view.last()).toBe("main=p,pin1,lead archive=arch pinned=pin1 p=c");
          expect(await moveInOneStep(f, view, [{ id: "lead", row: { ...f.db.threads.lead!, parent_thread_id: "p" } }], order))
            .toBe("main=p,pin1 archive=arch pinned=pin1 p=c,lead");
          const { parent_thread_id: _, ...root } = f.db.threads.lead!;
          expect(await moveInOneStep(f, view, [{ id: "lead", row: root }], order)).toBe("main=p,pin1,lead archive=arch pinned=pin1 p=c");
        } finally { view.stop(); f.close(); }
      });

      it(`moves an archived pinned parent and its child in one step, ${order.join(" then ")} answering first`, async () => {
        const f = await sidebar({ roots: true });
        try {
          respondAsOwner(f.t, f.db);
          await f.push([{ id: "p", row: { ...f.db.threads.p!, tags: ["pin"] } }]);
          const view = places(f.data);
          try {
            expect(view.last()).toBe("main=p,pin1,lead archive=arch pinned=p,pin1 p=c");
            // Pinned drops the parent; All takes its child as a root and removes the old occurrence in one step.
            expect(await moveInOneStep(f, view, [{ id: "p", row: { ...f.db.threads.p!, archived_at: f.at(8) } }], order))
              .toBe("main=c,pin1,lead archive=p,arch pinned=pin1 p=");
          } finally { view.stop(); }
        } finally { f.close(); }
      });
    }

    it("keeps titles and states live while the places are held", async () => {
      const f = await sidebar({ roots: true });
      const view = places(f.data);
      try {
        respondAsOwner(f.t, f.db);
        const before = view.last();
        const main = hold(f, "main");
        f.send([{ id: "lead", row: { ...f.db.threads.lead!, parent_thread_id: "p" } }]);
        await main;
        f.send([{ id: "pin1", row: { ...f.db.threads.pin1!, title: "pin renamed" } }, { id: "p", row: { ...f.db.threads.p!, activity: "running" } }]);
        await flush();
        expect(view.last()).toBe(before);
        expect(f.data.listedRow("pinned", "pin1")?.title).toBe("pin renamed");
        expect(f.data.listedRow("main", "p")?.activity).toBe("running");
      } finally { view.stop(); f.close(); }
    });

    it("moves the bands that answered when one read fails; the failed band keeps its rows and offers Retry", async () => {
      const f = await sidebar({ roots: true });
      const view = places(f.data);
      try {
        respondAsOwner(f.t, f.db);
        const held = { main: hold(f, "main"), archive: hold(f, "archive") };
        f.send([{ id: "lead", row: { ...f.db.threads.lead!, archived_at: f.at(8) } }]);
        const calls = { main: await held.main, archive: await held.archive };
        f.db.answered.add(calls.archive.id);
        f.t.ownerError(calls.archive.id, "io_failed");
        await flush();
        expect(view.last()).toBe("main=p,pin1,lead archive=arch pinned=pin1 p=c");
        reply(f, calls.main);
        await settle(f.t, f.db);
        expect(view.last()).toBe("main=p,pin1 archive=arch pinned=pin1 p=c");
        expect(f.data.archiveMembership.value).toMatchObject({ error: { kind: "owner", code: "io_failed" }, action: "retry" });
      } finally { view.stop(); f.close(); }
    });

    it("ends the hold at once when the person asks for more, and the round's places follow", async () => {
      const roots = Array.from({ length: PAGE_LIMIT + 5 }, (_, i) => `r${i}`);
      const f = await sidebar({ roots: true, build: build(roots) });
      const children = f.data.trackParentChildren(f.data.threadContext("r1"), "exclude");
      const view = places(f.data, "r1");
      try {
        await settle(f.t, f.db);
        respondAsOwner(f.t, f.db);
        const before = view.last();
        const main = hold(f, "main");
        f.send([{ id: "r0", row: { ...f.db.threads.r0!, parent_thread_id: "r1" } }]);
        const call = await main;
        await flush();
        expect(view.last()).toBe(before);
        // The child page took r0 from the image; the act shows it at once, with All as accepted so far.
        const more = f.data.readThreadListAction("main", "more");
        expect(view.last()).toContain(" r1=r0");
        expect(view.last()).toContain("main=r0,");
        reply(f, call);
        await settle(f.t, f.db);
        await more;
        expect(view.last()).not.toContain("main=r0,");
        expect(view.last()).toContain(" r1=r0");
      } finally { view.stop(); children.close(); f.close(); }
    });

    it("ends the hold when the connection is lost; the round after the reconnect moves the places", async () => {
      const f = await sidebar({ roots: true });
      const view = places(f.data);
      try {
        respondAsOwner(f.t, f.db);
        const main = hold(f, "main");
        f.send([{ id: "lead", row: { ...f.db.threads.lead!, parent_thread_id: "p" } }]);
        await main;
        await flush();
        expect(view.last()).toBe("main=p,pin1,lead archive=arch pinned=pin1 p=c");
        f.t.drop();
        await flush();
        // No hold without a connection: the child page shows the image it took.
        expect(view.last()).toBe("main=p,pin1,lead archive=arch pinned=pin1 p=c,lead");
        f.t.open();
        f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.1.0",
          owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["events.thread_summary", "thread.tags"] } } });
        await settle(f.t, f.db);
        expect(view.last()).toBe("main=p,pin1 archive=arch pinned=pin1 p=c,lead");
      } finally { view.stop(); f.close(); }
    });
  });
});

it.each(["refused", "late"])("keeps a moved child only in the destination when the source is %s (#654 rule 7)", async sourceKind => {
  const { data, t, db } = await setup({ capabilities: [] });
  const moving = summary("moving", { parent_thread_id: "a" });
  const resident = summary("resident", { parent_thread_id: "a" });
  const other = summary("other-child", { parent_thread_id: "b" });
  db.threads = { a: summary("a", { has_children: true }), b: summary("b", { has_children: true }), moving, resident, "other-child": other };
  const parent = (id: string) => (call: { args?: unknown }) => {
    const args = call.args as (ThreadListArgs & { count_only?: boolean }) | undefined;
    return args?.parent === id && !args.count_only;
  };
  let hold = false;
  respondAsOwner(t, db, call => !hold || !(parent("a")(call) || parent("b")(call) || (call.args as ThreadListArgs & { count_only?: boolean }).count_only));
  const list = data.trackThreadList();
  const count = data.trackChildTotals(data.threadContext("a"), "exclude");
  const a = data.trackParentChildren(data.threadContext("a"), "exclude");
  const b = data.trackParentChildren(data.threadContext("b"), "exclude");
  const page = (id: string) => data.childLists.value.get(childPageKey(id, "exclude"));
  try {
    await signalArrival(() => page("a")?.loaded && page("b")?.loaded && data.childTotals.value.get(childPageKey("a", "exclude"))?.count === 2 ? true : undefined).promise;
    expect(page("a")?.items).toEqual(expect.arrayContaining(["moving", "resident"]));
    expect(page("b")?.items).toEqual(["other-child"]);
    expect(data.childTotals.value.get(childPageKey("a", "exclude"))?.count).toBe(2);
    hold = true;
    db.threads.moving = { ...moving, parent_thread_id: "b" };
    const source = t.request("thread.list", parent("a"));
    const destination = t.request("thread.list", parent("b"));
    t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
    const old = await source, next = await destination;
    if (sourceKind === "refused") t.ownerError(old.id, "io_failed");
    t.ok(next.id, { items: [other, db.threads.moving] });
    await signalArrival(() => page("b")?.items.includes("moving") ? true : undefined).promise;
    if (sourceKind === "late") {
      t.ok(old.id, { items: [moving, resident], next_cursor: "old-a-more" });
      await signalArrival(() => page("a")?.nextCursor).promise;
    } else await signalArrival(() => page("a")?.error).promise;
    if (sourceKind === "refused") expect(page("a")?.error).toMatchObject({ code: "io_failed" });
    else expect(page("a")?.error).toBeUndefined();
    expect(page("b")?.items).toContain("moving");
    expect(page("a")?.items).toEqual(["resident"]);
    if (sourceKind === "late") expect(page("a")?.nextCursor).toBe("old-a-more");
    expect(data.childTotals.value.get(childPageKey("a", "exclude"))?.count).toBe(2);
    b.close();
    expect(page("b")).toBeUndefined();
    expect(page("a")?.items).toEqual(["resident"]);
  } finally { a.close(); b.close(); count.close(); list.close(); data.stop(); }
});


it("does not renew an older placement from a late appended page (#654 rule 7)", async () => {
  const { data, t, db } = await setup({ capabilities: [] });
  const old = summary("moving", { parent_thread_id: "a" });
  const current = { ...old, parent_thread_id: "b" };
  const resident = summary("resident", { parent_thread_id: "a" });
  db.threads = { a: summary("a", { has_children: true }), b: summary("b", { has_children: true }), resident };
  const matches = (id: string, cursor?: string) => (call: { args?: unknown }) => {
    const args = call.args as (ThreadListArgs & { count_only?: boolean }) | undefined;
    return args?.parent === id && !args.count_only && args.cursor === cursor;
  };
  respondAsOwner(t, db);
  const list = data.trackThreadList();
  const first = t.request("thread.list", matches("a"));
  const a = data.trackParentChildren(data.threadContext("a"), "exclude");
  let b: ReturnType<typeof data.trackParentChildren> | undefined;
  const page = (id: string) => data.childLists.value.get(childPageKey(id, "exclude"));
  try {
    t.ok((await first).id, { items: [resident], next_cursor: "a-more" });
    const ready = signalArrival(() => page("a")?.nextCursor);
    await ready.promise;
    const late = t.request("thread.list", matches("a", "a-more"));
    const more = data.loadMoreParentChildren(data.threadContext("a"), "exclude");
    const pending = await late;
    const next = t.request("thread.list", matches("b"));
    b = data.trackParentChildren(data.threadContext("b"), "exclude");
    t.ok((await next).id, { items: [current] });
    await signalArrival(() => page("b")?.loaded ? true : undefined).promise;
    t.ok(pending.id, { items: [old], next_cursor: "a-tail" });
    expect(await more).toEqual([]);
    expect(page("a")).toMatchObject({ items: ["resident"], nextCursor: "a-tail" });
    expect(page("b")?.items).toEqual(["moving"]);
  } finally { a.close(); b?.close(); list.close(); data.stop(); }
});

it.each(["newer", "equal"])("settles the first destination only on strictly newer evidence (%s, #662)", async order => {
  const { data, t, db } = await setup({ capabilities: [] });
  const moving = summary("moving", { parent_thread_id: "a" });
  const resident = summary("resident", { parent_thread_id: "a" });
  db.threads = { a: summary("a", { has_children: true }), b: summary("b", { has_children: true }), moving, resident };
  const parent = (id: string) => (call: { args?: unknown }) => (call.args as ThreadListArgs | undefined)?.parent === id;
  respondAsOwner(t, db, call => !parent("a")(call) && !parent("b")(call));
  const list = data.trackThreadList();
  const initial = t.request("thread.list", parent("a"));
  const a = data.trackParentChildren(data.threadContext("a"), "exclude");
  const shown = (id: string) => data.childMembership.value.get(childPageKey(id, "exclude"));
  const ids = (id: string) => shown(id)?.rows.map(row => row.thread_id);
  try {
    t.ok((await initial).id, { items: [moving, resident], change_cursor: activeCursor(3) });
    await signalArrival(() => ids("a")?.includes("moving") ? true : undefined).promise;
    const dest = t.request("thread.list", parent("b"));
    const b = data.trackParentChildren(data.threadContext("b"), "exclude");
    try {
      t.ok((await dest).id, { items: [{ ...moving, parent_thread_id: "b" }], change_cursor: activeCursor(order === "equal" ? 3 : 4) });
      await signalArrival(() => shown("b")?.loaded ? true : undefined).promise;
      expect(ids("a")).toEqual(order === "equal" ? ["moving", "resident"] : ["resident"]);
      expect(ids("b")).toEqual(order === "equal" ? [] : ["moving"]);
    } finally { b.close(); }
  } finally { a.close(); list.close(); data.stop(); }
});

it("does not refresh the placement proof of a cache hit when a branch reopens (#662)", async () => {
  const { data, t, db } = await setup({ capabilities: [] });
  const old = summary("moving", { parent_thread_id: "a" });
  const parent = (id: string) => (call: { args?: unknown }) => (call.args as ThreadListArgs | undefined)?.parent === id;
  respondAsOwner(t, db, call => !parent("a")(call) && !parent("b")(call));
  const list = data.trackThreadList();
  const initial = t.request("thread.list", parent("a"));
  const a = data.trackParentChildren(data.threadContext("a"), "exclude");
  const page = (id: string) => data.childLists.value.get(childPageKey(id, "exclude"));
  try {
    t.ok((await initial).id, { items: [old] });
    await signalArrival(() => page("a")?.items[0]).promise;
    const dest = t.request("thread.list", parent("b"));
    const b = data.trackParentChildren(data.threadContext("b"), "exclude");
    try {
      t.ok((await dest).id, { items: [{ ...old, parent_thread_id: "b" }] });
      await signalArrival(() => page("b")?.items[0]).promise;
      a.close();
      const again = data.trackParentChildren(data.threadContext("a"), "exclude");
      try {
        await signalArrival(() => page("a")?.loaded ? true : undefined).promise;
        expect(t.calls("thread.list").filter(parent("a"))).toHaveLength(1);
        expect(page("a")?.items).toEqual([]);
        expect(page("b")?.items).toEqual(["moving"]);
      } finally { again.close(); }
    } finally { b.close(); }
  } finally { a.close(); list.close(); data.stop(); }
});

it.each(["late exact", "late page", "exact retention refusal", "image retention refusal"])("keeps one proven place with %s (#662)", async arrival => {
  const { data, t, db } = await setup({ capabilities: ["events.thread_summary"] });
  const old = summary("moving", { parent_thread_id: "a", title: "old branch" });
  const moved = { ...old, parent_thread_id: "b", title: "new branch" };
  const parent = (id: string) => (call: { args?: unknown }) => (call.args as ThreadListArgs | undefined)?.parent === id;
  const exact = (call: { args?: unknown }) => (call.args as ThreadListArgs | undefined)?.thread_ids?.includes("moving") === true;
  // The fixture admits no incidental by-ID baseline for this row; each case controls its independent exact read.
  respondAsOwner(t, db, call => !parent("a")(call) && !parent("b")(call) && !exact(call));
  const list = data.trackThreadList();
  const aCall = t.request("thread.list", parent("a"));
  const a = data.trackParentChildren(data.threadContext("a"), "exclude");
  const bCall = t.request("thread.list", parent("b"));
  const b = data.trackParentChildren(data.threadContext("b"), "exclude");
  const page = (id: string) => data.childLists.value.get(childPageKey(id, "exclude"));
  try {
    const source = await aCall, destination = await bCall;
    const byId = t.request("thread.list", exact);
    const read = data.holdThreadRows(["moving"]);
    const observed = await byId;
    if (arrival === "late exact") {
      t.ok(destination.id, { items: [moved], change_cursor: activeCursor(5) });
      await signalArrival(() => page("b")?.items[0]).promise;
      t.ok(source.id, { items: [], change_cursor: activeCursor(5) });
      await signalArrival(() => page("a")?.loaded ? true : undefined).promise;
      t.ok(observed.id, { items: [old], change_cursor: activeCursor(4) });
      await read;
      expect(page("a")?.items).toEqual([]);
      expect(page("b")?.rows[0]).toMatchObject({ parent_thread_id: "b", title: "new branch" });
    } else {
      t.ok(destination.id, { items: [], change_cursor: activeCursor(3) });
      await signalArrival(() => page("b")?.loaded ? true : undefined).promise;
      if (arrival.endsWith("retention refusal")) {
        t.ok(source.id, { items: [old], change_cursor: activeCursor(3) });
        await signalArrival(() => page("a")?.items[0]).promise;
        if (arrival === "exact retention refusal") data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
      }
      if (arrival === "image retention refusal") {
        t.ok(observed.id, { items: [old], change_cursor: activeCursor(4) });
        await read;
        data.retainedBudget.setLimit(data.retainedBudget.usage.peek().pinned);
        t.push({ t: "changed", config_changed: false, thread_ids: ["moving"], list: false,
          summaries: { from: activeCursor(4), to: activeCursor(5), changes: [{ thread_id: "moving", seq: 5, summary: { ...moved, active: false } }] } });
        await signalArrival(() => page("b")?.error).promise;
      } else {
        t.ok(observed.id, { items: [moved], change_cursor: activeCursor(5) });
        await read;
      }
      if (arrival.endsWith("retention refusal")) {
        expect(page("b")).toMatchObject({ items: [], error: { kind: "busy" }, readRetryBlocked: false, action: undefined, continuationError: undefined });
        expect(page("a")?.rows[0]).toMatchObject({ parent_thread_id: "a", title: "old branch" });
      } else {
        t.ok(source.id, { items: [old], change_cursor: activeCursor(4) });
        await signalArrival(() => page("a")?.loaded ? true : undefined).promise;
        expect(page("a")?.items).toEqual([]);
        expect(page("b")?.rows[0]).toMatchObject({ parent_thread_id: "b", title: "new branch" });
      }
    }
  } finally { a.close(); b.close(); list.close(); data.stop(); }
});


it.each([false, true])("transfers shown placement during an unfinished source reread (source already trimmed: %s, #662)", async trimmed => {
  const { data, t, db } = await setup({ capabilities: trimmed ? ["events.thread_summary"] : [] });
  const old = summary("moving", { parent_thread_id: "a" });
  const resident = summary("resident", { parent_thread_id: "a" });
  db.threads.a = summary("a", { has_children: true });
  db.threads.b = summary("b", { has_children: true });
  db.threads.moving = old;
  db.threads.resident = resident;
  const parent = (id: string) => (call: { args?: unknown }) => (call.args as ThreadListArgs | undefined)?.parent === id;
  respondAsOwner(t, db, call => !parent("a")(call) && !parent("b")(call));
  const list = data.trackThreadList();
  const initial = t.request("thread.list", parent("a"));
  const a = data.trackParentChildren(data.threadContext("a"), "exclude");
  const key = (id: string) => childPageKey(id, "exclude");
  const shown = (id: string) => data.childMembership.value.get(key(id));
  try {
    t.ok((await initial).id, { items: [old, resident], next_cursor: "source-tail" });
    await signalArrival(() => shown("a")?.nextCursor).promise;
    const before = t.request("thread.list", parent("b"));
    const b = data.trackParentChildren(data.threadContext("b"), "exclude");
    try {
      const entering = await before;
      const source = t.request("thread.list", parent("a"));
      t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false });
      const awaiting = await source;
      const moved = { ...old, parent_thread_id: "b" };
      const snapshots: string[] = [];
      const stop = effect(() => {
        const inA = shown("a")?.rows.some(row => row.thread_id === "moving") ?? false;
        const inB = shown("b")?.rows.some(row => row.thread_id === "moving") ?? false;
        const places = `${inA}:${inB}`;
        if (places !== snapshots.at(-1)) snapshots.push(places);
      });
      try {
        if (trimmed) {
          const exact = t.request("thread.list", call => (call.args as ThreadListArgs | undefined)?.thread_ids?.includes("moving") === true);
          const read = data.holdThreadRows(["moving"]);
          t.ok((await exact).id, { items: [moved], change_cursor: activeCursor(5) });
          await read;
          expect(data.childLists.value.get(key("a"))?.items).toEqual(["resident"]);
          expect(shown("a")?.rows.map(row => row.thread_id)).toEqual(["moving", "resident"]);
          expect(shown("b")?.loaded).toBe(false);
        }
        t.ok(entering.id, { items: [moved], change_cursor: activeCursor(6) });
        await signalArrival(() => shown("b")?.rows[0]).promise;
        expect(snapshots).toEqual(["true:false", "false:true"]);
        expect(shown("a")?.rows.map(row => row.thread_id)).toEqual(["resident"]);
        expect(shown("a")?.nextCursor).toBe("source-tail");
        expect(data.childLists.value.get(key("a"))?.loading).toBe(true);
        t.ownerError(awaiting.id, "io_failed");
        await signalArrival(() => shown("a")?.error).promise;
      } finally { stop(); }
    } finally { b.close(); }
  } finally { a.close(); list.close(); data.stop(); }
});
