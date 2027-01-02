import { APP_DOCUMENT, formatRoute, parseRoute, type Route } from "./route";


export type Pane = Readonly<{ key: number; tabs: readonly string[]; selected: string; share: number }>;
export type Column = Readonly<{ panes: readonly Pane[]; share: number }>;
export type Arrangement = Readonly<{
  columns: readonly Column[];
  current: number;
  activation: readonly number[]; // Most recently activated first.
  nextKey: number;
  split?: true;
}>;

export type SplitDirection = "right" | "below";
export type ArrangementSize = Readonly<{ width: number; height: number }>;
type Axis = "column" | "row";
type Rect = ArrangementSize & Readonly<{ x: number; y: number }>;
export type ProjectedPane = Rect & Readonly<{ column: number; panes: readonly Pane[]; tabs: readonly string[]; selected: Pane }>;
export type ArrangementLine = Rect & Readonly<{
  dimension: Axis; before: readonly number[]; after: readonly number[];
  beforeSize: number; afterSize: number; adjustable: boolean;
}>;

export type TabMove = { kind: "move"; id: string; target: string; side: "before" | "after" };

export type ArrangementAct =
  | TabMove
  | { kind: "place" | SplitDirection; id: string; anchor?: number }
  | { kind: "show"; id: string; anchor: number }
  | { kind: "reveal" | "select" | "close"; id: string; replacing?: string }
  | { kind: "focus"; pane: number }
  | { kind: "merge" }
  | { kind: "resize"; size: ArrangementSize; line: ArrangementLine; beforeSize: number };

export const panesOf = (state: Arrangement) => state.columns.flatMap(column => column.panes);
const columnFor = (state: Arrangement, key: number) => state.columns.find(column => column.panes.some(pane => pane.key === key));
export const paneFor = (state: Arrangement | undefined, key: number) => state && columnFor(state, key)?.panes.find(pane => pane.key === key);
export const currentPane = (state: Arrangement) => paneFor(state, state.current)!;
export const hasMultiplePanes = (state: Arrangement | undefined) => !!state && (state.columns.length > 1 || (state.columns[0]?.panes.length ?? 0) > 1);
export const arrangementIds = (state: Arrangement | undefined) => state ? panesOf(state).flatMap(pane => pane.tabs) : [];
/**
 * A document of the conversation area is a Thread id or an App (Studio #734). An App's key is its address, under a prefix
 * no Thread id has, so it stands before the App answers and through a reload; the reducer keeps treating keys as opaque.
 */
const APPS = "#/apps/";
export const appDocument = (appName: string, appQuery?: string): string => APP_DOCUMENT + formatRoute({ view: "conversation", appName, appQuery }).slice(APPS.length);
/** The App's document key that an address names, if it names one. */
export const routeDocument = (route: Route): string | undefined => route.appName === undefined ? undefined : appDocument(route.appName, route.appQuery);
/** The address that shows a document key. */
export const documentRoute = (key: string): Route => isThreadDocument(key) ? { view: "conversation", threadId: key } : parseRoute(APPS + key.slice(APP_DOCUMENT.length));
export const isThreadDocument = (key: string): boolean => !key.startsWith(APP_DOCUMENT);
export const arrangementThreads = (state: Arrangement | undefined) => arrangementIds(state).filter(isThreadDocument);
const totalShare = (items: readonly { share: number }[]) => items.reduce((sum, item) => sum + item.share, 0);
const insertAfter = <T>(items: readonly T[], anchor: T, value: T) => {
  const i = items.indexOf(anchor) + 1;
  return [...items.slice(0, i), value, ...items.slice(i)];
};

export function oneColumn(tabs: readonly string[], selected: string): Arrangement {
  return { columns: [{ panes: [{ key: 0, tabs, selected, share: 1 }], share: 1 }], current: 0, activation: [0], nextKey: 1 };
}

function activate(state: Arrangement, key: number): Arrangement {
  return state.current === key ? state : { ...state, current: key, activation: [key, ...state.activation.filter(id => id !== key)] };
}

function replacePane(state: Arrangement, pane: Pane): Arrangement {
  return { ...state, columns: state.columns.map(column => column.panes.some(old => old.key === pane.key)
    ? { ...column, panes: column.panes.map(old => old.key === pane.key ? pane : old) } : column) };
}

function close(state: Arrangement, pane: Pane, id: string): Arrangement {
  const index = pane.tabs.indexOf(id);
  if (pane.tabs.length > 1) return replacePane(state, {
    ...pane, tabs: pane.tabs.filter(tab => tab !== id),
    selected: pane.selected === id ? (pane.tabs[index + 1] ?? pane.tabs[index - 1])! : pane.selected,
  });
  const panes = panesOf(state);
  if (panes.length === 1) return state;
  const at = panes.indexOf(pane);
  const current = state.current === pane.key ? (panes[at + 1] ?? panes[at - 1])!.key : state.current;
  return {
    ...state, current,
    columns: state.columns.flatMap(column => {
      if (!column.panes.includes(pane)) return [column];
      const remaining = column.panes.filter(item => item !== pane);
      return remaining.length ? [{ ...column, panes: remaining }] : [];
    }),
    activation: [current, ...state.activation.filter(key => key !== current && key !== pane.key)],
  };
}

function resize(state: Arrangement, act: Extract<ArrangementAct, { kind: "resize" }>): Arrangement {
  const { dimension, before, after } = act.line;
  const { size, beforeSize } = act;
  const view = project(state, size);
  const matches = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((key, i) => key === b[i]);
  const line = view.lines.find(line => line.dimension === dimension && matches(line.before, before) && matches(line.after, after));
  if (!line?.adjustable || line.beforeSize !== act.line.beforeSize || line.afterSize !== act.line.afterSize) return state;
  const min = dimension === "column" ? MIN_COLUMN : MIN_ROW;
  const afterSize = line.beforeSize + line.afterSize - beforeSize;
  if (!Number.isFinite(beforeSize + afterSize) || beforeSize < min || afterSize < min || beforeSize === line.beforeSize) return state;
  const allocation = (keys: readonly number[], length: number) => matches(keys, before) ? beforeSize : matches(keys, after) ? afterSize : length;
  if (dimension === "column") {
    const shares = new Map<Column, number>();
    for (const group of view.columns) {
      const width = allocation(group.keys, group.width), total = totalShare(group.columns);
      for (const column of group.columns) shares.set(column, width * (column.share / total));
    }
    return { ...state, columns: state.columns.map(column => ({ ...column, share: shares.get(column)! })) };
  }
  const column = columnFor(state, before[0]!)!;
  const at = view.columns.findIndex(group => group.columns.includes(column));
  const shares = new Map<number, number>();
  for (const rect of view.panes.filter(rect => rect.column === at)) {
    const height = allocation(rect.panes.map(pane => pane.key), rect.height), total = totalShare(rect.panes);
    for (const pane of rect.panes) shares.set(pane.key, height * (pane.share / total));
  }
  return { ...state, columns: state.columns.map(item => item === column
    ? { ...item, panes: item.panes.map(pane => ({ ...pane, share: shares.get(pane.key)! })) } : item) };
}

/** No arrangement is stored until explicit placement; the last slot stays in memory. */
export function reduceArrangement(state: Arrangement | undefined, current: string | undefined, act: ArrangementAct): Arrangement | undefined {
  if (!state) {
    if ((act.kind !== "place" && act.kind !== "right" && act.kind !== "below") || !current || act.id === current) return;
    state = oneColumn([current], current);
  }
  if (act.kind === "resize") return resize(state, act);
  if (act.kind === "focus") return columnFor(state, act.pane) ? activate(state, act.pane) : state;
  const currentSlot = currentPane(state);
  if (act.kind === "merge") return panesOf(state).length === 1 ? state : {
    ...state, columns: [{ panes: [{ ...currentSlot, share: 1, tabs: arrangementIds(state) }], share: 1 }], activation: [state.current],
  };
  const found = panesOf(state).find(pane => pane.tabs.includes(act.id));
  if (act.kind === "move") {
    const target = panesOf(state).find(pane => pane.tabs.includes(act.target));
    if (!found || !target || act.id === act.target) return state;
    const tabs = target.tabs.filter(id => id !== act.id);
    tabs.splice(tabs.indexOf(act.target) + Number(act.side === "after"), 0, act.id);
    if (found === target && tabs.every((id, i) => id === target.tabs[i])) return state;
    const moved = found === target ? state : close(state, found, act.id);
    return activate(replacePane(moved, { ...target, tabs, selected: act.id }), target.key);
  }
  if (act.kind === "close") return found ? close(state, found, act.id) : state;
  if (act.kind === "reveal" || act.kind === "select") {
    if (!found && act.kind === "select") return state;
    const { replacing } = act;
    const asking = replacing === undefined ? undefined : panesOf(state).find(pane => pane.tabs.includes(replacing));
    if (asking && replacing !== undefined && replacing !== act.id) {
      if (found) {
        const answered = close(state, asking, replacing);
        if (currentSlot.selected !== replacing) return answered;
        const target = paneFor(answered, found.key)!;
        return activate(replacePane(answered, { ...target, selected: act.id }), target.key);
      }
      return replacePane(state, { ...asking, selected: act.id, tabs: asking.tabs.map(id => id === replacing ? act.id : id) });
    }
    const target = found ?? currentSlot;
    const changed = target.selected === act.id ? state : replacePane(state, {
      ...target, selected: act.id, tabs: found ? target.tabs : target.tabs.map(id => id === target.selected ? act.id : id),
    });
    return activate(changed, target.key);
  }
  if (act.kind !== "place" && act.kind !== "show" && act.kind !== "right" && act.kind !== "below") return state;
  const anchor = act.anchor ?? state.current;
  const column = columnFor(state, anchor);
  if (!column) return state;
  const target = paneFor(state, anchor)!;
  if (act.kind === "place" || act.kind === "show") {
    const moved = found && found !== target ? close(state, found, act.id) : state;
    const tabs = found === target ? target.tabs : [...target.tabs, act.id];
    const placed = target.selected === act.id ? moved : replacePane(moved, { ...target, tabs, selected: act.id });
    return act.kind === "show" ? placed : activate(placed, anchor);
  }
  if (found === target && target.tabs.length === 1) return activate(state, anchor);
  const moved = found ? close(state, found, act.id) : state;
  const key = moved.nextKey;
  const home = columnFor(moved, anchor)!;
  const pane = { key, tabs: [act.id], selected: act.id, share: 1 };
  const columns = act.kind === "right"
    ? insertAfter(moved.columns, home, { panes: [pane], share: totalShare(moved.columns) / moved.columns.length })
    : moved.columns.map(item => item === home ? { ...home, panes: insertAfter(home.panes, paneFor(moved, anchor)!,
      { ...pane, share: totalShare(home.panes) / home.panes.length }) } : item);
  return activate({ ...moved, split: true, nextKey: key + 1, columns }, key);
}

export const MIN_COLUMN = 420;
export const MIN_ROW = 400;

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

const fold = <T>(items: readonly T[], size: number, min: number) => {
  const count = Math.max(1, Math.min(items.length, Math.floor((size + 1) / (min + 1))));
  return Array.from({ length: count }, (_, i) => items.slice(i, i === count - 1 ? undefined : i + 1));
};
const keysOf = (panes: readonly Pane[]) => panes.map(pane => pane.key);

export function project(state: Arrangement, size: ArrangementSize) {
  const groups = fold(state.columns, size.width, MIN_COLUMN);
  const widths = fit(groups.map(totalShare), size.width - groups.length + 1);
  const columns = groups.map((columns, i) => ({ columns, width: widths[i]!, keys: keysOf(columns.flatMap(column => column.panes)) }));
  const panes: ProjectedPane[] = [], lines: ArrangementLine[] = [];
  let x = 0;
  for (const [column, group] of columns.entries()) {
    const { width } = group;
    const stacked = group.columns.length > 1;
    const shares = new Map(group.columns.flatMap(column => column.panes.map(pane => [pane.key, stacked ? pane.share / totalShare(column.panes) : pane.share] as const)));
    const rows = fold(group.columns.flatMap(column => column.panes), size.height, MIN_ROW);
    const heights = fit(rows.map(row => row.reduce((sum, pane) => sum + shares.get(pane.key)!, 0)), size.height - rows.length + 1, MIN_ROW);
    let y = 0;
    for (const [i, row] of rows.entries()) {
      const height = heights[i]!;
      const selected = state.activation.map(key => row.find(pane => pane.key === key)).find(Boolean) ?? row[0]!;
      panes.push({ column, x, y, width, height, panes: row, tabs: row.flatMap(pane => pane.tabs), selected });
      y += height;
      const next = rows[i + 1];
      if (next) lines.push({ dimension: "row", x, y: y++, width, height: 1, adjustable: !stacked,
        before: keysOf(row), after: keysOf(next), beforeSize: height, afterSize: heights[i + 1]! });
    }
    x += width;
    const next = columns[column + 1];
    if (next) lines.push({ dimension: "column", x: x++, y: 0, width: 1, height: size.height, adjustable: true,
      before: group.keys, after: next.keys, beforeSize: width, afterSize: next.width });
  }
  return { size, panes, lines, columns };
}

export function offersSplit(before: Arrangement, after: Arrangement, anchor: number, direction: SplitDirection, size: ArrangementSize): boolean {
  if (after.current < before.nextKey) return false;
  const separate = (view: Arrangement) => project(view, size).panes.filter(rect => rect.panes.length === 1);
  const next = separate(after);
  const a = next.find(rect => rect.selected.key === anchor), b = next.find(rect => rect.selected.key === after.current);
  return !!a && !!b && (direction === "right" ? b.column > a.column : b.column === a.column && b.y > a.y) &&
    separate(before).every(rect => !paneFor(after, rect.selected.key) || next.some(item => item.selected.key === rect.selected.key));
}

/**
 * The pane of the current Thread: the most recently current pane whose shown document is a Thread. Only it has the
 * inspector and the Thread commands; every visible Thread pane keeps its own composer, status and held rows. With no
 * Thread shown there is none.
 */
export function currentThreadPane(state: Arrangement, panes: readonly ProjectedPane[]): Pane | undefined {
  for (const key of state.activation) {
    const shown = panes.find(rect => rect.selected.key === key)?.selected;
    if (shown && isThreadDocument(shown.selected)) return shown;
  }
}

/** What is saved of an arrangement: its Thread documents. App tabs and panes that held only Apps are left out. */
export function threadArrangement(state: Arrangement): Arrangement | undefined {
  if (arrangementThreads(state).length === arrangementIds(state).length) return state;
  const columns = state.columns.map(column => ({ ...column, panes: column.panes.flatMap(pane => {
    const tabs = pane.tabs.filter(isThreadDocument);
    if (!tabs.length) return [];
    const at = pane.tabs.indexOf(pane.selected);
    const selected = isThreadDocument(pane.selected) ? pane.selected
      : pane.tabs.slice(at + 1).find(isThreadDocument) ?? pane.tabs.slice(0, at).reverse().find(isThreadDocument)!;
    return [{ ...pane, tabs, selected }];
  }) })).filter(column => column.panes.length);
  const kept = new Set(columns.flatMap(column => column.panes.map(pane => pane.key)));
  const activation = state.activation.filter(key => kept.has(key));
  return activation.length ? { ...state, columns, current: activation[0]!, activation } : undefined;
}

/**
 * A bare Conversation keeps its current pane; other views leave the arrangement parked. An App's address adds its tab to
 * the current pane, beside `thread` when nothing is arranged yet. A Thread without a tab takes a shown
 * Thread's place, which the owner can give again, but never an App's, whose page would end: it comes beside it.
 */
export function revealArrangementAddress(state: Arrangement | undefined, route: Route, thread?: string) {
  if (route.view === "conversation" && route.appName) {
    const id = appDocument(route.appName, route.appQuery);
    if (!state) return { state: thread ? reduceArrangement(undefined, thread, { kind: "place", id }) : oneColumn([id], id), route };
    return { state: reduceArrangement(state, undefined, { kind: arrangementIds(state).includes(id) ? "reveal" : "place", id }), route };
  }
  if (!state || route.view !== "conversation") return { state, route };
  // With no Thread among the tabs, the page of no Thread is a place of its own: the tabs wait.
  if (route.empty && !arrangementThreads(state).length) return { state, route };
  if (!route.threadId) return { state, route: documentRoute(currentPane(state).selected) };
  const beside = !isThreadDocument(currentPane(state).selected) && !arrangementIds(state).includes(route.threadId);
  return { state: reduceArrangement(state, undefined, { kind: beside ? "place" : "reveal", id: route.threadId }), route };
}
