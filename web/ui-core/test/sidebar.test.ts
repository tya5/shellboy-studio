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
  expect(awaitingChild.groups.find(band => band.key === "all")?.roots[0]?.awaiting ?? 0).toBe(attention === "awaiting" ? 1 : 0);
});
