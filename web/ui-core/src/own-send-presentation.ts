import type { HistoryItem } from "../../data/src/protocol";
import type { ProjectedSavedItem, SavedItemProjection } from "./conversation-items";
import type { PendingOwnMessage } from "./model";

export type OwnSendTailRow = Readonly<{ kind: "own"; row: PendingOwnMessage }>
  | Readonly<{ kind: "live"; inputThroughNodeId?: string | null; inputOperationId?: string; item: ProjectedSavedItem; outputLimit?: import("../../data/src/protocol").AttemptOutputLimit }>;
export type PositionedOwnSendRow = OwnSendTailRow & { readonly afterSequenceIndex: number };
export interface OwnSendLocalRegion {
  readonly scope: string;
  readonly cohort: readonly PendingOwnMessage[];
  readonly localRows: readonly PendingOwnMessage[];
  readonly retire: readonly PendingOwnMessage[];
  readonly tailRows: readonly PositionedOwnSendRow[];
}

interface PlacementIndex {
  readonly saved: ReadonlySet<string | undefined>;
  readonly positions: ReadonlyMap<string | undefined, number>;
  readonly last: number;
  readonly afterByPosition: readonly number[];
  readonly starts: ReadonlyMap<string, number>;
  readonly latestStart: string | undefined;
}
const byProjection = new WeakMap<SavedItemProjection, WeakMap<readonly HistoryItem[], PlacementIndex>>();
function placementIndex(rows: readonly HistoryItem[], projection?: SavedItemProjection): PlacementIndex {
  const cached = projection && byProjection.get(projection)?.get(rows);
  if (cached) return cached;
  const saved = new Set(rows.flatMap(row => row.kind === "user" ? [row.provenance?.client_operation_id] : []));
  // Only saved path membership qualifies an input boundary; ordinals are not path positions.
  const positions = new Map(rows.map((row, i) => [row.node_id, i]));
  const items = new Map(projection?.items.map(item => [item.key, item]));
  const groups = new Map(projection?.workGroups?.map(group => [group.key, group.memberKeys]));
  const last = (projection?.sequence?.length ?? 0) - 1;
  const startByNode = new Map<string, string>();
  let latestStart: string | undefined;
  for (const row of rows) {
    const start = row.provenance?.notification;
    if (start?.kind !== "turn_started") continue;
    latestStart = start.input_operation_id;
    if (row.node_id && latestStart !== undefined) startByNode.set(row.node_id, latestStart);
  }
  const starts = new Map<string, number>();
  const emitted = (projection?.sequence ?? []).map((entry, index) => {
    const keys = entry.kind === "conversation" ? [entry.itemKey] : groups.get(entry.groupKey) ?? [];
    const nodes = keys.flatMap(key => {
      const source = items.get(key)?.source;
      if (!source || (source.kind === "text" && source.text === "" && source.textComplete === true)) return [];
      const start = source.nodeId === undefined ? undefined : startByNode.get(source.nodeId);
      if (start !== undefined && !starts.has(start)) starts.set(start, index);
      const position = positions.get(source.nodeId);
      return position === undefined ? [] : [position];
    });
    return nodes.length ? Math.max(...nodes) : undefined;
  });
  const afterByPosition = new Array<number>(rows.length).fill(-1);
  emitted.forEach((position, index) => { if (position !== undefined) afterByPosition[position] = index; });
  for (let i = 1; i < afterByPosition.length; i++) afterByPosition[i] = Math.max(afterByPosition[i - 1]!, afterByPosition[i]!);
  const result = { saved, positions, last, afterByPosition, starts, latestStart };
  if (projection) {
    let byRows = byProjection.get(projection);
    if (!byRows) { byRows = new WeakMap(); byProjection.set(projection, byRows); }
    byRows.set(rows, result);
  }
  return result;
}

export function ownSendPresentation(scope: string, cohort: readonly PendingOwnMessage[], rows: readonly HistoryItem[], live: readonly OwnSendTailRow[], projection?: SavedItemProjection): OwnSendLocalRegion {
  const { saved, positions, last, afterByPosition, starts, latestStart } = placementIndex(rows, projection);
  const retire = cohort.filter(row => row.plainMessageSend === true && row.receiptId !== undefined && saved.has(row.receiptId));
  // A submitted image draft is not a plain send. Retire it only on its exact accepted user node.
  const savedAttachmentNodes = new Set(rows.filter(row => row.kind === "user").map(row => row.node_id));
  for (const row of cohort) if (row.attachmentDraftSend && row.phase === "accepted" && row.messageId && savedAttachmentNodes.has(row.messageId)) retire.push(row);
  const retiring = new Set(retire.map(row => row.operationId));
  const localRows = cohort.filter(row => !retiring.has(row.operationId));
  const byInput = new Map(localRows.flatMap(row => row.plainMessageSend && row.receiptId !== undefined ? [[row.receiptId, row] as const] : []));
  const tailRows: PositionedOwnSendRow[] = [];
  const placed = new Set<PendingOwnMessage>();
  const placeOwn = (row: PendingOwnMessage, afterSequenceIndex: number) => {
    if (placed.has(row)) return;
    placed.add(row);
    tailRows.push({ kind: "own", row, afterSequenceIndex });
  };
  // History can publish the start before the first live text. Insert before its
  // existing sequence entry, so saving the human row does not move the notice.
  const first = latestStart === undefined ? undefined : byInput.get(latestStart);
  const firstSlot = latestStart === undefined ? undefined : starts.get(latestStart);
  if (first && firstSlot !== undefined) placeOwn(first, firstSlot - 1);
  for (const row of live) {
    if (row.kind !== "live") continue;
    const input = row.inputOperationId;
    const own = input === undefined ? undefined : byInput.get(input);
    const start = input === undefined ? undefined : starts.get(input);
    // The prompt frontier still places standalone previews among saved rows. It
    // never decides which pending send is the input, or whether to show text.
    const boundary = row.inputThroughNodeId;
    const position = boundary === null ? -1 : boundary === undefined ? undefined : positions.get(boundary);
    const previewSlot = position === undefined ? last : afterByPosition[position] ?? -1;
    const afterSequenceIndex = input === undefined ? previewSlot : last;
    if (own) placeOwn(own, start === undefined ? afterSequenceIndex : start - 1);
    tailRows.push({ ...row, afterSequenceIndex });
  }
  for (const row of localRows) placeOwn(row, last);
  return Object.freeze({ scope, cohort: Object.freeze(cohort), localRows: Object.freeze(localRows),
    retire: Object.freeze(retire), tailRows: Object.freeze(tailRows) });
}
