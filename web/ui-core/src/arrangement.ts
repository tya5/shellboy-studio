import type { Route } from "./route";


export type Pane = Readonly<{ key: number; tabs: readonly string[]; selected: string }>;
export type Column = Readonly<{ panes: readonly [Pane]; share: number }>;
export type Arrangement = Readonly<{
  columns: readonly Column[];
  current: number;
  activation: readonly number[]; // Most recently activated first.
  nextKey: number;
  split?: true;
}>;

export type ArrangementAct =
  | { kind: "place" | "right"; id: string; anchor?: number }
  | { kind: "reveal" | "select" | "close"; id: string }
  | { kind: "focus"; pane: number }
  | { kind: "merge" }
  | { kind: "resize"; size: number; left: readonly number[]; right: readonly number[]; leftWidth: number; rightWidth: number };

const paneOf = (column: Column) => column.panes[0];
const columnFor = (state: Arrangement, key: number) => state.columns.find(column => paneOf(column).key === key);
export const currentPane = (state: Arrangement) => paneOf(columnFor(state, state.current)!);
export const arrangementIds = (state: Arrangement | undefined) => state?.columns.flatMap(column => paneOf(column).tabs) ?? [];

export function oneColumn(tabs: readonly string[], selected: string): Arrangement {
  return { columns: [{ panes: [{ key: 0, tabs, selected }], share: 1 }], current: 0, activation: [0], nextKey: 1 };
}

function activate(state: Arrangement, key: number): Arrangement {
  return state.current === key ? state : { ...state, current: key, activation: [key, ...state.activation.filter(id => id !== key)] };
}

function replacePane(state: Arrangement, pane: Pane): Arrangement {
  return { ...state, columns: state.columns.map(column => paneOf(column).key === pane.key ? { ...column, panes: [pane] } : column) };
}

function close(state: Arrangement, pane: Pane, id: string): Arrangement {
  const index = pane.tabs.indexOf(id);
  if (pane.tabs.length > 1) return replacePane(state, {
    ...pane, tabs: pane.tabs.filter(tab => tab !== id),
    selected: pane.selected === id ? (pane.tabs[index + 1] ?? pane.tabs[index - 1])! : pane.selected,
  });
  if (state.columns.length === 1) return state;
  const at = state.columns.findIndex(column => paneOf(column).key === pane.key);
  const current = state.current === pane.key
    ? paneOf((state.columns[at + 1] ?? state.columns[at - 1])!).key : state.current;
  return {
    ...state, columns: state.columns.filter(column => paneOf(column).key !== pane.key), current,
    activation: [current, ...state.activation.filter(key => key !== current && key !== pane.key)],
  };
}

function resize(state: Arrangement, act: Extract<ArrangementAct, { kind: "resize" }>): Arrangement {
  const { size, left, right, leftWidth, rightWidth } = act;
  if (!Number.isFinite(size) || !Number.isFinite(leftWidth + rightWidth) || leftWidth < MIN_COLUMN || rightWidth < MIN_COLUMN) return state;
  const displayed = project(state, size);
  const matches = (panes: readonly Pane[], keys: readonly number[]) => panes.length === keys.length && panes.every((pane, i) => pane.key === keys[i]);
  const at = displayed.findIndex(group => matches(group.panes, left));
  const neighbour = displayed[at + 1];
  if (at < 0 || !neighbour || !matches(neighbour.panes, right)) return state;
  const before = displayed[at]!;
  if (Math.abs(leftWidth + rightWidth - before.width - neighbour.width) > 1e-6 || (leftWidth === before.width && rightWidth === neighbour.width)) return state;
  const shares = new Map<number, number>();
  for (const [i, group] of displayed.entries()) {
    const width = i === at ? leftWidth : i === at + 1 ? rightWidth : group.width;
    const columns = group.panes.map(pane => columnFor(state, pane.key)!);
    const total = columns.reduce((sum, column) => sum + column.share, 0);
    for (const column of columns) shares.set(paneOf(column).key, width * (column.share / total));
  }
  return { ...state, columns: state.columns.map(column => ({ ...column, share: shares.get(paneOf(column).key)! })) };
}

/** No arrangement is stored until explicit placement; the last slot stays in memory. */
export function reduceArrangement(state: Arrangement | undefined, current: string | undefined, act: ArrangementAct): Arrangement | undefined {
  if (!state) {
    if ((act.kind !== "place" && act.kind !== "right") || !current || act.id === current) return;
    state = oneColumn([current], current);
  }
  if (act.kind === "resize") return resize(state, act);
  if (act.kind === "focus") return columnFor(state, act.pane) ? activate(state, act.pane) : state;
  const currentSlot = currentPane(state);
  if (act.kind === "merge") return state.columns.length === 1 ? state : {
    ...state, columns: [{ panes: [{ ...currentSlot, tabs: arrangementIds(state) }], share: 1 }], activation: [state.current],
  };
  const found = state.columns.map(paneOf).find(pane => pane.tabs.includes(act.id));
  if (act.kind === "close") return found ? close(state, found, act.id) : state;
  if (act.kind === "reveal" || act.kind === "select") {
    if (!found && act.kind === "select") return state;
    const target = found ?? currentSlot;
    const changed = target.selected === act.id ? state : replacePane(state, {
      ...target, selected: act.id, tabs: found ? target.tabs : target.tabs.map(id => id === target.selected ? act.id : id),
    });
    return activate(changed, target.key);
  }
  if (act.kind !== "place" && act.kind !== "right") return state;
  const anchor = act.anchor ?? state.current;
  const column = columnFor(state, anchor);
  if (!column) return state;
  const target = paneOf(column);
  if (found === target && (act.kind === "place" || target.tabs.length === 1)) {
    return activate(target.selected === act.id ? state : replacePane(state, { ...target, selected: act.id }), anchor);
  }
  const moved = found ? close(state, found, act.id) : state;
  if (act.kind === "place") return activate(replacePane(moved, { ...target, tabs: [...target.tabs, act.id], selected: act.id }), anchor);
  const key = moved.nextKey;
  const share = moved.columns.reduce((sum, item) => sum + item.share, 0) / moved.columns.length;
  const at = moved.columns.findIndex(item => paneOf(item).key === anchor) + 1;
  const inserted: Column = { panes: [{ key, tabs: [act.id], selected: act.id }], share };
  return activate({ ...moved, split: true, nextKey: key + 1, columns: [...moved.columns.slice(0, at), inserted, ...moved.columns.slice(at)] }, key);
}

export const MIN_COLUMN = 420;

/** Distribute the usable size after separator widths have been removed. */
export function fit(shares: readonly number[], size: number, min = MIN_COLUMN): readonly number[] {
  if (shares.length < 2) return shares.length ? [size] : [];
  const widths = shares.map(() => min);
  let free = shares.map((_, i) => i);
  let remaining = size;
  while (free.length) {
    const total = free.reduce((sum, i) => sum + shares[i]!, 0);
    const clamped = free.filter(i => remaining * shares[i]! / total < min);
    if (!clamped.length) {
      for (const i of free) widths[i] = remaining * shares[i]! / total;
      break;
    }
    remaining -= clamped.length * min;
    free = free.filter(i => !clamped.includes(i));
  }
  return widths;
}

export function project(state: Arrangement, size: number) {
  const line = 1;
  const count = Math.max(1, Math.min(state.columns.length, Math.floor((size + line) / (MIN_COLUMN + line))));
  const groups = Array.from({ length: count }, (_, i) => state.columns.slice(i, i === count - 1 ? undefined : i + 1));
  const widths = fit(groups.map(group => group.reduce((sum, column) => sum + column.share, 0)), size - (count - 1) * line);
  return groups.map((group, i) => {
    const panes = group.map(paneOf);
    const selected = state.activation.map(key => panes.find(pane => pane.key === key)).find(Boolean) ?? panes[0]!;
    return { panes, tabs: panes.flatMap(pane => pane.tabs), selected, width: widths[i]! };
  });
}

/** A bare Conversation keeps its current pane; other views leave the arrangement parked. */
export function revealArrangementAddress(state: Arrangement | undefined, route: Route) {
  if (!state || route.view !== "conversation") return { state, route };
  if (!route.threadId) return { state, route: { ...route, threadId: currentPane(state).selected } };
  return { state: reduceArrangement(state, undefined, { kind: "reveal", id: route.threadId }), route };
}
