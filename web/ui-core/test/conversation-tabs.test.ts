import { expect, test } from "vitest";
import { ArrangementRecord } from "../src/arrangement-record";
import { appDocument, currentPane, oneColumn, project, reduceArrangement as apply, revealArrangementAddress } from "../src/arrangement";
import { parseRoute, routeEntryState } from "../src/route";
import { projectConversationTab } from "../src/conversation-tab-presentation";

import { translator } from "../src/i18n";

const strip = (state: ReturnType<typeof apply>) => state && { ids: currentPane(state).tabs, selected: currentPane(state).selected };
const directory = "/one";
const open = () => apply(apply(undefined, "a", { kind: "place", id: "b" }), "b", { kind: "place", id: "c" })!;

test("only explicit placement starts tabs, and it appends or selects without duplicating", () => {
  expect(apply(undefined, "a", { kind: "reveal", id: "b" })).toBeUndefined();
  expect(apply(undefined, undefined, { kind: "place", id: "b" })).toBeUndefined();
  expect(apply(undefined, "a", { kind: "place", id: "a" })).toBeUndefined();
  expect(strip(open())).toEqual({ ids: ["a", "b", "c"], selected: "c" });
  expect(strip(apply(open(), "c", { kind: "place", id: "a" }))).toEqual({ ids: ["a", "b", "c"], selected: "a" });
});

test("address replay selects or replaces, bare keeps selected, other routes park", () => {
  const tabs = open();
  expect(revealArrangementAddress(tabs, { view: "conversation" })).toEqual({ state: tabs, route: { view: "conversation", threadId: "c" } });
  expect(revealArrangementAddress(tabs, { view: "settings" })).toEqual({ state: tabs, route: { view: "settings" } });
  expect(revealArrangementAddress(tabs, { view: "enrolled", threadId: "a" }).state).toBe(tabs);
  expect(strip(revealArrangementAddress(tabs, { view: "conversation", threadId: "other" }).state)).toEqual({ ids: ["a", "b", "other"], selected: "other" });
  expect(strip(revealArrangementAddress(tabs, { view: "conversation", threadId: "a" }).state)).toEqual({ ids: ["a", "b", "c"], selected: "a" });
});

test("the page of no Thread stays one while only Apps are arranged", () => {
  const empty = { view: "conversation", empty: true } as const;
  const app = appDocument("board", ""), apps = oneColumn([app], app);
  expect(revealArrangementAddress(apps, empty)).toEqual({ state: apps, route: empty });
  expect(revealArrangementAddress(open(), empty).route).toEqual({ view: "conversation", threadId: "c" });
  expect(parseRoute("#/conversation", routeEntryState(empty))).toEqual(empty);
});

test("a Thread without a tab comes beside a shown App, and takes a shown Thread's place", () => {
  const app = appDocument("board", "");
  const shown = (threadId: string, state = apply(undefined, "a", { kind: "place", id: app })) => revealArrangementAddress(state, { view: "conversation", threadId }).state;
  expect(strip(shown("a"))).toEqual({ ids: ["a", app], selected: "a" });
  expect(strip(shown("b"))).toEqual({ ids: ["a", app, "b"], selected: "b" });
  expect(strip(shown("c", shown("b")))).toEqual({ ids: ["a", app, "c"], selected: "c" });
  expect(strip(shown("b", oneColumn([app], app)))).toEqual({ ids: [app, "b"], selected: "b" });
});

test("close leaves other selection alone, then chooses next else previous", () => {
  const tabs = open();
  expect(strip(apply(tabs, "c", { kind: "close", id: "a" }))).toEqual({ ids: ["b", "c"], selected: "c" });
  expect(strip(apply(tabs, "c", { kind: "close", id: "c" }))).toEqual({ ids: ["a", "b"], selected: "b" });
  expect(strip(apply(oneColumn(["a", "b", "c"], "b"), "b", { kind: "close", id: "b" }))).toEqual({ ids: ["a", "c"], selected: "c" });
});

const storage = () => {
  let value: string | null = null;
  return { getItem: () => value, setItem: (_: string, text: string) => { value = text; }, removeItem: () => { value = null; } };
};

test("only a matching confirmed directory restores a multi-tab record; closing to one removes it", () => {
  const disk = storage(), record = new ArrangementRecord(() => disk);
  record.write(directory, open());
  expect(record.read("/two")).toBeUndefined();
  expect(record.read(directory)).toEqual(open());
  record.write(directory, oneColumn(["b"], "b"));
  expect(disk.getItem()).toBeNull();
});

test.each(["{", "null", "[]", '{}', ...[
  { ids: "ab" }, { version: 2 }, { ids: ["a"] }, { ids: ["a", "a"] }, { ids: ["a", 1] },
  { ids: ["a", " "] }, { ids: ["a", "\ud800"] }, { ids: ["a", "\udc00"] }, { selected: "missing" }, { selected: null },
].map(bad => JSON.stringify({ version: 1, directory: "/one", ids: ["a", "b"], selected: "a", ...bad }))])("rejects invalid record %s", raw => {
  const disk = storage(); disk.setItem("", raw);
  expect(new ArrangementRecord(() => disk).read(directory)).toBeUndefined();
});

test("denied storage does not block address replay or the in-memory arrangement", () => {
  const inaccessible = new ArrangementRecord(() => { throw new Error("denied"); });
  expect(inaccessible.read(directory)).toBeUndefined();
  const tabs = open();
  expect(() => inaccessible.write(directory, tabs)).not.toThrow();
  expect(revealArrangementAddress(tabs, { view: "conversation" }).route.threadId).toBe("c");
});


test("a missing row is not deleted; a confirmed deletion is in the displayed name", () => {
  const t = translator("en");
  expect(projectConversationTab("missing", undefined, false, t, "en")).toMatchObject({ name: "missing", deleted: false, mark: undefined });
  expect(projectConversationTab("missing", undefined, true, t, "en")).toMatchObject({ name: "Deleted: missing", deleted: true, mark: undefined });
});

test("version 1 uses the existing directory and restores one column before applying the address", () => {
  const disk = storage();
  disk.setItem("", JSON.stringify({ version: 1, directory: directory, ids: ["a", "b"], selected: "b" }));
  const state = new ArrangementRecord(() => disk).read(directory);
  expect(state).toEqual(oneColumn(["a", "b"], "b"));
  expect(revealArrangementAddress(state, { view: "conversation" }).route.threadId).toBe("b");
});

test("version 3 restores both directions; version 2 leaves the address in charge", () => {
  const disk = storage(), record = new ArrangementRecord(() => disk);
  const state = apply(apply(open(), "c", { kind: "below", id: "d" }), "d", { kind: "right", id: "e" })!;
  const size = { width: 1101, height: 1001 };
  const line = project(state, size).lines.find(line => line.dimension === "row")!;
  const resized = apply(state, "e", { kind: "resize", size, line, beforeSize: 440 })!;
  const geometry = (arrangement: typeof state) => project(arrangement, size).panes
    .map(({ tabs, x, y, width, height }) => [tabs, x, y, width, height]);
  expect(geometry(resized)).not.toEqual(geometry(state));
  record.write(directory, resized);
  const raw = JSON.parse(disk.getItem()!);
  expect(raw.version).toBe(3);
  for (const [version, expected] of [[3, "d"], [2, undefined]] as const) {
    disk.setItem("", JSON.stringify({ ...raw, version }));
    const restored = record.read(directory);
    expect(restored && currentPane(apply(restored, "e", { kind: "close", id: "e" })!).selected).toBe(expected);
    if (restored) expect(geometry(restored)).toEqual(geometry(resized));
    if (version === 2) expect(revealArrangementAddress(restored, { view: "conversation", threadId: "from-address" }).route.threadId).toBe("from-address");
  }
});
