import { describe, expect, it } from "vitest";
import { summary } from "../../data/test/harness";
import { childQueryIdentity, sidebarGroups } from "../src/sidebar";

const shape = (groups: ReturnType<typeof sidebarGroups>) => groups.map(group =>
  [group.key, group.rows.map(row => [row.summary.thread_id, row.depth])]);

describe("sidebar parent trees", () => {
  it.each([
    [["A"], [["A", 0], ["B", 1], ["C", 2]]],
    [["B"], [["B", 0], ["C", 1]]],
    // The owner supplies the order of pinned roots.
    [["B", "A"], [["B", 0], ["C", 1], ["A", 0], ["B", 1], ["C", 2]]],
  ])("shows each pin %j as a root with its whole subtree", (pins, expected) => {
    const tags = (id: string) => pins.includes(id) ? ["pin"] : [];
    const rows = [summary("A", { cwd: "/a", created_at: "2026-01-01T00:00:00Z", tags: tags("A") }), summary("B", { parent_thread_id: "A", cwd: "/b", tags: tags("B") }), summary("C", { parent_thread_id: "B" })];
    const pages = {
      pins: new Map([
        ...(pins.includes("A") ? [[childQueryIdentity("pins", "A", "exclude"), [rows[1]!]] as const] : []),
        ...(pins.includes("A") || pins.includes("B") ? [[childQueryIdentity("pins", "B", "exclude"), [rows[2]!]] as const] : []),
      ]),
      all: new Map([[childQueryIdentity("all", "A", "exclude"), [rows[1]!]], [childQueryIdentity("all", "B", "exclude"), [rows[2]!]]]),
      archive: new Map(),
    };
    const groups = sidebarGroups(rows, pins, "C", false, rows, [], false, pages);
    expect(shape(groups).find(([key]) => key === "pins")).toEqual(["pins", expected]);
    expect(shape(groups).find(([key]) => key === "all")).toEqual(["all", [["A", 0], ["B", 1], ["C", 2]]]);
    const copies = groups.flatMap(group => group.rows);
    expect(new Set(copies.map(row => row.key)).size).toBe(copies.length);
    expect(copies.filter(row => row.descendants > 0).every(row => row.reveal)).toBe(true);
    expect(copies.filter(row => row.summary.thread_id === "B").every(row => row.descendants === 1)).toBe(true);
    expect(groups.map(group => group.count)).toEqual([pins.length, 3]);
  });

  it("keeps an empty Archive page reachable while the owner provides a continuation", () => {
    expect(shape(sidebarGroups([], [], undefined, true, [], [], true))).toContainEqual(["archive", []]);
  });

  it("takes Pins membership from the owner's pinned set, not from tags on loaded rows", () => {
    const rows = [summary("A", { tags: ["pin"] }), summary("B")];
    expect(shape(sidebarGroups(rows, ["B"]))).toEqual([["pins", [["B", 0]]], ["all", [["A", 0], ["B", 0]]]]);
    expect(shape(sidebarGroups(rows, []))).toEqual([["all", [["A", 0], ["B", 0]]]]);
  });

  it("shows flat filter results in owner order, with only matching pins and no descendant counts", () => {
    const rows = [summary("B", { parent_thread_id: "A", tags: ["pin"] }), summary("A"), summary("D", { parent_thread_id: "A" })];
    const groups = sidebarGroups(rows, ["B"], "B", true);
    expect(shape(groups)).toEqual([["pins", [["B", 0]]], ["all", [["B", 0], ["A", 0], ["D", 0]]]]);
    expect(groups.flatMap(group => group.rows).every(row => !row.childCount && !row.descendants && !row.reveal)).toBe(true);
    expect(groups.map(group => group.count)).toEqual([1, 3]);
    expect(shape(sidebarGroups([], []))).toEqual([["all", []]]);
  });
  it("keeps archived pinned child membership on the archive-scoped query identity", () => {
    const parent = summary("parent", { tags: ["pin"], archived_at: "2026-01-01T00:00:00Z", has_children: true });
    const child = summary("child", { parent_thread_id: "parent", archived_at: "2026-01-01T00:00:00Z" });
    const pages = { pins: new Map([[childQueryIdentity("pins", "parent", "only"), [child]]]), all: new Map(), archive: new Map([[childQueryIdentity("archive", "parent", "only"), [child]]]) };
    const groups = sidebarGroups([parent], ["parent"], undefined, false, [], [parent], false, pages);
    expect(groups.find(group => group.key === "pins")).toBeUndefined();
    expect(groups.find(group => group.key === "archive")?.rows.map(row => row.summary.thread_id)).toContain("child");
  });

  it("does not infer All membership from stale child parent links outside the accepted page", () => {
    const rows = [summary("parent", { has_children: true }), summary("stale-child", { parent_thread_id: "parent" })];
    const pages = { pins: new Map(), all: new Map([[childQueryIdentity("all", "parent", "exclude"), []]]), archive: new Map() };
    const groups = sidebarGroups(rows, [], undefined, false, rows, [], false, pages);
    expect(groups.find(group => group.key === "all")?.rows.map(row => row.summary.thread_id)).toEqual(["parent"]);
  });

});
