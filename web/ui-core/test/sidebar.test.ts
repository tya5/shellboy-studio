import { fixtureThread } from "../../data/test/read-session";
import { expect, it } from "vitest";
import { summary } from "../../data/test/harness";
import { childPageKey, type ChildPageState } from "../../data/src/store";
import { sidebarTree } from "../src/sidebar";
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
  const options = { pages, pins: [parent], pinIds: ["parent"], listed: [parent, first, nested, second], archived: [], flat: false, visible: true, closed: [], allMore: false, archiveMore: true };
  const result = sidebarTree({ ...options, open: [key("pins", "parent"), key("all", "parent"), key("all", "parent", "nested")] });
  expect(result.groups.map(band => band.key)).toEqual(["pins", "all", "archive"]);
  expect(result.groups[1]?.roots.map(node => node.row.thread_id)).toEqual(["first", "second"]);
  expect(result.groups[0]?.roots[0]?.children.map(node => node.row.thread_id)).toEqual(["nested"]);
  expect([...result.demand.keys()]).toEqual([childPageKey("parent", "exclude")]);
  expect([...sidebarTree({ ...options, open: [key("all", "parent", "nested")] }).demand]).toEqual([]);
  const archived = summary("parent", { archived_at: "now" });
  const flat = sidebarTree({ ...options, pins: [archived], archived: [archived], flat: true, open: [key("all", "parent")] });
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
  const awaitingChild = sidebarTree({ pages: new Map(), pins: [], pinIds: [], listed: [summary("p", { has_children: true }), summary("t", { parent_thread_id: "p", ...extra })],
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

// Studio issue 558, A8: a collapsed parent counts only listed children, so its total is a lower bound; a leaf stays exact.
it("child totals: a collapsed parent is a lower bound and a leaf is exact", () => {
  const parent = summary("parent", { has_children: true });
  const asking = summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1 });
  const quietParent = summary("quiet", { has_children: true });
  const leaf = summary("leaf");
  const tree = sidebarTree({ pages: new Map(), pins: [], pinIds: [], listed: [parent, asking, quietParent, leaf], archived: [], flat: false, visible: true, closed: [],
    open: [], allMore: false, archiveMore: false });
  const roots = new Map(tree.groups.find(band => band.key === "all")!.roots.map(node => [node.row.thread_id, node]));
  expect(roots.get("parent")).toMatchObject({ expanded: false, awaiting: { count: 1, exact: false }, urgency: "awaiting" });
  expect(roots.get("quiet")).toMatchObject({ awaiting: { count: 0, exact: false }, urgency: undefined });
  expect(roots.get("leaf")).toMatchObject({ childAvailable: false, awaiting: { count: 0, exact: true }, urgency: undefined });
});
