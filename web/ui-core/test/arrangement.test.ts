import { expect, test } from "vitest";
import { currentPane, fit, offersSplit, oneColumn, project, reduceArrangement, type Arrangement, type ArrangementAct, type ArrangementSize } from "../src/arrangement";

const apply = (state: Arrangement, act: ArrangementAct) => reduceArrangement(state, undefined, act)!;
const view = (state: Arrangement, width: number, height = 800) => project(state, { width, height }).panes;
const first = oneColumn(["a", "b"], "b");
const split = apply(apply(first, { kind: "right", id: "c" }), { kind: "right", id: "d" });
const cut = (state: Arrangement) => [state.columns.flatMap(column => column.panes.map(pane => pane.tabs)), currentPane(state).selected];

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
  expect(view(apply(last, { kind: "close", id: "a" }), 390).map(({ tabs, selected }) => [tabs, selected.selected])).toEqual([[["a"], "a"]]);
});

test("moving the only tab of a column drops its share before averaging", () => {
  const uneven = { ...split, columns: split.columns.map((column, i) => ({ ...column, share: [480, 919, 42][i]! })) };
  const moved = apply(uneven, { kind: "right", id: "d", anchor: 1 });
  expect(view(moved, 1400).map(column => Math.round(column.width))).toEqual([420, 555, 423]);
});

test.each<[number, string[][], string[]]>([
  [1262, [["a", "b"], ["c"], ["d"]], ["b", "c", "d"]],
  [1261, [["a", "b"], ["c", "d"]], ["b", "d"]],
  [841, [["a", "b"], ["c", "d"]], ["b", "d"]],
  [840, [["a", "b", "c", "d"]], ["d"]],
  [390, [["a", "b", "c", "d"]], ["d"]],
])("projects %s px without changing arrangement", (size, tabs, selection) => {
  const shown = view(split, size);
  expect(shown.map(column => column.tabs)).toEqual(tabs);
  expect(shown.map(column => column.selected.selected)).toEqual(selection);
  expect(shown.reduce((sum, column) => sum + column.width, shown.length - 1)).toBeCloseTo(size);
  expect(view(apply(split, { kind: "focus", pane: 1 }), size).at(-1)?.selected.selected).toBe(size >= 1262 ? "d" : "c");
});

test.each<[number[], number, number[]]>([
  [[], 300, []], [[1], 390, [390]], [[1, 1], 840, [420, 420]],
  [[1, 3], 900, [420, 480]], [[1, 2, 7], 1400, [420, 420, 560]],
  [[480, 919, 699.5], 1398, [420, 555, 423]],
])("fits shares %j in %i usable pixels", (shares, size, expected) => expect(fit(shares, size).map(Math.round)).toEqual(expected));

function moveLine(state: Arrangement, size: ArrangementSize, dimension: "row" | "column", beforeSize: number) {
  const line = project(state, size).lines.find(line => line.dimension === dimension)!;
  return apply(state, { kind: "resize", size, line, beforeSize });
}

test.each([
  { dimension: "column", size: { width: 1502, height: 800 }, shares: [1, 5, 5.8], start: [420, 500, 580], moved: [450, 470, 580], min: 420 },
  { dimension: "row", size: { width: 800, height: 1502 }, shares: [1, 5, 6], start: [400, 500, 600], moved: [430, 470, 600], min: 400 },
] as const)("$dimension line keeps the preview allocation with a clamped neighbour", ({ dimension, size, shares, start, moved, min }) => {
  const stack = apply(apply(first, { kind: "below", id: "c" }), { kind: "below", id: "d" });
  const state = dimension === "column" ? { ...split, columns: split.columns.map((column, i) => ({ ...column, share: shares[i]! })) }
    : { ...stack, columns: stack.columns.map(column => ({ ...column, panes: column.panes.map((pane, i) => ({ ...pane, share: shares[i]! })) })) };
  const lengths = (state: Arrangement) => project(state, size).panes.map(rect => Math.round(dimension === "column" ? rect.width : rect.height));
  expect(lengths(state)).toEqual(start);
  expect(lengths(moveLine(state, size, dimension, min + 30))).toEqual(moved);
  expect(lengths(moveLine(state, size, dimension, min - 1))).toEqual(start);
});

test.each(["column", "row"] as const)("%s resize preserves hidden shares in their former proportion", dimension => {
  const stack = apply(apply(first, { kind: "below", id: "c" }), { kind: "below", id: "d" });
  const state = dimension === "column" ? { ...split, columns: split.columns.map((column, i) => ({ ...column, share: [1, 1, 3][i]! })) }
    : { ...stack, columns: stack.columns.map(column => ({ ...column, panes: column.panes.map((pane, i) => ({ ...pane, share: [1, 1, 3][i]! })) })) };
  const size = { width: dimension === "column" ? 1121 : 800, height: dimension === "row" ? 1121 : 800 };
  const allocations = (state: Arrangement, size: ArrangementSize) => project(state, size).panes.map(rect => Math.round(dimension === "column" ? rect.width : rect.height));
  const changed = moveLine(state, size, dimension, 500);
  expect(allocations(changed, size)).toEqual([500, 620]);
  const [, second, third] = allocations(changed, { width: dimension === "column" ? 4002 : 800, height: dimension === "row" ? 4002 : 800 });
  expect(third! / second!).toBeCloseTo(3, 2);
  const stale = project(state, size).lines[0]!;
  const narrower = { width: 800, height: 800 };
  expect(allocations(apply(state, { kind: "resize", size: narrower, line: stale, beforeSize: 500 }), narrower)).toEqual(allocations(state, narrower));
});

const six = (["b", "c", "d", "e", "f"] as const).reduce((state, id) => apply(state,
  { kind: id === "c" || id === "e" ? "right" : "below", id }), oneColumn(["a"], "a"));

test.each([
  [1262, 801, "a/b|c/d|e/f", "abcdef", "r+r+r+", 2],
  [1261, 801, "a/b|c/def", "abcf", "r+r-", 1],
  [841, 800, "ab|cdef", "bf", "", 1],
  [840, 800, "abcdef", "f", "", 0],
  [840, 801, "a/bcdef", "af", "r-", 0],
  [841, 800, "ab|cdef", "bf", "", 1],
  [841, 801, "a/b|c/def", "abcf", "r+r-", 1],
  [1262, 801, "a/b|c/d|e/f", "abcdef", "r+r+r+", 2],
] as const)("%i by %i projects %s without changing the arrangement", (width, height, strips, selections, rows, columns) => {
  const projection = project(six, { width, height });
  const byColumn = [...new Set(projection.panes.map(rect => rect.column))].map(column => projection.panes.filter(rect => rect.column === column));
  expect(byColumn.map(panes => panes.map(rect => rect.tabs.join("")).join("/")).join("|")).toBe(strips);
  expect(projection.panes.map(rect => rect.selected.selected).join("")).toBe(selections);
  const vertical = projection.lines.filter(line => line.dimension === "column");
  const horizontal = projection.lines.filter(line => line.dimension === "row");
  expect(vertical).toHaveLength(columns);
  expect(horizontal.map(line => line.adjustable ? "r+" : "r-").join("")).toBe(rows);
  let x = 0;
  for (const [column, panes] of byColumn.entries()) {
    let y = 0;
    for (const [row, rect] of panes.entries()) {
      expect(rect.x).toBeCloseTo(x);
      expect(rect.y).toBeCloseTo(y);
      y += rect.height;
      if (row + 1 < panes.length) {
        expect(rect.height).toBeGreaterThanOrEqual(400);
        expect(horizontal.find(line => line.x === rect.x && line.y === y)).toMatchObject({ width: rect.width, height: 1 });
        y++;
      }
    }
    expect(y).toBeCloseTo(height);
    x += panes[0]!.width;
    if (column < columns) { expect(vertical[column]).toMatchObject({ x, y: 0, width: 1, height }); x++; }
  }
  expect(x).toBeCloseTo(width);
});

test("stacked columns normalize height shares before summing folded rows", () => {
  const unequal = { ...six, columns: six.columns.map((column, i) => ({ ...column,
    panes: column.panes.map(pane => ({ ...pane, share: i === 0 ? 9 : 1 })) })) };
  const size = { width: 800, height: 3602 };
  const heights = (state: Arrangement) => project(state, size).panes.map(rect => rect.height);
  expect(heights(unequal)).toEqual(heights(six));
  expect(heights(moveLine(unequal, size, "row", 800))).toEqual(heights(unequal));
});

test.each<[string, ArrangementAct, string, string]>([
  ["open below the captured anchor", { kind: "below", id: "g", anchor: 0 }, "a/g/b|c/d|e/f", "g"],
  ["move across columns", { kind: "below", id: "f", anchor: 1 }, "a/b/f|c/d|e", "f"],
  ["empty a source column", { kind: "below", id: "f", anchor: 3 }, "a/b|c/d/f", "f"],
  ["close the current row and use the next in column order", { kind: "close", id: "b" }, "a|c/d|e/f", "c"],
  ["close another row and keep current", { kind: "close", id: "a" }, "b|c/d|e/f", "b"],
  ["merge column then row order", { kind: "merge" }, "abcdef", "b"],
])("%s", (name, act, strips, current) => {
  const initial = name === "empty a source column" ? apply(six, { kind: "close", id: "e" }) : apply(six, { kind: "focus", pane: 1 });
  const state = apply(initial, act);
  const shown = view(state, 2000, 1800);
  const columns = [...new Set(shown.map(rect => rect.column))];
  expect(columns.map(column => shown.filter(rect => rect.column === column).map(rect => rect.tabs.join("")).join("/")).join("|")).toBe(strips);
  expect(currentPane(state).selected).toBe(current);
});

test("moving the only tab below its neighbour drops its height share before averaging", () => {
  const state = apply(oneColumn(["a"], "a"), { kind: "below", id: "b" });
  const unequal = { ...state, columns: state.columns.map(column => ({ ...column, panes: column.panes.map((pane, i) => ({ ...pane, share: i === 0 ? 6 : 2 })) })) };
  const moved = apply(unequal, { kind: "below", id: "a", anchor: 1 });
  expect(view(moved, 900, 2001).map(rect => [rect.selected.selected, rect.height])).toEqual([["b", 1000], ["a", 1000]]);
});

test.each([
  ["below", "g", 0, 1262, 801, false],
  ["below", "g", 0, 1262, 1202, true],
  ["below", "a", 0, 1262, 1202, false],
  ["below", "g", 0, 1262, 800, false],
  ["right", "g", 0, 1262, 1202, false],
  ["right", "g", 0, 1683, 1202, true],
] as const)("offers %s of %s at %i for %i by %i: %s", (direction, id, anchor, width, height, expected) => {
  const moved = apply(six, { kind: direction, id, anchor });
  expect(offersSplit(six, moved, anchor, direction, { width, height })).toBe(expected);
});
