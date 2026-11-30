import type { HistoryItem } from "../../data/src/protocol";
import type { ProjectedSavedItem, SavedItemProjection } from "./conversation-items";
import type { PendingOwnMessage } from "./model";

export type OwnSendTailRow = Readonly<{ kind: "own"; row: PendingOwnMessage }>
  | Readonly<{ kind: "live"; inputThroughNodeId?: string | null; item: ProjectedSavedItem; outputLimit?: import("../../data/src/protocol").AttemptOutputLimit }>;
export type PositionedOwnSendRow = OwnSendTailRow & { readonly afterSequenceIndex: number };
export interface OwnSendLocalRegion {
  readonly scope: string;
  readonly cohort: readonly PendingOwnMessage[];
  readonly localRows: readonly PendingOwnMessage[];
  readonly retire: readonly PendingOwnMessage[];
  readonly tailRows: readonly PositionedOwnSendRow[];
}

interface PlacementIndex {
  readonly positions: ReadonlyMap<string | undefined, number>;
  readonly last: number;
  readonly afterByPosition: readonly number[];
}
const byProjection = new WeakMap<SavedItemProjection, WeakMap<readonly HistoryItem[], PlacementIndex>>();
function placementIndex(rows: readonly HistoryItem[], projection?: SavedItemProjection): PlacementIndex {
  const cached = projection && byProjection.get(projection)?.get(rows);
  if (cached) return cached;
  // Only saved path membership qualifies an input boundary; ordinals are not path positions.
  const positions = new Map(rows.map((row, i) => [row.node_id, i]));
  const items = new Map(projection?.items.map(item => [item.key, item]));
  const groups = new Map(projection?.workGroups?.map(group => [group.key, group.memberKeys]));
  const last = (projection?.sequence?.length ?? 0) - 1;
  const emitted = (projection?.sequence ?? []).map(entry => {
    const keys = entry.kind === "conversation" ? [entry.itemKey] : groups.get(entry.groupKey) ?? [];
    const nodes = keys.flatMap(key => {
      const source = items.get(key)?.source;
      if (!source || (source.kind === "text" && source.text === "" && source.textComplete === true)) return [];
      const position = positions.get(source.nodeId);
      return position === undefined ? [] : [position];
    });
    return nodes.length ? Math.max(...nodes) : undefined;
  });
  const afterByPosition = new Array<number>(rows.length).fill(-1);
  emitted.forEach((position, index) => { if (position !== undefined) afterByPosition[position] = index; });
  for (let i = 1; i < afterByPosition.length; i++) afterByPosition[i] = Math.max(afterByPosition[i - 1]!, afterByPosition[i]!);
  const result = { positions, last, afterByPosition };
  if (projection) {
    let byRows = byProjection.get(projection);
    if (!byRows) { byRows = new WeakMap(); byProjection.set(projection, byRows); }
    byRows.set(rows, result);
  }
  return result;
}

export function hasCompleteSavedText(row: HistoryItem): boolean {
  return !!row.items?.some(item => item.kind === "text" && item.text !== "")
    && row.items.every(item => item.kind !== "unavailable" && (item.kind !== "text" || item.text_complete === true));
}

export function ownSendPresentation(scope: string, cohort: readonly PendingOwnMessage[], rows: readonly HistoryItem[], live: readonly OwnSendTailRow[], projection?: SavedItemProjection): OwnSendLocalRegion {
  const { positions, last, afterByPosition } = placementIndex(rows, projection);
  const saved = new Map(rows.filter(row => row.kind === "user").map(row => [row.node_id, row]));
  const slots = new Set(projection?.items.flatMap(({ source }) => source.kind === "user" || source.kind === "unavailable" ? [source.nodeId] : []));
  const complete = new Set(projection?.items.flatMap(({ source }) => source.kind === "user" && source.textComplete === true && source.text !== "" ? [source.nodeId] : []));
  const matched = (row: PendingOwnMessage) => row.phase === "saved" && saved.has(row.messageId);
  const retire = cohort.filter(row => matched(row) && complete.has(row.messageId) && hasCompleteSavedText(saved.get(row.messageId)!));
  const localRows = cohort.filter(row => !matched(row) || !slots.has(row.messageId));
  const placed = live.flatMap(row => {
    if (row.kind !== "live") return [];
    const boundary = row.inputThroughNodeId;
    const position = boundary === null ? -1 : boundary === undefined ? undefined : positions.get(boundary);
    const afterSequenceIndex = position === undefined ? last : afterByPosition[position] ?? -1;
    const afterOwn = position !== undefined || boundary == null ? -1 : localRows.findIndex(own => own.messageId === boundary);
    return [{ row: { ...row, afterSequenceIndex }, afterOwn }];
  });
  const tailRows: PositionedOwnSendRow[] = placed.filter(entry => entry.afterOwn === -1).map(entry => entry.row);
  localRows.forEach((row, index) => {
    tailRows.push({ kind: "own", row, afterSequenceIndex: last });
    tailRows.push(...placed.filter(entry => entry.afterOwn === index).map(entry => entry.row));
  });
  return Object.freeze({ scope, cohort: Object.freeze(cohort), localRows: Object.freeze(localRows),
    retire: Object.freeze(retire), tailRows: Object.freeze(tailRows) });
}
