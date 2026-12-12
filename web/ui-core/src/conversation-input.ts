import { coversSelectedTail, orderTailEntries } from "./viewport-planner";
import { turnCue } from "./turn-cue";
import type { HistoryItem } from "../../data/src/protocol";
import { ownSendPresentation, type OwnSendTailRow } from "./own-send-presentation";
import type { HandoffRecord } from '../../data/src/handoff';
import type { EndMessageMarker, WorkItem } from '../../data/src/protocol';
import type { WindowAcceptedSnapshot } from './window';
import type { OwnUserDecision, ConversationDisplayPlan } from './conversation-display-plan';
import { projectHistoryWindowItems, projectOwnedHandoffFacts, projectSavedItems, projectSelectedItems,
  isActiveWorkTurn, normalizeLiveWorkFacts, scopeIssuedWorkFacts,
  type NormalizedSavedItem, type SavedItemProjection } from './conversation-items';

export interface CanonicalHistoryInput {
 readonly rows:WindowAcceptedSnapshot['rows'];readonly revision:number|undefined;readonly scope:string;
 readonly projection:SavedItemProjection;
}
const replyDisplayKey = (node: string): string => JSON.stringify(['reply', node]);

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
  readonly activeTurns?: readonly string[];
  readonly endedTurnIds?: readonly string[];
}
export const EMPTY_WORK_SOURCE = Object.freeze({});
export const EMPTY_WORK_DESCRIPTOR: WorkCaptureDescriptor = Object.freeze({ source: EMPTY_WORK_SOURCE, facts: Object.freeze([]) });
const workBySource = new WeakMap<object, { scope: string; endedTurnIds?: readonly string[]; descriptor: WorkCaptureDescriptor }>();
export function captureCurrentWork(scope: string, value: { readonly items: readonly WorkItem[] } | undefined, endedTurnIds?: readonly string[]): WorkCaptureDescriptor {
  if (!value) return EMPTY_WORK_DESCRIPTOR;
  const previous = workBySource.get(value);
  if (previous?.scope === scope && previous.endedTurnIds === endedTurnIds) return previous.descriptor;
  const descriptor = Object.freeze({ source: value, endedTurnIds, facts: normalizeLiveWorkFacts({ scope, items: value.items, endedTurnIds }),
    activeTurns: Object.freeze(value.items.flatMap(item => isActiveWorkTurn(item) && item.turn_id && !endedTurnIds?.includes(item.turn_id) ? [item.turn_id] : [])) });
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
  readonly tailProgressTurn?: string;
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

function projectSelectedWindow(snapshot: WindowAcceptedSnapshot, scope: string, records: readonly HandoffRecord[], canonical: SavedItemProjection, work: readonly NormalizedSavedItem[]): SavedItemProjection {
  const range = snapshot.range;
  const inside = (ordinal: number) => !!range && ordinal >= range.first && ordinal <= range.last;
  const ordinals = new Map(snapshot.rows.flatMap(row => row.node_id && row.selection ? [[row.node_id, row.selection.ordinal] as const] : []));
  const sources = canonical.items.map(item => item.source);
  const replyByRecord = new Map<string, NonNullable<typeof snapshot.replyRows>[number]>();
  const shells = new Map<string, number>();
  const additions: { entry: NormalizedSavedItem; ordinal: number }[] = [];
  for (const input of snapshot.placement?.outstanding_inputs ?? []) {
    const position = input.position;
    if (!position || !inside(position.ordinal) || ordinals.has(position.node_id)) continue;
    shells.set(position.node_id, position.ordinal);
    ordinals.set(position.node_id, position.ordinal);
    const shell = projectHistoryWindowItems({ revision: snapshot.revision ?? 0, keyScope: [scope], nodes: [{ node_id: position.node_id, kind: 'user', items: null }] }).projection.items[0]?.source;
    if (shell) additions.push({ entry: shell, ordinal: position.ordinal });
  }
  for (const reply of snapshot.replyRows ?? []) {
    const record = reply.writing ? records.find(record => record.replyId === reply.nodeId) : undefined;
    const fact = scopeIssuedWorkFacts(projectOwnedHandoffFacts(scope, [record ?? { key: reply.nodeId, replyId: reply.nodeId, text: '' }]), [scope])?.[0];
    if (fact && 'domain' in fact) {
      replyByRecord.set(fact.recordId, reply);
      additions.push({ entry: fact, ordinal: reply.ordinal });
    }
  }
  const users = new Map(snapshot.rows.filter(row => row.node_id && row.kind === 'user')
    .map(row => [row.node_id!, row.items?.find(item => item.kind === 'text')?.item_identity ?? row.node_id!]));
  const answers = new Map(snapshot.rows.filter(row => row.node_id && row.kind === 'assistant_response')
    .map(row => [row.node_id!, row.items?.find(item => item.kind === 'text')?.item_identity]));
  const ordered = orderTailEntries(sources, additions, source => ordinals.get(source.nodeId ?? ""));
  return projectSelectedItems([...ordered, ...work], source => {
    if ('domain' in source) {
      const reply = replyByRecord.get(source.recordId);
      return reply ? { key: replyDisplayKey(reply.nodeId), placedReply: { nodeId: reply.nodeId, ordinal: reply.ordinal, writing: reply.writing } } : undefined;
    }
    const ordinal = shells.get(source.nodeId);
    if (ordinal !== undefined) return { key: JSON.stringify(['node', source.nodeId]), placedReply: { nodeId: source.nodeId, ordinal, writing: false, user: true } };
    if (users.get(source.nodeId) === source.itemIdentity) {
      const ordinal = ordinals.get(source.nodeId);
      return { key: JSON.stringify(['node', source.nodeId]), ...(source.kind === 'unavailable' && ordinal !== undefined
        ? { placedReply: { nodeId: source.nodeId, ordinal, writing: false, user: true } } : {}) };
    }
    if (!answers.has(source.nodeId)) return undefined;
    if (source.kind === 'text' && answers.get(source.nodeId) === source.itemIdentity) return { key: replyDisplayKey(source.nodeId) };
    if (source.kind === 'unavailable' && source.itemIdentity === source.nodeId) {
      const ordinal = ordinals.get(source.nodeId);
      return { key: replyDisplayKey(source.nodeId), ...(ordinal !== undefined ? { placedReply: { nodeId: source.nodeId, ordinal, writing: false } } : {}) };
    }
    return undefined;
  });
}

/** One current semantic recipe for both candidate publication and fixture admission. */
export function captureConversationInput(snapshot: WindowAcceptedSnapshot, input: {
  readonly scope: string; readonly threadId: string; readonly records: readonly HandoffRecord[];
  readonly work: WorkCaptureDescriptor; readonly current: () => boolean;
  readonly retiring?: ReadonlySet<string>;
}): ConversationSemanticInput {
  const canonicalInput=canonicalHistoryInput(snapshot,input.scope), baseCanonical=canonicalInput.projection;
  const canonicalProjection = baseCanonical;
  const current = input.current();
  const workAtTail = coversSelectedTail(snapshot);
  const work = current && workAtTail ? scopeIssuedWorkFacts(input.work.facts, [input.scope]) : undefined;
  const liveTail = work && !snapshot.ownerPlacement ? input.records.flatMap(record =>
    record.replyId !== undefined || savedAttemptIds(snapshot.rows).has(record.attemptId) || (record.adopted && input.retiring?.has(record.attemptId)) ? [] : projectHandoff(input.scope, record)) : [];
  const projected = snapshot.ownerPlacement && current
    ? projectSelectedWindow(snapshot, input.scope, input.records, canonicalProjection, work ?? [])
    : work?.length ? projectWithWork(canonicalProjection, input.work, work) : canonicalProjection;
  return { liveTail, isCurrent: input.current,
    tailProgressTurn: current && workAtTail ? turnCue(input.work.activeTurns ?? []) : undefined,
    identity: createConversationIdentity({ rows: snapshot.rows, revision: snapshot.revision, records: input.records,
      work: input.work, scope: input.scope, current }),
    canonicalInput, scope: input.scope, canonicalProjection, projection: projected,
    decision: { cohortVersion: { accepted: [] }, localRegion: ownSendPresentation(input.scope, [], snapshot.rows, liveTail, projected, snapshot.placement, snapshot.ownerPlacement) },
    coverage: snapshot.ownerPlacement ? (snapshot.placement ? 'complete' : 'unavailable') : work === undefined ? 'unavailable' : 'complete' };
}
