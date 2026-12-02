import type { ThreadSummary } from "../../data/src";
import { threadTree, type ThreadRow } from "./threads";
import { statusOfActivity } from "./status";

export const SIDEBAR_PIN_TAG = "pin";
export interface SidebarRow extends ThreadRow { key: string; descendants: number; awaiting: number; running: number; reveal: boolean; }
/** `count` is the band's Threads: pinned roots for Pins, listed rows for All and Archive. */
export interface SidebarGroup { key: "pins" | "all" | "archive"; rows: SidebarRow[]; count: number; }

export type ChildPagesByBand = Readonly<Record<"pins" | "all" | "archive", ReadonlyMap<string, readonly ThreadSummary[]>>>;
export const childQueryIdentity = (band: "pins" | "all" | "archive", parent: string, archiveMode: "only" | "exclude"): string => JSON.stringify([band, archiveMode, parent]);

function groupsFor(items: readonly ThreadSummary[], pinIds: readonly string[], selected?: string, flat = false, allItems: readonly ThreadSummary[] = items, band: "pins" | "all" | "archive" = "all", pages?: ChildPagesByBand, urgencyRows: readonly ThreadSummary[] = items): SidebarGroup[] {
  const acceptedByQuery = pages?.[band];
  const acceptedChildren = new Map<string, readonly ThreadSummary[]>();
  for (const parent of items) {
    const archiveMode = parent.archived_at || band === "archive" ? "only" : "exclude";
    const rows = acceptedByQuery?.get(childQueryIdentity(band, parent.thread_id, archiveMode));
    if (rows) acceptedChildren.set(parent.thread_id, rows);
  }
  const acceptedRows = [...acceptedChildren.values()].flat();
  const treeItems = flat ? items.map(item => ({ ...item, parent_thread_id: undefined })) : [...items, ...acceptedRows];
  const tree = threadTree(treeItems, new Map(), flat ? new Map() : acceptedChildren, band === "pins" ? new Set(pinIds) : undefined);
  const byId = new Map(tree.map((row, index) => [row.summary.thread_id, index]));
  const ends: number[] = [];
  const totals = tree.map(() => ({ descendants: 0, awaiting: 0, running: 0 }));
  const acceptedIds = new Set(acceptedRows.map(row => row.thread_id));
  const ancestors: number[] = [];
  // A preorder subtree is contiguous; close it once and roll its status totals up.
  const close = (end: number) => {
    const index = ancestors.pop()!;
    ends[index] = end;
    const row = tree[index]!;
    const total = totals[index]!;
    total.descendants = end - index - 1;
    const parent = ancestors.at(-1);
    if (parent !== undefined) {
      totals[parent]!.awaiting += total.awaiting + Number(row.status === "awaiting");
      totals[parent]!.running += total.running + Number(row.status === "running");
    }
  };
  tree.forEach((row, index) => {
    while (ancestors.length > row.depth) close(index);
    ancestors.push(index);
  });
  while (ancestors.length) close(tree.length);
  // Preserve owner-provided urgency summaries without admitting unaccepted rows into tree membership.
  for (const row of urgencyRows) {
    const parentIndex = row.parent_thread_id ? byId.get(row.parent_thread_id) : undefined;
    if (parentIndex === undefined || acceptedIds.has(row.thread_id)) continue;
    const status = row.awaiting_named_count ? "awaiting" : statusOfActivity(row.activity);
    if (status === "awaiting") totals[parentIndex]!.awaiting++;
    if (status === "running") totals[parentIndex]!.running++;
  }

  const project = (band: SidebarGroup["key"], start: number, end: number, baseDepth: number): SidebarRow[] => {
    const rows: SidebarRow[] = [];
    const path: SidebarRow[] = [];
    for (let index = start; index < end; index++) {
      const row = tree[index]!;
      const depth = flat ? 0 : row.depth - baseDepth;
      path.length = depth;
      if (row.summary.thread_id === selected) for (const parent of path) parent.reveal = true;
      const key = JSON.stringify([band, ...path.map(parent => parent.summary.thread_id), row.summary.thread_id]);
      const counts = flat ? { descendants: 0, awaiting: 0, running: 0 } : totals[index]!;
      const copy = { ...row, ...counts, childCount: flat ? 0 : row.childCount, depth, key, reveal: false };
      rows.push(copy);
      path.push(copy);
    }
    return rows;
  };
  const roots = pinIds.flatMap(id => { const index = byId.get(id); return index === undefined ? [] : [index]; });
  const pins = roots.flatMap(index => project("pins", index, flat ? index + 1 : ends[index]!, tree[index]!.depth));
  const allIds = new Set([...allItems.map(item => item.thread_id), ...acceptedRows.map(item => item.thread_id)]);
  const all = flat
    ? allItems.flatMap(item => { const index = byId.get(item.thread_id); return index === undefined ? [] : project(band, index, index + 1, 0); })
    : project(band, 0, tree.length, 0).filter(row => allIds.has(row.summary.thread_id));
  return [...(pins.length ? [{ key: "pins" as const, rows: pins, count: roots.length }] : []), { key: band, rows: all, count: all.length }];
}

/**
 * `items` holds every row a band may show (listed, archived and the owner's pinned rows); `pinIds` is
 * the owner's ordered pinned IDs (`thread.list` with the `pin` tag), the only source of Pins membership;
 * archived rows are dropped from All; archived rows are dropped from Pins, matching the base membership contract.
 * `allItems` and `archivedItems` are the owner's All and Archive reads, each its own tree, in Core order.
 */
export function sidebarGroups(items: readonly ThreadSummary[], pinIds: readonly string[], selected?: string, flat = false, allItems: readonly ThreadSummary[] = items, archivedItems: readonly ThreadSummary[] = [], archiveHasMore = false, pages?: ChildPagesByBand): SidebarGroup[] {
  // Archived Threads appear only in Archive; the owner supplies each band's order.
  const unarchived = (rows: readonly ThreadSummary[]) => rows.filter(item => !item.archived_at);
  const pinUrgency = [...allItems, ...archivedItems];
  const pinned = groupsFor(unarchived(items), pinIds, selected, flat, [], "pins", pages, pinUrgency).find(group => group.key === "pins");
  // Build the All tree from its own membership so hidden pin-only parents cannot affect depth or totals.
  const all = groupsFor(unarchived(allItems), [], selected, flat, unarchived(allItems), "all", pages).find(group => group.key === "all")!;
  // Archive is built the same way: archived children under their archived parent; an archived child of a listed parent is a root.
  const archive = groupsFor(archivedItems, [], selected, flat, archivedItems, "archive", pages).find(group => group.key === "archive")!;
  return [...(pinned?.rows.length ? [pinned] : []), all, ...(archive.rows.length || archiveHasMore ? [archive] : [])];
}
