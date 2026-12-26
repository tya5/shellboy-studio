import { signal } from "@preact/signals-core";
import { expect, it } from "vitest";
import { enrolledTransport } from "../src/enrolled-transport";
import { enrolledTreeHeader } from "../src/enrolled-tree-wire";
import { RetainedBudget } from "../src/retained-budget";
import { childPageKey, ShellboyData } from "../src/store";
import { WatchClock, watchReady } from "../../test-support/enrolled-watch";
import { signalArrival } from "../../test-support/signal-arrival";
import { summary } from "./harness";

const endpoint = "https://enrolled.example";
const parent = summary("parent", { has_children: true });
const child = summary("child", { parent_thread_id: "parent" });
const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
const capable = (cursor: string) => ({ ...watchReady(endpoint, cursor), [enrolledTreeHeader]: true });

function fixture() {
  const clock = new WatchClock();
  type Call = { path: string; body: Record<string, unknown>; signal?: AbortSignal; reply: (raw: unknown) => void };
  const calls: Call[] = [];
  const sent = signal(0);
  const data = new ShellboyData({ ownerContext: { endpoint }, retainedBudget: new RetainedBudget(),
    connect: () => enrolledTransport(endpoint, (path, body, abort) => new Promise(reply => {
      calls.push({ path, body: body as Call["body"], signal: abort, reply });
      sent.value = calls.length;
    }), () => {}, undefined, clock) });
  data.start();
  const list = data.trackThreadList();
  const awaitCall = (path: string, after = 0, test: (body: Call["body"]) => boolean = () => true) => signalArrival(() => {
    sent.value;
    return calls.slice(after).find(call => call.path === path && test(call.body));
  }).promise;
  const tree = (kind: string, after = 0) => awaitCall("thread-tree", after, body => body.kind === kind);
  const close = () => { list.close(); data.retireReadOwner(); };
  return { data, calls, awaitCall, tree, close, clock };
}

it("walks empty roots pages and accepts child pages and counts under the existing owner", async () => {
  const f = fixture(), key = childPageKey("parent", "exclude");
  const thread = f.data.threadContext("parent");
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    let roots = await f.tree("roots");
    expect(roots.body).toEqual({ kind: "roots", limit: 50 });
    const more = f.calls.length;
    roots.reply(ready({ kind: "roots", limit: 50, items: [], next_cursor: "next" }));
    roots = await f.tree("roots", more);
    expect(roots.body).toEqual({ kind: "roots", limit: 50, cursor: "next" });
    roots.reply(ready({ kind: "roots", limit: 50, items: [parent] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.find(row => row.thread_id === "parent")).promise;
    const branch = f.data.trackParentChildren(thread, "exclude");
    const counts = f.data.trackChildTotals(thread, "exclude");
    try {
      const children = await f.tree("children");
      expect(children.body).toEqual({ kind: "children", parent_thread_id: "parent", limit: 50 });
      children.reply(ready({ ...children.body, items: [child] }));
      const all = await f.tree("child_total");
      expect(all.body).toEqual({ kind: "child_total", parent_thread_id: "parent", count: "all" });
      const next = f.calls.length;
      all.reply(ready({ ...all.body, total: 1 }));
      const running = await f.tree("child_total", next);
      expect(running.body.count).toBe("running");
      running.reply(ready({ ...running.body, total: 0 }));
      const total = await signalArrival(() => f.data.childTotals.value.get(key)).promise;
      expect(total).toEqual({ count: 1, running: 0 });
      expect(f.data.childLists.value.get(key)?.items).toEqual(["child"]);
    } finally { counts.close(); branch.close(); }
  } finally { f.close(); }
});

it("uses a fresh flat scope on downgrade without admitting the old roots", async () => {
  const f = fixture();
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: [parent] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.find(row => row.thread_id === "parent")).promise;
    const watch = await f.awaitCall("changes", 1);
    const after = f.calls.length;
    watch.reply(undefined);
    await signalArrival(() => f.clock.delays.includes(1000) ? true : undefined).promise;
    f.clock.fire(1000);
    (await f.awaitCall("changes", after)).reply(watchReady(endpoint, "legacy"));
    const flat = await f.awaitCall("thread-list", after);
    expect(flat.body).toEqual({ cursor: undefined });
    expect(f.data.threadList.value.acceptedRows?.map(row => row.thread_id)).toEqual(["parent"]);
    expect(f.data.acceptsListedThread(f.data.threadContext("parent"))).toBe(false);
    flat.reply(ready({ items: [child], limit: 50, filters: {} }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.find(row => row.thread_id === "child")).promise;
    expect(f.data.acceptsListedThread(f.data.threadContext("child"))).toBe(true);
  } finally { f.close(); }
});

it("keeps the watch and another branch responsive during a held refresh; fold drops the retired reply", async () => {
  const f = fixture();
  const a = f.data.threadContext("parent"), b = f.data.threadContext("second");
  const key = childPageKey("parent", "exclude");
  const second = summary("second", { has_children: true });
  const other = summary("other", { parent_thread_id: "second" });
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: [parent, second] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.find(row => row.thread_id === "second")).promise;
    const opened = f.data.trackParentChildren(a, "exclude");
    try {
      const first = await f.tree("children");
      first.reply(ready({ ...first.body, items: [child] }));
      await signalArrival(() => f.data.childLists.value.get(key)?.rows[0]).promise;
      const change = await f.awaitCall("changes", 1);
      const after = f.calls.length;
      change.reply({ ...watchReady(endpoint, "move"), page: { ...watchReady(endpoint, "move").page, thread_ids: ["unloaded"] } });
      const roots = await f.tree("roots", after);
      // The queued child reread cannot dispatch while the roots request is held, but the watch can.
      const keepalive = await f.awaitCall("changes", after);
      expect(f.calls.slice(after).filter(call => call.path === "thread-tree")).toEqual([roots]);
      keepalive.reply(watchReady(endpoint, "quiet"));
      await f.awaitCall("changes", f.calls.indexOf(keepalive) + 1);
      const openedB = f.data.trackParentChildren(b, "exclude");
      try {
        const next = await f.awaitCall("thread-tree", after, body => body.parent_thread_id === "second");
        next.reply(ready({ ...next.body, items: [other], next_cursor: "b-more" }));
        const bKey = childPageKey("second", "exclude");
        await signalArrival(() => f.data.childLists.value.get(bKey)?.rows[0]).promise;
        const later = f.calls.length;
        const more = f.data.loadMoreParentChildren(b, "exclude");
        const continuation = await f.awaitCall("thread-tree", later, body => body.cursor === "b-more");
        continuation.reply(ready({ kind: "children", parent_thread_id: "second", limit: 50, items: [] }));
        await more;
        const childRead = f.calls.length;
        roots.reply(ready({ kind: "roots", limit: 50, items: [parent, second] }));
        const retired = await f.awaitCall("thread-tree", childRead, body => body.parent_thread_id === "parent");
        opened.close();
        expect(retired.signal?.aborted).toBe(true);
        const reopened = f.data.trackParentChildren(a, "exclude");
        try {
          const fresh = await f.awaitCall("thread-tree", f.calls.indexOf(retired) + 1, body => body.parent_thread_id === "parent");
          retired.reply(ready({ ...retired.body, items: [child] }));
          const moved = summary("new", { parent_thread_id: "parent" });
          fresh.reply(ready({ ...fresh.body, items: [moved] }));
          await signalArrival(() => f.data.childLists.value.get(key)?.rows[0]).promise;
          expect(f.data.childLists.value.get(key)?.items).toEqual(["new"]);
        } finally { reopened.close(); }
      } finally { openedB.close(); }
    } finally { opened.close(); }
  } finally { f.close(); }
});

it.each(["accepted", "refused"])("prioritizes a stale branch's reread before More when the reread is %s", async outcome => {
  const f = fixture(), key = childPageKey("parent", "exclude");
  const thread = f.data.threadContext("parent");
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: [parent] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.[0]).promise;
    const branch = f.data.trackParentChildren(thread, "exclude");
    try {
      const childPage = await f.tree("children");
      childPage.reply(ready({ ...childPage.body, items: [child], next_cursor: "old" }));
      await signalArrival(() => f.data.childLists.value.get(key)?.nextCursor).promise;
      const oldWatch = await f.awaitCall("changes", 1);
      const after = f.calls.length;
      oldWatch.reply({ ...watchReady(endpoint, "change"), page: { ...watchReady(endpoint, "change").page, reconcile: true } });
      const background = await f.tree("roots", after);
      expect(f.calls.slice(after).filter(call => call.path === "thread-tree")).toEqual([background]);
      const loading = signalArrival(() => f.data.childLists.value.get(key)?.loading ? true : undefined);
      await loading.promise;
      const more = f.data.loadMoreParentChildren(thread, "exclude");
      const reread = await f.tree("children", after);
      expect(reread.body.cursor).toBeUndefined();
      if (outcome === "refused") {
        reread.reply(undefined);
        expect(await more).toBeUndefined();
        // The page keeps its rows; its refused read offers its own Retry (Studio issue 659).
        const page = f.data.childLists.value.get(key)!;
        expect([page.items, !!page.error]).toEqual([["child"], true]);
        expect(f.calls.slice(after).filter(call => call.path === "thread-tree")).toEqual([background, reread]);
      } else {
        const next = f.calls.length;
        reread.reply(ready({ ...reread.body, items: [child], next_cursor: "qualified" }));
        const continuation = await f.tree("children", next);
        expect(continuation.body.cursor).toBe("qualified");
        const later = summary("later", { parent_thread_id: "parent" });
        continuation.reply(ready({ kind: "children", parent_thread_id: "parent", limit: 50, items: [later] }));
        expect(await more).toEqual(["later"]);
      }
    } finally { branch.close(); }
  } finally { f.close(); }
});

it("re-enters a branch at its accepted prefix after losing the watch during More", async () => {
  const f = fixture(), key = childPageKey("parent", "exclude");
  const thread = f.data.threadContext("parent");
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: [parent] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.[0]).promise;
    const branch = f.data.trackParentChildren(thread, "exclude");
    try {
      const first = await f.tree("children");
      first.reply(ready({ ...first.body, items: [child], next_cursor: "interrupted" }));
      await signalArrival(() => f.data.childLists.value.get(key)?.nextCursor).promise;
      const next = f.calls.length;
      const more = f.data.loadMoreParentChildren(thread, "exclude");
      const interrupted = await f.tree("children", next);
      expect(interrupted.body.cursor).toBe("interrupted");
      (await f.awaitCall("changes", 1)).reply(undefined);
      expect(await more).toBeUndefined();
      expect(interrupted.signal?.aborted).toBe(true);
      expect(f.data.childLists.value.get(key)).toMatchObject({ items: ["child"], stale: true });
      const afterLoss = f.calls.length;
      await signalArrival(() => f.clock.delays.includes(1000) ? true : undefined).promise;
      f.clock.fire(1000);
      (await f.awaitCall("changes", afterLoss)).reply(capable("return"));
      (await f.tree("roots", afterLoss)).reply(ready({ kind: "roots", limit: 50, items: [parent] }));
      const replacement = await f.tree("children", afterLoss);
      expect(replacement.body.cursor).toBeUndefined();
      expect(f.data.acceptsListedThread(f.data.threadContext("child"))).toBe(false);
      const late = summary("late", { parent_thread_id: "parent" });
      interrupted.reply(ready({ kind: "children", parent_thread_id: "parent", limit: 50, items: [late] }));
      replacement.reply(ready({ ...replacement.body, items: [child], next_cursor: "new" }));
      await signalArrival(() => f.data.childLists.value.get(key)?.nextCursor === "new" ? true : undefined).promise;
      expect(f.data.childLists.value.get(key)?.items).toEqual(["child"]);
      expect(f.data.acceptsListedThread(f.data.threadContext("child"))).toBe(true);
    } finally { branch.close(); }
  } finally { f.close(); }
});

it("keeps the accepted All band over an outage: no pin set to wait for, and an unfinished list stays unfinished", async () => {
  const f = fixture();
  const rows = [summary("pinned", { tags: ["pin"] }), ...Array.from({ length: 49 }, (_, i) => summary(`t${i}`))];
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: rows, next_cursor: "more" }));
    await signalArrival(() => f.data.listMembership.value.members?.length === 50 ? true : undefined).promise;
    // What the sidebar places from: a `pin` tag moves a row out of All only before an accepted pin set.
    const placed = () => ({ pinSet: f.data.pinSetAccepted.value, first: f.data.listMembership.value.members?.[0]?.thread_id, complete: f.data.listMembership.value.complete });
    expect(placed()).toEqual({ pinSet: true, first: "pinned", complete: false });
    (await f.awaitCall("changes", 1)).reply(undefined);
    await signalArrival(() => f.data.owner.value.state !== "connected" ? true : undefined).promise;
    expect(placed()).toEqual({ pinSet: true, first: "pinned", complete: false });
  } finally { f.close(); }
});

it("times out just the branch and rejects its late reply without leaving tree mode", async () => {
  const f = fixture(), key = childPageKey("parent", "exclude");
  const thread = f.data.threadContext("parent");
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: [parent] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.[0]).promise;
    const branch = f.data.trackParentChildren(thread, "exclude");
    try {
      const delayed = await f.tree("children");
      const watch = await f.awaitCall("changes", 1);
      watch.reply(watchReady(endpoint, "quiet"));
      await f.awaitCall("changes", f.calls.indexOf(watch) + 1);
      f.clock.fire(12000);
      await signalArrival(() => f.data.childLists.value.get(key)?.error ? true : undefined).promise;
      expect(delayed.signal?.aborted).toBe(true);
      expect(f.data.acceptsListedThread(thread)).toBe(true);
      const next = f.calls.length;
      const retry = f.data.loadMoreParentChildren(thread, "exclude", "retry-read");
      const replacement = await f.tree("children", next);
      delayed.reply(ready({ ...delayed.body, items: [] }));
      replacement.reply(ready({ ...replacement.body, items: [child] }));
      expect(await retry).toEqual(["child"]);
      expect(f.calls.every(call => call.path !== "thread-list")).toBe(true);
    } finally { branch.close(); }
  } finally { f.close(); }
});

it("uses Core's root admission when a parent is archived and unarchived", async () => {
  const f = fixture();
  try {
    (await f.awaitCall("changes")).reply(capable("opening"));
    (await f.tree("roots")).reply(ready({ kind: "roots", limit: 50, items: [parent] }));
    await signalArrival(() => f.data.threadList.value.acceptedRows?.find(row => row.thread_id === "parent")).promise;
    for (const [cursor, row] of [["archived", child], ["unarchived", parent]] as const) {
      const watch = await f.awaitCall("changes", 1, body => body.cursor === (cursor === "archived" ? "opening" : "archived"));
      const after = f.calls.length;
      const change = watchReady(endpoint, cursor);
      change.page.thread_ids = ["parent"];
      watch.reply(change);
      const roots = await f.tree("roots", after);
      roots.reply(ready({ kind: "roots", limit: 50, items: [row] }));
      const accepted = await signalArrival(() => f.data.threadList.value.acceptedRows?.find(item => item.thread_id === row.thread_id)).promise;
      expect(accepted.parent_thread_id).toBe(row.parent_thread_id);
      expect(f.data.threadList.value.acceptedRows?.map(item => item.thread_id)).toEqual([row.thread_id]);
      expect(f.calls.slice(after).filter(call => call.path === "thread-tree")).toEqual([roots]);
    }
  } finally { f.close(); }
});
