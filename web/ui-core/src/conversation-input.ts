import type { HistoryItem } from "../../data/src/protocol";
import { ownSendPresentation, type OwnSendTailRow } from "./own-send-presentation";
import type { HandoffRecord } from '../../data/src/handoff';
import type { EndMessageMarker, WorkItem } from '../../data/src/protocol';
import type { WindowAcceptedSnapshot } from './window';
import type { OwnUserDecision, ConversationDisplayPlan } from './conversation-display-plan';
import { projectHistoryWindowItems, projectOwnedHandoffFacts, projectSavedItems,
  normalizeLiveWorkFacts, scopeIssuedWorkFacts,
  type NormalizedSavedItem, type SavedItemProjection } from './conversation-items';

export interface CanonicalHistoryInput {
 readonly rows:WindowAcceptedSnapshot['rows'];readonly revision:number|undefined;readonly scope:string;
 readonly projection:SavedItemProjection;
}
const replyDisplayKey = (node: string): string => JSON.stringify(['reply', node]);

function keySavedReplies(projection: SavedItemProjection, rows: readonly HistoryItem[]): SavedItemProjection {
  const firstText = new Map(rows.filter(row => row.node_id && row.kind === 'assistant_response')
    .map(row => [row.node_id!, row.items?.find(item => item.kind === 'text')?.item_identity]));
  const keys = new Map<string, string>();
  for (const item of projection.items) {
    const source = item.source;
    if (!('domain' in source) && source.kind === 'text' && firstText.get(source.nodeId) === source.itemIdentity) {
      keys.set(item.key, replyDisplayKey(source.nodeId));
    }
  }
  if (!keys.size) return projection;
  return { ...projection, items: projection.items.map(item => keys.has(item.key) ? { ...item, key: keys.get(item.key)! } : item),
    sequence: projection.sequence?.map(entry => entry.kind === 'conversation' && keys.has(entry.itemKey)
      ? { ...entry, itemKey: keys.get(entry.itemKey)! } : entry) };
}

function canonicalHistoryInput(snapshot:WindowAcceptedSnapshot,scope:string):CanonicalHistoryInput{
 const held=snapshot.canonicalInput;
 const sameRows=held&&held.revision===snapshot.revision&&held.rows.length===snapshot.rows.length
   &&(held.rows === snapshot.rows || held.rows.every((row,index)=>row===snapshot.rows[index]));
 if(held&&sameRows&&held.scope===scope)return held;
 return Object.freeze({rows:snapshot.rows,revision:snapshot.revision,scope,
  projection:projectHistoryWindowItems({revision:snapshot.revision??0,nodes:snapshot.rows,keyScope:Object.freeze([scope])}).projection});
}

export interface ConversationIdentity {
  readonly rows: WindowAcceptedSnapshot['rows']; readonly revision: number | undefined;
  readonly records?: readonly HandoffRecord[]; readonly work: WorkCaptureDescriptor;
  readonly own?: OwnSendIdentity; readonly scope: string; readonly current: boolean;
}
export interface WorkCaptureDescriptor {
  readonly source: object;
  readonly facts: readonly NormalizedSavedItem[];
  readonly endedTurnIds?: readonly string[];
}
export const EMPTY_WORK_SOURCE = Object.freeze({});
export const EMPTY_WORK_DESCRIPTOR: WorkCaptureDescriptor = Object.freeze({ source: EMPTY_WORK_SOURCE, facts: Object.freeze([]) });
const workBySource = new WeakMap<object, { scope: string; endedTurnIds?: readonly string[]; descriptor: WorkCaptureDescriptor }>();
export function captureCurrentWork(scope: string, value: { readonly items: readonly WorkItem[] } | undefined, endedTurnIds?: readonly string[]): WorkCaptureDescriptor {
  if (!value) return EMPTY_WORK_DESCRIPTOR;
  const previous = workBySource.get(value);
  if (previous?.scope === scope && previous.endedTurnIds === endedTurnIds) return previous.descriptor;
  const descriptor = Object.freeze({ source: value, endedTurnIds, facts: normalizeLiveWorkFacts({ scope, items: value.items, endedTurnIds }) });
  workBySource.set(value, { scope, endedTurnIds, descriptor });
  return descriptor;
}

export interface OwnSendIdentity {
  readonly accepted: object; readonly pending: object | undefined;
  readonly sendCurrent: (() => boolean) | undefined; readonly eligible: boolean;
}
export function createConversationIdentity(base: Omit<ConversationIdentity, 'own'>, own?: OwnSendIdentity): ConversationIdentity {
  return Object.freeze(own ? { ...base, own } : base);
}
function ownSendIdentityEqual(a: OwnSendIdentity | undefined, b: OwnSendIdentity | undefined): boolean {
  return a === b || (!!a && !!b && a.accepted === b.accepted && a.pending === b.pending
    && a.sendCurrent === b.sendCurrent && a.eligible === b.eligible);
}
export function conversationIdentityEqual(a: ConversationIdentity, b: ConversationIdentity): boolean {
  return a.rows === b.rows && a.revision === b.revision && a.records === b.records
    && a.work.source === b.work.source && a.work.endedTurnIds === b.work.endedTurnIds && ownSendIdentityEqual(a.own, b.own) && a.scope === b.scope && a.current === b.current;
}


export interface ConversationSemanticInput {
  readonly liveTail?: readonly OwnSendTailRow[];
  readonly isCurrent: () => boolean;
  readonly identity:ConversationIdentity;
  readonly canonicalInput:CanonicalHistoryInput;
  readonly scope: string;
  readonly canonicalProjection: SavedItemProjection;
  readonly projection: SavedItemProjection;
  readonly decision: OwnUserDecision;
  readonly coverage: ConversationDisplayPlan['coverage'];
}

const attemptsByRows = new WeakMap<readonly HistoryItem[], ReadonlySet<string>>();
export function savedAttemptIds(rows: readonly HistoryItem[]): ReadonlySet<string> {
  let held = attemptsByRows.get(rows);
  if (!held) {
    held = new Set(rows.flatMap(row => row.kind === "assistant_response" && row.provenance?.attempt_id ? [row.provenance.attempt_id] : []));
    attemptsByRows.set(rows, held);
  }
  return held;
}

const projectionsWithWork = new WeakMap<SavedItemProjection, WeakMap<object, SavedItemProjection>>();
function projectWithWork(canonical: SavedItemProjection, input: WorkCaptureDescriptor, work: readonly NormalizedSavedItem[]): SavedItemProjection {
  let bySource = projectionsWithWork.get(canonical);
  if (!bySource) { bySource = new WeakMap(); projectionsWithWork.set(canonical, bySource); }
  let held = bySource.get(input);
  if (!held) {
    held = projectSavedItems([...canonical.items.map(item => item.source), ...work]);
    bySource.set(input, held);
  }
  return held;
}

const projectedHandoffs = new WeakMap<HandoffRecord, { scope: string; rows: readonly OwnSendTailRow[] }>();
function projectHandoff(scope: string, record: HandoffRecord): readonly OwnSendTailRow[] {
  const cached = projectedHandoffs.get(record);
  if (cached?.scope === scope) return cached.rows;
  const live = scopeIssuedWorkFacts(projectOwnedHandoffFacts(scope, [record]), [scope])!;
  const rows = projectSavedItems(live).items.map(item => ({ kind: "live" as const, inputThroughNodeId: record.inputThroughNodeId, inputOperationId: record.inputOperationId, item, ...(record.outputLimit ? { outputLimit: record.outputLimit } : {}) }));
  projectedHandoffs.set(record, { scope, rows });
  return rows;
}

function projectPlacedReply(snapshot: WindowAcceptedSnapshot, scope: string, records: readonly HandoffRecord[], canonical: SavedItemProjection): SavedItemProjection {
  const live = snapshot.selectedReply;
  const range = snapshot.range;
  const cut = snapshot.placementRange;
  if (!live || !range || !cut || live.position.revision !== snapshot.revision) return canonical;
  const { ordinal } = live.position;
  if (ordinal < range.first || ordinal > range.last || ordinal < cut.first || ordinal > cut.last) return canonical;

  const key = replyDisplayKey(live.reply_id);
  const saved = canonical.items.find(item => item.key === key);
  const placement = { nodeId: live.reply_id, ordinal, writing: live.writing };
  if (saved) return live.writing ? { ...canonical, items: canonical.items.map(item => item === saved ? { ...item, placedReply: placement } : item) } : canonical;
  const unhydrated = canonical.items.find(item => item.source.nodeId === live.reply_id && item.source.kind === 'unavailable');
  if (unhydrated && !live.writing) {
    return { ...canonical, items: canonical.items.map(item => item === unhydrated ? { ...item, key, placedReply: placement } : item),
      sequence: canonical.sequence?.map(entry => entry.kind === 'conversation' && entry.itemKey === unhydrated.key ? { ...entry, itemKey: key } : entry),
      workGroups: canonical.workGroups?.map(group => ({ ...group, firstMemberKey: group.firstMemberKey === unhydrated.key ? key : group.firstMemberKey,
        memberKeys: group.memberKeys.map(member => member === unhydrated.key ? key : member) })) };
  }
  if (snapshot.rows.some(row => row.node_id === live.reply_id)) return canonical;
  const record = live.writing ? records.find(record => record.replyId === live.reply_id) : undefined;
  const facts = scopeIssuedWorkFacts(projectOwnedHandoffFacts(scope, [record ?? {
    key: live.reply_id, replyId: live.reply_id, text: '',
  }]), [scope]);
  const fact = facts?.[0];
  if (!fact) return canonical;
  const ordinals = new Map(snapshot.rows.map(row => [row.node_id, row.selection?.ordinal]));
  const sources = canonical.items.map(item => item.source);
  const index = sources.findIndex(source => (ordinals.get(source.nodeId) ?? Infinity) >= ordinal);
  sources.splice(index < 0 ? sources.length : index, 0, fact);
  const projection = keySavedReplies(projectSavedItems(sources), snapshot.rows);
  const item = projection.items.find(item => 'domain' in item.source && item.source.recordId === (record?.key ?? live.reply_id));
  if (!item) return canonical;
  return {
    ...projection,
    items: projection.items.map(entry => entry === item ? { ...entry, key, placedReply: placement } : entry),
    sequence: projection.sequence?.map(entry => entry.kind === 'conversation' && entry.itemKey === item.key ? { ...entry, itemKey: key } : entry),
  };
}

/** One current semantic recipe for both candidate publication and fixture admission. */
export function captureConversationInput(snapshot: WindowAcceptedSnapshot, input: {
  readonly scope: string; readonly threadId: string; readonly records: readonly HandoffRecord[];
  readonly work: WorkCaptureDescriptor; readonly current: () => boolean;
  readonly retiring?: ReadonlySet<string>;
}): ConversationSemanticInput {
  const canonicalInput=canonicalHistoryInput(snapshot,input.scope), baseCanonical=canonicalInput.projection;
  const canonicalProjection = snapshot.ownerPlacement ? keySavedReplies(baseCanonical, snapshot.rows) : baseCanonical;
  const current = input.current();
  const legacyTail = !snapshot.ownerPlacement && (snapshot.total === 0 || snapshot.range?.last === snapshot.total - 1);
  const work = current && legacyTail ? scopeIssuedWorkFacts(input.work.facts, [input.scope]) : undefined;
  const liveTail = work ? input.records.flatMap(record =>
    record.replyId !== undefined || savedAttemptIds(snapshot.rows).has(record.attemptId) || (record.adopted && input.retiring?.has(record.attemptId)) ? [] : projectHandoff(input.scope, record)) : [];
  const projected = snapshot.ownerPlacement && current
    ? projectPlacedReply(snapshot, input.scope, input.records, canonicalProjection)
    : work?.length ? projectWithWork(canonicalProjection, input.work, work) : canonicalProjection;
  return { liveTail, isCurrent: input.current,
    identity: createConversationIdentity({ rows: snapshot.rows, revision: snapshot.revision, records: input.records,
      work: input.work, scope: input.scope, current }),
    canonicalInput, scope: input.scope, canonicalProjection, projection: projected,
    decision: { cohortVersion: { accepted: [] }, localRegion: ownSendPresentation(input.scope, [], snapshot.rows, liveTail, projected, snapshot.placement, snapshot.ownerPlacement) },
    coverage: snapshot.ownerPlacement ? (snapshot.placement ? 'complete' : 'unavailable') : work === undefined ? 'unavailable' : 'complete' };
}
