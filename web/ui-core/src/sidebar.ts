import { childPageKey, type ChildPageState, type ShellboyData } from "../../data/src/store";
import type { ThreadSummary } from "../../data/src";
import { statusOfActivity } from "./status";

export const SIDEBAR_PIN_TAG = "pin";
export type SidebarBand = "pins" | "all" | "archive";
export type ChildQuery = { owner: ShellboyData; parent: string; archiveMode: "only" | "exclude" };
export interface SidebarOccurrence {
  occurrence: string;
  row: ThreadSummary;
  query: ChildQuery;
  children: SidebarOccurrence[];
  depth: number;
  expanded: boolean;
  busy: boolean;
  footer: boolean;
  page?: ChildPageState;
  position: { posinset: number; setsize: number };
  descendants: { count: number; partial: boolean };
  awaiting: number;
  running: number;
}

export function sidebarTree({ owner, pins, pinIds, listed, archived, flat, visible, closed, open, allMore, archiveMore, selected }: {
  owner: ShellboyData;
  pins: readonly ThreadSummary[];
  pinIds: readonly string[];
  listed: readonly ThreadSummary[];
  archived: readonly ThreadSummary[];
  flat: boolean;
  visible: boolean;
  closed: readonly string[];
  open: readonly string[];
  selected?: string;
  allMore: boolean;
  archiveMore: boolean;
}) {
  const pages = owner.childLists.value;
  const openKeys = new Set(open);
  const rowStatus = (row: ThreadSummary) => row.awaiting_named_count ? "awaiting" as const : statusOfActivity(row.activity);
  const urgency = (rows: readonly ThreadSummary[]) => {
    const byParent = new Map<string, ThreadSummary[]>();
    if (!flat) for (const row of rows) {
      const parent = row.parent_thread_id;
      const status = rowStatus(row);
      if (parent === undefined || (status !== "awaiting" && status !== "running")) continue;
      const siblings = byParent.get(parent);
      if (siblings) siblings.push(row); else byParent.set(parent, [row]);
    }
    return byParent;
  };
  const revealBands = new Set<SidebarBand>();
  const revealParents = new Set<string>();
  const reveal = (band: SidebarBand, path: readonly string[]) => {
    revealBands.add(band);
    for (let i = 1; i < path.length; i++) revealParents.add(JSON.stringify([band, ...path.slice(0, i)]));
  };
  const liveRows = listed.filter(row => !row.archived_at);
  const pinsById = new Map(pins.filter(row => !row.archived_at).map(row => [row.thread_id, row]));
  const pinnedRows = pinIds.flatMap(id => pinsById.get(id) ?? []);
  const pinnedIds = new Set(pinnedRows.map(row => row.thread_id));
  const demand = new Map<string, ChildQuery>();
  function band(key: SidebarBand, rows: readonly ThreadSummary[], partial: boolean, urgencyRows = rows) {
    const enabled = visible && !closed.includes(key);
    const known = new Set(rows.map(row => row.thread_id));
    const isChildOccurrence = (row: ThreadSummary) => key === "archive" || !pinnedIds.has(row.thread_id);
    const urgencyByParent = urgency(urgencyRows);
    const visit = (row: ThreadSummary, ancestry: readonly string[], position: SidebarOccurrence["position"]): SidebarOccurrence => {
      const parent = row.thread_id;
      const path = [...ancestry, parent];
      const occurrence = JSON.stringify([key, ...path]);
      if (parent === selected) reveal(key, path);
      const query: ChildQuery = { owner, parent, archiveMode: key === "archive" ? "only" : "exclude" };
      const expanded = !flat && enabled && openKeys.has(occurrence) && row.has_children === true;
      const pageKey = childPageKey(query.parent, query.archiveMode);
      const page = expanded ? pages.get(pageKey) : undefined;
      if (expanded) demand.set(pageKey, query);
      const direct = page?.rows.filter(child => !path.includes(child.thread_id) && isChildOccurrence(child)) ?? [];
      const setsize = page?.nextCursor === undefined ? direct.length : -1;
      const directIds = new Set<string>();
      const descendants = { count: 0, partial: !!row.has_children && !flat && (!page?.loaded || page.nextCursor !== undefined) };
      let awaiting = 0, running = 0;
      const addUrgency = (candidate: ThreadSummary) => {
        const status = rowStatus(candidate);
        if (status === "awaiting") awaiting++;
        else if (status === "running") running++;
      };
      const children = direct.map((child, index) => {
        directIds.add(child.thread_id);
        addUrgency(child);
        const node = visit(child, path, { posinset: index + 1, setsize });
        awaiting += node.awaiting;
        running += node.running;
        descendants.count += 1 + node.descendants.count;
        descendants.partial ||= node.descendants.partial;
        return node;
      });
      // Listed urgency can annotate a branch but cannot admit children or complete a page.
      for (const hint of urgencyByParent.get(parent) ?? []) {
        if (!directIds.has(hint.thread_id)) { directIds.add(hint.thread_id); addUrgency(hint); }
      }
      return { row, occurrence, query, children, depth: ancestry.length, expanded, busy: !!(page?.loading || page?.loadingMore),
        footer: expanded && (!page?.loaded || page.nextCursor !== undefined || !!page.error), page, position,
        descendants, awaiting, running };
    };
    // Band roots stay independent of folded or expansion-loaded occurrences.
    const base = flat || key === "pins" ? rows : rows.filter(({ parent_thread_id: parent }) =>
      parent === undefined || !known.has(parent));
    // Hide pinned occurrences after resolving the listed parent relationships.
    const visibleRoots = key === "all" ? base.filter(isChildOccurrence) : base;
    const roots = visibleRoots.map((row, i) => visit(row, [], { posinset: i + 1, setsize: partial ? -1 : visibleRoots.length }));
    // Listed ancestry is a reveal hint only. Neither it nor selection supplies child membership.
    if (!flat && selected) {
      const knownRows = new Map([...urgencyRows, ...rows].filter(row => isChildOccurrence(row) || (key === "pins" && known.has(row.thread_id))).map(row => [row.thread_id, row]));
      const rootIds = new Set(roots.map(root => root.row.thread_id));
      const seen = new Set<string>();
      const path: string[] = [];
      for (let row = knownRows.get(selected); row && !seen.has(row.thread_id);) {
        path.unshift(row.thread_id);
        if (rootIds.has(row.thread_id)) {
          reveal(key, path);
          break;
        }
        seen.add(row.thread_id);
        const parent = row.parent_thread_id !== undefined ? knownRows.get(row.parent_thread_id) : undefined;
        row = parent?.has_children ? parent : undefined;
      }
    }
    const count = key === "all" ? new Set(rows.filter(isChildOccurrence).map(row => row.thread_id)).size : known.size;
    return { key, roots, count, partial, open: !closed.includes(key) };
  }
  const pinned = band("pins", pinnedRows, false, liveRows);
  const all = band("all", liveRows, allMore);
  const archive = band("archive", archived, archiveMore);
  return { groups: [...(pinned.roots.length ? [pinned] : []), all, ...(archive.count || archiveMore ? [archive] : [])], demand, revealBands: [...revealBands].sort(), revealParents: [...revealParents].sort() };
}
