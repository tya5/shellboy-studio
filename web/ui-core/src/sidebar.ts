import type { ChildPageState, ShellboyData } from "../../data/src/store";
import type { ThreadSummary } from "../../data/src";
import { statusOfActivity, type StatusKey } from "./status";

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
  status?: StatusKey;
  descendants: number;
  awaiting: number;
  running: number;
}

export function sidebarTree({ owner, pins, pinIds, listed, archived, flat, visible, closed, open, allMore, archiveMore }: {
  owner: ShellboyData;
  pins: readonly ThreadSummary[];
  pinIds: readonly string[];
  listed: readonly ThreadSummary[];
  archived: readonly ThreadSummary[];
  flat: boolean;
  visible: boolean;
  closed: readonly string[];
  open: readonly string[];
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
  const demand = new Map<string, { bands: Set<SidebarBand>; query: ChildQuery }>();
  function band(key: SidebarBand, rows: readonly ThreadSummary[], partial: boolean, urgencyRows = rows) {
    const enabled = visible && !closed.includes(key);
    const known = new Set(rows.map(row => row.thread_id));
    const urgencyByParent = urgency(urgencyRows);
    const admitted = new Set<string>();
    const roots: SidebarOccurrence[] = [];
    const visit = (row: ThreadSummary, ancestry: readonly string[], position: SidebarOccurrence["position"]): SidebarOccurrence => {
      const parent = row.thread_id;
      admitted.add(parent);
      const path = [...ancestry, parent];
      const occurrence = JSON.stringify([key, ...path]);
      const query: ChildQuery = { owner, parent, archiveMode: row.archived_at || key === "archive" ? "only" : "exclude" };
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
      const status = rowStatus(row);
      const directIds = new Set(direct.map(child => child.thread_id));
      const urgencyOnly = (urgencyByParent.get(parent) ?? []).filter(child => !directIds.has(child.thread_id));
      // Listed summaries retain the existing urgency hints; only the exact page supplies membership.
      const awaiting = [...direct, ...urgencyOnly].filter(child => rowStatus(child) === "awaiting").length
        + children.reduce((sum, child) => sum + child.awaiting, 0);
      const running = [...direct, ...urgencyOnly].filter(child => rowStatus(child) === "running").length
        + children.reduce((sum, child) => sum + child.running, 0);
      return { row, occurrence, query, children, depth: ancestry.length, expanded, busy: !!(page?.loading || page?.loadingMore),
        footer: expanded && (!page?.loaded || page.nextCursor !== undefined || !!page.error), page, position, status,
        descendants: direct.length + children.reduce((sum, child) => sum + child.descendants, 0), awaiting, running };
    };
    const add = (row: ThreadSummary) => roots.push(visit(row, [], { posinset: roots.length + 1, setsize: -1 }));
    if (flat || key === "pins") rows.forEach(add);
    else {
      for (const row of rows) if (row.parent_thread_id === undefined) add(row);
      // Keep roots whose parent is outside this band, after the owner's top-level roots.
      for (const row of rows) if (row.parent_thread_id !== undefined && !known.has(row.parent_thread_id) && !admitted.has(row.thread_id) && !admitted.has(row.parent_thread_id)) add(row);
    }
    if (!partial) for (const root of roots) root.position.setsize = roots.length;
    return { key, roots, count: key === "pins" ? roots.length : admitted.size, partial, open: !closed.includes(key) };
  }
  const pinsById = new Map(pins.filter(row => !row.archived_at).map(row => [row.thread_id, row]));
  const pinned = band("pins", pinIds.flatMap(id => pinsById.get(id) ?? []), false, listed.filter(row => !row.archived_at));
  const all = band("all", listed.filter(row => !row.archived_at), allMore);
  const archive = band("archive", archived, archiveMore);
  return { groups: [...(pinned.roots.length ? [pinned] : []), all, ...(archive.roots.length || archiveMore ? [archive] : [])], demand };
}
