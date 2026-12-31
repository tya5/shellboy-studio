// Studio #734 cut 3: documents in the arrangement. An App can be a document beside Threads; the current Thread is the
// most recently current one that is visible, and only Threads are saved.
import { expect, test } from "vitest";
import { ArrangementRecord } from "../src/arrangement-record";
import { appDocument, arrangementIds, currentThreadPane, documentRoute, oneColumn, project, reduceArrangement, revealArrangementAddress, type Arrangement } from "../src/arrangement";

const app = appDocument("page-1"), other = appDocument("page-2");
// Threads a and b with an App between them (selected), and an App alone in a pane to the right (current).
const mixed = reduceArrangement(oneColumn(["a", app, "b"], app), undefined, { kind: "right", id: other })!;
const storage = () => {
  let value: string | null = null;
  return { getItem: () => value, setItem: (_: string, text: string) => { value = text; }, removeItem: () => { value = null; } };
};

test("the record holds Thread documents only, keeps its shape and version, and refuses an App key", () => {
  const disk = storage(), record = new ArrangementRecord(() => disk);
  record.write("/one", mixed);
  expect(JSON.parse(disk.getItem()!).version).toBe(3);
  const saved = record.read("/one")!;
  expect(arrangementIds(saved)).toEqual(["a", "b"]);
  expect(saved.columns.flatMap(column => column.panes.map(pane => pane.selected))).toEqual(["b"]);
  expect(saved.current).toBe(0);
  disk.setItem("", JSON.stringify({ version: 3, directory: "/one", ...mixed }));
  expect(record.read("/one")).toBeUndefined();
});

test("the current Thread is the most recently current visible one, and none while no Thread shows", () => {
  const threadBeside: Arrangement = reduceArrangement(mixed, undefined, { kind: "select", id: "a" })!;
  const appCurrent = reduceArrangement(threadBeside, undefined, { kind: "focus", pane: 1 })!;
  expect(currentThreadPane(appCurrent, project(appCurrent, { width: 1200, height: 800 }).panes)?.selected).toBe("a");
  // Folded to one column, the current App pane covers the Thread pane.
  expect(currentThreadPane(appCurrent, project(appCurrent, { width: 500, height: 800 }).panes)).toBeUndefined();
  expect(currentThreadPane(mixed, project(mixed, { width: 1200, height: 800 }).panes)).toBeUndefined();
});

test("an App's address adds its tab at the end of the current pane, selected, and the answer takes exactly the asking tab's place", () => {
  const asked = revealArrangementAddress(oneColumn(["a", "b"], "a"), { view: "conversation", appName: "page-1" }).state!;
  expect(arrangementIds(asked)).toEqual(["a", "b", appDocument("page-1")]);
  const elsewhere = reduceArrangement(asked, undefined, { kind: "select", id: "a" })!;
  const answered = reduceArrangement(elsewhere, undefined, { kind: "reveal", id: appDocument("page-1", "k=v"), replacing: appDocument("page-1") })!;
  expect(arrangementIds(answered)).toEqual(["a", "b", appDocument("page-1", "k=v")]);
  expect(answered.columns[0]!.panes[0]!.selected).toBe(appDocument("page-1", "k=v"));
  // Beside the Thread shown, and alone with none: no Thread is made up for it.
  expect(arrangementIds(revealArrangementAddress(undefined, { view: "conversation", appName: "page-1" }, "a").state)).toEqual(["a", appDocument("page-1")]);
  expect(arrangementIds(revealArrangementAddress(undefined, { view: "conversation", appName: "page-1" }).state)).toEqual([appDocument("page-1")]);
  // A bare Conversation names the shown document by its own address.
  expect(revealArrangementAddress(answered, { view: "conversation" }).route).toEqual({ view: "conversation", appName: "page-1", appQuery: "k=v" });
  // An unreadable address stays unreadable when its tab is shown again.
  expect(documentRoute(appDocument("page-1", "%"))).toEqual({ view: "conversation", appName: "page-1", appQuery: "%", appRouteInvalid: true });
});
