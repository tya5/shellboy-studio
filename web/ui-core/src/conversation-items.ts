import type { HandoffRecord } from "../../data/src/handoff";
import type { SavedOutputLimit, HistoryItem, HistorySavedItem, HistoryItemsUnavailableReason, ToolCallDisplay, ToolDescriptor, ToolDetailAvailability, NotificationDescriptor } from "../../data/src/protocol";
/** Internal normalized contract only. Not a Core wire type or a body adapter. */
export type WorkCategory = "Tools" | "Reasoning" | "Notifications" | "Problems";
export const CANONICAL_CASES = {
  attachment: { id: "attachment", normalizedKind: "attachment", classification: "conversation", headingCategory: null, render: "attachment", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  human: { id: "human", normalizedKind: "user", classification: "conversation", headingCategory: null, render: "human-message", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  receivedModel: { id: "receivedModel", normalizedKind: "user", classification: "conversation", headingCategory: null, render: "received-model", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  receivedCli: { id: "receivedCli", normalizedKind: "user", classification: "conversation", headingCategory: null, render: "received-cli", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  receivedUnknown: { id: "receivedUnknown", normalizedKind: "user", classification: "conversation", headingCategory: null, render: "received-unknown", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  assistantText: { id: "assistantText", normalizedKind: "text", classification: "conversation", headingCategory: null, render: "model-message", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  toolCall: { displayPolicy: "associated-tool", id: "toolCall", normalizedKind: "tool", classification: "work", headingCategory: "Tools", render: "tool", keyPolicy: "association", iconRole: "work.tool", openPolicy: "closed", toolPolicy: "explicit-association" },
  readableReasoning: { displayPolicy: "reasoning-unavailable", id: "readableReasoning", normalizedKind: "reasoning", classification: "work", headingCategory: "Reasoning", render: "thinking", keyPolicy: "canonical", iconRole: "work.reasoning", openPolicy: "closed", toolPolicy: "none" },
  reasoningMarker: { displayPolicy: "reasoning-unavailable", id: "reasoningMarker", normalizedKind: "reasoning_unavailable", classification: "work", headingCategory: "Reasoning", render: "thinking-marker", keyPolicy: "canonical", iconRole: "work.reasoning", openPolicy: "closed", toolPolicy: "none" },
  toolResult: { displayPolicy: "associated-tool", id: "toolResult", normalizedKind: "tool", classification: "work", headingCategory: "Tools", render: "tool", keyPolicy: "association", iconRole: "work.tool", openPolicy: "closed", toolPolicy: "explicit-association" },
  spill: { displayPolicy: "associated-tool", id: "spill", normalizedKind: "tool", classification: "work", headingCategory: "Tools", render: "compressed-tool", keyPolicy: "association", iconRole: "work.tool", openPolicy: "closed", toolPolicy: "explicit-association" },
  summary: { id: "summary", normalizedKind: "summary", classification: "conversation", headingCategory: null, render: "summary", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
  event: { displayPolicy: "notification-context", id: "event", normalizedKind: "record", classification: "work", headingCategory: "Notifications", render: "notification", keyPolicy: "canonical", iconRole: "work.notification", openPolicy: "closed", toolPolicy: "none" },
  context: { displayPolicy: "notification-context", id: "context", normalizedKind: "record", classification: "work", headingCategory: "Notifications", render: "state-change", keyPolicy: "canonical", iconRole: "work.notification", openPolicy: "closed", toolPolicy: "none" },
  observation: { displayPolicy: "notification-context", id: "observation", normalizedKind: "record", classification: "work", headingCategory: "Notifications", render: "stream-change", keyPolicy: "canonical", iconRole: "work.notification", openPolicy: "closed", toolPolicy: "none" },
  notification: { displayPolicy: "notification-context", id: "notification", normalizedKind: "record", classification: "work", headingCategory: "Notifications", render: "notification", keyPolicy: "canonical", iconRole: "work.notification", openPolicy: "closed", toolPolicy: "none" },
  childNotification: { displayPolicy: "notification-context", id: "childNotification", normalizedKind: "record", classification: "work", headingCategory: "Notifications", render: "child-notification", keyPolicy: "canonical", iconRole: "work.notification", openPolicy: "closed", toolPolicy: "none" },
  shellNotification: { displayPolicy: "notification-context", id: "shellNotification", normalizedKind: "record", classification: "work", headingCategory: "Notifications", render: "shell-notification", keyPolicy: "canonical", iconRole: "work.notification", openPolicy: "closed", toolPolicy: "none" },
  interruptionDetails: { displayPolicy: "problem-context", id: "interruptionDetails", normalizedKind: "interruption", classification: "work", headingCategory: "Problems", render: "interruption", keyPolicy: "canonical", iconRole: "work.interruption", openPolicy: "closed", toolPolicy: "none" },
  interruptionContext: { displayPolicy: "problem-context", id: "interruptionContext", normalizedKind: "interruption", classification: "work", headingCategory: "Problems", render: "interruption", keyPolicy: "canonical", iconRole: "work.interruption", openPolicy: "closed", toolPolicy: "none" },
  incompleteResponse: { displayPolicy: "problem-context", id: "incompleteResponse", normalizedKind: "interruption", classification: "work", headingCategory: "Problems", render: "interruption", keyPolicy: "canonical", iconRole: "work.interruption", openPolicy: "closed", toolPolicy: "none" },
  interruptedWait: { displayPolicy: "problem-context", id: "interruptedWait", normalizedKind: "interruption", classification: "work", headingCategory: "Problems", render: "interruption", keyPolicy: "canonical", iconRole: "work.interruption", openPolicy: "closed", toolPolicy: "none" },
  legacyUnknown: { displayPolicy: "unknown-problem", id: "legacyUnknown", normalizedKind: "record", classification: "work", headingCategory: "Problems", render: "unsupported", keyPolicy: "canonical", iconRole: "work.unsupported", openPolicy: "closed", toolPolicy: "none" },
  unavailable: { displayPolicy: "wire-problem", id: "unavailable", normalizedKind: "unavailable", classification: "work", headingCategory: "Problems", render: "unavailable", keyPolicy: "canonical", iconRole: "work.unsupported", openPolicy: "closed", toolPolicy: "none" },
  unknown: { displayPolicy: "unknown-problem", id: "unknown", normalizedKind: "record", classification: "work", headingCategory: "Problems", render: "unsupported", keyPolicy: "canonical", iconRole: "work.unsupported", openPolicy: "closed", toolPolicy: "none" },
  ordinaryEmpty: { id: "ordinaryEmpty", normalizedKind: "ordinaryEmpty", classification: "conversation", headingCategory: null, render: "empty-ordinary", keyPolicy: "canonical", iconRole: null, openPolicy: "closed", toolPolicy: "none" },
} as const;
export type CanonicalCaseId = keyof typeof CANONICAL_CASES;
export type CanonicalCase = typeof CANONICAL_CASES[CanonicalCaseId];

type IssuedNotification = { [K in NotificationDescriptor["kind"]]:
  Extract<NotificationDescriptor, { kind: K }> extends infer T
    ? { readonly [P in keyof T]: T[P] extends (infer V)[] ? readonly V[] : T[P] } : never
}[NotificationDescriptor["kind"]];
function issueNotification(value: NotificationDescriptor | undefined): IssuedNotification | undefined {
  if (!value) return undefined;
  return value.kind === "thread_settings_changed"
    ? Object.freeze({ ...value, changed_fields: Object.freeze([...value.changed_fields]) })
    : Object.freeze({ ...value });
}
export interface WorkDisplayMetadata {
  readonly notification?: IssuedNotification;
  readonly outputLimit?: SavedOutputLimit;
  readonly descriptor?: ToolDescriptor;
  readonly detailAvailability?: ToolDetailAvailability;
  /** A delegated step's own call facts (Core #729); a native call has its shell links instead. */
  readonly toolDisplay?: ToolCallDisplay;
  /** The saved `tool_result` node of the same call, once it joined this call's row. */
  readonly savedResult?: string;
  readonly scopeKey: string;
  readonly nodeKind?: string;
  readonly createdAt?: string;
  readonly publicState?: string;
  readonly shells: readonly Readonly<{ execution_id: string; description?: string; command_excerpt?: string; state?: string; exit_code?: number | null }>[];
}
function associatedDisplayShells(node: HistoryItem, ids: readonly string[]): WorkDisplayMetadata["shells"] {
  if (ids.length > 64 || (node.executions?.length ?? 0) > 64) return Object.freeze([]);
  return (node.executions ?? []).filter(shell => ids.includes(shell.execution_id)).map(shell => Object.freeze({
        execution_id: shell.execution_id, state: shell.state,
        ...(shell.description !== undefined ? { description: shell.description } : {}),
        ...(shell.command_excerpt !== undefined ? { command_excerpt: shell.command_excerpt } : {}),
        ...((typeof shell.exit_code === "number" && Number.isFinite(shell.exit_code)) || shell.exit_code === null ? { exit_code: shell.exit_code } : {}) }));
}
const displayMetadata = new WeakMap<object, WorkDisplayMetadata>();
const displaySourceIdentity = new WeakMap<object, object>();
function issueDisplayMetadata(source:NormalizedSavedItem,facts:WorkDisplayMetadata,identity:object=displaySourceIdentity.get(source)??{}):void{displayMetadata.set(source,facts);displaySourceIdentity.set(source,identity);}
function preserveDisplayMetadata(from:NormalizedSavedItem,to:NormalizedSavedItem):void{
 const facts=displayMetadata.get(from),identity=displaySourceIdentity.get(from);if(facts&&identity){displayMetadata.set(to,facts);displaySourceIdentity.set(to,identity);}
}
/** Project the current live preview directly; saved rows remain the sole persisted body owner. */
export function projectOwnedHandoffFacts(scope: string, records: readonly (Pick<HandoffRecord, "text" | "replyId" | "key"> & Partial<Pick<HandoffRecord, "attemptId">>)[]): readonly NormalizedSavedItem[] {
  const sources = records.flatMap(record => record.text || record.replyId ? [{
    domain: "live" as const, namespace: "handoff" as const, scope, recordId: record.key,
    attemptId: record.attemptId, kind: "text" as const, text: record.text,
  }] : []);
  const normalized = normalizeConversationFacts(sources);
  for (const source of normalized) issueDisplayMetadata(source, Object.freeze({ scopeKey: "[]", nodeKind: "assistant_response", shells: Object.freeze([]) }));
  return normalized;
}

/** Scope only issuer-owned Work facts; saved/body facts must remain untouched. */
export function scopeIssuedWorkFacts(items: readonly NormalizedSavedItem[], keyScope: readonly string[]): readonly NormalizedSavedItem[] | undefined {
  if (!keyScope.length || keyScope.some(part => typeof part !== "string" || !part.length)) return undefined;
  const scope = Object.freeze([...keyScope]), scopeKey = JSON.stringify(scope);
  const captured = items.map(source => ({ source, facts: displayMetadata.get(source) }));
  for (const { source, facts } of captured) {
    if (!facts || !displaySourceIdentity.has(source) || facts.scopeKey !== JSON.stringify(source.keyScope ?? [])) return undefined;
    if (source.keyScope?.length) { if (facts.scopeKey !== scopeKey) return undefined; }
    else if (!("domain" in source) || source.domain !== "live") return undefined;
  }
  const result = captured.map(({ source, facts }) => {
    if (source.keyScope?.length) return source;
    const copy = Object.freeze({ ...source, keyScope: scope });
    issueDisplayMetadata(copy, Object.freeze({ ...facts!, scopeKey }));
    return copy;
  });
  return Object.freeze(result);
}

/** Only facts issued by this normalizer for this exact scoped source object. */
export function workDisplayMetadata(item: ProjectedSavedItem): WorkDisplayMetadata | undefined {
  const facts = displayMetadata.get(item.source);
  if (item.classification !== canonicalItemCase(item.source)) return undefined;
  if (!facts || !displaySourceIdentity.has(item.source) || facts.scopeKey !== JSON.stringify(item.source.keyScope ?? [])) return undefined;
  return facts;
}

export interface SavedItemIdentity {
  readonly classificationCase?: CanonicalCaseId;
  readonly keyScope?: readonly string[];
  readonly nodeId: string;
  readonly identityDomain?: "node" | "spill";
  /** Authoritative node-local identity; never a window/array index. */
  readonly itemIdentity: string;
  readonly attemptId?: string;
  /** Content authorization version, not automatically part of the DOM key. */
  readonly revision?: string;
  /** Existing window revision, never an invented item revision. */
  readonly windowRevision?: number;
}

export interface LiveWorkIdentity {
  readonly domain: "live";
  readonly namespace?: "work" | "handoff";
  /** Owned answer host, minted by the handoff ledger and never synthesized here. */
  readonly classificationCase?: CanonicalCaseId;
  readonly keyScope?: readonly string[];
  readonly scope: string;
  readonly recordId: string;
  readonly attemptId?: string;
  readonly turnId?: string;
  readonly nodeId?: never;
  readonly itemIdentity?: never;
  readonly revision?: never;
  readonly windowRevision?: never;
  readonly identityDomain?: never;
}
export type NormalizedSavedItem = (SavedItemIdentity | LiveWorkIdentity) & (
  | { readonly kind: "text"; readonly text: string; readonly textComplete?: boolean }
  | { readonly kind: "tool"; readonly executionId?: string; readonly executionIds?: readonly string[]; readonly callId?: string; readonly compressed?: boolean; readonly detailUnavailable?: boolean }
  // Hidden reasoning deliberately has no text field.
  | { readonly kind: "reasoning" }
  | { readonly kind: "reasoning_unavailable" }
  | { readonly kind: "unavailable"; readonly reason?: HistoryItemsUnavailableReason }
  | { readonly kind: "unknown" }
  | { readonly kind: "user" | "summary"; readonly text: string; readonly textComplete?: boolean }
  | { readonly kind: "attachment"; readonly attachmentId: string }
  | { readonly kind: "ordinaryEmpty" }
  | { readonly kind: "record" | "interruption" }
);

export interface ProjectedSavedItem {
  /** Stable authoritative node/item identity; revision proof is separate. */
  readonly key: string;
  readonly source: NormalizedSavedItem;
  readonly placedReply?: { readonly nodeId: string; readonly ordinal: number; readonly writing: boolean; readonly user?: boolean };
  readonly canonicalKey?: string;
  readonly classification?: CanonicalCase;
  readonly toolIdentity?: "execution" | "call" | "unresolved";
}
export interface ToolSummaryMembership {
  /** Chrome identity only; changes cannot reparent members. */
  readonly anchorKey: string;
  readonly memberKeys: readonly string[];
  readonly executionIds: readonly string[];
  readonly continuationBefore?: "unknown" | "closed";
}
export interface SavedItemProjection {
  readonly items: readonly ProjectedSavedItem[];
  readonly toolSummaries: readonly ToolSummaryMembership[];
  /** Unknown content facts remain Work members; this list is not a run boundary. */
  readonly workGroups?: readonly WorkGroup[];
  readonly sequence?: readonly ConversationSequence[];
  readonly partitionUnknownKeys: readonly string[];
}

export interface WorkGroup extends ToolSummaryMembership {
  readonly key: string;
  readonly firstMemberKey: string;
  /** The keys its open choice is written under: those of its first saved member, else its first member (Studio #747). */
  readonly identityKeys: readonly string[];
  /** Every key a choice for this group can be found under: what its members hold, never their place or source. */
  readonly choiceKeys: readonly string[];
  readonly toolItemKeys: readonly string[];
  readonly unknownToolCount: number;
  readonly heading: Readonly<{ tools: number; reasoning: number; notifications: number; interrupted: number; notShown: number }>;
}
export type ConversationSequence = { readonly kind: "conversation"; readonly itemKey: string } | { readonly kind: "work"; readonly groupKey: string };
export function classifyConversationItem(item: NormalizedSavedItem): "conversation" | "work" {
  return canonicalItemCase(item).classification;
}

/** A Work group's choice (Studio #747): the latest press among its members, by the record's order; none means the default. */
export function workGroupChoice(choices: ReadonlyMap<string, boolean>, group: Pick<WorkGroup, "choiceKeys">): boolean | undefined {
  const members = new Set(group.choiceKeys);
  let open: boolean | undefined;
  for (const [key, value] of choices) if (members.has(key)) open = value;
  return open;
}
/** A press on a group replaces every earlier choice of its members and becomes the latest one in the record. */
export function pressWorkGroup(choices: ReadonlyMap<string, boolean>, group: Pick<WorkGroup, "choiceKeys" | "identityKeys">, open: boolean): ReadonlyMap<string, boolean> {
  const members = new Set(group.choiceKeys);
  const next = new Map([...choices].filter(([key]) => !members.has(key)));
  for (const key of group.identityKeys) next.set(key, open);
  return next;
}

export const canonicalSavedItemKey = (nodeId: string, itemIdentity: string): string => JSON.stringify([nodeId, itemIdentity]);

/** Authoritative ordered facts only. Do not append status facts to an ordered History cut. */
export function projectSavedItems(input: readonly NormalizedSavedItem[]) {
  return projectSavedItemsCore(input);
}

export function projectSelectedItems(input: readonly NormalizedSavedItem[], identify: SelectedItemIdentity): SavedItemProjection {
  return projectSavedItemsCore(input, false, identify);
}
type SelectedItemIdentity = (source: NormalizedSavedItem, canonicalKey: string) => { key: string; placedReply?: ProjectedSavedItem['placedReply']; presentation?: 'own' | 'omit' } | undefined;

function projectSavedItemsCore(rawInput: readonly NormalizedSavedItem[], decodedLegacy = false, identify?: SelectedItemIdentity): SavedItemProjection & { readonly workGroups: readonly WorkGroup[]; readonly sequence: readonly ConversationSequence[] } {
  const input = normalizeConversationFacts(rawInput);
  const scopes = new Map<string, readonly string[]>();
  const captureScope = (scope: readonly string[]): readonly string[] => {
    const identity = JSON.stringify(scope);
    let captured = scopes.get(identity);
    if (!captured) { captured = Object.freeze([...scope]); scopes.set(identity, captured); }
    return captured;
  };
  const items: ProjectedSavedItem[] = [];
  const groups: WorkGroup[] = [];
  const sequence: ConversationSequence[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  const associationById = new Map<string, string>();
  const conflicts = new Set<string>();
  const association = (item: NormalizedSavedItem) => {
    if (canonicalItemCase(item).toolPolicy !== "explicit-association" || item.kind !== "tool") return undefined;
    const scope = item.keyScope;
    if (!scope?.length || scope.some(value => !value)) return undefined;
    const ids = [...new Set(item.executionIds ?? (item.executionId ? [item.executionId] : []))].sort();
    const call = item.callId ? [JSON.stringify(["tool", scope, "call", item.callId])] : [];
    // Its aliases: every association form it is known by, so a call keeps its keys once Core links its execution.
    if (ids.length) { const key = JSON.stringify(["tool", scope, "execution", ids]); return { key, aliases: [key, ...call], ids, scope, type: "execution" as const }; }
    if (call.length) return { key: call[0]!, aliases: call, ids: [], scope, type: "call" as const };
    return undefined;
  };
  for (const source of input) {
    const a = association(source);
    if (!a) continue;
    for (const id of [...(a.ids.length ? a.ids : [a.key]), ...(source.kind === "tool" && source.callId ? [JSON.stringify(["call", source.callId])] : [])]) {
      const scoped = JSON.stringify([a.scope, id]);
      const prior = associationById.get(scoped);
      if (prior && prior !== a.key) { conflicts.add(prior); conflicts.add(a.key); }
      associationById.set(scoped, a.key);
    }
  }
  const selectedTools = new Map<string, number>();
  let members: string[] = [], toolKeys: string[] = [], ids: string[] = [], saved: (readonly string[])[] = [], live: (readonly string[])[] = [];
  let unknownTools = 0, interrupted = 0;
  let categoryCounts: Record<WorkCategory, number> = { Tools: 0, Reasoning: 0, Notifications: 0, Problems: 0 };
  let before: "unknown" | "closed" = "unknown";
  const flush = () => {
    if (members.length) {
      const key = JSON.stringify(["work", toolKeys[0] ?? members[0]]);
      const first = saved[0] ?? live[0]!;
      groups.push(Object.freeze({ key, firstMemberKey: members[0]!, identityKeys: first, choiceKeys: Object.freeze([...new Set([...saved, ...live].flat())]), anchorKey: members[0]!, memberKeys: Object.freeze(members), executionIds: Object.freeze(ids), toolItemKeys: Object.freeze(toolKeys), unknownToolCount: unknownTools, continuationBefore: before,
        heading: Object.freeze({ tools: categoryCounts.Tools, reasoning: categoryCounts.Reasoning, notifications: categoryCounts.Notifications, interrupted, notShown: categoryCounts.Problems - interrupted }) }));
      sequence.push(Object.freeze({ kind: "work", groupKey: key }));
    }
    members = []; toolKeys = []; ids = []; saved = []; live = []; unknownTools = 0; interrupted = 0; categoryCounts = { Tools: 0, Reasoning: 0, Notifications: 0, Problems: 0 };
  };
  for (const source of input) {
    if (!("domain" in source) && (!source.nodeId || !source.itemIdentity || (!decodedLegacy && source.revision === undefined && source.windowRevision === undefined && !(source.identityDomain === "node" && source.kind === "unknown" && source.itemIdentity === source.nodeId)))) throw new Error("Missing authoritative identity/proof");
    if ("domain" in source && (!source.scope || !source.recordId)) throw new Error("Missing live record identity");
    const canonicalKey = "domain" in source ? JSON.stringify([source.domain, source.namespace ?? "work", source.scope, source.recordId]) : source.identityDomain === "spill" ? JSON.stringify(["spill", source.nodeId, source.itemIdentity]) : source.identityDomain === "node" ? JSON.stringify(["node", source.nodeId, source.itemIdentity === source.nodeId ? undefined : source.itemIdentity].filter(value => value !== undefined)) : canonicalSavedItemKey(source.nodeId, source.itemIdentity);
    const a = association(source);
    const proven = a && !conflicts.has(a.key) ? a : undefined;
    const selected = identify?.(source, canonicalKey);
    if (selected?.presentation === "omit") continue;
    const key = selected?.key ?? (canonicalItemCase(source).keyPolicy === "association" && proven ? proven.key : canonicalKey);
    if (seen.has(canonicalKey)) throw new Error("Duplicate normalized saved item identity");
    seen.add(canonicalKey);
    const classification = canonicalItemCase(source);
    // Group membership and its count use the same admitted notification rows.
    if ("displayPolicy" in classification
      && classification.displayPolicy === "notification-context" && !displayMetadata.get(source)?.notification) continue;
    if (proven && selectedTools.has(key)) {
      const index = selectedTools.get(key)!;
      const previous = items[index]!;
      if (previous.source.kind === "tool" && source.kind === "tool" && source.compressed) {
        const merged = Object.freeze({ ...previous.source, compressed: true });
        preserveDisplayMetadata(previous.source, merged);
        items[index] = Object.freeze({ ...previous, source: merged });
      } else if (proven.type === "call" && canonicalItemCase(source).id === "toolResult" && source.nodeId) {
        // The call's row reads its output from the saved result of the same call.
        const facts = displayMetadata.get(previous.source);
        if (facts && !facts.savedResult) displayMetadata.set(previous.source, Object.freeze({ ...facts, savedResult: source.nodeId }));
      }
      continue;
    }
    if (proven) selectedTools.set(key, items.length);
    const identity = "domain" in source ? { domain: source.domain, namespace: source.namespace ?? "work", scope: source.scope, recordId: source.recordId, ...(source.attemptId !== undefined ? { attemptId: source.attemptId } : {}), ...(source.turnId !== undefined ? { turnId: source.turnId } : {}) } : { ...(source.identityDomain ? { identityDomain: source.identityDomain } : {}), nodeId: source.nodeId, itemIdentity: source.itemIdentity, ...(source.revision !== undefined ? { revision: source.revision } : {}), ...(source.windowRevision !== undefined ? { windowRevision: source.windowRevision } : {}) };
    const scopedIdentity = { ...identity, classificationCase: canonicalItemCase(source).id, ...(source.keyScope ? { keyScope: captureScope(source.keyScope) } : {}) };
    let copy: NormalizedSavedItem;
    if (source.kind === "tool") {
      if (source.executionId !== undefined && !source.executionId) throw new Error("Empty execution identity");
      const raw = source.executionIds ?? (source.executionId ? [source.executionId] : []);
      if (raw.some(id => !id)) throw new Error("Empty execution identity");
      const fresh = [...new Set(raw)];
      if (canonicalItemCase(source).toolPolicy === "explicit-association") {
        ids.push(...fresh); toolKeys.push(key);
        if (!proven) unknownTools++;
      }
      copy = { ...scopedIdentity, kind: "tool", executionIds: Object.freeze(a ? [...new Set(raw)] : fresh), ...(source.callId ? { callId: source.callId } : {}), ...(source.compressed ? { compressed: true } : {}), ...(source.detailUnavailable ? { detailUnavailable: true } : {}), ...(source.executionId ? { executionId: source.executionId } : {}) };
    } else if (source.kind === "text") copy = { ...scopedIdentity, kind: "text", text: source.text, ...(source.textComplete !== undefined ? { textComplete: source.textComplete } : {}) };
    else if (source.kind === "user" || source.kind === "summary") copy = { ...scopedIdentity, kind: source.kind, text: source.text, ...(source.textComplete !== undefined ? { textComplete: source.textComplete } : {}) };
    else if (source.kind === "attachment") copy = { ...scopedIdentity, kind: source.kind, attachmentId: source.attachmentId };
    else copy = { ...scopedIdentity, kind: source.kind, ...(source.kind === "unavailable" && source.reason ? { reason: source.reason } : {}) } as NormalizedSavedItem;
    preserveDisplayMetadata(source, copy);
    const choiceKeys = Object.freeze([...new Set([canonicalKey, key, ...(proven?.aliases ?? [])])]);
    if (selected?.presentation === "own" || selected?.placedReply || classifyConversationItem(source) === "conversation") {
      flush(); before = "closed";
      sequence.push(Object.freeze({ kind: "conversation", itemKey: key }));
    } else {
      members.push(key);
      ("domain" in source ? live : saved).push(choiceKeys);
      const category = canonicalItemCase(source).headingCategory;
      if (category) categoryCounts[category]++;
      if (source.kind === "interruption") interrupted++;
      if (source.kind === "unknown" || source.kind === "unavailable") unknown.push(key);
    }
    items.push(Object.freeze({ key, canonicalKey, ...(selected?.placedReply ? { placedReply: selected.placedReply } : {}), classification: canonicalItemCase(source), ...(source.kind === "tool" ? { toolIdentity: proven?.type ?? "unresolved" } : {}), source: Object.freeze(copy) }));
  }
  flush();
  return Object.freeze({ items: Object.freeze(items), toolSummaries: Object.freeze(groups), workGroups: Object.freeze(groups), sequence: Object.freeze(sequence), partitionUnknownKeys: Object.freeze(unknown) });
}

export interface ProjectedHistoryNode {
  readonly nodeId: string;
  readonly ordinal?: number;
  /** Ordinary retained node, not a fabricated content item. */
  readonly node: Readonly<HistoryItem>;
  readonly state: "items" | "legacy" | "deferred";
  readonly emptyOrdinary: boolean;
  readonly reason?: HistoryItemsUnavailableReason;
}
export interface HistoryWindowItemProjection {
  readonly projection: SavedItemProjection;
  readonly nodes: readonly ProjectedHistoryNode[];
  readonly retryFrom?: { readonly ordinal: number; readonly expect_node_id: string };
}

/** Internal specification vocabulary, NOT a narrower public wire enum. */
type MatrixNodeKind = "user" | "assistant_response" | "assistant" | "tool_result" | "spill" | "summary"
  | "reasoning" | "reasoning_unavailable" | "event" | "context" | "context_note"
  | "model_stream_observation" | "observation" | "message" | "notification"
  | "interruption_details" | "interruption_context" | "incomplete_response" | "interrupted_wait"
  | "unavailable" | "unknown";
const NODE_CASES = {
  user: "human", assistant_response: "assistantText", assistant: "assistantText", tool_result: "toolResult", spill: "spill", summary: "summary",
  reasoning: "reasoningMarker", reasoning_unavailable: "reasoningMarker", event: "event", context: "context", context_note: "context", model_stream_observation: "observation", observation: "observation", message: "notification", notification: "notification",
  interruption_details: "interruptionDetails", interruption_context: "interruptionContext", incomplete_response: "incompleteResponse", interrupted_wait: "interruptedWait", unavailable: "unavailable", unknown: "unknown",
} as const satisfies Record<MatrixNodeKind, CanonicalCaseId>;
const ASSISTANT_CASES = { attachment: "attachment", text: "assistantText", tool_call: "toolCall", tool_result: "toolResult", reasoning_unavailable: "reasoningMarker", unavailable: "unavailable" } as const satisfies Record<HistorySavedItem["kind"], CanonicalCaseId>;
/** One decision; every presentation column is a value of the returned case. */
export function classifySavedHistoryCase(nodeKind: string | undefined, itemKind: HistorySavedItem["kind"] | "empty" | "legacy" | "deferred", hasActualReason = false, senderKind?: string): CanonicalCase {
  const id = nodeKind && Object.hasOwn(NODE_CASES, nodeKind) ? NODE_CASES[nodeKind as MatrixNodeKind] : "unknown";
  if (hasActualReason || itemKind === "unavailable") return CANONICAL_CASES.unavailable;
  if (itemKind === "attachment") return CANONICAL_CASES.attachment;
  if (itemKind === "deferred") return CANONICAL_CASES.unknown;
  if (id === "human") {
    if (itemKind === "empty") return CANONICAL_CASES.ordinaryEmpty;
    if (itemKind !== "text" && itemKind !== "legacy") return CANONICAL_CASES.unknown;
    return senderKind === "model" || senderKind === "thread" ? CANONICAL_CASES.receivedModel : senderKind === "external_cli" ? CANONICAL_CASES.receivedCli : senderKind === "human" ? CANONICAL_CASES.human : CANONICAL_CASES.receivedUnknown;
  }
  if (id === "assistantText") return CANONICAL_CASES[itemKind === "empty" ? "ordinaryEmpty" : itemKind === "legacy" ? "legacyUnknown" : ASSISTANT_CASES[itemKind]];
  return CANONICAL_CASES[id];
}
const NORMALIZED_CASES = { attachment: "attachment", text: "assistantText", user: "receivedUnknown", summary: "summary", ordinaryEmpty: "ordinaryEmpty", tool: "toolCall", reasoning: "readableReasoning", reasoning_unavailable: "reasoningMarker", record: "unknown", unknown: "unknown", interruption: "interruptionDetails", unavailable: "unavailable" } as const satisfies Record<NormalizedSavedItem["kind"], CanonicalCaseId>;
/** Sole normalization boundary for already-normalized direct/live inputs. */
export function normalizeConversationFacts(input: readonly NormalizedSavedItem[]): readonly NormalizedSavedItem[] {
  return Object.freeze(input.map(item => {
    const copy = Object.freeze({ ...item, classificationCase: item.classificationCase ?? NORMALIZED_CASES[item.kind] });
    canonicalItemCase(copy);
    preserveDisplayMetadata(item, copy);
    return copy;
  }));
}
/** Stored-column lookup only; missing case requires the input normalizer. */
export function canonicalItemCase(item: NormalizedSavedItem): CanonicalCase {
  if (!item.classificationCase) throw new Error("Normalize canonical case at the input boundary");
  const value = CANONICAL_CASES[item.classificationCase];
  if (value.normalizedKind !== item.kind && !(item.kind === "unknown" && value.id === "unknown")) throw new Error("Canonical case does not match normalized fact");
  return value;
}

/** Accept ONLY the strict-decoded v3 DTO; does not decode unknown JSON. */
export function projectHistoryWindowItems(input: { readonly keyScope?: readonly string[]; readonly revision: number; readonly nodes: readonly HistoryItem[] }): HistoryWindowItemProjection {
  return projectHistoryNodes(input);
}
/** Strict projection for normalized legacy-shaped items within the current typed HistoryWindow DTO. */
export function projectLegacyHistoryItems(input: { readonly keyScope?: readonly string[]; readonly nodes: readonly HistoryItem[] }): HistoryWindowItemProjection {
  return projectHistoryNodes(input, true);
}
/** An admitted finite preview is not typed message-body coverage. */
export function projectHistoryExcerpts(nodes: readonly HistoryItem[], scope: string): SavedItemProjection {
  return projectSavedItemsCore(nodes.flatMap((node): NormalizedSavedItem[] => {
    if (!node.node_id) return [];
    const identity = { nodeId: node.node_id, itemIdentity: node.node_id, identityDomain: "node" as const, keyScope: [scope] };
    if ((node.kind === "user" || node.kind === "assistant_response" || node.kind === "assistant") && node.excerpt && !node.excerpt_omitted) {
      return [{ ...identity, kind: node.kind === "user" ? "user" : "text", text: node.excerpt, textComplete: false }];
    }
    return [{ ...identity, kind: "unavailable" }];
  }), true);
}

function projectHistoryNodes(input: { readonly keyScope?: readonly string[]; readonly revision?: number; readonly nodes: readonly HistoryItem[] }, decodedLegacy = false): HistoryWindowItemProjection {
  const nodes: ProjectedHistoryNode[] = [];
  const segment: NormalizedSavedItem[] = [];
  let retryFrom: HistoryWindowItemProjection["retryFrom"];
  for (const node of input.nodes) {
    if (!node.node_id) throw new Error("Typed history node requires canonical node_id");
    const ordinal = node.selection?.ordinal;
    const state = node.items === undefined ? "legacy" : node.items === null ? "deferred" : "items";
    nodes.push(Object.freeze({ nodeId: node.node_id, ...(ordinal !== undefined ? { ordinal } : {}), node, state, emptyOrdinary: state === "items" && !node.items!.length && classifySavedHistoryCase(node.kind, "empty").normalizedKind === "ordinaryEmpty", ...(node.items_unavailable_reason ? { reason: node.items_unavailable_reason } : {}) }));
    // Core retains retired admission-notice ordinals as metadata only; never classify them as Work.
    if (node.kind === "model_context") continue;
    if (node.kind === "spill" && node.spill_tools) {
      // Public spill-local IDs only. No payload/args hydration or original-node join.
      const metadata = node.spill_tools;
      const seenSources = new Set<string>();
      for (const tool of metadata.items) {
        const sourceKey = JSON.stringify([tool.call_id, tool.execution_id ?? null]);
        if (seenSources.has(sourceKey)) continue;
        seenSources.add(sourceKey);
        const value: NormalizedSavedItem = { nodeId: node.node_id, itemIdentity: sourceKey, identityDomain: "spill", ...(input.revision !== undefined ? { windowRevision: input.revision } : {}), ...(input.keyScope ? { keyScope: input.keyScope } : {}), classificationCase: "spill", kind: "tool", callId: tool.call_id, executionIds: tool.execution_id ? [tool.execution_id] : [], compressed: true, detailUnavailable: true };
        issueDisplayMetadata(value, Object.freeze({ scopeKey: JSON.stringify(value.keyScope ?? []), nodeKind: node.kind,
          shells: Object.freeze(associatedDisplayShells(node, tool.execution_id ? [tool.execution_id] : [])) }));
        segment.push(value);
      }
      if (metadata.status !== "known" || metadata.truncated || !metadata.items.length) {
        const value: NormalizedSavedItem = { nodeId: node.node_id, itemIdentity: node.node_id, identityDomain: "node", ...(node.provenance?.attempt_id ? { attemptId: node.provenance.attempt_id } : {}), ...(input.revision !== undefined ? { windowRevision: input.revision } : {}), ...(input.keyScope ? { keyScope: input.keyScope } : {}), kind: "unavailable" };
        issueDisplayMetadata(value, Object.freeze({ scopeKey: JSON.stringify(value.keyScope ?? []), nodeKind: node.kind, shells: Object.freeze([]) }));
        segment.push(value);
      }
      continue;
    }
    const normalize = (caseValue: CanonicalCase, rawIdentity: SavedItemIdentity, item?: HistorySavedItem): NormalizedSavedItem => {
      const value = normalizeValue(caseValue, rawIdentity, item);
      const ids = value.kind === "tool" ? value.executionIds ?? [] : [];
      if (ids.length > 64) return value;
      const shells = associatedDisplayShells(node, ids);
      const extension = item && (item.kind === "tool_call" || item.kind === "tool_result") && item.descriptor && item.detail_availability
        ? { descriptor: Object.freeze({ ...item.descriptor }), detailAvailability: item.detail_availability,
          ...(item.kind === "tool_call" && item.display ? { toolDisplay: Object.freeze({ ...item.display }) } : {}) } : {};
      // Generic event text is not a public notification descriptor.
      const notification = issueNotification(node.provenance?.notification);
      const savedLimit = node.provenance?.output_limit;
      const outputLimit = savedLimit ? Object.freeze({ stop: savedLimit.stop, ...(Object.hasOwn(savedLimit, "sent_max_tokens") ? { sent_max_tokens: savedLimit.sent_max_tokens } : {}), ...(savedLimit.source ? { source: savedLimit.source } : {}), ...(savedLimit.connection ? { connection: savedLimit.connection } : {}) }) : undefined;
      issueDisplayMetadata(value, Object.freeze({ ...extension, ...(notification ? { notification } : {}), ...(outputLimit ? { outputLimit } : {}), scopeKey: JSON.stringify(value.keyScope ?? []),
        ...(node.kind ? { nodeKind: node.kind } : {}), ...(node.provenance?.created_at ? { createdAt: node.provenance.created_at } : {}), shells: Object.freeze(shells) }));
      return value;
    };
    const normalizeValue = (caseValue: CanonicalCase, rawIdentity: SavedItemIdentity, item?: HistorySavedItem): NormalizedSavedItem => {
      const kind = caseValue.normalizedKind;
      const identity = { ...rawIdentity, classificationCase: caseValue.id };
      switch (kind) {
        case "text": return { ...identity, kind, text: item?.kind === "text" ? item.text : "", ...(item?.kind === "text" ? { textComplete: item.text_complete } : {}) };
        case "user": case "summary": return { ...identity, kind, text: item?.kind === "text" ? item.text : kind === "user" ? node.excerpt ?? "" : "", ...(item?.kind === "text" ? { textComplete: item.text_complete } : {}) };
        case "tool": {
          const executionIds = item?.kind === "tool_call" || item?.kind === "tool_result" ? item.execution_ids : (node.executions ?? []).map(execution => execution.execution_id);
          // A call with no Shellboy execution (a delegated agent's own tool) is associated by its
          // call id, so its saved result joins the same row (Studio #571).
          const callId = (item?.kind === "tool_call" || item?.kind === "tool_result") && !executionIds.length
            && item.descriptor?.call_id_state === "available" && item.descriptor.call_id ? item.descriptor.call_id : undefined;
          return { ...identity, kind, executionIds, ...(callId ? { callId } : {}) };
        }
        case "unavailable": return { ...identity, kind, ...(item?.kind === "unavailable" ? { reason: item.reason } : node.items_unavailable_reason ? { reason: node.items_unavailable_reason } : {}) };
        case "reasoning": return { ...identity, kind };
        case "attachment": return item?.kind === "attachment" ? { ...identity, kind, attachmentId: item.attachment_id } : { ...identity, kind: "unknown" };
        case "reasoning_unavailable": return { ...identity, kind };
        case "ordinaryEmpty": return { ...identity, kind };
        case "record": case "interruption": return { ...identity, kind };
        default: { const unreachable: never = kind; return unreachable; }
      }
    };
    const nodeIdentity: SavedItemIdentity = { nodeId: node.node_id, itemIdentity: node.node_id, identityDomain: "node", ...(node.provenance?.attempt_id ? { attemptId: node.provenance.attempt_id } : {}), ...(input.revision !== undefined ? { windowRevision: input.revision } : {}), ...(input.keyScope ? { keyScope: input.keyScope } : {}) };
    if (!node.items) {
      segment.push(normalize(classifySavedHistoryCase(node.kind, node.items === null ? "deferred" : "legacy", !!node.items_unavailable_reason, node.provenance?.sender?.kind), nodeIdentity));
      if (!retryFrom && node.items_unavailable_reason === "response_budget" && ordinal !== undefined) retryFrom = Object.freeze({ ordinal, expect_node_id: node.node_id });
      continue;
    }
    if (!node.items.length) segment.push(normalize(classifySavedHistoryCase(node.kind, "empty"), nodeIdentity));
    for (const item of node.items) {
      const identity: SavedItemIdentity = { ...(input.keyScope ? { keyScope: input.keyScope } : {}), nodeId: node.node_id, itemIdentity: item.item_identity, ...(node.provenance?.attempt_id ? { attemptId: node.provenance.attempt_id } : {}), windowRevision: input.revision };
      segment.push(normalize(classifySavedHistoryCase(node.kind, item.kind, false, node.provenance?.sender?.kind), identity, item));
    }
  }
  const projection = projectSavedItemsCore(segment, decodedLegacy);
  return Object.freeze({ projection, nodes: Object.freeze(nodes), ...(retryFrom ? { retryFrom } : {}) });
}

/** Assigns only the stable presentation host after an owned display association is qualified.
 * Canonical node/item identities and duplicate checks remain untouched. */
export function withPresentationContainers<T extends SavedItemProjection>(projection: T, containers: ReadonlyMap<string, string> = new Map()): T {
  const items = projection.items.map(item => ({ ...item, presentationContainer: containers.get(item.key) }));
  return { ...projection, items } as T;
}
