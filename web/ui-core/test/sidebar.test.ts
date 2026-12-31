import { fixtureThread } from "../../data/test/read-session";
import { signal } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import { fixtureModel, settle } from "./fixture";
import { activeCursor, summary } from "../../data/test/harness";
import { childPageKey, type ChildPageState, type ListedMember } from "../../data/src/store";
import { listedMember } from "../../data/src/store-index";
import { canCreateFirstThread, firstSidebarThread, sidebarTree, type SidebarOccurrence } from "../src/sidebar";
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
  const options = { pages, awaiting: [], ancestry: [], pinSet: true, pins: [parent], pinIds: ["parent"], listed: [parent, first, second], archived: [], flat: false, visible: true, closed: [], allMore: false, archiveMore: true };
  const result = sidebarTree({ ...options, open: [key("pins", "parent"), key("all", "parent"), key("all", "parent", "nested")] });
  expect(result.groups.map(band => band.key)).toEqual(["pins", "all", "archive"]);
  expect(result.groups[1]?.roots.map(node => node.member.thread_id)).toEqual(["first", "second"]);
  expect(result.groups[0]?.roots[0]?.children.map(node => node.member.thread_id)).toEqual(["nested"]);
  expect([...result.demand.keys()]).toEqual([childPageKey("parent", "exclude")]);
  expect([...sidebarTree({ ...options, open: [key("all", "parent", "nested")] }).demand]).toEqual([]);
  const archived = summary("parent", { archived_at: "now" });
  const flat = sidebarTree({ ...options, listed: [parent, first, nested, second], pins: [archived], archived: [archived], flat: true, open: [key("all", "parent")] });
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
  expect(threadAttention(row)).toEqual({ status: "running", category: { mark: "running", word: "status.running" }, attention, awaiting });
  expect(projectThread(row)).toMatchObject({ awaiting, attention });
  const awaitingChild = sidebarTree({ pages: new Map(), awaiting: [summary("t", { parent_thread_id: "p", ...extra })], ancestry: [], pinSet: true, pins: [], pinIds: [], listed: [summary("p", { has_children: true })],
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
  const tree = sidebarTree({ pages, totals, awaiting: [], ancestry: [], pinSet: true, pins: [], pinIds: [], listed: [parent], archived: [], flat: false, visible: true, closed: [],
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
  const tree = sidebarTree({ pages: new Map(), awaiting: [asking], ancestry: [], pinSet: true, pins: [], pinIds: [], listed: [parent, quietParent, leaf], archived: [], flat: false, visible: true, closed: [],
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
  const tree = sidebarTree({ pages: new Map(), awaiting: rows.filter(row => awaitingIds.some(id => id === row.thread_id)), ancestry: [], pinSet: true, pins: [], pinIds: [],
    listed: archived_at === undefined ? [parent] : [], archived: archived_at === undefined ? [] : [parent], flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(tree.groups.find(group => group.key === band)!.roots[0]).toMatchObject({ member: { thread_id: "parent" }, awaiting, urgency });
});

// Studio issue 587, should 4: a question of any descendant marks the folded root when its chain of parents is known.
it.each([
  ["a grandchild whose parent row is known", true, { count: 1, exact: false }, "awaiting"],
  ["a grandchild whose parent row is unknown: the walk ends", false, { count: 0, exact: false }, undefined],
] as const)("a folded root's mark: %s", (_, middleKnown, awaiting, urgency) => {
  const root = summary("root", { has_children: true });
  const middle = summary("middle", { parent_thread_id: "root", has_children: true });
  const asking = summary("asking", { parent_thread_id: "middle", awaiting_named_count: 1 });
  const tree = sidebarTree({ pages: new Map(), awaiting: [asking], ancestry: middleKnown ? [middle] : [], pinSet: true, pins: [], pinIds: [],
    listed: [root], archived: [], flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(tree.groups.find(group => group.key === "all")!.roots[0]).toMatchObject({ member: { thread_id: "root" }, awaiting, urgency });
});

// Studio issue 587, should 4 of REVISE-2: a parent marks only what opening it can show.
it.each([
  ["an archived link", { archived_at: "2026-12-01T00:00:00Z" }],
  ["a pinned link", { tags: ["pin"] }],
] as const)("a folded root's mark: the walk ends at %s", (_, link) => {
  const root = summary("root", { has_children: true });
  const middle = summary("middle", { parent_thread_id: "root", has_children: true, ...link });
  // The question is live in both cases: only its link is shown in another band.
  const asking = summary("asking", { parent_thread_id: "middle", awaiting_named_count: 1 });
  const pinned = "tags" in link ? [listedMember(middle)] : [];
  const tree = sidebarTree({ pages: new Map(), awaiting: [asking].map(listedMember), ancestry: [listedMember(middle)], pinSet: true,
    pins: pinned, pinIds: pinned.map(row => row.thread_id), listed: [listedMember(root)], archived: [], flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(tree.groups.find(group => group.key === "all")!.roots[0]).toMatchObject({ member: { thread_id: "root" }, awaiting: { count: 0 }, urgency: undefined });
  // The pinned link is a root of Pinned: there it marks, since opening it shows the question.
  if (pinned.length) expect(tree.groups.find(group => group.key === "pins")!.roots[0]).toMatchObject({ member: { thread_id: "middle" }, urgency: "awaiting" });
});

it("counts an awaiting descendant once, shown in the branch or known by its chain", () => {
  const root = summary("root", { has_children: true });
  const middle = summary("middle", { parent_thread_id: "root", has_children: true, awaiting_named_count: 1 });
  const asking = summary("asking", { parent_thread_id: "middle", awaiting_named_count: 1 });
  const pages = new Map([[childPageKey("root", "exclude"), { rows: [middle], loaded: true, partial: false } as unknown as ChildPageState]]);
  const tree = sidebarTree({ pages, awaiting: [middle, asking], ancestry: [], pinSet: true, pins: [], pinIds: [],
    listed: [root], archived: [], flat: false, visible: true, closed: [], open: [JSON.stringify(["all", "root"])], allMore: false, archiveMore: false });
  const shown = tree.groups.find(group => group.key === "all")!.roots[0]!;
  expect(shown.children.map(child => child.member.thread_id)).toEqual(["middle"]);
  expect([shown.awaiting.count, shown.children[0]!.awaiting.count]).toEqual([2, 1]);
});

it("keeps a live child's mark off a parent that is in Archive", () => {
  const parent = summary("parent", { has_children: true, archived_at: "2026-12-01T00:00:00Z" });
  const tree = sidebarTree({ pages: new Map(), awaiting: [summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1 })], ancestry: [], pinSet: true, pins: [], pinIds: [],
    listed: [], archived: [parent], flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  expect(tree.groups.find(group => group.key === "archive")!.roots[0]!.awaiting.count).toBe(0);
});

it("names the sidebar's first Thread in the order the bands are shown, and only once the bands can answer", () => {
  type Band = { members?: ListedMember[]; complete?: boolean; error?: unknown };
  const data = (pins: ListedMember[] | "pending" | "failed", list: Band, archive: Band = { members: [], complete: true }) => {
    const rows = Array.isArray(pins) ? pins : [];
    return { pinnedMembership: signal(rows), pinnedThreadIds: signal(rows.map(row => row.thread_id)), pinSetAccepted: signal(Array.isArray(pins)),
      pinnedError: signal(pins === "failed" ? { kind: "owner", code: "io_failed", diagnosticText: "" } : undefined),
      listMembership: signal(list), archiveMembership: signal(archive) } as unknown as Parameters<typeof firstSidebarThread>[0];
  };
  const member = (id: string, extra: Record<string, unknown> = {}) => listedMember(summary(id, extra));
  const pinned = member("pinned", { tags: ["pin"] });
  const archived = member("archived", { archived_at: "2026-12-22T00:00:00Z" });
  const all = (rows: ListedMember[], complete = true) => ({ members: rows, complete });
  // Studio issue 587: All's rows are its roots read; the pinned Thread is listed there too but shows in Pinned.
  expect(firstSidebarThread(data([pinned], all([pinned, member("root"), member("older")]), all([archived])))).toBe("pinned");
  expect(firstSidebarThread(data([pinned], all([pinned, member("root"), member("older")]), all([archived])), new Set(["pinned", "root"]))).toBe("older");
  expect(firstSidebarThread(data([], all([member("root")]), all([archived])), new Set(["root"]))).toBe("archived");
  // No answer while the pin set is neither accepted nor failed, even with All shown; a failed pin read lets All
  // answer, where a tagged row is in no band.
  expect(firstSidebarThread(data("pending", all([pinned, member("root")])))).toBeUndefined();
  expect(firstSidebarThread(data("failed", all([pinned, member("root")])))).toBe("root");
  // Every root pinned and the pin read failed: All has rows, so Archive does not answer; the pin line's Retry does.
  expect(firstSidebarThread(data("failed", all([pinned]), all([archived])))).toBeUndefined();
  // All not accepted yet, or failed before it was accepted: no answer.
  expect(firstSidebarThread(data([], {}))).toBeUndefined();
  expect(firstSidebarThread(data([], { error: { kind: "owner" } }))).toBeUndefined();
  // Archive counts only when All is complete and has no row but deleted ones, and once Archive is accepted.
  expect(firstSidebarThread(data([], all([], false), all([archived])))).toBeUndefined();
  expect(firstSidebarThread(data([], all([]), {}))).toBeUndefined();
  expect(firstSidebarThread(data([], all([]), all([archived])))).toBe("archived");
  // Every band answered and none has a row: there is none.
  expect(firstSidebarThread(data([], all([]), all([])))).toBeNull();
});

it("requires the live empty decision from both unfiltered bands, not the held empty rows", () => {
  const empty = { members: [], complete: true, filter: {}, emptyAllowed: true };
  const data = (list = empty, archive = empty) => ({
    listMembership: signal(list), archiveMembership: signal(archive),
    pinSetAccepted: signal(true), pinnedError: signal(undefined),
    pinnedMembership: signal([]), pinnedThreadIds: signal([]),
  }) as unknown as Parameters<typeof canCreateFirstThread>[0];
  expect(canCreateFirstThread(data())).toBe(true);
  expect(canCreateFirstThread(data({ ...empty, emptyAllowed: false }))).toBe(false);
  expect(canCreateFirstThread(data(empty, { ...empty, emptyAllowed: false }))).toBe(false);
  expect(canCreateFirstThread(data({ ...empty, filter: { query: "no match" } }))).toBe(false);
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

  it("places every Thread once, at its parent, and loading more pages moves no row", async () => {
    const f = await fixtureModel({ capabilities: ["history.window", "thread.tags"], configure(db) {
      db.threads = Object.fromEntries(threads.map(([id, extra]) => [id, summary(id, extra)]));
    } });
    try {
      const list = f.data.trackThreadList();
      await settle(f.t, f.db);
      const handles = new Map<string, { close(): void }>();
      const open = new Set<string>();
      const tree = () => sidebarTree({ pages: f.data.childLists.value, totals: f.data.childTotals.value, awaiting: [], ancestry: [],
        pins: f.data.pinnedMembership.value, pinIds: f.data.pinnedThreadIds.value, pinSet: f.data.pinSetAccepted.value,
        listed: f.data.listMembership.value.members ?? [], archived: f.data.archiveMembership.value.members ?? [],
        flat: false, visible: true, closed: [], open: [...open], allMore: f.data.threadList.value.nextCursor !== undefined,
        archiveMore: f.data.archivedList.value.nextCursor !== undefined });
      // Open every parent, as a person would, until no new branch or read appears.
      const expand = async () => {
        for (let round = 0; round < 10; round++) {
          const before = open.size + handles.size;
          const walk = (nodes: SidebarOccurrence[]) => nodes.forEach(node => { if (node.childAvailable) open.add(node.occurrence); walk(node.children); });
          tree().groups.forEach(group => walk(group.roots));
          for (const [key, query] of tree().demand) if (!handles.has(key)) handles.set(key, f.data.trackParentChildren(f.data.threadContext(query.parent), query.archiveMode));
          await settle(f.t, f.db);
          if (open.size + handles.size === before) break;
        }
        const shown = new Map<string, string[]>();
        const collect = (nodes: SidebarOccurrence[]) => nodes.forEach(node => { shown.set(node.member.thread_id, [...shown.get(node.member.thread_id) ?? [], node.occurrence]); collect(node.children); });
        const groups = tree().groups;
        groups.forEach(group => collect(group.roots));
        return { shown, groups };
      };
      const first = await expand();
      expect(f.data.threadList.value.nextCursor).toBeDefined();
      for (const [id, occurrences] of first.shown) expect([id, occurrences]).toEqual([id, [expected.get(id)]]);
      // The reported case: the pinned parent's new child is not a top-level row of All on the first page.
      expect(first.shown.get("childOfPinned")).toEqual([JSON.stringify(["pins", "pinnedParent", "childOfPinned"])]);
      const all = first.groups.find(group => group.key === "all")!;
      expect([all.count, all.partial]).toEqual([all.roots.length, true]);
      while (f.data.canLoadMoreThreads()) { const more = f.data.readThreadListAction("main", "more"); await settle(f.t, f.db); await more; }
      const last = await expand();
      expect([...last.shown].sort()).toEqual([...expected].map(([id, place]) => [id, [place]]).sort());
      // "Threads: N" counts each band's top-level rows.
      expect(last.groups.map(group => [group.key, group.count, group.partial])).toEqual([["pins", 2, false], ["all", fillers.length + 3, false], ["archive", 2, false]]);
      for (const handle of handles.values()) handle.close();
      list.close();
    } finally { f.model.dispose(); f.data.stop(); }
  });
});

// Studio issue 587, row 3: pinned or not is one fact, the accepted pin set; before the first set, the row's own tag.
it.each([
  ["no pin set yet, tagged", false, [], ["pin"], [], []],
  ["no pin set yet, untagged", false, [], [], [], ["t"]],
  ["a set without it, newly tagged", true, [], ["pin"], [], ["t"]],
  ["a set with it, tag already gone", true, ["t"], [], ["t"], []],
  ["a set with it", true, ["t"], ["pin"], ["t"], []],
] as const)("the pin set decides All: %s", (_, pinSet, pinIds, tags, pinnedBand, allBand) => {
  const row = listedMember(summary("t", { tags: [...tags] }));
  const tree = sidebarTree({ pages: new Map(), awaiting: [], ancestry: [], pinSet, pins: pinIds.length ? [row] : [], pinIds: [...pinIds], listed: [row], archived: [],
    flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  const band = (key: string) => tree.groups.find(group => group.key === key)?.roots.map(node => node.member.thread_id) ?? [];
  expect([band("pins"), band("all")]).toEqual([pinnedBand, allBand]);
});

it("keeps a newly pinned Thread in All while its pin read fails, then moves it in one step (Studio issue 587)", async () => {
  let refusePins = false;
  const f = await fixtureModel({ capabilities: ["history.window", "thread.tags"], configure(db) {
    db.threads = { kept: summary("kept", { tags: ["pin"] }), plain: summary("plain") };
    const answer = db.answer.bind(db);
    db.answer = call => (refusePins && call.command === "thread.list" && (call.args as { tags?: string[] }).tags?.includes("pin")
      ? { ok: false, error: { code: "busy", message: "busy" } } : answer(call)) as ReturnType<typeof answer>;
  } });
  try {
    const list = f.data.trackThreadList();
    await settle(f.t, f.db);
    const bands = () => {
      const tree = sidebarTree({ pages: new Map(), awaiting: [], ancestry: [], pinSet: f.data.pinSetAccepted.value, pins: f.data.pinnedMembership.value,
        pinIds: f.data.pinnedThreadIds.value, listed: f.data.listMembership.value.members ?? [], archived: [], flat: false, visible: true, closed: [], open: [],
        allMore: false, archiveMore: false });
      return Object.fromEntries(tree.groups.map(group => [group.key, group.roots.map(node => node.member.thread_id)]));
    };
    expect(bands()).toEqual({ pins: ["kept"], all: ["plain"] });
    refusePins = true;
    f.db.threads.plain = summary("plain", { tags: ["pin"] });
    f.t.push({ t: "changed", thread_ids: ["plain"], list: true, config_changed: false });
    await settle(f.t, f.db).catch(() => undefined);
    expect(f.data.threadList.value.acceptedRows?.find(row => row.thread_id === "plain")?.tags).toEqual(["pin"]);
    expect(f.data.pinnedError.value).toBeDefined();
    expect(bands()).toEqual({ pins: ["kept"], all: ["plain"] });
    refusePins = false;
    f.t.push({ t: "changed", thread_ids: ["plain"], list: true, config_changed: false });
    await settle(f.t, f.db);
    expect(bands()).toEqual({ pins: ["kept", "plain"], all: [] });
    list.close();
  } finally { f.model.dispose(); f.data.stop(); }
});

it("reveals a quiet grandchild by reading its missing ancestors by ID, one level at a time (Studio issue 587)", () => {
  const root = summary("root", { has_children: true });
  const middle = summary("middle", { parent_thread_id: "root", has_children: true });
  const leaf = summary("leaf", { parent_thread_id: "middle" });
  const page = (parent: string, rows: ReturnType<typeof summary>[]): ChildPageState => ({ parent: fixtureThread(parent), rows, items: rows.map(row => row.thread_id), loaded: true,
    loading: false, stale: false, loadingMore: false, error: undefined, nextCursor: undefined, partial: false });
  const tree = (rows: ReturnType<typeof summary>[], pages = new Map<string, ChildPageState>()) => sidebarTree({ pages, awaiting: [],
    ancestry: rows, pinSet: true, pins: [], pinIds: [], listed: [root], archived: [], flat: false, visible: true,
    closed: [], open: [], selected: "leaf", allMore: false, archiveMore: false });
  // Only the open Thread's row is known: its parent is read, nothing above it yet.
  expect(tree([leaf])).toMatchObject({ revealRead: ["middle"], revealParents: [] });
  // The parent arrived by ID: the root is All's own row, so nothing more is read and the path opens.
  expect(tree([leaf, middle])).toMatchObject({ revealRead: ["middle"], revealBands: ["all"],
    revealParents: [JSON.stringify(["all", "root", "middle"]), JSON.stringify(["all", "root"])] });
  // Once the root's child page holds the parent, no read by ID remains.
  expect(tree([leaf, middle], new Map([[childPageKey("root", "exclude"), page("root", [middle])]])).revealRead).toEqual([]);
});

// Studio issue 587: a child of a folded parent is on no list, yet the first fact the tab accepts about it seeds its mark.
// Core commits a run's start and its end separately; each change carries the row image.
it("marks a folded parent's quiet child unread when its run starts and ends while folded", async () => {
  let records: { thread: string; node: string | null; manual: boolean }[] = [];
  const end = (node_id: string) => ({ node_id, ended_at: "2026-12-23T00:00:00Z" });
  const f = await fixtureModel({ unreadPreferences: { marks: () => records, update: change => { records = change(records); }, visible: () => true }, configure(db) {
    db.threads = { child: summary("child", { parent_thread_id: "parent", last_end_message: end("a") }), parent: summary("parent", { has_children: true }) };
  } });
  const image = (seq: number, row: Record<string, unknown>, active: boolean) => f.t.push({ t: "changed", list: true, config_changed: false, thread_ids: ["child"],
    summaries: { from: activeCursor(seq - 1), to: activeCursor(seq), changes: [{ thread_id: "child", seq, summary: { ...row, active } }] } });
  try {
    const list = f.data.trackThreadList();
    await settle(f.t, f.db);
    expect(f.data.threadList.value.acceptedRows?.map(row => row.thread_id)).toEqual(["parent"]);
    expect(f.data.threadRows.value.has("child")).toBe(false);
    f.db.threads.child = summary("child", { parent_thread_id: "parent", activity: "running", last_end_message: end("a") });
    image(1, f.db.threads.child, true);
    await settle(f.t, f.db);
    f.db.threads.child = summary("child", { parent_thread_id: "parent", last_end_message: end("b") });
    image(2, f.db.threads.child, false);
    await settle(f.t, f.db);
    // The parent opens only now.
    const page = f.data.trackParentChildren(f.data.threadContext("parent"), "exclude");
    await settle(f.t, f.db);
    const child = f.data.childLists.value.get(childPageKey("parent", "exclude"))?.rows.find(row => row.thread_id === "child");
    expect(child?.last_end_message?.node_id).toBe("b");
    expect(f.model.sidebarUnread(child!)).toBe(true);
    page.close(); list.close();
  } finally { f.model.dispose(); f.data.stop(); }
});

it.each([false, true])("numbers a read Retry, retained children, and any More in one group (partial: %s)", partial => {
  const parent = summary("parent", { has_children: true });
  const child = summary("child", { parent_thread_id: "parent" });
  const page: ChildPageState = { parent: fixtureThread("parent"), rows: [child], items: ["child"], loaded: true,
    loading: false, loadingMore: false, stale: true, partial, nextCursor: partial ? "next" : undefined,
    action: partial ? "more" : undefined, error: { kind: "owner", code: "io_failed", diagnosticText: "Refused" } };
  const tree = sidebarTree({ pages: new Map([[childPageKey("parent", "exclude"), page]]), awaiting: [], ancestry: [],
    pinSet: true, pins: [], pinIds: [], listed: [parent], archived: [], flat: false, visible: true,
    closed: [], open: [JSON.stringify(["all", "parent"])], allMore: false, archiveMore: false });
  const group = tree.groups.find(band => band.key === "all")!.roots[0]!;
  const setsize = partial ? -1 : 2;
  expect(group.readRetryPosition).toEqual({ posinset: 1, setsize });
  expect(group.children[0]?.position).toEqual({ posinset: 2, setsize });
  expect(group.footerPosition).toEqual(partial ? { posinset: 3, setsize } : undefined);
});
