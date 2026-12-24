import type { HistoryItem } from "../../data/src/protocol";
import type { ProjectedSavedItem, SavedItemProjection } from "./conversation-items";
import type { OwnSend, OwnSendEntry } from "./model";

/**
 * The footer's own-send fact: the shown Thread's own send whose acceptance is unconfirmed, or none. Every footer row maps
 * this one projection of the Thread's own send record; visiting another Thread changes nothing about it (#613, #618).
 */
export type OwnSendRow = Readonly<{ kind: "unconfirmed"; text: string; operationId: string }> | Readonly<{ kind: "none" }>;
export function ownSendRow(record: OwnSendEntry | undefined, threadId: string | undefined): OwnSendRow {
  return record?.state === "unconfirmed" && record.thread === threadId ? { kind: "unconfirmed", text: record.text, operationId: record.operationId } : { kind: "none" };
}

export type OwnSendTailRow = Readonly<{ kind: "own"; row: OwnSend }>
  | Readonly<{ kind: "live"; inputThroughNodeId?: string | null; inputOperationId?: string; item: ProjectedSavedItem; outputLimit?: import("../../data/src/protocol").AttemptOutputLimit }>;
export type PositionedOwnSendRow = OwnSendTailRow & { readonly afterSequenceIndex: number };
export interface OwnSendLocalRegion {
  readonly cohort: readonly OwnSend[];
  readonly localRows: readonly OwnSend[];
  readonly retire: readonly OwnSend[];
  readonly tailRows: readonly PositionedOwnSendRow[];
}

interface PlacementIndex {
  readonly saved: ReadonlySet<string | undefined>;
  readonly positions: ReadonlyMap<string | undefined, number>;
  readonly last: number;
  readonly afterByPosition: readonly number[];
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
  const result = { saved, positions, last, afterByPosition };
  if (projection) {
    let byRows = byProjection.get(projection);
    if (!byRows) { byRows = new WeakMap(); byProjection.set(projection, byRows); }
    byRows.set(rows, result);
  }
  return result;
}

export function ownSendPresentation(cohort: readonly OwnSend[], rows: readonly HistoryItem[], live: readonly OwnSendTailRow[], projection?: SavedItemProjection, placement?: import("../../data/src/protocol").HistoryWindowPlacement, ownerPlacement = placement !== undefined): OwnSendLocalRegion {
  if (ownerPlacement) {
    const positions = new Map(placement?.outstanding_inputs.map(input => [input.client_operation_id, input.position]));
    const retire = cohort.filter(row => {
      const position = positions.get(row.operationId);
      return !!position && (row.messageId === undefined || row.messageId === position.node_id);
    });
    const retired = new Set(retire);
    return Object.freeze({ cohort: Object.freeze(cohort), retire: Object.freeze(retire),
      localRows: Object.freeze(cohort.filter(row => !retired.has(row))), tailRows: Object.freeze([]) });
  }
  const { saved, positions, last, afterByPosition } = placementIndex(rows, projection);
  // The send's operation ID in History ends it in any state; Core saves it for every kind (#618).
  const retire = cohort.filter(row => saved.has(row.operationId));
  // An accepted image draft is also known by its exact saved node.
  const savedAttachmentNodes = new Set(rows.filter(row => row.kind === "user").map(row => row.node_id));
  for (const row of cohort) if (row.kind === "files" && !saved.has(row.operationId) && row.state === "accepted" && row.messageId && savedAttachmentNodes.has(row.messageId)) retire.push(row);
  const retiring = new Set(retire.map(row => row.operationId));
  const localRows = cohort.filter(row => !retiring.has(row.operationId));
  const tailRows: PositionedOwnSendRow[] = [];
  const byInput = new Map(localRows.flatMap(row => row.kind !== "files" ? [[row.operationId, row] as const] : []));
  const legacyPlaced = new Set<OwnSend>();
  const placeOwn = (row: OwnSend, afterSequenceIndex: number) => {
    if (legacyPlaced.has(row)) return;
    legacyPlaced.add(row);
    tailRows.push({ kind: "own", row, afterSequenceIndex });
  };
  // A Turn start identifies the initiating input, not its admission. Keep
  // unsaved input after the selected path until the exact saved user appears.
  for (const row of live) {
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
  for (const row of localRows) placeOwn(row, last);
  return Object.freeze({ cohort: Object.freeze(cohort), localRows: Object.freeze(localRows),
    retire: Object.freeze(retire), tailRows: Object.freeze(tailRows) });
}
