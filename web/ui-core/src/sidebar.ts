import { childPageKey, type ChildMembership, type ListedMember, type ListSource, type ShellboyData } from "../../data/src/store";
import type { CountEvidence } from "./accepted-page";

export const SIDEBAR_PIN_TAG = "pin";
export type SidebarBand = "pins" | "all" | "archive";
type ChildQuery = { parent: string; archiveMode: "only" | "exclude" };
export interface SidebarOccurrence {
  occurrence: string;
  /** What places the row; its content is read by key from `source` (Studio issue 593). */
  member: ListedMember;
  source: ListSource;
  query: ChildQuery;
  children: SidebarOccurrence[];
  depth: number;
  childAvailable: boolean;
  expanded: boolean;
  busy: boolean;
  footer: boolean;
  page?: ChildMembership;
  position: { posinset: number; setsize: number };
  totals?: { count?: number; running?: number };
  /** Awaiting descendants: exact only when every contributing child page is complete (Studio issue 558, A8). */
  awaiting: NonNullable<CountEvidence>;
  /** The chip's urgency: awaiting first, then running. */
  urgency: "awaiting" | "running" | undefined;
}

/** The sidebar's first top-level Thread: what a Conversation route with no Thread opens, also after a deletion. */
export function firstSidebarThread(data: Pick<ShellboyData, "listMembership">, deleted?: ReadonlySet<string>): string | undefined {
  const rows = (data.listMembership.value.members ?? []).filter(row => !deleted?.has(row.thread_id));
  const listed = new Set(rows.map(row => row.thread_id));
  return rows.find(({ parent_thread_id: parent }) => parent === undefined || !listed.has(parent))?.thread_id;
}

export function sidebarTree({ pages, totals, awaiting, pins, pinIds, listed, archived, flat, visible, closed, open, allMore, archiveMore, selected }: {
  pages: ReadonlyMap<string, ChildMembership>;
  totals?: ReadonlyMap<string, { count?: number; running?: number }>;
  /**
   * Rows of the Threads that await a human: the awaiting read that also feeds Awaiting (Studio issue 587).
   * They mark a folded parent, never place a row. A partial cut is a lower bound: a mark for a Thread
   * outside it is missing, never wrong.
   */
  awaiting: readonly ListedMember[];
  pins: readonly ListedMember[];
  pinIds: readonly string[];
  listed: readonly ListedMember[];
  archived: readonly ListedMember[];
  flat: boolean;
  visible: boolean;
  closed: readonly string[];
  open: readonly string[];
  selected?: string;
  allMore: boolean;
  archiveMore: boolean;
}) {
  const openKeys = new Set(open);
  // The same rule as threadAttention: a Thread awaits a human while its named count is positive.
  const isAwaiting = (row: ListedMember) => (row.awaiting_named_count ?? 0) > 0;
  const urgency = (rows: readonly ListedMember[]) => {
    const byParent = new Map<string, ListedMember[]>();
    if (!flat) for (const row of rows) {
      const parent = row.parent_thread_id;
      if (parent === undefined || !isAwaiting(row)) continue;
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
  const totalDemand = new Map<string, ChildQuery>();
  function band(key: SidebarBand, rows: readonly ListedMember[], partial: boolean, ancestry = rows) {
    const enabled = visible && !closed.includes(key);
    const known = new Set(rows.map(row => row.thread_id));
    const isChildOccurrence = (row: ListedMember) => key === "archive" || !pinnedIds.has(row.thread_id);
    const urgencyByParent = urgency(awaiting.filter(row => !!row.archived_at === (key === "archive")));
    const archiveMode = key === "archive" ? "only" : "exclude";
    const childAvailable = (row: ListedMember, count: number | undefined) => !flat && row.has_children === true && count !== 0;
    const rootSource: ListSource = key === "all" ? "main" : key === "pins" ? "pinned" : "archive";
    const visit = (row: ListedMember, source: ListSource, ancestry: readonly string[], position: SidebarOccurrence["position"]): SidebarOccurrence => {
      const parent = row.thread_id;
      const path = [...ancestry, parent];
      const occurrence = JSON.stringify([key, ...path]);
      if (parent === selected) reveal(key, path);
      const query: ChildQuery = { parent, archiveMode };
      const pageKey = childPageKey(parent, archiveMode);
      const scopedTotals = totals?.get(pageKey);
      const available = childAvailable(row, scopedTotals?.count);
      const expanded = available && enabled && openKeys.has(occurrence);
      const page = expanded ? pages.get(pageKey) : undefined;
      // Keep the accepted zero leased while the scoped list still reports children.
      if (!flat && enabled && row.has_children) totalDemand.set(pageKey, query);
      if (expanded) demand.set(pageKey, query);
      const direct = page?.rows.filter(child => !path.includes(child.thread_id) && isChildOccurrence(child)) ?? [];
      const setsize = page?.partial ? -1 : direct.length;
      const directIds = new Set<string>();
      let awaiting = 0;
      // Exact only for an occurrence with no children or a loaded complete child page. A missing page
      // (only listed children counted) or a partial page anywhere in the branch is a lower bound.
      let exact = !available || (page?.loaded === true && !page.partial);
      const addUrgency = (candidate: ListedMember) => {
        if (isAwaiting(candidate)) awaiting++;
      };
      const children = direct.map((child, index) => {
        directIds.add(child.thread_id);
        addUrgency(child);
        const node = visit(child, pageKey, path, { posinset: index + 1, setsize });
        awaiting += node.awaiting.count;
        exact &&= node.awaiting.exact;
        return node;
      });
      // An awaiting child can annotate a branch but cannot admit children or complete a page.
      for (const hint of urgencyByParent.get(parent) ?? []) {
        if (!directIds.has(hint.thread_id)) { directIds.add(hint.thread_id); addUrgency(hint); }
      }
      return { member: row, source, occurrence, query, children, depth: ancestry.length, childAvailable: available, expanded, busy: !!(page?.firstLoading || page?.action === "busy" || page?.loadingMore),
        footer: expanded && (page?.action === "more" || page?.action === "retry" || !!page?.loadingMore), page, position,
        totals: scopedTotals, awaiting: { count: awaiting, exact },
        urgency: awaiting > 0 ? "awaiting" : (scopedTotals?.running ?? 0) > 0 ? "running" : undefined };
    };
    // Band roots stay independent of folded or expansion-loaded occurrences.
    const base = flat || key === "pins" ? rows : rows.filter(({ parent_thread_id: parent }) =>
      parent === undefined || !known.has(parent));
    // Hide pinned occurrences after resolving the listed parent relationships.
    const visibleRoots = key === "all" ? base.filter(isChildOccurrence) : base;
    const roots = visibleRoots.map((row, i) => visit(row, rootSource, [], { posinset: i + 1, setsize: partial ? -1 : visibleRoots.length }));
    // Listed ancestry is a reveal hint only. Neither it nor selection supplies child membership.
    if (!flat && selected) {
      const knownRows = new Map([...ancestry, ...rows].filter(row => isChildOccurrence(row) || (key === "pins" && known.has(row.thread_id))).map(row => [row.thread_id, row]));
      const rootIds = new Set(roots.map(root => root.member.thread_id));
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
        row = parent && childAvailable(parent, totals?.get(childPageKey(parent.thread_id, archiveMode))?.count) ? parent : undefined;
      }
    }
    const count = key === "all" ? new Set(rows.filter(isChildOccurrence).map(row => row.thread_id)).size : known.size;
    return { key, roots, count, partial, open: !closed.includes(key) };
  }
  const pinned = band("pins", pinnedRows, false, liveRows);
  const all = band("all", liveRows, allMore);
  const archive = band("archive", archived, archiveMore);
  return { groups: [...(pinned.roots.length ? [pinned] : []), all, ...(archive.count || archiveMore ? [archive] : [])], demand, totalDemand, revealBands: [...revealBands].sort(), revealParents: [...revealParents].sort() };
}
