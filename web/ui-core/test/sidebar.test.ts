import { fixtureThread } from "../../data/test/read-session";
import { describe, expect, it } from "vitest";
import { summary } from "../../data/test/harness";
import { fixtureModel, settle } from "./fixture";
import { childPageKey, type ChildPageState } from "../../data/src/store";
import { sidebarTree, type SidebarOccurrence } from "../src/sidebar";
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
  const options = { pages, pins: [parent], pinIds: ["parent"], listed: [parent, first, second], archived: [], flat: false, visible: true, closed: [], allMore: false, archiveMore: true };
  const result = sidebarTree({ ...options, open: [key("pins", "parent"), key("all", "parent"), key("all", "parent", "nested")] });
  expect(result.groups.map(band => band.key)).toEqual(["pins", "all", "archive"]);
  expect(result.groups[1]?.roots.map(node => node.row.thread_id)).toEqual(["first", "second"]);
  expect(result.groups[0]?.roots[0]?.children.map(node => node.row.thread_id)).toEqual(["nested"]);
  expect([...result.demand.keys()]).toEqual([childPageKey("parent", "exclude")]);
  expect([...sidebarTree({ ...options, open: [key("all", "parent", "nested")] }).demand]).toEqual([]);
  const archived = summary("parent", { archived_at: "now" });
  const flat = sidebarTree({ ...options, listed: [parent, first, nested, second], pins: [archived], archived: [archived], flat: true, open: [key("all", "parent")] });
  expect(flat.groups.map(group => [group.key, group.roots.map(node => node.row.thread_id)])).toEqual([["all", ["parent", "first", "nested", "second"]], ["archive", ["parent"]]]);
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
  const awaitingChild = sidebarTree({ pages: new Map(), awaiting: [summary("t", { parent_thread_id: "p", ...extra })], pins: [], pinIds: [], listed: [summary("p", { has_children: true })],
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
  const tree = sidebarTree({ pages, totals, pins: [], pinIds: [], listed: [parent], archived: [], flat: false, visible: true, closed: [],
    open: [key("all", "parent"), key("all", "parent", "middle")], allMore: false, archiveMore: false });
  const root = tree.groups.find(band => band.key === "all")!.roots[0]!;
  expect(root.awaiting).toEqual(awaiting);
  expect(root.urgency).toBe(urgency);
});

// Studio issue 558, A8: a collapsed parent counts only accepted children it has not loaded, so its total is a lower bound; a leaf stays exact.
it("child totals: a collapsed parent is a lower bound and a leaf is exact", () => {
  const parent = summary("parent", { has_children: true });
  const asking = summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1 });
  const quietParent = summary("quiet", { has_children: true });
  const leaf = summary("leaf");
  const tree = sidebarTree({ pages: new Map(), awaiting: [asking], pins: [], pinIds: [], listed: [parent, quietParent, leaf], archived: [], flat: false, visible: true, closed: [],
    open: [], allMore: false, archiveMore: false });
  const roots = new Map(tree.groups.find(band => band.key === "all")!.roots.map(node => [node.row.thread_id, node]));
  expect(roots.get("parent")).toMatchObject({ expanded: false, awaiting: { count: 1, exact: false }, urgency: "awaiting" });
  expect(roots.get("quiet")).toMatchObject({ awaiting: { count: 0, exact: false }, urgency: undefined });
  expect(roots.get("leaf")).toMatchObject({ childAvailable: false, awaiting: { count: 0, exact: true }, urgency: undefined });
});

// Studio issue 587: a section's top-level rows are its roots read, so a row's place is a saved fact, never page arrival.
// Core's real order (newest first): every child is newer than its parent, and 50 newer roots push the old parents to page 2.
describe("sidebar placement from the roots read (Studio issue 587)", () => {
  const fillers = Array.from({ length: 50 }, (_, i) => `f${String(i).padStart(2, "0")}`);
  const threads: [string, Record<string, unknown>][] = [
    ["grandchild", { parent_thread_id: "childOfOld" }],
    ["childOfPinned", { parent_thread_id: "pinnedParent" }],
    ["childOfOld", { parent_thread_id: "oldParent" }],
    ["liveChildOfArchived", { parent_thread_id: "archivedParent" }],
    ["pinnedChild", { parent_thread_id: "plainParent", tags: ["pin"] }],
    ["archivedChild", { parent_thread_id: "plainParent", archived_at: "2026-12-22T00:00:00Z" }],
    ...fillers.map((id): [string, Record<string, unknown>] => [id, {}]),
    ["pinnedParent", { tags: ["pin"] }],
    ["oldParent", {}],
    ["plainParent", {}],
    ["archivedParent", { archived_at: "2026-12-22T00:00:00Z" }],
  ];
  // [Thread, band, path from the band's top-level row]: each Thread has exactly one place.
  const places: [string, string, string[]][] = [
    ["pinnedChild", "pins", []], ["pinnedParent", "pins", []], ["childOfPinned", "pins", ["pinnedParent"]],
    ["liveChildOfArchived", "all", []], ...fillers.map((id): [string, string, string[]] => [id, "all", []]),
    ["oldParent", "all", []], ["childOfOld", "all", ["oldParent"]], ["grandchild", "all", ["oldParent", "childOfOld"]],
    ["plainParent", "all", []],
    ["archivedChild", "archive", []], ["archivedParent", "archive", []],
  ];
  const expected = new Map(places.map(([id, band, path]) => [id, JSON.stringify([band, ...path, id])]));

  async function sidebar() {
    const f = await fixtureModel({ capabilities: ["history.window", "thread.tags"], configure(db) {
      db.threads = Object.fromEntries(threads.map(([id, extra]) => [id, summary(id, extra)]));
    } });
    f.data.trackThreadList();
    await settle(f.t, f.db);
    const handles = new Map<string, { close(): void }>();
    const open = new Set<string>();
    const tree = () => sidebarTree({ pages: f.data.childLists.value, totals: f.data.childTotals.value, pins: f.data.pinnedThreads.value,
      pinIds: f.data.pinnedThreadIds.value, listed: f.data.threadList.value.acceptedRows ?? [], archived: f.data.archivedList.value.acceptedRows ?? [],
      flat: false, visible: true, closed: [], open: [...open], allMore: f.data.threadList.value.nextCursor !== undefined,
      archiveMore: f.data.archivedList.value.nextCursor !== undefined });
    // Open every parent, as a person would, until no new branch or read appears.
    const expand = async () => {
      for (let round = 0; round < 10; round++) {
        const before = open.size + handles.size;
        const walk = (nodes: SidebarOccurrence[]) => nodes.forEach(node => { if (node.childAvailable) open.add(node.occurrence); walk(node.children); });
        const current = tree();
        current.groups.forEach(group => walk(group.roots));
        for (const [key, query] of tree().demand) if (!handles.has(key)) handles.set(key, f.data.trackParentChildren(f.data.threadContext(query.parent), query.archiveMode));
        await settle(f.t, f.db);
        if (open.size + handles.size === before) break;
      }
      const shown = new Map<string, string[]>();
      const collect = (nodes: SidebarOccurrence[]) => nodes.forEach(node => { shown.set(node.row.thread_id, [...shown.get(node.row.thread_id) ?? [], node.occurrence]); collect(node.children); });
      const groups = tree().groups;
      groups.forEach(group => collect(group.roots));
      return { shown, groups };
    };
    return { f, expand };
  }

  it("seeds unread markers from every accepted read, so a child on a child page can turn unread", async () => {
    let records: { thread: string; node: string | null; manual: boolean }[] = [];
    const end = { node_id: "a", ended_at: "2026-12-23T00:00:00Z" };
    const f = await fixtureModel({ unreadPreferences: { read: () => records, write: next => { records = next; }, visible: () => true }, configure(db) {
      db.threads = { child: summary("child", { parent_thread_id: "parent", last_end_message: end }), parent: summary("parent") };
    } });
    f.data.trackThreadList();
    await settle(f.t, f.db);
    expect(records.map(record => record.thread)).toEqual(["parent"]);
    f.data.trackParentChildren(f.data.threadContext("parent"), "exclude");
    await settle(f.t, f.db);
    expect(records).toContainEqual({ thread: "child", node: "a", manual: false });
  });

  it("places every Thread once, at its parent, and loading more pages moves no row", async () => {
    const { f, expand } = await sidebar();
    const first = await expand();
    expect(f.data.threadList.value.nextCursor).toBeDefined();
    for (const [id, occurrences] of first.shown) expect([id, occurrences]).toEqual([id, [expected.get(id)]]);
    // The reported case: the pinned parent's new child is not a top-level row of All on the first page.
    expect(first.shown.get("childOfPinned")).toEqual([JSON.stringify(["pins", "pinnedParent", "childOfPinned"])]);
    const all = first.groups.find(group => group.key === "all")!;
    expect([all.count, all.partial]).toEqual([all.roots.length, true]);
    while (f.data.canLoadMoreThreads()) { const more = f.data.loadMoreThreads(); await settle(f.t, f.db); await more; }
    const last = await expand();
    expect([...last.shown].sort()).toEqual([...expected].map(([id, place]) => [id, [place]]).sort());
    const counts = last.groups.map(group => [group.key, group.count, group.partial]);
    expect(counts).toEqual([["pins", 2, false], ["all", fillers.length + 3, false], ["archive", 2, false]]);
  });
});

it("keeps a pinned Thread out of All before the pin read arrives and after it fails (Studio issue 587)", () => {
  const pinned = summary("pinned", { tags: ["pin"], has_children: true });
  const child = summary("child", { parent_thread_id: "plain", tags: ["pin"] });
  const plain = summary("plain", { has_children: true });
  const page: ChildPageState = { parent: fixtureThread("plain"), rows: [child], items: ["child"], loaded: true, loading: false, stale: false, loadingMore: false, error: undefined, nextCursor: undefined, partial: false };
  const tree = sidebarTree({ pages: new Map([[childPageKey("plain", "exclude"), page]]), pins: [], pinIds: [], listed: [pinned, plain], archived: [], flat: false, visible: true,
    closed: [], open: [JSON.stringify(["all", "plain"])], allMore: false, archiveMore: false });
  const all = tree.groups.find(group => group.key === "all")!;
  expect(all.roots.map(node => [node.row.thread_id, node.children.map(child => child.row.thread_id)])).toEqual([["plain", []]]);
  expect(tree.groups.map(group => group.key)).toEqual(["all"]);
});
