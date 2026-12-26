import type { OwnSend } from "./model";
import type { OwnSendLocalRegion } from "./own-send-presentation";
import { captureWorkElement, type CapturedWorkElement } from "./work-element-display";
import type { AcceptedCapability } from './accepted-view';
import { projectHistoryWindowItems, type SavedItemProjection, type ProjectedSavedItem, type ConversationSequence, type WorkGroup } from './conversation-items';
import type { HistoryItem } from '../../data/src/protocol';
import type { LiveWorkIdentity } from './conversation-items';
import { savedAttemptIds } from './conversation-input';

export interface DisplayCut<C = AcceptedCapability> {
  readonly generation: number; readonly revision: number | undefined; readonly scope: string;
  readonly capability: C;
}
export type DisplayBodySource<C = AcceptedCapability> =
  | Readonly<{ kind: 'preview'; text: string; cut: DisplayCut<C> }>
  | Readonly<{ kind: 'typed-canonical'; text: string; cut: DisplayCut<C> }>
  | Readonly<{ kind: 'typed-partial'; text: string; cut: DisplayCut<C> }>
  | Readonly<{ kind: 'unavailable'; reason: string; cut: DisplayCut<C> }>;

export type DisplayLifetime<C = AcceptedCapability> = Readonly<{
  kind: 'valid-owner' | 'canonical-human' | 'retained' | 'revoked'; cut: DisplayCut<C>;
}>;
export interface ConversationDisplayPlanEntry<C = AcceptedCapability> {
  readonly item: ProjectedSavedItem;
  readonly own?: OwnSend;
  readonly presentationContainer?: string;
  readonly body: DisplayBodySource<C>;
  readonly work?: CapturedWorkElement;
  readonly lifetime: DisplayLifetime<C>;
}
export interface DisplayCohortVersion { readonly accepted: readonly { readonly operationId: string; readonly state: string; readonly messageId?: string }[]; readonly pending?: { readonly operationId: string; readonly state: string }; }
export interface OwnUserDecision { readonly cohortVersion: DisplayCohortVersion; readonly localRegion: OwnSendLocalRegion; }

export interface AcceptedWorkGroup extends WorkGroup {
  readonly openOlderEdge: boolean;
}

/** The reply the plan last placed (arriving) or retired into saved History (saved), for the polite live region. */
export type ReplyAnnouncement = Readonly<{ kind: "arriving" | "saved"; replyId: string }>;

export interface ConversationDisplayPlan<C = AcceptedCapability> {
  readonly acceptedGeneration: number;
  readonly exactReply?: Readonly<{ arriving?: string; saved?: string }>;
  readonly announcement?: ReplyAnnouncement;
  readonly revision: number | undefined;
  readonly capability: C;
  readonly coverage: "complete" | "unavailable";
  readonly entries: readonly ConversationDisplayPlanEntry<C>[];
  readonly sequence: readonly ConversationSequence[];
  readonly workGroups: readonly AcceptedWorkGroup[];
  readonly partitionUnknownKeys: readonly string[];
  readonly cohortKey: string;
  readonly cohortVersion: DisplayCohortVersion;
  readonly localRegion: OwnSendLocalRegion;
  readonly scope: string;
}

/** Accepted-window composition, or a display-only saved cut without a publication capability. */
export interface AcceptedPublicationInput<C = AcceptedCapability> {
  readonly coverage: ConversationDisplayPlan<C>["coverage"];
  readonly generation: number;
  readonly exactReply?: Readonly<{ arriving?: string; saved?: string }>;
  readonly revision: number | undefined;
  readonly capability: C;
  readonly rows: readonly HistoryItem[];
  readonly firstOrdinal: number | undefined;
  readonly projection: SavedItemProjection;
  readonly canonicalProjection: SavedItemProjection;
  readonly userDecision: OwnUserDecision;
  readonly scope: string;
}

export function conversationCohortKey(version: DisplayCohortVersion): string {
  return [...version.accepted.map(row => `${row.operationId}:${row.state}:${row.messageId ?? ''}`), version.pending ? `pending:${version.pending.operationId}:${version.pending.state}` : 'pending:none'].join('|');
}

/** Replies a plan places: the owner's writing reply, or (without owner placement) the live tail's unsaved attempts. */
function placedReplies<C>(exactReply: ConversationDisplayPlan<C>["exactReply"], localRegion: OwnSendLocalRegion): readonly string[] {
  if (exactReply) return exactReply.arriving === undefined ? [] : [exactReply.arriving];
  return localRegion.tailRows.flatMap(row => row.kind === "live" && row.item.source.attemptId !== undefined ? [row.item.source.attemptId] : []);
}

/**
 * The announcement changes only when this plan places a reply the prior plan did not, or retires a placed reply into
 * saved History. Otherwise the prior plan's announcement carries over unchanged. `prior` is the plan this one replaces
 * for the same Thread view.
 */
export function replyAnnouncement<C>(input: Pick<AcceptedPublicationInput<C>, "exactReply" | "rows" | "userDecision" | "scope">, prior?: ConversationDisplayPlan<C>): ReplyAnnouncement | undefined {
  const previous = prior?.scope === input.scope ? prior : undefined;
  const before = previous ? placedReplies(previous.exactReply, previous.localRegion) : [];
  const placed = placedReplies(input.exactReply, input.userDecision.localRegion);
  const arriving = placed.filter(id => !before.includes(id)).at(-1);
  if (arriving !== undefined) return Object.freeze({ kind: "arriving", replyId: arriving });
  const saved = before.filter(id => !placed.includes(id)
    && (input.exactReply ? input.exactReply.saved === id : savedAttemptIds(input.rows).has(id))).at(-1);
  if (saved !== undefined) return Object.freeze({ kind: "saved", replyId: saved });
  return previous?.announcement;
}

export function createConversationDisplayPlan<C extends AcceptedCapability | undefined>(input: AcceptedPublicationInput<C>, retained?: ConversationDisplayPlan<C>, prior?: ConversationDisplayPlan<C>): ConversationDisplayPlan<C> {
  if (!Number.isSafeInteger(input.generation)) throw new Error('display plan requires accepted generation');
  const generation = input.generation, revision = input.revision;
  const version = input.userDecision.cohortVersion;
  const cohortKey = conversationCohortKey(version);
  const announcement = replyAnnouncement(input, prior);
  // The window supplies this only for the same immutable saved inputs.
  // Entry cuts describe the retained proof, not the generation of a new live tail.
  if (retained && !retained.localRegion.deferredInputs && !input.userDecision.localRegion.deferredInputs && retained.capability === input.capability && retained.revision === revision && retained.scope === input.scope)
    return Object.freeze({ ...retained, exactReply: input.exactReply, announcement, acceptedGeneration: generation, coverage: input.coverage, cohortKey, cohortVersion: version, localRegion: input.userDecision.localRegion });
  const cut: DisplayCut<C> = Object.freeze({ generation, revision, capability: input.capability, scope: input.scope });
  const work = new Map<string, CapturedWorkElement>();
  const workContexts = new Map<string, CapturedWorkElement["metadata"]>();
  for (const item of input.projection.items) {
    const capture = captureWorkElement(item);
    if (!capture) continue;
    // Equal immutable issuer contexts share one bounded capture in this cut.
    // Receipt identity is source-owned and must never be interned by value.
    const key = JSON.stringify(capture.metadata);
    const metadata = workContexts.get(key) ?? capture.metadata;
    workContexts.set(key, metadata);
    work.set(item.key, Object.freeze({ ...capture, metadata }));
  }
  const canonicalItems = new Map(input.canonicalProjection.items.map(item => [item.canonicalKey, item]));
  const lifetimes = new Map<DisplayLifetime<C>["kind"], DisplayLifetime<C>>();
  const unavailableBodies = new Map<string, DisplayBodySource<C>>();
  const unavailable = (reason: string): DisplayBodySource<C> => {
    let body = unavailableBodies.get(reason);
    if (!body) {
      body = Object.freeze({ kind: 'unavailable', reason, cut });
      unavailableBodies.set(reason, body);
    }
    return body;
  };
  const lifetimeFor = (kind: DisplayLifetime<C>["kind"]): DisplayLifetime<C> => {
    let lifetime = lifetimes.get(kind);
    if (!lifetime) {
      lifetime = Object.freeze({ kind, cut });
      lifetimes.set(kind, lifetime);
    }
    return lifetime;
  };
  const entries = input.projection.items.map(item => {
    const source = item.source;
    const canonical = canonicalItems.get(item.canonicalKey);
    const canonicalSource = canonical?.source;
    const human = (source.kind === 'user' || source.kind === 'summary') && source.textComplete === true;
    const typedCanonical = source.kind === 'text' && source.textComplete === true && canonicalSource?.kind === 'text' && canonicalSource.textComplete === true;
    const body: DisplayBodySource<C> = (typedCanonical || human)
      ? { kind: 'typed-canonical', text: source.text, cut }
      : source.kind === 'user' && canonicalSource?.kind === 'user'
        ? { kind: 'typed-partial', text: canonicalSource.text, cut }
      : source.kind === 'text'
        ? { kind: 'preview', text: source.text, cut }
        : unavailable(source.kind);
    const lifetime = lifetimeFor(human ? 'canonical-human' : 'retained');
    const captured = work.get(item.key);
    const own = input.userDecision.localRegion.deferredInputs?.get(item.key)?.row;
    return Object.freeze({ item, body, lifetime, ...(own && { own }), ...(captured ? { work: captured } : {}) });
  });
  const workGroups = Object.freeze((input.projection.workGroups ?? []).map((group, index): AcceptedWorkGroup => Object.freeze({
    ...group, openOlderEdge: index === 0 && (input.firstOrdinal ?? 0) > 0 && group.continuationBefore !== "closed",
  })));
  return Object.freeze({ exactReply: input.exactReply, announcement, acceptedGeneration: generation, revision, capability: input.capability, coverage: input.coverage, sequence: Object.freeze([...(input.projection.sequence ?? [])]), workGroups, partitionUnknownKeys: Object.freeze([...input.projection.partitionUnknownKeys]), entries: Object.freeze(entries), cohortKey, cohortVersion: version, localRegion: input.userDecision.localRegion, scope: input.scope });
}


/** One captured set of accepted inputs for the window's conversation publication boundary. */
export interface ConversationDisplayComposition extends AcceptedPublicationInput {}
export interface ComposedConversationDisplay {
  readonly projection: SavedItemProjection;
  readonly plan: ConversationDisplayPlan;
}

export function composeConversationDisplayPlan(input: ConversationDisplayComposition, retained?: ConversationDisplayPlan, prior?: ConversationDisplayPlan): ComposedConversationDisplay {
  const projection=input.projection;
  const cohortVersion: DisplayCohortVersion = Object.freeze({
    accepted: Object.freeze(input.userDecision.cohortVersion.accepted.map(row => Object.freeze({ ...row }))),
    ...(input.userDecision.cohortVersion.pending ? { pending: Object.freeze({ ...input.userDecision.cohortVersion.pending }) } : {}),
  });
  const captured = Object.freeze({...input,projection,userDecision:Object.freeze({cohortVersion,localRegion:input.userDecision.localRegion})});
  return Object.freeze({ projection, plan: createConversationDisplayPlan(captured, retained, prior) });
}

/** Read-only renderer input reconstructed solely from the accepted immutable plan. */
export function projectionFromDisplayPlan(plan: ConversationDisplayPlan): SavedItemProjection {
  return Object.freeze({ items: plan.entries.map(entry => entry.item), toolSummaries: plan.workGroups,
    workGroups: plan.workGroups, sequence: plan.sequence, partitionUnknownKeys: plan.partitionUnknownKeys });
}
