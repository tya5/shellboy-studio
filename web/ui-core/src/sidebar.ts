import type { ChildPageState, ShellboyData } from "../../data/src/store";
import type { ThreadSummary } from "../../data/src";
import { statusOfActivity } from "./status";

export const SIDEBAR_PIN_TAG = "pin";
export type SidebarBand = "pins" | "all" | "archive";
export type ChildQuery = { owner: ShellboyData; parent: string; archiveMode: "only" | "exclude" };
export const childQueryIdentity = ({ parent, archiveMode }: ChildQuery): string => JSON.stringify([archiveMode, parent]);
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
      if (parent === undefined || (rowStatus(row) !== "awaiting" && rowStatus(row) !== "running")) continue;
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
  const liveIds = new Set(liveRows.map(row => row.thread_id));
  const archiveIds = new Set(archived.map(row => row.thread_id));
  const demand = new Map<string, { bands: Set<SidebarBand>; query: ChildQuery }>();
  function band(key: SidebarBand, rows: readonly ThreadSummary[], partial: boolean, urgencyRows = rows) {
    const enabled = visible && !closed.includes(key);
    const known = new Set(rows.map(row => row.thread_id));
    const urgencyByParent = urgency(urgencyRows);
    const visit = (row: ThreadSummary, ancestry: readonly string[], position: SidebarOccurrence["position"]): SidebarOccurrence => {
      const parent = row.thread_id;
      const path = [...ancestry, parent];
      const occurrence = JSON.stringify([key, ...path]);
      if (parent === selected) reveal(key, path);
      const query: ChildQuery = { owner, parent, archiveMode: key === "archive" ? "only" : "exclude" };
      const expanded = !flat && enabled && openKeys.has(occurrence) && row.has_children === true;
      const page = !flat && row.has_children ? pages.get(owner.childPageKey(key, query.parent, query.archiveMode)) : undefined;
      if (expanded) {
        const id = childQueryIdentity(query);
        const read = demand.get(id) ?? { bands: new Set<SidebarBand>(), query };
        read.bands.add(key);
        demand.set(id, read);
      }
      const direct = page?.rows.filter(child => !path.includes(child.thread_id)) ?? [];
      const setsize = page?.nextCursor === undefined ? direct.length : -1;
      const children = expanded ? direct.map((child, index) => visit(child, path, { posinset: index + 1, setsize })) : [];
      const directIds = new Set(direct.map(child => child.thread_id));
      const urgencyOnly = (urgencyByParent.get(parent) ?? []).filter(child => !directIds.has(child.thread_id));
      // Listed summaries retain the existing urgency hints; only the exact page supplies membership.
      const awaiting = [...direct, ...urgencyOnly].filter(child => rowStatus(child) === "awaiting").length
        + children.reduce((sum, child) => sum + child.awaiting, 0);
      const running = [...direct, ...urgencyOnly].filter(child => rowStatus(child) === "running").length
        + children.reduce((sum, child) => sum + child.running, 0);
      return { row, occurrence, query, children, depth: ancestry.length, expanded, busy: !!(page?.loading || page?.loadingMore),
        footer: expanded && (!page?.loaded || page.nextCursor !== undefined || !!page.error), page, position,
        descendants: {
          count: direct.length + children.reduce((sum, child) => sum + child.descendants.count, 0),
          partial: !!row.has_children && !flat && (!page?.loaded || page.nextCursor !== undefined
            || (expanded ? children.some(child => child.descendants.partial) : direct.some(child => child.has_children))),
        }, awaiting, running };
    };
    // Only an accepted opposite-band row proves a parent is outside this scope.
    // A missing list prefix or an unexpanded branch is not that proof.
    const outside = key === "archive" ? liveIds : archiveIds;
    const base = flat || key === "pins" ? rows : rows.filter(({ parent_thread_id: parent }) =>
      parent === undefined || (!known.has(parent) && outside.has(parent)));
    const roots = base.map((row, i) => visit(row, [], { posinset: i + 1, setsize: partial ? -1 : base.length }));
    // Listed ancestry is a reveal hint only. Neither it nor selection supplies child membership.
    if (!flat && selected) {
      const knownRows = new Map([...urgencyRows, ...rows].map(row => [row.thread_id, row]));
      const rootIds = new Set(roots.map(root => root.row.thread_id));
      const seen = new Set<string>();
      const path: string[] = [];
      for (let row = knownRows.get(selected); row && !seen.has(row.thread_id);) {
        path.unshift(row.thread_id);
        if (rootIds.has(row.thread_id)) {
          reveal(key, path);
          if (key !== "pins") break;
        }
        seen.add(row.thread_id);
        const parent = row.parent_thread_id !== undefined ? knownRows.get(row.parent_thread_id) : undefined;
        row = parent?.has_children ? parent : undefined;
      }
    }
    return { key, roots, count: known.size, partial, open: !closed.includes(key) };
  }
  const pinsById = new Map(pins.filter(row => !row.archived_at).map(row => [row.thread_id, row]));
  const pinned = band("pins", pinIds.flatMap(id => pinsById.get(id) ?? []), false, liveRows);
  const all = band("all", liveRows, allMore);
  const archive = band("archive", archived, archiveMore);
  return { groups: [...(pinned.roots.length ? [pinned] : []), all, ...(archive.count || archiveMore ? [archive] : [])], demand, revealBands: [...revealBands].sort(), revealParents: [...revealParents].sort() };
}
