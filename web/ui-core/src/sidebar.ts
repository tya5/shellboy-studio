import { readFailed } from "./accepted-page";
import { childPageKey, type ChildMembership, type ListedMember, type ListMembership, type ListSource, type ShellboyData } from "../../data/src/store";
import type { ThreadSummary } from "../../data/src";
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
  readRetryPosition?: SidebarOccurrence["position"];
  footerPosition?: SidebarOccurrence["position"];
  page?: ChildMembership;
  position: { posinset: number; setsize: number };
  totals?: { count?: number; running?: number };
  /** Awaiting descendants: exact only when every contributing child page is complete (Studio issue 558, A8). */
  awaiting: NonNullable<CountEvidence>;
  /** The chip's urgency: awaiting first, then running. */
  urgency: "awaiting" | "running" | undefined;
}

/**
 * The top-level rows of each band, in the order the bands are shown (Studio issue 587). All and Archive
 * are their roots reads (`roots: true`, Core #732), or the owner's flat results while filtering; a row's
 * place never comes from which pages are loaded.
 *
 * Pinned or not is one fact, the accepted pin set: a row stays in All until a pin set that holds it is
 * accepted, and returns when a set without it is accepted. Before the first pin set of the current
 * filter, the row's own tag decides.
 */
export function sidebarBands({ pins, pinIds, pinSet, listed, archived }: {
  pins: readonly ListedMember[];
  pinIds: readonly string[];
  /** A pin set for the current filter has been accepted. */
  pinSet: boolean;
  listed: readonly ListedMember[];
  archived: readonly ListedMember[];
}) {
  const pinsById = new Map(pins.filter(row => !row.archived_at).map(row => [row.thread_id, row]));
  const pinRows = pinIds.flatMap(id => pinsById.get(id) ?? []);
  const pinnedIds = new Set(pinRows.map(row => row.thread_id));
  const isPinned = (row: ListedMember) => pinSet ? pinnedIds.has(row.thread_id) : row.pinTag === true;
  return { pins: pinRows, all: listed.filter(row => !row.archived_at && !isPinned(row)), archive: archived, isPinned };
}

/**
 * The sidebar's first Thread, in the order the bands are shown: what a Conversation route with no
 * Thread opens, also after a deletion. `undefined` while the bands cannot answer yet, `null` when they
 * answer that there is none (Studio issue 587):
 * - no answer while the pin set of the current filter is neither accepted nor failed (an owner without
 *   `thread.tags` has an accepted, empty one);
 * - then All, once accepted; if it failed before it was accepted, no answer until a read of it succeeds;
 * - Archive only when All is complete and has no row, pinned rows included, once Archive is accepted.
 */
export function firstSidebarThread(data: Pick<ShellboyData, "listMembership" | "archiveMembership" | "pinnedMembership" | "pinnedThreadIds" | "pinSetAccepted" | "pinnedError">,
  deleted?: ReadonlySet<string>): string | null | undefined {
  if (!data.pinSetAccepted.value && !data.pinnedError.value) return undefined;
  const list = data.listMembership.value, archive = data.archiveMembership.value;
  const bands = sidebarBands({ pins: data.pinnedMembership.value, pinIds: data.pinnedThreadIds.value, pinSet: data.pinSetAccepted.value,
    listed: list.members ?? [], archived: archive.members ?? [] });
  const first = (rows: readonly ListedMember[]) => rows.find(row => !deleted?.has(row.thread_id))?.thread_id;
  const pinned = first(bands.pins);
  if (pinned !== undefined) return pinned;
  if (!list.members) return undefined;
  const listed = first(bands.all);
  if (listed !== undefined) return listed;
  // Archive answers only for an All with no row but deleted ones, before pins are taken out: rows that are all
  // pinned, while the pin read failed, give no answer until the pin line's Retry (Studio issue 587).
  if (first(list.members) !== undefined || !list.complete || !archive.members) return undefined;
  return first(bands.archive) ?? null;
}

export function canCreateFirstThread(data: Parameters<typeof firstSidebarThread>[0]): boolean {
  return !data.pinnedError.peek() && [data.listMembership.peek(), data.archiveMembership.peek()].every(cut => {
    const f = cut.filter;
    return cut.complete && !cut.unconfirmed && !cut.error && f && !f.query && !f.cwd && !f.tags?.length && !f.awaiting && !f.archived && !f.enrolledRoots;
  }) && firstSidebarThread(data) === null;
}

/** A Thread's row and its ancestors, as far as `rowOf` knows them, nearest first. */
export function threadAncestry<R extends Pick<ThreadSummary, "thread_id" | "parent_thread_id">>(id: string | undefined, rowOf: (id: string) => R | undefined): readonly R[] {
  const chain: R[] = [];
  const seen = new Set<string>();
  for (let next = id; next !== undefined && !seen.has(next);) {
    seen.add(next);
    const row = rowOf(next);
    if (!row) break;
    chain.push(row);
    next = row.parent_thread_id;
  }
  return chain;
}

/**
 * An accepted band that has not reached its end, so its count is a lower bound. Its end is the accepted cut's own fact:
 * a continuation dropped by an outage leaves the band where it was (Studio issue 654).
 */
/**
 * An accepted cut that admits nothing (Studio issue 654): it was kept over a lost link, or its last read failed. Only its own
 * accepted replacement ends that; a qualified watch admits reads, not navigation. Its rows and More stay where they are.
 */
export function cutHeld(cut: { readonly loaded?: boolean; readonly unconfirmed?: boolean; readonly error?: unknown } | undefined): boolean {
  return !!cut?.loaded && (cut.unconfirmed === true || cut.error !== undefined);
}

export function bandContinues(band: Pick<ListMembership, "loaded" | "complete">): boolean {
  return band.loaded === true && band.complete !== true;
}

export function sidebarTree({ pages, totals, awaiting, ancestry, pins, pinIds, pinSet, listed, archived, flat, visible, closed, open, allMore, archiveMore, selected }: {
  pages: ReadonlyMap<string, ChildMembership>;
  totals?: ReadonlyMap<string, { count?: number; running?: number }>;
  /**
   * Rows of the Threads that await a human: the awaiting read that also feeds Awaiting (Studio issue 587).
   * They mark a folded parent, never place a row. A partial cut is a lower bound: a mark for a Thread
   * outside it is missing, never wrong.
   */
  awaiting: readonly ListedMember[];
  /** The selected Thread's row and its ancestors known by ID (`threadAncestry`): they reveal it and never place a row. */
  ancestry: readonly ListedMember[];
  pins: readonly ListedMember[];
  pinIds: readonly string[];
  pinSet: boolean;
  /** All's roots read, or the owner's flat results while filtering. */
  listed: readonly ListedMember[];
  /** Archive's roots read, or the owner's flat results while filtering. */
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
  // An awaiting Thread marks every ancestor whose link is known: its parent, then up through the rows a read
  // holds; an unknown link ends the walk, and so does a link this band does not show under its parent (archived
  // differently, or pinned): a parent marks only what opening it can show (Studio issue 587).
  const urgency = (rows: readonly ListedMember[], shownUnderParent: (link: ListedMember) => boolean) => {
    const byAncestor = new Map<string, ListedMember[]>();
    const known = new Map([...owned, ...ancestors, ...awaiting.map(row => [row.thread_id, row] as const)]);
    if (!flat) for (const row of rows) {
      if (!isAwaiting(row)) continue;
      const seen = new Set([row.thread_id]);
      for (let link = known.get(row.thread_id) ?? row; link.parent_thread_id !== undefined && shownUnderParent(link);) {
        const ancestor = link.parent_thread_id;
        if (seen.has(ancestor)) break;
        seen.add(ancestor);
        const marks = byAncestor.get(ancestor);
        if (marks) marks.push(row); else byAncestor.set(ancestor, [row]);
        const next = known.get(ancestor);
        if (!next) break;
        link = next;
      }
    }
    return byAncestor;
  };
  const revealBands = new Set<SidebarBand>();
  const revealParents = new Set<string>();
  const reveal = (band: SidebarBand, path: readonly string[]) => {
    revealBands.add(band);
    for (let i = 1; i < path.length; i++) revealParents.add(JSON.stringify([band, ...path.slice(0, i)]));
  };
  const bands = sidebarBands({ pins, pinIds, pinSet, listed, archived });
  const demand = new Map<string, ChildQuery>();
  const totalDemand = new Map<string, ChildQuery>();
  // Rows a sidebar read holds; the reveal reads by ID only the ancestors outside them.
  const owned = new Map<string, ListedMember>();
  for (const row of [...bands.pins, ...listed, ...archived, ...[...pages.values()].flatMap(page => page.rows)]) owned.set(row.thread_id, row);
  const revealRead = new Set<string>();
  const ancestors = new Map(ancestry.map(row => [row.thread_id, row]));
  function band(key: SidebarBand, rows: readonly ListedMember[], partial: boolean) {
    const enabled = visible && !closed.includes(key);
    const isChildOccurrence = (row: ListedMember) => key === "archive" || !bands.isPinned(row);
    const urgencyByParent = urgency(awaiting, link => !!link.archived_at === (key === "archive") && isChildOccurrence(link));
    const awaitingIds = new Map<SidebarOccurrence, ReadonlySet<string>>();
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
      const readRetry = readFailed(page?.error);
      const footer = expanded && (page?.action === "more" || !!page?.continuationError || !!page?.loadingMore || (page?.action === "offline" && page.nextCursor !== undefined));
      const offset = Number(readRetry);
      const setsize = page?.partial ? -1 : direct.length + offset + Number(footer);
      // The awaiting descendants counted once each, whether shown in the branch or known only by their chain.
      const counted = new Set<string>();
      // Exact only for an occurrence with no children or a loaded complete child page. A missing page
      // (only listed children counted) or a partial page anywhere in the branch is a lower bound.
      let exact = !available || (page?.loaded === true && !page.partial);
      const children = direct.map((child, index) => {
        if (isAwaiting(child)) counted.add(child.thread_id);
        const node = visit(child, pageKey, path, { posinset: offset + index + 1, setsize });
        for (const id of awaitingIds.get(node) ?? []) counted.add(id);
        exact &&= node.awaiting.exact;
        return node;
      });
      // An awaiting descendant can annotate a branch but cannot admit children or complete a page.
      for (const hint of urgencyByParent.get(parent) ?? []) if (!path.includes(hint.thread_id)) counted.add(hint.thread_id);
      const awaiting = counted.size;
      const node: SidebarOccurrence = { member: row, source, occurrence, query, children, depth: ancestry.length, childAvailable: available, expanded, busy: !!(page?.firstLoading || page?.action === "busy" || page?.loadingMore),
        footer, page, position,
        readRetryPosition: readRetry ? { posinset: 1, setsize } : undefined,
        footerPosition: footer ? { posinset: offset + direct.length + 1, setsize } : undefined,
        totals: scopedTotals, awaiting: { count: awaiting, exact },
        urgency: awaiting > 0 ? "awaiting" : (scopedTotals?.running ?? 0) > 0 ? "running" : undefined };
      awaitingIds.set(node, counted);
      return node;
    };
    const roots = rows.map((row, i) => visit(row, rootSource, [], { posinset: i + 1, setsize: partial ? -1 : rows.length }));
    // The selected Thread's ancestry is a reveal hint only. Neither it nor selection supplies child
    // membership. An ancestor no sidebar read holds is read by ID, one level at a time (Studio issue 587).
    if (!flat && selected) {
      const rootIds = new Set(roots.map(root => root.member.thread_id));
      const inScope = (row: ListedMember) => !!row.archived_at === (key === "archive") && isChildOccurrence(row);
      const lookup = (id: string) => owned.get(id) ?? ancestors.get(id);
      const seen = new Set<string>();
      const path: string[] = [];
      for (let row = lookup(selected); row && !seen.has(row.thread_id);) {
        path.unshift(row.thread_id);
        if (rootIds.has(row.thread_id)) {
          reveal(key, path);
          break;
        }
        if (!inScope(row)) break;
        seen.add(row.thread_id);
        const parentId = row.parent_thread_id;
        if (parentId === undefined) break;
        if (!owned.has(parentId)) revealRead.add(parentId);
        const parent = lookup(parentId);
        row = parent && childAvailable(parent, totals?.get(childPageKey(parent.thread_id, archiveMode))?.count) ? parent : undefined;
      }
    }
    // "Threads: N" counts the band's top-level rows, a lower bound while the band has more pages.
    return { key, roots, count: roots.length, partial, open: !closed.includes(key) };
  }
  const pinned = band("pins", bands.pins, false);
  const all = band("all", bands.all, allMore);
  const archive = band("archive", bands.archive, archiveMore);
  return { groups: [...(pinned.roots.length ? [pinned] : []), all, ...(archive.count || archiveMore ? [archive] : [])], demand, totalDemand,
    revealBands: [...revealBands].sort(), revealParents: [...revealParents].sort(), revealRead: [...revealRead].sort() };
}
