import { childPageKey, type ChildPageState } from "../../data/src/store";
import type { ThreadSummary } from "../../data/src";
import { threadAttention } from "./threads";
import type { CountEvidence } from "./accepted-page";

export const SIDEBAR_PIN_TAG = "pin";
export type SidebarBand = "pins" | "all" | "archive";
type ChildQuery = { parent: string; archiveMode: "only" | "exclude" };
export interface SidebarOccurrence {
  occurrence: string;
  row: ThreadSummary;
  query: ChildQuery;
  children: SidebarOccurrence[];
  depth: number;
  childAvailable: boolean;
  expanded: boolean;
  busy: boolean;
  footer: boolean;
  page?: ChildPageState;
  position: { posinset: number; setsize: number };
  totals?: { count?: number; running?: number };
  /** Awaiting descendants: exact only when every contributing child page is complete (Studio issue 558, A8). */
  awaiting: NonNullable<CountEvidence>;
  /** The chip's urgency: awaiting first, then running. */
  urgency: "awaiting" | "running" | undefined;
}

/**
 * The one owner of sidebar membership. `listed` and `archived` are the roots reads of All and Archive
 * (`roots: true`, Core #732) unless `flat`; a row's place is never decided from which pages are loaded
 * (Studio issue 587).
 */
export function sidebarTree({ pages, totals, rows: cached, awaiting: awaitingRows = [], pins, pinIds, listed, archived, flat, visible, closed, open, allMore, archiveMore, selected }: {
  pages: ReadonlyMap<string, ChildPageState>;
  totals?: ReadonlyMap<string, { count?: number; running?: number }>;
  /** Accepted rows by ID (the row cache). Only a hint: the selected Thread's ancestry walk for reveal. */
  rows?: ReadonlyMap<string, ThreadSummary>;
  /**
   * The rows of the active read (`thread.active`: every running or awaiting Thread). Only a hint: it marks a
   * folded parent whose child awaits you; it never admits a row or completes a page.
   */
  awaiting?: readonly ThreadSummary[];
  pins: readonly ThreadSummary[];
  pinIds: readonly string[];
  /** All's roots read (`archived: exclude`), or the flat results while filtering. */
  listed: readonly ThreadSummary[];
  /** Archive's roots read (`archived: only`), or the flat results while filtering. */
  archived: readonly ThreadSummary[];
  flat: boolean;
  visible: boolean;
  closed: readonly string[];
  open: readonly string[];
  selected?: string;
  allMore: boolean;
  archiveMore: boolean;
}) {
  const openKeys = new Set(open);
  const isAwaiting = (row: ThreadSummary) => threadAttention(row).attention === "awaiting";
  const urgency = (rows: readonly ThreadSummary[]) => {
    const byParent = new Map<string, ThreadSummary[]>();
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
  // A row's own tags carry its pin with the page, so a pinned row never shows in All before the pin
  // read arrives or after it fails, and then leaves (Studio issue 587).
  const isPinned = (row: ThreadSummary) => pinnedIds.has(row.thread_id) || row.tags?.includes(SIDEBAR_PIN_TAG) === true;
  const demand = new Map<string, ChildQuery>();
  const totalDemand = new Map<string, ChildQuery>();
  function band(key: SidebarBand, rows: readonly ThreadSummary[], partial: boolean) {
    const enabled = visible && !closed.includes(key);
    const known = new Set(rows.map(row => row.thread_id));
    const isChildOccurrence = (row: ThreadSummary) => key === "archive" || !isPinned(row);
    const inScope = (row: ThreadSummary) => !row.archived_at === (key !== "archive");
    const urgencyByParent = urgency(awaitingRows.filter(inScope));
    const archiveMode = key === "archive" ? "only" : "exclude";
    const childAvailable = (row: ThreadSummary, count: number | undefined) => !flat && row.has_children === true && count !== 0;
    const visit = (row: ThreadSummary, ancestry: readonly string[], position: SidebarOccurrence["position"]): SidebarOccurrence => {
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
      const addUrgency = (candidate: ThreadSummary) => {
        if (isAwaiting(candidate)) awaiting++;
      };
      const children = direct.map((child, index) => {
        directIds.add(child.thread_id);
        addUrgency(child);
        const node = visit(child, path, { posinset: index + 1, setsize });
        awaiting += node.awaiting.count;
        exact &&= node.awaiting.exact;
        return node;
      });
      // Accepted urgency can annotate a branch but cannot admit children or complete a page.
      for (const hint of urgencyByParent.get(parent) ?? []) {
        if (!directIds.has(hint.thread_id)) { directIds.add(hint.thread_id); addUrgency(hint); }
      }
      return { row, occurrence, query, children, depth: ancestry.length, childAvailable: available, expanded, busy: !!(page?.firstLoading || page?.action === "busy" || page?.loadingMore),
        footer: expanded && (page?.action === "more" || page?.action === "retry" || !!page?.loadingMore), page, position,
        totals: scopedTotals, awaiting: { count: awaiting, exact },
        urgency: awaiting > 0 ? "awaiting" : (scopedTotals?.running ?? 0) > 0 ? "running" : undefined };
    };
    // The band's rows are its top-level rows: All shows no pinned Thread.
    const visibleRoots = key === "all" ? rows.filter(isChildOccurrence) : rows;
    const roots = visibleRoots.map((row, i) => visit(row, [], { posinset: i + 1, setsize: partial ? -1 : visibleRoots.length }));
    // Accepted ancestry is a reveal hint only. Neither it nor selection supplies child membership.
    if (!flat && selected) {
      const knownRows = new Map([...[...cached?.values() ?? []].filter(inScope), ...rows].filter(row => isChildOccurrence(row) || (key === "pins" && known.has(row.thread_id))).map(row => [row.thread_id, row]));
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
        row = parent && childAvailable(parent, totals?.get(childPageKey(parent.thread_id, archiveMode))?.count) ? parent : undefined;
      }
    }
    // "Threads: N" counts the band's top-level rows, a lower bound while the band has more pages.
    return { key, roots, count: roots.length, partial, open: !closed.includes(key) };
  }
  const pinned = band("pins", pinnedRows, false);
  const all = band("all", liveRows, allMore);
  const archive = band("archive", archived, archiveMore);
  return { groups: [...(pinned.roots.length ? [pinned] : []), all, ...(archive.count || archiveMore ? [archive] : [])], demand, totalDemand, revealBands: [...revealBands].sort(), revealParents: [...revealParents].sort() };
}
