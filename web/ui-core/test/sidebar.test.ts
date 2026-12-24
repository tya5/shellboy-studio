import { fixtureThread } from "../../data/test/read-session";
import { signal } from "@preact/signals-core";
import { expect, it } from "vitest";
import { fixtureModel, settle } from "./fixture";
import { summary } from "../../data/test/harness";
import { childPageKey, type ChildPageState } from "../../data/src/store";
import { firstSidebarThread, sidebarTree } from "../src/sidebar";
import { projectThread, threadAttention } from "../src/threads";

it("uses the exact accepted child scope without admitting the pinned parent in All", () => {
  const key = (...parts: string[]) => JSON.stringify(parts);
  const parent = summary("parent", { has_children: true });
  const nested = summary("nested", { has_children: true, parent_thread_id: "parent" });
  const first = summary("first");
  const second = summary("second");
  const page = (...rows: ReturnType<typeof summary>[]): ChildPageState => ({ parent: fixtureThread(rows[0]?.parent_thread_id ?? "parent"), rows, items: rows.map(row => row.thread_id), loaded: true, loading: false, stale: false, loadingMore: false, error: undefined, nextCursor: undefined, partial: false });
  const pages = new Map([[childPageKey("parent", "exclude"), page(nested)],
    [childPageKey("parent", "only"), page(summary("wrong-scope"))]]);
  const options = { pages, awaiting: [], pins: [parent], pinIds: ["parent"], listed: [parent, first, nested, second], archived: [], flat: false, visible: true, closed: [], allMore: false, archiveMore: true };
  const result = sidebarTree({ ...options, open: [key("pins", "parent"), key("all", "parent"), key("all", "parent", "nested")] });
  expect(result.groups.map(band => band.key)).toEqual(["pins", "all", "archive"]);
  expect(result.groups[1]?.roots.map(node => node.member.thread_id)).toEqual(["first", "second"]);
  expect(result.groups[0]?.roots[0]?.children.map(node => node.member.thread_id)).toEqual(["nested"]);
  expect([...result.demand.keys()]).toEqual([childPageKey("parent", "exclude")]);
  expect([...sidebarTree({ ...options, open: [key("all", "parent", "nested")] }).demand]).toEqual([]);
  const archived = summary("parent", { archived_at: "now" });
  const flat = sidebarTree({ ...options, pins: [archived], archived: [archived], flat: true, open: [key("all", "parent")] });
  expect(flat.groups.map(group => [group.key, group.roots.map(node => node.member.thread_id)])).toEqual([["all", ["parent", "first", "nested", "second"]], ["archive", ["parent"]]]);
  expect(flat.demand.size).toBe(0);
});

// Studio issue 558, fact #1: the summary count with its own flag, never a loaded-page fallback.
it.each([
  ["count absent is unknown", {}, undefined, "running"],
  ["exact count", { awaiting_named_count: 3 }, { count: 3, exact: true }, "awaiting"],
  ["lower bound", { awaiting_named_count: 17, awaiting_named_count_exact: false }, { count: 17, exact: false }, "awaiting"],
  ["exact zero", { awaiting_named_count: 0 }, { count: 0, exact: true }, "running"],
] as const)("threadAttention: %s", (_, extra, awaiting, attention) => {
  const row = summary("t", { activity: "running", ...extra });
  expect(threadAttention(row)).toEqual({ status: "running", attention, awaiting });
  expect(projectThread(row)).toMatchObject({ awaiting, attention });
  const awaitingChild = sidebarTree({ pages: new Map(), awaiting: [summary("t", { parent_thread_id: "p", ...extra })], pins: [], pinIds: [], listed: [summary("p", { has_children: true }), summary("t", { parent_thread_id: "p", ...extra })],
    archived: [], flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(awaitingChild.groups.find(band => band.key === "all")?.roots[0]?.awaiting.count).toBe(attention === "awaiting" ? 1 : 0);
});

// Studio issue 558, A8: child totals are a lower bound on a partial child page, and the chip urgency is projected.
it.each([
  ["complete page", false, undefined, { count: 1, exact: true }, "awaiting"],
  ["partial page", true, undefined, { count: 1, exact: false }, "awaiting"],
  ["partial nested page", "nested", undefined, { count: 1, exact: false }, "awaiting"],
  ["nothing awaiting, running known", false, 2, { count: 0, exact: true }, "running"],
  ["nothing awaiting, zero running", false, 0, { count: 0, exact: true }, undefined],
] as const)("child totals: %s", (_, partial, running, awaiting, urgency) => {
  const key = (...parts: string[]) => JSON.stringify(parts);
  const parent = summary("parent", { has_children: true });
  const middle = summary("middle", { parent_thread_id: "parent", has_children: true });
  const asking = summary("asking", { parent_thread_id: partial === "nested" ? "middle" : "parent", awaiting_named_count: running === undefined ? 1 : 0 });
  const page = (owner: string, rows: ReturnType<typeof summary>[], open: boolean): ChildPageState => ({ parent: fixtureThread(owner), rows, items: rows.map(row => row.thread_id), loaded: true, loading: false, stale: false, loadingMore: false, error: undefined, nextCursor: open ? "next" : undefined, partial: open, complete: !open } as ChildPageState);
  const pages = new Map(partial === "nested"
    ? [[childPageKey("parent", "exclude"), page("parent", [middle], false)], [childPageKey("middle", "exclude"), page("middle", [asking], true)]]
    : [[childPageKey("parent", "exclude"), page("parent", [asking], partial === true)]]);
  const totals = new Map(running === undefined ? [] : [[childPageKey("parent", "exclude"), { count: 1, running }]]);
  const tree = sidebarTree({ pages, totals, awaiting: [], pins: [], pinIds: [], listed: [parent], archived: [], flat: false, visible: true, closed: [],
    open: [key("all", "parent"), key("all", "parent", "middle")], allMore: false, archiveMore: false });
  const root = tree.groups.find(band => band.key === "all")!.roots[0]!;
  expect(root.awaiting).toEqual(awaiting);
  expect(root.urgency).toBe(urgency);
});

// Studio issue 558, A8: a collapsed parent counts only active children, so its total is a lower bound; a leaf stays exact.
it("child totals: a collapsed parent is a lower bound and a leaf is exact", () => {
  const parent = summary("parent", { has_children: true });
  const asking = summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1 });
  const quietParent = summary("quiet", { has_children: true });
  const leaf = summary("leaf");
  const tree = sidebarTree({ pages: new Map(), awaiting: [asking], pins: [], pinIds: [], listed: [parent, asking, quietParent, leaf], archived: [], flat: false, visible: true, closed: [],
    open: [], allMore: false, archiveMore: false });
  const roots = new Map(tree.groups.find(band => band.key === "all")!.roots.map(node => [node.member.thread_id, node]));
  expect(roots.get("parent")).toMatchObject({ expanded: false, awaiting: { count: 1, exact: false }, urgency: "awaiting" });
  expect(roots.get("quiet")).toMatchObject({ awaiting: { count: 0, exact: false }, urgency: undefined });
  expect(roots.get("leaf")).toMatchObject({ childAvailable: false, awaiting: { count: 0, exact: true }, urgency: undefined });
});

// Studio issue 587: the mark follows the awaiting read, never a row left in a list or the cache.
it.each([
  ["an awaiting child in the read", ["asking"], undefined, "all", { count: 1, exact: false }, "awaiting"],
  ["a listed row whose question is gone from the awaiting read", [], undefined, "all", { count: 0, exact: false }, undefined],
  ["an archived child under its archived parent", ["asking"], "2026-12-01T00:00:00Z", "archive", { count: 1, exact: false }, "awaiting"],
] as const)("a folded parent's mark: %s", (_, awaitingIds, archived_at, band, awaiting, urgency) => {
  const scope = archived_at === undefined ? {} : { archived_at };
  const parent = summary("parent", { has_children: true, ...scope });
  const asking = summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1, ...scope });
  const rows = [parent, asking];
  const tree = sidebarTree({ pages: new Map(), awaiting: rows.filter(row => awaitingIds.some(id => id === row.thread_id)), pins: [], pinIds: [],
    listed: archived_at === undefined ? rows : [], archived: archived_at === undefined ? [] : rows, flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(tree.groups.find(group => group.key === band)!.roots[0]).toMatchObject({ member: { thread_id: "parent" }, awaiting, urgency });
});

it("keeps a live child's mark off a parent that is in Archive", () => {
  const parent = summary("parent", { has_children: true, archived_at: "2026-12-01T00:00:00Z" });
  const tree = sidebarTree({ pages: new Map(), awaiting: [summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1 })], pins: [], pinIds: [],
    listed: [], archived: [parent], flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(tree.groups.find(group => group.key === "archive")!.roots[0]!.awaiting.count).toBe(0);
});

it("names the sidebar's first top-level Thread, also without deleted ones", () => {
  const members = [summary("child", { parent_thread_id: "parent" }), summary("parent"), summary("older")];
  const data = { listMembership: signal({ members }) } as unknown as Parameters<typeof firstSidebarThread>[0];
  expect(firstSidebarThread(data)).toBe("parent");
  expect(firstSidebarThread(data, new Set(["child", "parent"]))).toBe("older");
});

it("seeds each Thread's unread marker once, when any read first brings its row", async () => {
  type Records = { thread: string; node: string | null; manual: boolean }[];
  let records: Records = [];
  const writes: Records[] = [];
  const end = { node_id: "a", ended_at: "2026-12-23T00:00:00Z" };
  const f = await fixtureModel({ unreadPreferences: { marks: () => records, update: change => { const next = change(records); if (next === records) return; records = next; writes.push(next); }, visible: () => true }, configure(db) {
    db.threads = { child: summary("child", { parent_thread_id: "parent", last_end_message: end }) };
    db.threads.parent = summary("parent");
    // The child is on its parent's page only, as with a roots-only list.
    const answer = db.answer.bind(db);
    db.answer = call => {
      const out = answer(call), args = call.args as { parent?: string; thread_ids?: string[] };
      if (call.command !== "thread.list" || args.parent !== undefined || args.thread_ids || !out.ok) return out;
      const result = out.result as { items: { thread_id: string }[] };
      return { ...out, result: { ...result, items: result.items.filter(row => row.thread_id !== "child") } };
    };
  } });
  try {
    expect(records.map(record => record.thread)).not.toContain("child");
    const page = f.data.trackParentChildren(f.data.threadContext("parent"), "exclude");
    const list = f.data.trackThreadList();
    await settle(f.t, f.db);
    expect(records).toContainEqual({ thread: "child", node: "a", manual: false });
    f.db.threads.child = summary("child", { parent_thread_id: "parent", last_end_message: { ...end, node_id: "b" } });
    f.t.push({ t: "changed", thread_ids: ["child"], list: true, config_changed: false });
    await settle(f.t, f.db);
    expect(f.model.sidebarUnread(f.data.threadRows.value.get("child")!)).toBe(true);
    // The bounded store dropped the marker; the cached row must not put it back over newer ones.
    records = [];
    const before = writes.length;
    f.db.threads.child = summary("child", { title: "again", parent_thread_id: "parent", last_end_message: { ...end, node_id: "b" } });
    f.t.push({ t: "changed", thread_ids: ["child"], list: true, config_changed: false });
    await settle(f.t, f.db);
    expect(f.data.threadRows.value.get("child")?.title).toBe("again");
    expect(writes).toHaveLength(before);
    list.close(); page.close();
  } finally { f.model.dispose(); f.data.stop(); }
});
