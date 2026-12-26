import type { HistoryItem } from "../../data/src/protocol";
import { projectSelectedItems, type ProjectedSavedItem, type SavedItemProjection } from "./conversation-items";
import type { OwnSend, OwnSendEntry } from "./model";

/**
 * The footer's own-send fact: the shown Thread's own send whose acceptance is unconfirmed, or none. Every footer row maps
 * this one projection of the Thread's own send record; visiting another Thread changes nothing about it (#613, #618).
 */
export type OwnSendRow = Readonly<{ kind: "unconfirmed"; text: string; operationId: string }> | Readonly<{ kind: "none" }>;
export function ownSendRow(record: OwnSendEntry | undefined, threadId: string | undefined): OwnSendRow {
  return record?.state === "unconfirmed" && record.thread === threadId ? { kind: "unconfirmed", text: record.text, operationId: record.operationId } : { kind: "none" };
}

export function ownSendAtTail(row: OwnSend): boolean {
  if (row.slotKey) return !row.preparing && row.place === "tail";
  return row.state === "refused" || !row.preparing && row.state !== "unconfirmed" && row.place === "tail";
}

export function ownSendInPending(rows: readonly OwnSend[]): OwnSend | undefined {
  for (let i = rows.length - 1; i >= 0; --i) {
    const row = rows[i]!;
    if (!row.slotKey && (row.state === "unconfirmed" || !row.preparing && row.place === "pending" && row.state !== "refused")) return row;
  }
}

export type OwnSendTailRow = Readonly<{ kind: "own"; row: OwnSend }>
  | Readonly<{ kind: "live"; inputThroughNodeId?: string | null; inputOperationId?: string; item: ProjectedSavedItem; outputLimit?: import("../../data/src/protocol").AttemptOutputLimit }>;
export type PositionedOwnSendRow = OwnSendTailRow & { readonly afterSequenceIndex: number };
export interface OwnSendLocalRegion {
  readonly cohort: readonly OwnSend[];
  readonly localRows: readonly OwnSend[];
  readonly retire: readonly OwnSend[];
  readonly tailRows: readonly PositionedOwnSendRow[];
  readonly deferredInputs?: ReadonlyMap<string, { readonly nodeId: string; readonly row: OwnSend }>;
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
  const emitted = (projection?.sequence ?? []).map((entry, index) => {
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

export function ownSendPresentation(cohort: readonly OwnSend[], rows: readonly HistoryItem[], live: readonly OwnSendTailRow[], projection?: SavedItemProjection, placement?: import("../../data/src/protocol").HistoryWindowPlacement, ownerPlacement = placement !== undefined, matched?: OwnSendLocalRegion["deferredInputs"]): OwnSendLocalRegion {
  const { positions, last, afterByPosition } = placementIndex(rows, projection);
  const operations = new Map(rows.flatMap(row => row.kind === "user" && row.node_id && row.provenance?.client_operation_id
    ? [[row.node_id, row.provenance.client_operation_id] as const] : []));
  for (const input of placement?.outstanding_inputs ?? []) {
    if (input.position && !operations.has(input.position.node_id)) operations.set(input.position.node_id, input.client_operation_id);
  }
  const painted = projection?.items.filter(item => item.source.nodeId && (item.source.kind === "user" && item.source.text.length > 0 || item.source.kind === "attachment")) ?? [];
  const retire = cohort.filter(row => !row.preparing && painted.some(({ source }) =>
    (source.kind === "user" || row.kind === "files" && row.text.trim() === "") && (row.messageId === source.nodeId || operations.get(source.nodeId!) === row.operationId)));
  const retiring = new Set(retire.map(row => row.operationId));
  const localRows = cohort.filter(row => !retiring.has(row.operationId));
  const tailRows: PositionedOwnSendRow[] = [];
  const byInput = new Map(localRows.filter(ownSendAtTail).flatMap(row => row.kind !== "files" ? [[row.operationId, row] as const] : []));
  const legacyPlaced = new Set<OwnSend>();
  const deferredInputs = new Map(matched);
  const deferredNodes = new Set(rows.filter(node => node.kind === "user" && node.items === null).map(node => node.node_id));
  for (const { key, source } of matched ? [] : projection?.items ?? []) {
    if (!source.nodeId || !deferredNodes.has(source.nodeId) || (source.kind !== "unavailable" && source.kind !== "unknown")) continue;
    const row = localRows.find(row => !row.preparing && (row.messageId === source.nodeId || operations.get(source.nodeId!) === row.operationId));
    if (!row) continue;
    deferredInputs.set(key, { nodeId: source.nodeId, row });
  }
  const replacements = new Set([...deferredInputs.values()].map(input => input.row));
  const placeOwn = (row: OwnSend, afterSequenceIndex: number) => {
    if (legacyPlaced.has(row) || replacements.has(row)) return;
    legacyPlaced.add(row);
    tailRows.push({ kind: "own", row, afterSequenceIndex });
  };
  // A Turn start identifies the initiating input, not its admission. Keep
  // unsaved input after the selected path until the exact saved user appears.
  for (const row of ownerPlacement ? [] : live) {
    if (row.kind !== "live") continue;
    const input = row.inputOperationId;
    const own = input === undefined ? undefined : byInput.get(input);
    // The prompt frontier still places standalone previews among saved rows. It
    // never decides which pending send is the input, or whether to show text.
    const boundary = row.inputThroughNodeId;
    const position = boundary === null ? -1 : boundary === undefined ? undefined : positions.get(boundary);
    const previewSlot = position === undefined ? last : afterByPosition[position] ?? -1;
    const afterSequenceIndex = input === undefined ? previewSlot : last;
    if (own) placeOwn(own, last);
    tailRows.push({ ...row, afterSequenceIndex });
  }
  for (const row of localRows) if (ownSendAtTail(row)) {
    const position = placement?.outstanding_inputs?.find(input => input.client_operation_id === row.operationId)?.position;
    const previous = position && rows.reduce((index, node, i) => (node.selection?.ordinal ?? Infinity) < position.ordinal ? i : index, -1);
    const after = position && rows.some(node => (node.selection?.ordinal ?? -1) >= position.ordinal)
      ? afterByPosition[previous ?? -1] ?? -1 : last;
    placeOwn(row, after);
  }
  return Object.freeze({ cohort: Object.freeze(cohort), localRows: Object.freeze(localRows),
    retire: Object.freeze(retire), tailRows: Object.freeze(tailRows), ...(deferredInputs.size && { deferredInputs }) });
}

/** Re-run the existing partitioner so own rows never contribute to Work membership or counts. */
export function projectDeferredOwnInputs(projection: SavedItemProjection, inputs: NonNullable<OwnSendLocalRegion["deferredInputs"]>): SavedItemProjection {
  const byKey = new Map(projection.items.map(item => [item.canonicalKey, item]));
  return projectSelectedItems(projection.items.map(item => item.source), (_, canonicalKey) => {
    const item = byKey.get(canonicalKey);
    if (!item) return undefined;
    const own = inputs.get(item.key);
    return { key: item.key, placedReply: item.placedReply, ...(own && { presentation: ownSendAtTail(own.row) ? "own" : "omit" }) };
  });
}
