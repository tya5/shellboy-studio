import { expect, test } from "vitest";
import { currentPane, fit, oneColumn, project, reduceArrangement, type Arrangement, type ArrangementAct } from "../src/arrangement";

const apply = (state: Arrangement, act: ArrangementAct) => reduceArrangement(state, undefined, act)!;
const first = oneColumn(["a", "b"], "b");
const split = apply(apply(first, { kind: "right", id: "c" }), { kind: "right", id: "d" });
const cut = (state: Arrangement) => [state.columns.map(({ panes: [pane] }) => pane.tabs), currentPane(state).selected];

test.each<[string, ArrangementAct, unknown]>([
  ["place at the saved anchor", { kind: "place", id: "e", anchor: 0 }, [[["a", "b", "e"], ["c"], ["d"]], "e"]],
  ["move to the saved anchor", { kind: "place", id: "c", anchor: 0 }, [[["a", "b", "c"], ["d"]], "c"]],
  ["place an existing tab without reordering", { kind: "place", id: "a", anchor: 0 }, [[["a", "b"], ["c"], ["d"]], "a"]],
  ["open right of the saved anchor", { kind: "right", id: "e", anchor: 0 }, [[["a", "b"], ["e"], ["c"], ["d"]], "e"]],
  ["move right without duplicating", { kind: "right", id: "d", anchor: 0 }, [[["a", "b"], ["d"], ["c"]], "d"]],
  ["a missing anchor changes nothing", { kind: "right", id: "e", anchor: 42 }, cut(split)],
  ["reveal in its own pane", { kind: "reveal", id: "a" }, [[["a", "b"], ["c"], ["d"]], "a"]],
  ["address choice replaces the current slot", { kind: "reveal", id: "e" }, [[["a", "b"], ["c"], ["e"]], "e"]],
  ["select a tab in its pane", { kind: "select", id: "c" }, [[["a", "b"], ["c"], ["d"]], "c"]],
  ["focus enters another pane without changing its selection", { kind: "focus", pane: 0 }, [[["a", "b"], ["c"], ["d"]], "b"]],
  ["close an unselected tab without changing current", { kind: "close", id: "a" }, [[["b"], ["c"], ["d"]], "d"]],
  ["close the current pane and use the previous pane", { kind: "close", id: "d" }, [[["a", "b"], ["c"]], "c"]],
  ["merge in column order and keep current", { kind: "merge" }, [[["a", "b", "c", "d"]], "d"]],
])("%s", (_, act, expected) => expect(cut(apply(split, act))).toEqual(expected));

test("closing the selected tab goes next then previous, and closing an emptied current pane goes next", () => {
  const three = oneColumn(["a", "b", "c"], "b");
  expect(cut(apply(three, { kind: "close", id: "b" }))).toEqual([[["a", "c"]], "c"]);
  expect(cut(apply(three, { kind: "close", id: "c" }))).toEqual([[["a", "b"]], "b"]);
  expect(cut(apply(apply(split, { kind: "focus", pane: 1 }), { kind: "close", id: "c" }))).toEqual([[["a", "b"], ["d"]], "d"]);
  const last = oneColumn(["a"], "a");
  expect(apply(last, { kind: "close", id: "a" })).toBe(last);
});

test("moving the only tab of a column drops its share before averaging", () => {
  const uneven = { ...split, columns: split.columns.map((column, i) => ({ ...column, share: [480, 919, 42][i]! })) };
  const moved = apply(uneven, { kind: "right", id: "d", anchor: 1 });
  expect(moved.columns.map(column => column.share)).toEqual([480, 919, (480 + 919) / 2]);
  expect(project(moved, 1400).map(column => Math.round(column.width))).toEqual([420, 555, 423]);
});

test.each<[number, string[][], string[]]>([
  [1262, [["a", "b"], ["c"], ["d"]], ["b", "c", "d"]],
  [1261, [["a", "b"], ["c", "d"]], ["b", "d"]],
  [841, [["a", "b"], ["c", "d"]], ["b", "d"]],
  [840, [["a", "b", "c", "d"]], ["d"]],
  [390, [["a", "b", "c", "d"]], ["d"]],
])("projects %s px without changing arrangement", (size, tabs, selection) => {
  const view = project(split, size);
  expect(view.map(column => column.tabs)).toEqual(tabs);
  expect(view.map(column => column.selected.selected)).toEqual(selection);
  expect(view.reduce((sum, column) => sum + column.width, view.length - 1)).toBeCloseTo(size);
  expect(project(apply(split, { kind: "focus", pane: 1 }), size).at(-1)?.selected.selected).toBe(size >= 1262 ? "d" : "c");
});

test.each<[number[], number, number[]]>([
  [[], 300, []], [[1], 390, [390]], [[1, 1], 840, [420, 420]],
  [[1, 3], 900, [420, 480]], [[1, 2, 7], 1400, [420, 420, 560]],
  [[480, 919, 699.5], 1398, [420, 555, 423]],
])("fits shares %j in %i usable pixels", (shares, size, expected) => expect(fit(shares, size).map(Math.round)).toEqual(expected));

test("committing a line move preserves the untouched width when a neighbour was clamped", () => {
  const state = { ...split, columns: split.columns.map((column, i) => ({ ...column, share: [1, 5, 5.8][i]! })) };
  const widths = (arrangement: Arrangement) => project(arrangement, 1502).map(column => column.width);
  widths(state).forEach((width, i) => expect(width).toBeCloseTo([420, 500, 580][i]!));
  const move = { kind: "resize", size: 1502, left: [0], right: [1], leftWidth: 450, rightWidth: 470 } as const;
  widths(apply(state, move)).forEach((width, i) => expect(width).toBeCloseTo([450, 470, 580][i]!));
  const belowMinimum = apply(state, { ...move, leftWidth: 419, rightWidth: 501 });
  expect(project(belowMinimum, move.size)).toEqual(project(state, move.size));
  const stale = apply(state, { ...move, size: 1001 });
  expect(project(stale, 1001)).toEqual(project(state, 1001));
});

test("committing a line move shares the folded group's allocation by its old proportions", () => {
  const state = { ...split, columns: split.columns.map((column, i) => ({ ...column, share: [1, 1, 3][i]! })) };
  const changed = apply(state, { kind: "resize", size: 1121, left: [0], right: [1, 2], leftWidth: 500, rightWidth: 620 });
  expect(changed.columns[2]!.share / changed.columns[1]!.share).toBeCloseTo(3);
  expect(project(changed, 1121).map(column => column.width)).toEqual([500, 620]);
});
