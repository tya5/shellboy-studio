import { answerErrorPointer, type ReplyInput } from "../../data/src/typed-answer";
import { GuideSources } from "./guide-sources";
import { PageDrafts, draftOutcomeUncertain, type DraftMessagePayload, type DraftTarget } from "./page-drafts";
import type { DefinitionAction, DefinitionKind, ShellDefinition } from "../../data/src/schedules";
import { PageRun } from "../../data/src/page-run";
import type { ContextCommand, MessageProvenance, ReceivedAsk } from "../../data/src/protocol";
import { RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import { HistoryBodies, RetainedBodies, type BodyState } from "./history-bodies";
export type { BodyState } from "./history-bodies";
import { readThreadSettings } from "./resources";
import { localDateKey } from "./format";
import { readCompactionEvent, type CompactionEvent } from "./analytics";
import { seedUnreadMarkers, isUnread, markUnread, type UnreadRecord } from "./sidebar-unread";
import { AttachmentSection } from "./attachment-section";
import { captureConversationInput, createConversationIdentity, captureCurrentWork, EMPTY_WORK_SOURCE, type ConversationSemanticInput } from "./conversation-input";
import {localSendAdmission} from "./local-send-admission";
import { ownSendPresentation } from "./own-send-presentation";
import { SenderTitles } from "./sender-titles";
import { senderFact } from "../../data/src/sender";
import { BranchCompare } from "./branch-compare";
import { pairingHosts, issuePairing } from "../../data/src/pairing";
import { recentAppFolders } from "./app-templates";
// Screen logic over the data layer: which Thread is open, what the views show, the send, stop,
// retry and archive flows. Saved facts stay in the data layer; nothing here is optimistic.
import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { Cancel, messageCancelFailure, type Handle, type MessageAccepted, type Operations, type OpError, type Outcome, type ShellboyData, type ShellEntry, type StderrRange, type ThreadDetails, type ThreadSummary, type ThreadHandle, type ReplyCount } from "../../data/src";
import { ArtifactObservation, CAPABILITY_HISTORY_WINDOW, ReplyPages, type ReplySide } from "../../data/src";
import { workRegions, type WorkRegions } from "./work";
import { ConversationWindow, type WindowAcceptedSnapshot } from "./window";
import { projectHistoryWindowItems, projectSavedItems, projectOwnedHandoffFacts, normalizeLiveWorkFacts, scopeIssuedWorkFacts } from "./conversation-items";
import { branchRowMarks, collectExecutionSteps, materializeHistoryPresentation, type ConversationRow, type StepRow } from "./conversation";
import { translator, type Lang, type Translate } from "./i18n";
import { AppsModel } from "./apps";
import { branchMarks } from "./branches";
import { Branches, ThreadActions } from "./branching"
import { CAPABILITY_CONFIG, ConfigEditor } from "./config";
import { Insights } from "./insights";
import { EmbeddingSetup } from "./embedding";
import { CAPABILITY_CONNECTION_SETUP, ConnectionSetup } from "./setup";
import { type PendingAdapter } from "./pending";
import { HumanInbox } from "../../data/src";
import { analyticsSection, formatRoute, settingsSection, START_ROUTE, type Route, type ViewName } from "./route";
import { isThreadRecovery, statusOfShell } from "./status"
import { threadTree, type ThreadRow } from "./threads"
import { contextFacts, needsConnectionSetup, recoveryFacts, usageFacts, type ContextFacts, type RecoveryFacts, type UsageFacts } from "./usage";

interface ModelPickerSession {
  readonly route: Route;
  readonly owner: ShellboyData["owner"]["value"];
  readonly handle: ThreadHandle;
  readonly observation: NonNullable<ReturnType<ThreadHandle["captureDetail"]>>;
}

export type ConnectionView = "connected" | "connecting" | "ownerDown" | "authNeeded";

export type SendState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "failed"; message: string; configuration?: boolean; diagnostic?: { code?: string; hint?: string; operationId?: string } }
  | { kind: "unconfirmed"; operationId: string; text: string };

type ShellScope = { handle: ThreadHandle; epoch: number };
type ShellReadScope = ShellScope & { executions: string };
type ShellPlacement = Pick<ShellEntry, "execution_id" | "thread_id" | "state" | "exit_code" | "foreground">;
type ShellFact = { listed: ShellEntry; exact?: undefined }
  | { listed?: ShellEntry; exact: { accepted: number; fields: ShellPlacement } };
const sameShellScope = (a: ShellReadScope | undefined, b: ShellReadScope) => a?.handle === b.handle && a.epoch === b.epoch && a.executions === b.executions;
export type RightPanelTab = "work" | "reply-needed" | "awaiting-reply" | "possessions" | "info" | "settings";
export type RightPanelTarget = Readonly<{ kind: "step" | "message" | "reply" | "attachment" | "artifact" | "schedule" | "service" | "context-command"; id: string; replySide?: ReplySide }>;
export type RightPanelDetail = RightPanelTarget & Readonly<{ opener?: () => boolean; activityRowOnPhone?: boolean }>;
type PanelAction = { kind: "cancel"; target: "pending" | "reply" } | { kind: "answer"; side?: ReplySide };
type PanelOperation = Readonly<{ kind: "cancel" | "answer" } & (
  { disposition: "pending"; source: "pending" | ReplySide; state: string } | { disposition: "failed" | "unconfirmed"; error: string; field?: string | undefined }
)>;
type PanelFailure = { disposition: "failed" | "unconfirmed"; error: string; field?: string | undefined };
type PanelPreference = Readonly<{ visible: () => boolean; collapsed: () => boolean; write: (collapsed: boolean) => void }>;

export type RecoveryRunTarget = { ownerId: string; runId: string };
type RetryUnavailable = "recovery.retryStopping" | "recovery.retryChecking" | "action.retryNoRun" | "recovery.retryNotReady" | "recovery.retryDisconnected";
type RecoveryProjection = RecoveryFacts & {
  retry: { target: RecoveryRunTarget } | { reason: RetryUnavailable };
  stop?: RecoveryRunTarget;
  changeModel?: { ownerId: string; threadId: string };
};

function sameRecoveryRun(current: RecoveryRunTarget | undefined, target: RecoveryRunTarget): boolean {
  return current?.ownerId === target.ownerId && current.runId === target.runId;
}

export interface PendingOwnMessage {
  readonly threadId: string;
  readonly scope: string;
  readonly operationId: string; // Stable local row and reservation key.
  readonly receiptId?: string;
  readonly text: string;
  readonly phase: "sending" | "accepted" | "failed" | "unconfirmed";
  readonly messageId?: string;
  readonly heldAtAcceptance?: { hint?: string; operationId?: string };
  readonly plainMessageSend?: true;
  readonly attachmentDraftSend?: true;
  readonly resumeRecovery?: true;
  readonly clientOrdinal: number;
}

export interface OutputState {
  text: string;
  stderr?: readonly StderrRange[];
  loading: boolean;
  /** More output exists than this view reads. */
  expired?: boolean;
  error: string | undefined;
}

/** Failed connection attempts before suggesting that the token may be the problem. */
const AUTH_HINT_ATTEMPTS = 2;
/** `shell.list` page for one Thread; steps beyond it fall back to the state in history. */
const SHELL_LIST_LIMIT = 200;
const PANEL_OPERATION_LIMIT = 64;
const COARSE_TICK_MS = 30_000;

interface UnreadPreferences {
  read(): UnreadRecord[];
  write(records: UnreadRecord[]): void;
  visible(): boolean;
}

export interface AppModelOptions {
  unreadPreferences?: UnreadPreferences;
  data: ShellboyData;
  pending?: PendingAdapter;
  lang?: Lang;
  /** Current time source for ages. */
  nowMs?: () => number;
  /** Minutes east of UTC, for calendar days in Analytics. */
  offsetMinutes?: () => number;
  /** Writes the route to wherever the location lives (the fragment in a browser). */
  onNavigate?: (hash: string) => void;
}

const assistantsByRows = new WeakMap<readonly import("../../data/src").HistoryItem[], import("../../data/src").HistoryItem | undefined>();
function latestAssistant(rows: readonly import("../../data/src").HistoryItem[]) {
  if (!assistantsByRows.has(rows)) {
    let candidate: import("../../data/src").HistoryItem | undefined;
    for (let i = rows.length - 1; i >= 0 && !candidate; i--) if (rows[i]?.kind === "assistant_response") candidate = rows[i];
    assistantsByRows.set(rows, candidate);
  }
  return assistantsByRows.get(rows);
}

export const errorMessage = (e: OpError): string => e.message;

export type ActionNotice = { kind: "error" | "success"; text: string };

type RetainedReceivedAsk = { fact: ReceivedAsk; exact?: boolean };
const isTerminalAsk = (ask: ReceivedAsk) => ask.reply_state !== "pending" && ask.reply_state !== "awaiting_own_ask";

function acceptedReceivedAsk(history: MessageProvenance | undefined, cached: RetainedReceivedAsk | undefined): ReceivedAsk | undefined {
  if (history === undefined) return cached?.fact;
  if (!history.expect_reply) return undefined;
  // A History request marker alone is not an observed receipt state.
  if (history.reply_state === undefined) return cached?.fact;
  if (!cached) return history;
  if (isTerminalAsk(cached.fact)) return cached.fact;
  return isTerminalAsk(history) || !cached.exact ? history : cached.fact;
}

function retainedReceivedAskBytes(key: string, row: RetainedReceivedAsk): number {
  // Two records (entry and fact), fixed reply fields, and the variable strings.
  const recordsAndFlags = 2 * 32 + 2 * 8;
  return recordsAndFlags + retainedStringBytes(key) + retainedStringBytes(row.fact.reply_state)
    + (row.fact.reply_node_id === undefined ? 0 : retainedStringBytes(row.fact.reply_node_id));
}

export class AppModel {
  // Browser page memory only; cases scoped by exact Core instance and Thread.
  readonly pageDrafts = new PageDrafts();
  private draftOwner?: string;
  private draftSubmission?: { operationId: string; target: DraftTarget };
  composerTarget(): DraftTarget | undefined {
    const owner = this.data.owner.value, thread = this.handle.value?.threadId;
    const instance = owner.state === "connected" ? owner.info.instance_id : this.draftOwner;
    return thread && instance ? { thread, instance } : undefined;
  }
  sendComposer(target: DraftTarget, text: string): Promise<boolean> {
    const current = this.composerTarget();
    if (current?.instance !== target.instance || current.thread !== target.thread || this.pageDrafts.get(target).text !== text || !text.trim()) return Promise.resolve(false);
    return this.deliver(target.thread, text, this.pageDrafts.get(target).pathAttachment?.key, undefined, target);
  }

  readonly pairing = signal<{ hosts: string[]; links: Record<string, { url: string; expires: number }>; error?: string }>({ hosts: [], links: {} });
  async loadPairingHosts(): Promise<void> {
    try { this.pairing.value = { ...this.pairing.peek(), hosts: await pairingHosts(), error: undefined }; }
    catch { this.pairing.value = { ...this.pairing.peek(), error: "pair.error" }; }
  }
  async createPairing(host: string): Promise<void> {
    try {
      const started = Date.now();
      const link = await issuePairing(host);
      const p = this.pairing.peek();
      this.pairing.value = { ...p, links: { ...p.links, [host]: { url: link.url, expires: started + link.expires_in_seconds * 1000 } }, error: undefined };
    } catch { this.pairing.value = { ...this.pairing.peek(), error: "pair.error" }; }
  }

  readonly threadSettings = computed(() => { const details = this.details.value; return details ? readThreadSettings(details) : undefined; });
  readonly pendingSettingFocus = signal<string | undefined>(undefined);
  readonly modelPicker = signal<{ open: boolean; thread: string; models: {connection: string; model: string}[]; catalogErrors: string[]; loading: boolean; saving: boolean; error?: string | undefined }>({ open: false, thread: "", models: [], catalogErrors: [], loading: false, saving: false });
  private modelListCancel = new Cancel();
  private readonly pickerSession = signal<ModelPickerSession | undefined>(undefined);
  private pickerCurrent(session: ModelPickerSession): boolean {
    const picker = this.modelPicker.peek();
    return this.pickerSession.peek() === session && picker.open && picker.thread === session.handle.threadId
      && this.route.peek() === session.route && session.route.view === "conversation"
      && this.selectedId.peek() === session.handle.threadId && this.handle.peek() === session.handle
      && this.data.owner.peek() === session.owner && this.data.connection.peek() === "open"
      && session.observation.isCurrent();
  }
  openModelPicker(): void {
    const route = this.route.peek();
    const handle = this.handle.peek();
    const owner = this.data.owner.peek();
    const observation = handle?.captureDetail();
    if (route.view !== "conversation" || !handle || !observation || owner.state !== "connected"
      || this.selectedId.peek() !== handle.threadId || observation.value.thread_id !== handle.threadId) {
      this.closeModelPicker();
      return;
    }
    const d = observation.value;
    const session: ModelPickerSession = { route, handle, owner, observation };
    batch(() => {
      this.closeModelPicker();
      this.pickerSession.value = session;
      this.modelPicker.value = { open: true, thread: d.thread_id, models: [], catalogErrors: [], loading: false, saving: false };
    });
    if (this.data.capabilities.peek().includes(CAPABILITY_CONFIG)) this.config.ensure();
  }
  closeModelPicker(): void {
    this.modelListCancel.cancel();
    batch(() => {
      this.pickerSession.value = undefined;
      this.modelPicker.value = { ...this.modelPicker.peek(), open: false, models: [], catalogErrors: [] };
    });
  }
  private loadPickerModels(session: ModelPickerSession, connections: string[]): () => void {
    const cancel = this.modelListCancel = new Cancel();
    const p = this.modelPicker.peek();
    this.modelPicker.value = { ...p, models: [], catalogErrors: [], loading: true };
    void Promise.all(connections.map(async connection => {
      const out = await this.ops.modelList({ thread_id: p.thread, connection }, { cancel });
      return out.ok ? { models: [...new Set(out.value.models)].sort().map(model => ({ connection, model })) }
        : { models: [], error: `${connection}: ${out.error.message}` };
    })).then(results => {
      if (cancel.cancelled || !this.pickerCurrent(session)) return;
      this.modelPicker.value = { ...this.modelPicker.peek(), loading: false,
        models: results.flatMap(result => result.models), catalogErrors: results.flatMap(result => result.error ? [result.error] : []) };
    });
    return () => cancel.cancel();
  }

  selectPickerModel(choice: { connection: string; model: string }): Promise<void> {
    if (!this.modelPicker.peek().models.some(row => row.connection === choice.connection && row.model === choice.model)) return Promise.resolve();
    return this.writePickerSettings({ connection: choice.connection, model: choice.model });
  }

  commitPickerModelId(id: string, filteredConnection?: string): Promise<void> {
    const model = id.trim();
    const connection = filteredConnection ?? this.details.peek()?.connection;
    if (!model || !connection) return Promise.resolve();
    return this.writePickerSettings({ connection, model });
  }

  selectPickerEffort(effort: string): Promise<void> {
    return this.writePickerSettings({ effort });
  }

  private async writePickerSettings(changes: Parameters<Operations["setThreadModel"]>[1]): Promise<void> {
    const session = this.pickerSession.peek();
    const p = this.modelPicker.peek();
    if (!session || !this.pickerCurrent(session) || !this.data.capabilities.peek().includes("thread.settings")
      || p.saving || Object.keys(changes).length === 0) return;
    this.modelPicker.value = { ...p, saving: true, error: undefined };
    const out = await this.ops.setThreadModel(p.thread, changes);
    if (!this.pickerCurrent(session)) return;
    this.modelPicker.value = { ...this.modelPicker.peek(), saving: false, error: out.ok ? undefined : out.error.message };
  }
  readonly coreActivityThread = signal<string>();
  readonly coreShutdownRefusal = signal<{ owner: ShellboyData["owner"]["value"]; message: string }>();
  readonly data: ShellboyData;
  readonly retainedBodies: RetainedBodies;
  readonly ops: Operations;
  readonly threadActions = computed(() => new ThreadActions(this.ops, this.data.threadActionScope.value));
  readonly pending: PendingAdapter;
  readonly replyPages: ReplyPages;
  readonly route: Signal<Route> = signal(START_ROUTE);
  /** Analytics, Resources and Settings reads. Nothing runs until one of those views opens. */
  readonly insights: Insights;
  readonly branches: Branches;
  readonly branchCompare: BranchCompare;
  readonly config: ConfigEditor;
  readonly guideSources: GuideSources;
  readonly guidePreference = signal<{ enabled: boolean; busy: boolean; error?: string } | null>(null);
  readonly setup: ConnectionSetup;
  readonly embedding: EmbeddingSetup;
  readonly apps: AppsModel;
  readonly appFolders: ReadonlySignal<string[]>;
  /** Conversation: node id to branches leaving there, for the open Thread. Empty when it has no family. */
  readonly marks: ReadonlySignal<ReadonlyMap<string, number>>;
  /** Conversation row id to the mark it shows. */
  readonly rowMarks: ReadonlySignal<ReadonlyMap<string, { nodeId: string; branches: number }>>;
  readonly lang: Signal<Lang>;
  readonly now: Signal<number>;
  /** Shared local date derived from the display clock; changes only across a local midnight. */
  readonly localDate: ReadonlySignal<string>;
  readonly openToolGroups: Signal<ReadonlySet<string>> = signal(new Set());
  readonly toolStepChoices: Signal<ReadonlyMap<string, boolean>> = signal(new Map());
  /** For ages in long lists: it moves every 30 s, so a list doesn't re-render all its rows per tick. */
  readonly coarseNow: Signal<number>;
  /** Thread rows by ID, built once per list change. */
  readonly rowById: ReadonlySignal<ReadonlyMap<string, ThreadRow>>;
  readonly t: ReadonlySignal<Translate>;

  readonly rows: ReadonlySignal<ThreadRow[]>;
  /** Retained awaiting-you questions; inexact while Core has more than the loaded pages. */
  readonly pendingCount: ReadonlySignal<ReplyCount>;
  readonly connection: ReadonlySignal<ConnectionView>;

  /** The Thread the conversation shows: from the route, else the last one, else the newest. */
  readonly selectedId: ReadonlySignal<string | undefined>;
  readonly handle: Signal<ThreadHandle | undefined> = signal(undefined);
  /** The long-thread reader, while the owner reads by position by position and the Conversation is open. */
  readonly longReader: Signal<ConversationWindow | undefined> = signal(undefined);
  get historySupported(): boolean { return this.data.capabilities.value.includes(CAPABILITY_HISTORY_WINDOW); }
  readonly details: ReadonlySignal<ThreadDetails | undefined>;
  readonly selectedRow: ReadonlySignal<ThreadRow | undefined>;
  readonly conversation: ReadonlySignal<ConversationRow[]>;
  readonly context: ReadonlySignal<ContextFacts | undefined>;
  readonly recovery: ReadonlySignal<RecoveryProjection | undefined>;
  readonly canStop: ReadonlySignal<boolean>;
  readonly work: ReadonlySignal<WorkRegions>;

  private readonly shellFacts = signal<{ rows: ReadonlyMap<string, ShellFact>; stamp?: ShellScope }>({ rows: new Map() });
  readonly shells = computed<ReadonlyMap<string, ShellEntry>>(() => new Map([...this.shellFacts.value.rows].map(([id, fact]) => [id,
    fact.exact ? { ...fact.listed, ...fact.exact.fields } : fact.listed,
  ])));
  readonly outputs: Signal<ReadonlyMap<string, OutputState>> = signal(new Map());
  bodyState(nodeId: string, itemIdentity?: string): BodyState | undefined {
    return this.longReader.value?.bodies.get(nodeId, itemIdentity);
  }
  readonly attachmentSection: AttachmentSection;
  readonly contextCommands: PageRun<ContextCommand>;
  readonly artifacts: ArtifactObservation;
  readonly panelTab: Signal<RightPanelTab> = signal("work");
  readonly panelOpener: Signal<Partial<Record<RightPanelTab, RightPanelTarget>>> = signal({});
  private panelPreference?: PanelPreference;
  readonly panelOperations: Signal<ReadonlyMap<string, PanelOperation>> = signal(new Map());
  readonly panelDetail: Signal<RightPanelDetail | undefined> = signal(undefined);
  readonly selectedReply = computed(() => {
    const detail = this.panelDetail.value;
    return detail?.kind === "reply" ? this.replyPages[detail.replySide ?? "asked_by"].value.items.find(row => row.message_id === detail.id) : undefined;
  });
  readonly selectedStepId: ReadonlySignal<string | undefined> = computed(() => this.panelDetail.value?.kind === "step" ? this.panelDetail.value.id : undefined);
  readonly selectedStep: ReadonlySignal<StepRow | undefined>;
  private nextTailOrdinal = () => 0;
  readonly pendingOwnMessage: Signal<PendingOwnMessage | undefined> = signal(undefined);
  readonly acceptedOwnMessages: Signal<readonly PendingOwnMessage[]> = signal([]);
  readonly ownSendCapacityReason: Signal<boolean> = signal(false);
  private readonly ownSendHolds: RetainedMap<string, () => void>;
  private ownSendCurrent: (() => boolean) | undefined;
  readonly sendState: Signal<SendState> = signal({ kind: "idle" });
  readonly threadOpenError = signal<string | undefined>(undefined);
  readonly actionError: Signal<ActionNotice | undefined> = signal(undefined);
  readonly appRequestState: Signal<{ kind: "idle" | "sending" | "failed" | "unconfirmed"; message?: string }> = signal({ kind: "idle" });

  private readonly lastThread = signal<string | undefined>(undefined);
  private readonly watchedOutputs = new Map<string, { count: number; state: string | undefined; inWork: boolean; unpin: () => void }>();
  private readonly ownHoldFacts = signal<ReadonlyMap<string, { threadId: string; executionId?: string }>>(new Map());
  // The screen calls this only for local rows that the accepted History plan has not replaced.
  ownMessageWaitsForShell(row: PendingOwnMessage): boolean {
    const fact = row.phase === "accepted" && row.messageId ? this.ownHoldFacts.value.get(row.messageId) : undefined;
    return fact?.threadId === row.threadId && fact.executionId !== undefined;
  }
  private readonly retainedOutputs: RetainedMap<string, { completeAt?: string }>;
  private readonly nowMs: () => number;
  private readonly onNavigate: ((hash: string) => void) | undefined;
  private listHandle: Handle | undefined;
  private handlePaused = false;
  private readerThread: string | undefined;
  private readerTick = 0;
  private shellScan?: { reader: ConversationWindow; rows: WindowAcceptedSnapshot['rows'] };
  private disposers: (() => void)[] = [];
  private shellRead?: { scope: ShellReadScope; cancel: Cancel };
  private shellExactRevision = 0;
  private placementReads?: { handle: ThreadHandle; epoch: number; cancel: Cancel; dirty: Set<string>; reading: boolean };
  /** Cancels reads for the open Thread (steps, bodies, marks) when another opens or the view is left. */
  private threadReads = new Cancel();
  /** A step's output read, cancelled when its row closes. */
  private outputReads = new Map<string, { cancel: Cancel; changed: boolean }>();
  private autoBodyReads = new WeakMap<ThreadHandle, WeakMap<ConversationWindow, string>>();


  readonly senderTitles: SenderTitles;
  private readonly senderPage = signal(0);
  senderPageSelected(): void { this.senderPage.value++; }
  senderPageAfter(read: () => Promise<void>): void {
    const owner = this.data.owner.peek();
    const route = this.route.peek();
    const handle = this.handle.peek();
    void read().then(() => {
      if (this.data.owner.peek() === owner && this.route.peek() === route && this.handle.peek() === handle && route.view === "conversation") this.senderPageSelected();
    });
  }

  private readonly unreadPreferences: UnreadPreferences | undefined;
  private readonly unreadMarkers = computed(() => new Map(
    (this.unreadPreferences?.read() ?? []).map(record => [record.thread, record]),
  ));

  sidebarUnread(row: ThreadSummary): boolean {
    return isUnread(this.unreadMarkers.value.get(row.thread_id), row.last_end_message);
  }

  markSidebarUnread(row: ThreadSummary, manual: boolean): void {
    if (row.last_end_message?.node_id) this.recordSidebarRead(row.thread_id, row.last_end_message, manual);
  }

  private recordSidebarRead(thread: string, end: ThreadSummary["last_end_message"], manual = false): void {
    const prefs = this.unreadPreferences;
    if (!prefs) return;
    const old = prefs.read();
    const next = markUnread(old, thread, end, manual);
    if (next !== old) prefs.write(next);
  }

  private trackSidebarRead(): void {
    const prefs = this.unreadPreferences;
    if (!prefs) return;
    this.disposers.push(effect(() => {
      const list = this.data.threadList.value;
      if (!list.loaded || list.loading || list.stale) return;
      // Seed only on list observations; eviction itself must not trigger another write.
      untracked(() => {
        const old = prefs.read();
        const next = seedUnreadMarkers(old, list.items);
        if (next !== old) prefs.write(next);
      });
    }));
    let opened: string | undefined;
    let lastNode: string | null | undefined;
    this.disposers.push(effect(() => {
      const id = this.route.value.view === "conversation" ? this.selectedId.value : undefined;
      if (opened !== id) { opened = id; lastNode = undefined; }
      const handle = this.handle.value;
      if (!id || handle?.threadId !== id) return;
      handle.detail.value;
      const detail = handle.captureDetail()?.value;
      if (detail?.thread_id !== id) return;
      const node = detail.last_end_message?.node_id ?? null;
      const first = lastNode === undefined;
      if (node === lastNode) return;
      lastNode = node;
      if (first || this.unreadPreferences?.visible()) {
        untracked(() => this.recordSidebarRead(id, detail.last_end_message));
      }
    }));
  }

  constructor(options: AppModelOptions) {
    this.unreadPreferences = options.unreadPreferences;
    this.data = options.data;
    this.retainedBodies = new RetainedBodies(this.data.retainedBudget);
    this.disposers.push(() => { this.retainedBodies.clear(); this.clearOutputs(); });
    let bodyOwner: string | undefined;
    this.disposers.push(effect(() => {
      const owner = this.data.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      if (instance !== bodyOwner) { bodyOwner = instance; this.retainedBodies.clear(); this.clearOutputs(true); }
    }));
    this.attachmentSection = new AttachmentSection(this.data);
    this.contextCommands = new PageRun(this.data, row => row.name, "Invalid Context commands continuation");
    this.artifacts = new ArtifactObservation(this.data);
    this.ops = options.data.operations;
    this.guideSources = new GuideSources(this.data, this.route);
    this.disposers.push(() => this.guideSources.dispose());
    this.pending = options.pending ?? new HumanInbox(options.data);
    this.replyPages = new ReplyPages(this.data);
    this.lang = signal(options.lang ?? "en");
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.now = signal(this.nowMs());
    this.localDate = computed(() => localDateKey(this.now.value));
    this.coarseNow = signal(this.now.peek());
    this.onNavigate = options.onNavigate;
    this.insights = new Insights(this.ops, {
      nowMs: this.nowMs,
      offsetMinutes: options.offsetMinutes ?? (() => -new Date(this.nowMs()).getTimezoneOffset()),
    });
    let retention = this.data.retentionChanged.peek();
    this.disposers.push(effect(() => {
      const next = this.data.retentionChanged.value;
      if (next === retention) return;
      retention = next;
      untracked(() => this.insights.retentionChanged());
    }));
    this.t = computed(() => translator(this.lang.value));
    this.branches = new Branches(this.ops, this.data.retainedBudget, () => { const owner = this.data.owner.peek(); return owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined; }, () => this.selectedId.peek(), () => this.data.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW));
    this.marks = computed(() => {
      const family = this.branches.family.value;
      const selected = this.selectedId.value;
      return family && selected && family.threadId === selected ? branchMarks(family, selected) : new Map();
    });
    this.branchCompare = new BranchCompare(this.ops);
    this.disposers.push(effect(() => {
      const owner = this.data.owner.value;
      const route = this.route.value;
      const connected = owner.state === "connected";
      const id = connected ? owner.info.instance_id : undefined;
      // Choosing a message (route nodeId) keeps the comparison; another Thread or owner starts over.
      this.branchCompare.context(JSON.stringify([id, route.view, route.threadId]), connected && this.data.connection.value === "open" && !!id && route.view === "branches" && this.data.capabilities.value.includes(CAPABILITY_HISTORY_WINDOW));
    }));
    this.senderTitles = new SenderTitles(this.ops, this.data.retainedBudget);
    this.config = new ConfigEditor(this.ops);
    this.ops.onConfigWrite = fields => this.config.trackConfigWrite(fields);
    this.disposers.push(() => { this.ops.onConfigWrite = undefined; });
    this.disposers.push(effect(() => {
      const owner = this.data.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
      if (instance) this.config.observeInstance(instance);
    }));
    const pickerConnections = computed(() => {
      const session = this.pickerSession.value;
      if (!session) return "";
      const config = this.config.read.value.value?.loaded.values?.connections;
      return JSON.stringify([...new Set([session.observation.value.connection,
        ...Object.keys(config && typeof config === "object" ? config : {})])].filter(Boolean).sort());
    });
    this.disposers.push(effect(() => {
      const session = this.pickerSession.value;
      const connections = pickerConnections.value;
      if (session && connections) return untracked(() => this.loadPickerModels(session, JSON.parse(connections) as string[]));
    }));
    this.disposers.push(effect(() => {
      if (this.data.configChanged.value > 0 && this.data.capabilities.peek().includes(CAPABILITY_CONFIG)) {
        untracked(() => void this.config.configChanged());
      }
    }));
    this.setup = new ConnectionSetup(this.ops);
    this.embedding = new EmbeddingSetup(this.ops, this.setup);
    this.retainedOutputs = new RetainedMap(this.data.retainedBudget, id => this.writeOutput(id), true);
    this.ownSendHolds = new RetainedMap(this.data.retainedBudget);
    this.receivedAsks = new RetainedMap(this.data.retainedBudget, undefined, true);
    this.apps = new AppsModel(this.ops, this.data);
    this.appFolders = computed(() => recentAppFolders(this.apps.folders.value.names, this.data.threadList.value.items.map((item) => item.cwd)));

    const pendingByThread = computed(() => {
      const map = new Map<string, number>();
      for (const p of this.pending.items.value) map.set(p.threadId, (map.get(p.threadId) ?? 0) + 1);
      return map;
    });
    this.rows = computed(() => {
      const exact = this.data.threadRows.value;
      const ids = new Set([...this.data.listThreadIds.value, ...this.data.pinnedThreadIds.value, ...this.data.activeThreadIds.value, ...this.data.inboxThreadIds.value]);
      const rows = [...ids].flatMap(id => { const row = exact.get(id); return row ? [row] : []; });
      return threadTree(rows, pendingByThread.value);
    });
    this.rowById = computed(() => {
      const rows = new Map(this.rows.value.map(row => [row.summary.thread_id, row]));
      const exact = this.data.threadRows.value;
      for (const [id, summary] of exact) if (!rows.has(id)) rows.set(id, threadTree([summary], pendingByThread.value)[0]!);
      return rows;
    });
    this.pendingCount = computed(() => ({ count: this.pending.items.value.length, exact: this.pending.complete?.value ?? !this.pending.hasMore?.value }));
    this.connection = computed(() => {
      const conn = this.data.connection.value;
      if (conn !== "open") return this.data.failedAttempts.value >= AUTH_HINT_ATTEMPTS ? "authNeeded" : "connecting";
      const owner = this.data.owner.value;
      if (owner.state === "connected") return "connected";
      return owner.state === "unknown" ? "connecting" : "ownerDown";
    });
    this.disposers.push(effect(() => {
      const settingsShown = this.route.value.view === "settings" || (this.route.value.view === "setup" && this.route.value.step === "share");
      if (!settingsShown && !this.modelPicker.value.open) untracked(() => this.config.leave());
      else if (this.connection.value === "connected" && this.data.capabilities.value.includes(CAPABILITY_CONFIG)) {
        untracked(() => this.config.ensure());
      }
    }));
    this.selectedId = computed(() => {
      const r = this.route.value;
      return r.threadId ?? this.lastThread.value ?? this.rows.value[0]?.summary.thread_id;
    });
    this.details = computed(() => this.handle.value?.detail.value.value);
    this.work = computed(() => {
      const handle = this.handle.value;
      const publication = this.longReader.value?.acceptedView.current;
      const savedMessageIds = new Set((publication?.displayPlan?.entries ?? [])
        .flatMap(entry => entry.item.source.nodeId ? [entry.item.source.nodeId] : []));
      return workRegions(handle?.work.value.value, this.details.value?.run_id, this.shells.value, savedMessageIds, handle?.workBodies.value);
    });
    this.selectedRow = computed(() => {
      const id = this.selectedId.value;
      return id === undefined ? undefined : this.rowById.value.get(id);
    });
    this.conversation = computed(() => {
      const historyWindow = this.longReader.value;
      return historyWindow ? materializeHistoryPresentation(historyWindow.rangeItems(), this.shells.value, historyWindow.acceptedView.peek().revision ?? 0).rows : [];
    });
    this.rowMarks = computed(() => {
      const w = this.longReader.value;
      if (!w) return branchRowMarks([], [], this.marks.value);
      w.version.value; // marks follow the items the reader holds in view
      const items = w.rangeItems();
      return branchRowMarks(items, materializeHistoryPresentation(items, this.shells.value, w.acceptedView.peek().revision ?? 0).rows, this.marks.value);
    });
    this.context = computed(() => contextFacts(this.details.value));
    // The open Thread's own facts: its row-cache activity (read by ID, in the list or not) and thread.get.
    // The merged attention mark is not consulted: an open question must not hide recovery.
    this.recovery = computed<RecoveryProjection | undefined>(() => {
      const row = this.selectedRow.value?.summary;
      if (row?.state !== "recovery_wait" && !isThreadRecovery(row?.activity)) return undefined;
      const details = this.details.value;
      const current = details && details.thread_id === row?.thread_id ? details : undefined;
      const owner = this.data.owner.value;
      const ownerId = this.connection.value === "connected" && owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      const runId = current?.run_id;
      const stop = ownerId !== undefined && runId ? { ownerId, runId } : undefined;
      const retry: RecoveryProjection["retry"] = stop && isThreadRecovery(row?.activity) ? { target: stop } : {
        reason: row?.activity === "stopping" ? "recovery.retryStopping"
          : ownerId === undefined ? "recovery.retryDisconnected"
          : !current ? "recovery.retryChecking" : !runId ? "action.retryNoRun" : "recovery.retryNotReady",
      };
      return { message: undefined, hint: undefined, ...recoveryFacts(current), retry, stop,
        changeModel: ownerId !== undefined && current ? { ownerId, threadId: current.thread_id } : undefined };
    });
    this.canStop = computed(() => this.details.value?.run_id !== undefined);
    this.selectedStep = computed(() => {
      const id = this.selectedStepId.value;
      if (!id) return undefined;
      const w = this.longReader.value;
      if (w) w.version.value;
      const steps = collectExecutionSteps(w?.heldSteps() ?? [], this.shells.value);
      return steps.find(step => step.executionId === id);
    });
  }

  start(): void {
    this.listHandle = this.data.trackThreadList();
    this.disposers.push(effect(() => this.syncOpenThread()));
    this.trackSidebarRead();
    const replyThread = computed(() => this.route.value.view === "conversation" && this.details.value?.pending_replies
      ? this.details.value.thread_id : undefined);
    this.disposers.push(effect(() => {
      const thread = replyThread.value;
      const owner = this.data.owner.value;
      if (this.data.connection.value === "open" && thread && owner.state === "connected")
        return this.replyPages.observe(thread);
    }));
    this.disposers.push(effect(() => this.settlePanelOperations()));
    this.disposers.push(effect(() => this.syncWindow()));
    this.observeOwnHolds();
    this.observeReceivedAsks();
    this.disposers.push(effect(() => {
      const session = this.pickerSession.value;
      this.route.value; this.handle.value; this.data.owner.value; this.data.connection.value;
      if (session) {
        session.handle.detail.value;
        if (!this.pickerCurrent(session)) this.closeModelPicker();
      }
    }));
    this.disposers.push(effect(() => {
      this.route.value; this.handle.value;
      const owner = this.data.owner.value;
      if (owner.state === "connected" && owner.info.instance_id && this.draftOwner !== owner.info.instance_id) {
        const switched = this.draftOwner !== undefined;
        this.draftOwner = owner.info.instance_id;
        if (switched) this.pageDrafts.reset();
        if (switched && this.draftSubmission) {
          this.draftSubmission = undefined;
          this.releaseOwnSends();
          this.pendingOwnMessage.value = undefined;
          this.acceptedOwnMessages.value = [];
          this.sendState.value = { kind: "idle" };
          this.ownSendCurrent = undefined;
        }
      }
      if (this.ownSendCurrent?.()) return;
      const pending = this.pendingOwnMessage.peek();
      const held = pending?.phase === "sending" || pending?.phase === "unconfirmed";
      this.releaseOwnSends([...this.ownSendHolds.keys()].filter(key => !held || key !== pending.operationId));
      if (this.acceptedOwnMessages.peek().length) this.acceptedOwnMessages.value = [];
      if (pending && !held) {
        this.pendingOwnMessage.value = undefined; this.ownSendCapacityReason.value = false; this.sendState.value = {kind:"idle"};
      }
    }));
    let senderOwner: unknown;
    let senderOwnerGeneration = 0;
    let senderCachedList: unknown;
    let senderOldWindow: unknown;
    let senderOldWindowVersion = 0;
    this.disposers.push(effect(() => {
      const owner = this.data.owner.value;
      const list = this.data.threadList.value;
      if (senderOwner !== owner) { senderOwner = owner; senderOwnerGeneration++; senderCachedList = list.items; senderOldWindow = this.longReader.peek(); senderOldWindowVersion = this.longReader.peek()?.version.peek() ?? 0; }
      const h = this.handle.value;
      const route = this.route.value;
      const connected = this.data.connection.value === "open" && owner.state === "connected" && typeof owner.info.instance_id === "string" && owner.info.instance_id !== "";
      const page = this.senderPage.value;
      const reply = this.selectedReply.value;
      const detailIds = reply ? [reply.sender.thread_id, reply.recipient.kind === "thread" ? reply.recipient.thread_id : undefined]
        .filter((id): id is string => typeof id === "string") : [];
      const win = this.longReader.value;
      if (win) win.version.value;
      const items = win ? (win === senderOldWindow && win.version.peek() === senderOldWindowVersion ? [] : win.rangeItems()) : [];
      const ids: string[] = [];
      for (const item of items) { const fact = senderFact(item.provenance?.sender); if (fact.kind === "model") ids.push(fact.threadId); }
      for (const row of this.replyPages.owed_by.value.items) if (row.sender.kind === "model" && row.sender.thread_id) ids.push(row.sender.thread_id);
      const scope = connected && h && route.view === "conversation" ? JSON.stringify([senderOwnerGeneration, owner.info.instance_id, route.view, h.threadId, page]) : undefined;
      // An owner switch cannot reuse an old list merely because it is still displayed as stale data.
      const cache = !list.stale && list.items !== senderCachedList ? list.items : [];
      untracked(() => this.senderTitles.update(scope, ids, cache, detailIds));
    }));
    this.disposers.push(effect(() => {
      if (!this.longReader.value) this.retainToolState(this.conversation.value);
    }));
    // Open Analytics reads from the route and period, not owner list hints.
    this.disposers.push(effect(() => {
      const route = this.route.value;
      if (route.view !== "setup") {
        this.setup.leave();
        this.embedding.leave();
      }
      const owner = this.data.owner.value;
      const connected = this.connection.value === "connected" && owner.state === "connected";
      batch(() => {
        if (connected) this.insights.observePeriodOwner(owner.info.instance_id);
        const section = connected && route.view === "analytics" ? analyticsSection(route) : undefined;
        this.insights.activate(section, route.threadId);
        if (section) this.insights.ensureAnalytics(section);
        else if (connected && route.view === "settings") this.insights.ensureSettings(settingsSection(route), this.selectedId.value);
        else this.insights.showing(undefined);
      });
    }));
    // Setup: with the capability, the file is read once per connection to the owner. If it has no
    // connection, the screen opens by itself, once, and only from the start of a session.
    this.disposers.push(
      effect(() => {
        if (this.connection.value !== "connected" || !this.data.capabilities.value.includes(CAPABILITY_CONNECTION_SETUP)) return;
        const probe = this.setup.probe.peek();
        if (probe.state === "idle") void this.setup.readFile();
        else if (this.route.value.view === "setup") this.setup.enter();
        if (this.setup.needed.value && this.route.peek().view === "conversation" && this.setup.takeAutoShow()) this.navigate({ view: "setup" });
      }),
    );
    // Apps read on opening the view. Open tabs stay open while other views show.
    this.disposers.push(
      effect(() => {
        const route = this.route.value;
        if (route.view !== "apps" || this.connection.value !== "connected") { this.apps.leaveCatalogue(); return; }
        this.apps.ensure(route.threadId, this.data.owner.value);
      }),
      effect(() => {
        const route = this.route.value;
        if (route.view === "apps" && route.appName !== undefined && this.connection.value === "connected") {
          void this.apps.open(route.appName, route.appInstance);
        }
      }),
    );
    const selectedFamily = computed(() => {
      const view = this.route.value.view;
      return this.connection.value === "connected" && (view === "conversation" || view === "branches") ? this.selectedId.value : undefined;
    });
    this.disposers.push(effect(() => {
      const id = selectedFamily.value;
      const graph = this.route.value.view === "branches";
      const owner = this.data.owner.value;
      untracked(() => this.branches.show(owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined, id, graph));
    }));
    this.disposers.push(this.data.link.subscribe(event => {
      const id = selectedFamily.peek();
      if (!id || event.kind !== "frame") return;
      const frame = event.frame;
      if (frame.t === "resync") this.branches.hint(id);
      else if (frame.t === "changed") this.branches.hint(id, frame.thread_ids);
    }));
    // The route's node is applied when the route changes or the family first arrives, never on a re-read:
    // a message chosen on the graph stays chosen across event refreshes.
    let routedNode: string | undefined;
    this.disposers.push(
      effect(() => {
        const route = this.route.value;
        if (route.view !== "branches") { routedNode = undefined; return; }
        const selected = this.selectedId.value;
        const scope = this.branches.familyScope.value;
        if (!scope || this.branches.family.value?.threadId !== selected) { routedNode = undefined; return; }
        const key = JSON.stringify([scope, route.nodeId]);
        if (key === routedNode) return;
        routedNode = key;
        untracked(() => this.branches.select(selected, route.nodeId));
      }),
    );
    this.disposers.push(effect(() => {
      const h = this.handle.value;
      const active = this.route.value.view === "conversation";
      if (!h) return;
      untracked(() => h.setWorkActive(active));
      return () => untracked(() => h.setWorkActive(false));
    }));
    // Only accepted shell demand changes renew metadata; History notifications alone do not.
    this.disposers.push(effect(() => {
      const handle = this.handle.value;
      const executions = this.shellDemand.value;
      if (!handle || this.route.value.view !== "conversation" || this.connection.value !== "connected") return;
      const epoch = handle.liveEpochSignal.value;
      untracked(() => { void this.refreshShells({ handle, epoch, executions }); });
    }));
    this.disposers.push(this.data.link.subscribe(event => {
      if (event.kind !== "frame") return;
      const handle = this.handle.peek();
      if (!handle || this.route.peek().view !== "conversation" || this.connection.peek() !== "connected") return;
      const frame = event.frame;
      if (frame.t === "resync") this.dirtyShellPlacements(handle, this.placementDemand.peek());
      else if (frame.t === "shell_placement" && frame.thread_id === handle.threadId)
        this.dirtyShellPlacements(handle, [frame.execution_id]);
    }));
    let outputTick: number | undefined;
    this.disposers.push(effect(() => {
      if (this.route.value.view !== "conversation" || this.connection.value !== "connected") return;
      const tick = this.handle.value?.historyTick.value;
      const changed = tick !== outputTick;
      outputTick = tick;
      const observations = this.shellObservations.value;
      untracked(() => {
        for (const [id, watch] of this.watchedOutputs) {
          const observation = observations.get(id);
          const state = observation?.outputState;
          const inWork = observation?.workState !== undefined;
          const observedChange = state !== watch.state || inWork !== watch.inWork;
          watch.state = state;
          watch.inWork = inWork;
          if (this.retainedOutputs.peek(id)?.completeAt === undefined &&
              (observedChange || (changed && statusOfShell(state, undefined) === "running"))) void this.readOutput(id);
        }
      });
    }));
    this.data.start();
  }

  private readonly receivedAsks: RetainedMap<string, RetainedReceivedAsk>;

  receivedAsk(id: string, history: MessageProvenance | undefined): MessageProvenance | undefined {
    const handle = this.handle.value;
    const owner = this.data.owner.value;
    const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
    const cached = handle && instance ? this.receivedAsks.get(JSON.stringify([instance, handle.threadId, id])) : undefined;
    return acceptedReceivedAsk(history, cached) ?? history;
  }

  private observeReceivedAsks(): void {
    const rows = this.receivedAsks;
    const save = (key: string, row: RetainedReceivedAsk) => rows.set(key, row, retainedReceivedAskBytes(key, row));
    let factOwner: string | undefined;
    this.disposers.push(() => rows.clear());
    this.disposers.push(effect(() => {
      const owner = this.data.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      if (instance !== factOwner) { factOwner = instance; rows.clear(); }
      const handle = this.handle.value;
      const reader = this.longReader.value;
      const epoch = handle?.liveEpochSignal.value;
      if (!handle || !reader || !instance) return;
      const keyOf = (id: string) => JSON.stringify([instance, handle.threadId, id]);
      const settled = signal(0);
      const visited = new Set<string>();
      let lastTick = handle.historyTick.peek();
      let dirty = false;
      let remaining: string[] = [];
      let pending: { key: string; cancel: Cancel } | undefined;
      const cancelPending = () => {
        pending?.cancel.cancel();
        pending = undefined;
      };
      const stop = effect(() => {
        const snapshot = reader.acceptedView.current;
        const tick = handle.historyTick.value;
        if (tick !== lastTick) { lastTick = tick; dirty = true; }
        settled.value;
        const connected = this.data.connection.value === "open";
        const measured = reader.measuredRequestNodes;
        const visibleIds = reader.acceptedView.isCurrent(snapshot) && measured?.generation === snapshot.generation
          ? measured.ids : undefined;
        const eligible = visibleIds ? new Map<string, string>() : undefined;
        if (snapshot.disposed) rows.select(new Set());
        if (visibleIds && eligible) {
          const pins = new Set<string>();
          const updates: [string, ReceivedAsk][] = [];
          for (const row of snapshot.rows) {
            const id = row.node_id;
            if (!id || !visibleIds.has(id) || row.provenance?.message?.expect_reply !== true) continue;
            const key = keyOf(id);
            const cached = rows.peek(key);
            const accepted = acceptedReceivedAsk(row.provenance.message, cached);
            pins.add(key);
            if (!accepted || !isTerminalAsk(accepted)) eligible.set(key, id);
            if (accepted && accepted.reply_state !== cached?.fact.reply_state) updates.push([key, accepted]);
          }
          rows.select(pins);
          for (const [key, fact] of updates) save(key, { fact });
          for (const key of visited) if (!pins.has(key)) visited.delete(key);
          remaining = remaining.filter(key => eligible.has(key));
        }
        if (snapshot.disposed || !connected || (pending && eligible && !eligible.has(pending.key))) cancelPending();
        // No current measurement: keep the accepted captions, but do not start a read.
        if (!eligible || pending || !connected) return;
        if (!remaining.length) {
          // A hint during a pass requests one follow-up, never a rewind.
          if (dirty) { dirty = false; visited.clear(); }
          remaining = [...eligible.keys()].filter(key => !visited.has(key));
        }
        const key = remaining.shift();
        if (key !== undefined) {
          const id = eligible.get(key)!;
          visited.add(key);
          const cancel = new Cancel();
          pending = { key, cancel };
          void this.ops.messageReceipt(id, { cancel }).then(out => {
            if (cancel.cancelled || pending?.cancel !== cancel || handle.liveEpoch() !== epoch) return;
            pending = undefined;
            batch(() => {
              const current = rows.peek(key);
              if ((!current || !isTerminalAsk(current.fact)) && out.ok && out.value.thread_id === handle.threadId && out.value.receivedAsk) {
                save(key, { fact: out.value.receivedAsk, exact: true });
              }
              settled.value = settled.peek() + 1;
            });
          });
        }
      });
      return () => {
        stop();
        cancelPending();
        rows.select(new Set());
      };
    }));
  }

  private observeOwnHolds(): void {
    let scope: { handle: ThreadHandle; epoch: number; ownerId: string | null } | undefined;
    type ShellEvidence = "background" | "terminal";
    type HoldRead = {
      last?: { kind: "qualified" | "unresolved"; tick: number };
      consumed: Map<string, ShellEvidence>;
      pending?: Cancel;
    };
    const reads = new Map<string, HoldRead>();
    const completed = signal(0);
    const clear = () => {
      for (const read of reads.values()) read.pending?.cancel();
      reads.clear();
    };
    this.disposers.push(effect(() => {
      const handle = this.handle.value;
      const epoch = handle?.liveEpochSignal.value;
      const tick = handle?.historyTick.value;
      const owner = this.data.owner.value;
      const connected = owner.state === "connected" && this.data.connection.value === "open";
      const ownerId = owner.state === "connected" ? owner.info.instance_id : scope?.ownerId ?? null;
      const pending = this.pendingOwnMessage.value;
      const accepted = this.acceptedOwnMessages.value;
      const shellStamp = this.shellFacts.value.stamp;
      let facts = this.ownHoldFacts.value;
      completed.value;
      if (scope?.handle !== handle || scope?.epoch !== epoch || scope?.ownerId !== ownerId) {
        clear();
        scope = handle && epoch !== undefined ? { handle, epoch, ownerId } : undefined;
        if (facts.size) this.ownHoldFacts.value = facts = new Map();
      }
      const ids = new Set([...accepted, ...(pending ? [pending] : [])].flatMap(row =>
        row.phase === "accepted" && row.threadId === handle?.threadId && row.messageId ? [row.messageId] : []));
      for (const [id, read] of reads) {
        if (!ids.has(id)) {
          read.pending?.cancel();
          reads.delete(id);
        } else if (!connected && read.pending) {
          read.pending.cancel();
          read.pending = undefined;
        }
      }
      if ([...facts.keys()].some(id => !ids.has(id))) {
        this.ownHoldFacts.value = facts = new Map([...facts].filter(([id]) => ids.has(id)));
      }
      if (!handle || tick === undefined || !connected || [...reads.values()].some(read => read.pending)) return;
      for (const id of ids) {
        const read: HoldRead = reads.get(id) ?? { consumed: new Map() };
        const fact = facts.get(id);
        const executionId = fact?.executionId;
        const shells = shellStamp?.handle === handle && shellStamp.epoch === epoch ? this.shells.value : undefined;
        if (shells) {
          // Keep consumed evidence bounded by the accepted shell page and the current holder.
          for (const consumedId of read.consumed.keys()) {
            if (consumedId !== executionId && !shells.has(consumedId)) read.consumed.delete(consumedId);
          }
        }
        const shell = executionId ? shells?.get(executionId) : undefined;
        const status = statusOfShell(shell?.state, shell?.exit_code);
        const evidence = status !== undefined && status !== "running" ? "terminal"
          : shell?.foreground === false ? "background" : undefined;
        if (read.last?.kind === "unresolved" || !fact) {
          if (read.last?.tick === tick) continue;
        } else if (!executionId || !evidence || read.consumed.get(executionId) === evidence) continue;
        const cancel = new Cancel();
        read.pending = cancel;
        reads.set(id, read);
        void this.ops.messageGet(id, handle.threadId, { cancel }).then(out => {
          if (cancel.cancelled || reads.get(id)?.pending !== cancel) return;
          read.pending = undefined;
          batch(() => {
            if (out.ok && out.value.thread_id === handle.threadId) {
              read.last = { kind: "qualified", tick };
              if (executionId && evidence) read.consumed.set(executionId, evidence);
              const message = out.value;
              const next = new Map(this.ownHoldFacts.peek());
              if (message.delivery_status !== "pending") next.set(id, { threadId: handle.threadId });
              else if (message.held_by?.kind === "foreground_shell") {
                next.set(id, { threadId: handle.threadId, executionId: message.held_by.execution_id });
              } else next.delete(id);
              this.ownHoldFacts.value = next;
            } else {
              // Keep the accepted caption and wait for a new owner event after this failure.
              read.last = { kind: "unresolved", tick: handle.historyTick.peek() };
            }
            completed.value = completed.peek() + 1;
          });
        });
        // One hold read at a time; unanswered observations must not crowd out sends.
        break;
      }
    }), clear);
  }

  dispose(): void {
    this.releaseOwnSends();
    this.config.leave();
    this.attachmentSection.close();
    this.contextCommands.close();
    this.artifacts.close();
    this.panelOperations.value = new Map();
    this.panelDetail.value = undefined;
    this.closeModelPicker();
    this.senderTitles.close();
    this.branchCompare.leave();
    this.branches.dispose();
    this.insights.dispose();
    this.pending.close?.();
    this.modelListCancel.cancel();
    // Stop model effects before reader retirement invalidates their accepted-view dependencies.
    for (const d of this.disposers) d();
    this.disposers = [];
    this.releaseConversationReader();
    this.cancelThreadReads();
    this.apps.leaveCatalogue();
    this.apps.leaveFolders();
    this.listHandle?.close();
    this.listHandle = undefined;
    this.handle.value?.close();
    this.handle.value = undefined;
    this.data.stop();
  }

  /** A display tick for ages and elapsed time. Not a data read. */
  tick(): void {
    const now = this.nowMs();
    this.now.value = now;
    if (now - this.coarseNow.peek() >= COARSE_TICK_MS) this.coarseNow.value = now;
  }

  // ---- navigation ----

  /** The location changed from outside (a link, the back button). */
  applyRoute(route: Route): void { this.tryRoute(route); }

  private tryRoute(route: Route): boolean {
    return batch(() => {
      if (route.view === "conversation" && route.threadId && this.handle.peek()?.threadId !== route.threadId && !this.activateThread(route.threadId)) return false;
      this.threadOpenError.value = undefined;
      if (formatRoute(this.route.peek()) !== formatRoute(route)) this.pendingSettingFocus.value = undefined;
      this.route.value = route;
      return true;
    });
  }

  /** An accepted exact set can retire local conversation state, but only owner events refresh the list. */
  onThreadSetDeleted(ids: readonly string[]): void {
    const deleted = new Set(ids);
    const active = this.selectedId.peek();
    const route = this.route.peek();
    const accepted = this.acceptedOwnMessages.peek();
    this.releaseOwnSends([...accepted, ...(this.pendingOwnMessage.peek()?.phase === "failed" ? [this.pendingOwnMessage.peek()!] : [])].filter(message => deleted.has(message.threadId)).map(message => message.operationId));
    if (accepted.some(message => deleted.has(message.threadId))) {
      this.acceptedOwnMessages.value = accepted.filter(message => !deleted.has(message.threadId));
    }
    const pending = this.pendingOwnMessage.peek();
    if (pending?.phase === "failed" && deleted.has(pending.threadId)) {
      this.pendingOwnMessage.value = undefined;
      this.ownSendCapacityReason.value = false;
      this.sendState.value = { kind: "idle" };
    }
    if (!active || !deleted.has(active)) return;
    const fallback = this.rows.peek().find(row => !deleted.has(row.summary.thread_id))?.summary.thread_id;
    this.lastThread.value = fallback;
    if (route.view === "conversation" || (route.view === "branches" && route.threadId === active)) {
      this.navigate(fallback ? { view: "conversation", threadId: fallback } : { view: "conversation" });
    }
  }

  navigate(route: Route): void {
    if (this.tryRoute(route)) this.onNavigate?.(formatRoute(route));
  }

  navigateToSettingFocus(route: Route, settingId: string): void {
    batch(() => {
      this.pendingSettingFocus.value = settingId;
      this.route.value = route;
      this.onNavigate?.(formatRoute(route));
    });
  }

  showView(view: ViewName): void {
    if (view === "conversation") {
      const id = this.selectedId.value;
      this.navigate(id ? { view, threadId: id } : { view });
    } else this.navigate({ view });
  }

  openThread(threadId: string): void {
    this.navigate({ view: "conversation", threadId });
  }

  private releaseConversationReader(): void {
    const reader = this.longReader.peek();
    batch(() => {
      this.readerThread = undefined;
      this.shellScan = undefined;
      this.longReader.value = undefined;
      reader?.dispose();
    });
  }

  /** One reader per open Thread while the Conversation shows and the owner has the positional read. */
  private syncWindow(): void {
    const h = this.handle.value;
    const want = this.route.value.view === "conversation" && h !== undefined && this.data.capabilities.value.includes(CAPABILITY_HISTORY_WINDOW);
    const cur = this.longReader.peek();
    if (cur && (!want || this.readerThread !== h?.threadId || this.handle.peek() !== h || (h !== undefined && !cur.isCurrentThread(h)))) {
      this.releaseConversationReader(); // leaving the view, Thread, or owner lifetime cancels its reads
    }
    if (!want || !h) return;
    if (!this.longReader.peek()) {
      this.readerThread = h.threadId;
      this.readerTick = h.historyTick.peek();
      const reader = new ConversationWindow({ read: (args, cancel) => h.readWindow(args, cancel) }, { bodyStore: this.retainedBodies, budget: this.data.retainedBudget, cache: h.readCache, scope: h.threadId });
      reader.bindCurrentThread(h);
      reader.bindConversationInput((snapshot, replacement, retiring) => this.captureWindowConversation(reader, h, snapshot, replacement, retiring),
        snapshot => this.applyCommittedOwnRegion(reader, h, snapshot));
      this.longReader.value = reader;
      reader.refreshConversationInput(reader.acceptedView.peek());
    }
    const tick = h.historyTick.value; // a hint: publish semantic facts before waking the reader
    const tickChanged = tick !== this.readerTick;
    if (tickChanged) this.readerTick = tick;
    const reader = this.longReader.peek()!;
    this.composeWindowDisplay(reader, h);
    this.retainReaderToolState(reader);
    if (tickChanged && this.longReader.peek() === reader && this.handle.peek() === h) reader.changed();
  }

  private windowConversationSource(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[]) {
    const scope = this.ownMutationScope();
    const capability = reader.acceptedView.currentCapability;
    const lifetime = handle.liveEpoch();
    const workValue = handle.work.value.value;
    const current = () => this.handle.peek() === handle
      && handle.liveEpoch() === lifetime && reader.acceptedView.currentCapability === capability;
    const records = replacement ?? handle.handoff.value;
    const accepted = this.acceptedOwnMessages.value;
    const pending = this.pendingOwnMessage.value;
    const sendCurrent = this.ownSendCurrent;
    const eligible = !!sendCurrent?.();
    const identity = createConversationIdentity({ scope, rows: snapshot.rows, revision: snapshot.revision, records,
      work: { source: workValue ?? EMPTY_WORK_SOURCE, facts: [], endedTurnIds: workValue ? snapshot.heldEnds : undefined }, current: current() },
      { accepted, pending, sendCurrent, eligible });
    return { scope, workValue, current, records, accepted, pending, eligible, identity };
  }

  private captureWindowConversation(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[], retiring?: ReadonlySet<string>) {
    const { scope, workValue, current, records, accepted, pending, eligible, identity } = this.windowConversationSource(reader, handle, snapshot, replacement);
    const input = captureConversationInput(snapshot, { scope, threadId: handle.threadId, records,
      work: captureCurrentWork(handle.threadId, workValue, snapshot.heldEnds), current, retiring });
    const cohortAccepted = eligible ? accepted.filter(row => row.scope === scope && row.threadId === handle.threadId) : [];
    const cohortPending = eligible && pending?.scope === scope && pending.threadId === handle.threadId ? pending : undefined;
    const localRows = [...cohortAccepted, ...(cohortPending ? [cohortPending] : [])];
    const decision = ownSendPresentation(scope, current() ? localRows : [], snapshot.rows, input.liveTail ?? [], input.projection);
    return { ...input, identity: { ...identity, work: input.identity.work },
      decision: { cohortVersion: { accepted: cohortAccepted, pending: cohortPending }, localRegion: decision },
      isCurrent: () => current() && (replacement !== undefined || handle.handoff.peek() === input.identity.records)
        && (handle.work.peek().value === input.identity.work.source || handle.work.peek().value === undefined && input.identity.work.facts.length === 0) };
  }

  private composeWindowDisplay(reader: ConversationWindow, handle: ThreadHandle): void {
    const snapshot = reader.acceptedView.peek();
    if (!reader.acceptedView.isCurrent(snapshot)) return;
    reader.refreshConversationInput(snapshot, () => this.windowConversationSource(reader, handle, snapshot).identity);
    const currentSnapshot = reader.acceptedView.peek();
    const tailComplete = currentSnapshot.total === 0 || currentSnapshot.range?.last === currentSnapshot.total - 1;
    const candidate = tailComplete ? latestAssistant(currentSnapshot.rows) : undefined;
    if (candidate?.node_id !== undefined && (candidate.items === null || candidate.items?.some((item) => item.kind === "text" && item.text_complete === false))) {
      const kind = candidate.items === null ? "deferred" as const : "typed" as const;
      if (candidate.items === null) return;
      const allProse = candidate.items !== undefined && candidate.items.length > 0 && candidate.items.every(item => item.kind === "text");
      if (!allProse) return;
      const identity = undefined;
      let readers = this.autoBodyReads.get(handle);
      if (!readers) { readers = new WeakMap(); this.autoBodyReads.set(handle, readers); }
      const key = `${candidate.node_id}:${kind}:${identity ?? "deferred"}`;
      if (this.bodyState(candidate.node_id, identity) === undefined && readers.get(reader) !== key) {
        readers.set(reader, key);
        void this.loadBody(candidate.node_id, { handle, reader, kind, identity });
      }
    }
  }

  /** Keep expansion choices only for saved steps still held in the reader. */
  private retainReaderToolState(w: ConversationWindow): void {
    const { rows } = w.acceptedView.current;
    const previous = this.shellScan;
    if (previous?.reader === w && previous.rows === rows) return;
    this.shellScan = { reader: w, rows };
    if (this.toolStepChoices.peek().size || this.openToolGroups.peek().size)
      this.retainToolState(materializeHistoryPresentation(w.rangeItems()).rows, new Set(w.heldSteps().flatMap(item => (item.executions ?? []).map(step => step.execution_id))));
  }

  /** Expansion choices live no longer than the history they describe. */
  private retainToolState(rows: readonly ConversationRow[], heldSteps?: ReadonlySet<string>): void {
    const groups = rows.filter((row) => row.type === "steps");
    const steps = heldSteps ?? new Set(groups.flatMap((row) => row.steps.map((step) => step.executionId)));
    const choices = this.toolStepChoices.peek();
    const keptChoices = new Map([...choices].filter(([id]) => steps.has(id)));
    if (keptChoices.size !== choices.size) this.toolStepChoices.value = keptChoices;
    const allowed = new Set(groups.flatMap((row) => [row.id, ...row.steps.map((step) => `step:${step.executionId}`)]));
    const opened = this.openToolGroups.peek();
    const kept = new Set([...opened].filter((id) => allowed.has(id)));
    if (kept.size !== opened.size) this.openToolGroups.value = kept;
  }

  private cancelThreadReads(): void {
    this.shellFacts.value = { rows: this.shellFacts.peek().rows };
    this.threadReads.cancel();
    this.threadReads = new Cancel();
    const shellRead = this.shellRead;
    this.shellRead = undefined;
    shellRead?.cancel.cancel();
    this.clearPlacementReads();
  }

  private syncOpenThread(): void {
    const id = this.selectedId.value;
    const view = this.route.value.view;
    const current = this.handle.peek();
    // Away from the Conversation, its Thread stops being read and keeps what it has.
    if (view !== "conversation") {
      if (current && !this.handlePaused) {
        this.handlePaused = true;
        this.releaseOutputWatches();
        current.pause();
        this.cancelThreadReads();
      }
      return;
    }
    if (current && this.handlePaused && (current.threadId === id || id === undefined)) {
      this.handlePaused = false;
      current.resume();
    }
    if (id === undefined || current?.threadId === id) {
      if (id !== undefined) this.lastThread.value = id;
      return;
    }
    this.activateThread(id);
  }

  private activateThread(id: string): boolean {
    let ordinal = 0;
    const nextOrdinal = () => ++ordinal;
    const opened = this.data.openThread(id, nextOrdinal);
    if (!opened.ok) {
      this.threadOpenError.value = opened.error.message;
      return false;
    }
    const current = this.handle.peek();
    this.threadOpenError.value = undefined;
    this.handlePaused = false;
    this.cancelThreadReads();
    if (current) this.releaseConversationReader();
    current?.close();
    this.lastThread.value = id;
    this.shellFacts.value = { rows: new Map() };
    this.panelTab.value = "work";
    this.panelOpener.value = {};
    this.panelOperations.value = new Map();
    this.panelDetail.value = undefined;
    this.releaseOutputWatches();
    this.sendState.value = { kind: "idle" };
    this.openToolGroups.value = new Set();
    this.toolStepChoices.value = new Map();
    this.actionError.value = undefined;
    this.nextTailOrdinal = nextOrdinal;
    this.handle.value = opened.value;
    return true;
  }

  // ---- reads on demand ----

  private readonly shellObservations = computed(() => {
    const observations = new Map<string, { accepted?: { state?: string }; workState?: string; outputState?: string }>();
    const entry = (id: string) => {
      let observation = observations.get(id);
      if (!observation) { observation = {}; observations.set(id, observation); }
      return observation;
    };
    const snapshot = this.longReader.value?.acceptedView.current;
    for (const item of snapshot?.rows ?? []) for (const step of item.executions ?? [])
      entry(step.execution_id).accepted = { state: step.state };
    for (const item of this.handle.value?.work.value.value?.items ?? [])
      if (item.kind === "shell" && item.execution_id) entry(item.execution_id).accepted = { state: item.state };
    for (const row of this.work.value.running) entry(row.id).workState = row.state;
    const metadata = this.shells.value;
    for (const id of metadata.keys()) entry(id);
    for (const [id, observation] of observations) {
      const fact = metadata.get(id);
      const status = statusOfShell(fact?.state, fact?.exit_code);
      // Only recognized terminal metadata can supersede an accepted execution state.
      observation.outputState = status && status !== "running" ? fact?.state : observation.accepted?.state ?? fact?.state;
    }
    return observations;
  });

  private readonly shellDemand = computed(() => {
    const executions = [...this.shellObservations.value].flatMap(([id, observation]) =>
      observation.accepted ? [[id, observation.accepted.state] as const] : []);
    return executions.length ? JSON.stringify(executions.sort(([a], [b]) => a.localeCompare(b))) : "";
  });

  private async refreshShells(scope: ShellReadScope): Promise<void> {
    const previous = this.shellRead;
    if (sameShellScope(previous?.scope, scope)) return;
    previous?.cancel.cancel();
    if (!scope.executions) { this.shellRead = undefined; return; }
    if (this.placementReads && (this.placementReads.handle !== scope.handle || this.placementReads.epoch !== scope.epoch)) this.clearPlacementReads();
    const attempt = { scope, cancel: new Cancel() };
    const exactAtStart = this.shellExactRevision;
    this.shellRead = attempt;
    const { handle, epoch } = scope;
    const out = await this.ops.shellList({ thread_id: handle.threadId, limit: SHELL_LIST_LIMIT }, { cancel: attempt.cancel });
    if (!out.ok || this.shellRead !== attempt || attempt.cancel.cancelled || this.handle.peek() !== handle
        || handle.liveEpoch() !== epoch || this.connection.peek() !== "connected") return;
    const rows = new Map<string, ShellFact>(out.value.items.map(listed => [listed.execution_id, { listed }]));
    for (const [id, { exact }] of this.shellRows(scope)) {
      const row = rows.get(id);
      // A newer exact read owns only its qualified fields. List omission is not a fact about placement.
      if (exact && (row ? exact.accepted > exactAtStart : this.placementDemand.peek().has(id)))
        rows.set(id, { listed: row?.listed, exact });
    }
    this.publishShellFacts(rows, scope);
  }

  private shellRows({ handle, epoch }: ShellScope): ReadonlyMap<string, ShellFact> {
    const { rows, stamp } = this.shellFacts.peek();
    return stamp?.handle === handle && stamp.epoch === epoch ? rows : new Map();
  }

  private clearPlacementReads(): void {
    const reads = this.placementReads;
    this.placementReads = undefined;
    reads?.cancel.cancel();
  }

  private dirtyShellPlacements(handle: ThreadHandle, ids: Iterable<string>): void {
    const epoch = handle.liveEpoch();
    let reads = this.placementReads;
    if (reads?.handle !== handle || reads.epoch !== epoch) {
      this.clearPlacementReads();
      this.placementReads = reads = { handle, epoch, cancel: new Cancel(), dirty: new Set(), reading: false };
    }
    // Keep dirty work scoped to live Work and current delivery holds, not historical executions.
    const demand = this.placementDemand.peek();
    for (const pending of reads.dirty) if (!demand.has(pending)) reads.dirty.delete(pending);
    for (const id of ids) if (demand.has(id)) reads.dirty.add(id);
    if (reads.dirty.size && !reads.reading) void this.refreshShellPlacements(reads);
  }

  private readonly placementDemand = computed(() => new Set([
    ...this.work.value.running.filter(row => row.state === "running").map(row => row.id),
    ...[...this.ownHoldFacts.value.values()].flatMap(fact => fact.executionId ? [fact.executionId] : []),
  ]));

  private publishShellFacts(rows: Map<string, ShellFact>, stamp: ShellScope): void {
    // An exact admission may add a live execution outside the bounded listing.
    const demand = this.placementDemand.peek();
    for (const id of rows.keys()) {
      if (rows.size <= SHELL_LIST_LIMIT) break;
      if (!demand.has(id)) rows.delete(id);
    }
    while (rows.size > SHELL_LIST_LIMIT) rows.delete(rows.keys().next().value!);
    this.shellFacts.value = { rows, stamp };
  }

  private async refreshShellPlacements(reads: NonNullable<AppModel["placementReads"]>): Promise<void> {
    const { handle, epoch, cancel, dirty } = reads;
    const current = () => this.placementReads === reads && !cancel.cancelled && this.handle.peek() === handle
      && handle.liveEpoch() === epoch && this.route.peek().view === "conversation" && this.connection.peek() === "connected";
    reads.reading = true;
    try {
      for (const id of dirty) {
        if (!current()) break;
        dirty.delete(id);
        if (!this.placementDemand.peek().has(id)) continue;
        const out = await this.ops.shellPlacement(handle.threadId, id, { cancel });
        if (!current()) break;
        if (!out.ok || dirty.has(id)) continue;
        const stamp = { handle, epoch };
        const rows = new Map(this.shellRows(stamp));
        rows.set(id, { listed: rows.get(id)?.listed, exact: { accepted: ++this.shellExactRevision, fields: out.value } });
        this.publishShellFacts(rows, stamp);
      }
    } finally {
      reads.reading = false;
      if (!current()) dirty.clear();
    }
  }

  private writeOutput(id: string, next?: OutputState): void {
    const outputs = new Map(this.outputs.peek());
    if (next) outputs.set(id, next); else outputs.delete(id);
    this.outputs.value = outputs;
  }

  private releaseOutputWatches(): void {
    for (const id of this.watchedOutputs.keys()) this.releaseOutput(id);
    this.watchedOutputs.clear();
  }

  private releaseOutput(id: string): void {
    const active = this.outputReads.get(id);
    this.outputReads.delete(id);
    if (!this.retainedOutputs.peek(id)) this.writeOutput(id);
    active?.cancel.cancel();
    this.watchedOutputs.get(id)?.unpin();
  }

  private clearOutputs(keepWatches = false): void {
    if (keepWatches) {
      for (const id of this.watchedOutputs.keys()) this.releaseOutput(id);
      for (const watch of this.watchedOutputs.values()) { watch.state = undefined; watch.inWork = false; }
    } else this.releaseOutputWatches();
    this.retainedOutputs.clear();
    if (keepWatches) for (const [id, watch] of this.watchedOutputs) watch.unpin = this.retainedOutputs.pin(id);
    this.outputs.value = new Map();
  }

  private outputStamp(): string {
    const handle = this.handle.peek();
    return JSON.stringify([handle?.threadId, handle?.historyTick.peek()]);
  }

  /** A step pins its retained output. Only owner-confirmed complete results skip a read. */
  watchOutput(executionId: string): () => void {
    let watch = this.watchedOutputs.get(executionId);
    if (watch) watch.count++;
    else {
      this.retainedOutputs.touch(executionId);
      const observation = this.shellObservations.peek().get(executionId);
      watch = { count: 1, state: observation?.outputState, inWork: observation?.workState !== undefined, unpin: this.retainedOutputs.pin(executionId) };
      this.watchedOutputs.set(executionId, watch);
      const retained = this.retainedOutputs.get(executionId);
      if (retained?.completeAt !== this.outputStamp()) void this.readOutput(executionId);
    }
    let released = false;
    return () => {
      if (released || this.watchedOutputs.get(executionId) !== watch) return;
      released = true;
      if (--watch.count > 0) return;
      this.releaseOutput(executionId);
      this.watchedOutputs.delete(executionId);
    };
  }

  private async readOutput(executionId: string): Promise<void> {
    const current = this.outputReads.get(executionId);
    if (current) { current.changed = true; return; }
    const cancel = new Cancel();
    const read = { cancel, changed: false };
    this.outputReads.set(executionId, read);
    const forget = this.threadReads.add(() => cancel.cancel());
    try {
      do {
        read.changed = false;
        await this.readOutputPages(executionId, cancel);
      } while (read.changed && this.retainedOutputs.peek(executionId)?.completeAt === undefined && !cancel.cancelled && this.outputReads.get(executionId) === read);
    } finally {
      forget();
      if (this.outputReads.get(executionId) === read) this.outputReads.delete(executionId);
    }
  }

  private async readOutputPages(id: string, cancel: Cancel): Promise<void> {
    const cur = this.outputs.peek().get(id);
    let text = "";
    let stderr: StderrRange[] = [];
    let cursor: string | undefined;
    let error: string | undefined;
    let expired = false;
    let complete = false;
    const stamp = this.outputStamp();
    const current = () => !cancel.cancelled && this.outputReads.get(id)?.cancel === cancel;
    const bytes = (payload: string, ranges: readonly StderrRange[], next?: string) =>
      96 + retainedStringBytes(id) + retainedStringBytes(payload) + ranges.length * 48 + (next === undefined ? 0 : retainedStringBytes(next));
    const reservation = this.data.retainedBudget.reserve(bytes(text, stderr, cursor), () => {}, true)!;
    const releaseOnCancel = cancel.add(() => {
      reservation.release();
      if (this.outputReads.get(id)?.cancel === cancel && this.outputs.peek().get(id)?.loading) this.writeOutput(id);
    });
    try {
      if (!cur) this.writeOutput(id, { text: "", loading: true, error: undefined });
      while (current()) {
        const out = await this.ops.shellRead({ execution_id: id, segments: true, ...(cursor !== undefined && { cursor }) }, { cancel });
        if (!current()) return;
        if (!out.ok) {
          if (out.error.kind === "cancelled") return;
          expired = out.error.kind === "owner" && out.error.code === "output_expired";
          error = errorMessage(out.error);
          break;
        }
        if (out.value.execution_id !== id) { error = "shell.read returned a different execution"; break; }
        const next = out.value.output_complete === true ? undefined : out.value.cursor ?? undefined;
        const chunk = out.value.text;
        if (chunk && next !== undefined && next === cursor) { error = "Shell output continuation did not advance"; break; }
        const ranges = out.value.stderr ?? [];
        reservation.resize(bytes(text, stderr, next) + retainedStringBytes(chunk) + ranges.length * 48);
        stderr.push(...ranges.map(({ start, end }) => ({ start: text.length + start, end: text.length + end })));
        text += chunk;
        complete = out.value.output_complete === true;
        cursor = next;
        if (!chunk || cursor === undefined) break;
      }
      if (!current()) return;
      if (error !== undefined) {
        text = expired ? "" : cur?.text ?? "";
        stderr = expired ? [] : [...(cur?.stderr ?? [])];
        cursor = undefined;
      }
      const completeAt = complete && error === undefined ? stamp : undefined;
      const ranges = stderr.length ? stderr : undefined;
      const next: OutputState = { text, loading: false, error, ...(ranges && { stderr: ranges }), ...(expired && { expired }) };
      if (cur && cur.text === next.text && !cur.loading && cur.error === next.error && cur.expired === next.expired &&
          cur.stderr?.length === ranges?.length && (!ranges || ranges.every(({ start, end }, i) => cur.stderr?.[i]?.start === start && cur.stderr?.[i]?.end === end))) {
        const retained = this.retainedOutputs.get(id);
        if (retained) retained.completeAt = completeAt;
        return;
      }
      const finalBytes = bytes(text, stderr) + (error ? retainedStringBytes(error) : 0);
      batch(() => {
        // The staged bytes become the published result, without charging both.
        reservation.release();
        if (this.retainedOutputs.set(id, { completeAt }, finalBytes)) this.writeOutput(id, next);
      });
    } finally {
      releaseOnCancel();
      reservation.release();
    }
  }

  /** Read one message beyond its excerpt. On request only. */
  async loadBody(nodeId: string, expected?: { handle?: ThreadHandle; reader?: ConversationWindow; kind: "deferred" | "typed"; identity?: string }, panel?: HistoryBodies): Promise<void> {
    const handle = expected?.handle ?? this.handle.peek();
    const reader = expected !== undefined && Object.prototype.hasOwnProperty.call(expected, "reader") ? expected.reader : this.longReader.peek();
    const route = this.route.peek();
    const bodies = panel ?? reader?.bodies;
    if (!handle || !bodies || this.longReader.peek() !== reader) return;
    const cacheKey = HistoryBodies.key(nodeId, expected?.identity);
    const position = { nodeId, ordinal: panel ? undefined : reader?.acceptedView.peek().rows.find(row => row.node_id === nodeId)?.selection?.ordinal };
    const tokens = bodies.reads;
    const set = (body: BodyState | undefined) => bodies.set(cacheKey, body);
    const autoQualified = () => {
      if (reader === undefined) return false;
      const snapshot = reader.acceptedView.peek();
      if (!reader.acceptedView.isCurrent(snapshot) || snapshot.range?.last !== snapshot.total - 1) return false;
      const newest = [...snapshot.rows].reverse().find(row => row.kind === "assistant_response");
      return newest?.node_id === nodeId && newest.items !== null && newest.items !== undefined && newest.items.length > 0 && newest.items.every(item => item.kind === "text");
    };
    if (expected?.kind === "typed" && reader !== undefined) {
      const row = reader.acceptedView.peek().rows.find(row => row.node_id === nodeId);
      if (!row || !row.items || row.items.length === 0 || !row.items.every(item => item.kind === "text") || expected.handle !== undefined && !autoQualified()) return;
    }
    const cached = bodies.peek(cacheKey);
    if (cached?.text !== undefined && !cached.loading && cached.error === undefined && cached.continuation === undefined) {
      bodies.touch(cacheKey);
      return;
    }
    // One cache-slot owner; a manual click upgrades that token without a second RPC.
    const existing = tokens.get(cacheKey);
    if (existing !== undefined) {
      if (expected?.handle === undefined) existing.manualAuthorized = true;
      return;
    }
    const token = { position, manualAuthorized: expected?.handle === undefined, cancel: new Cancel() };
    tokens.set(cacheKey, token);
    const cancel = this.threadReads;
    const lifetime = handle.liveEpoch();
    const forget = panel ? undefined : cancel.add(() => token.cancel.cancel());
    const qualified = () => this.handle.peek() === handle && handle.liveEpoch() === lifetime
      && this.longReader.peek() === reader && this.threadReads === cancel && this.route.peek() === route
      && (expected === undefined || (reader !== undefined
        ? reader.acceptedView.isCurrent(reader.acceptedView.peek()) && reader.acceptedView.peek().rows.some((row) => row.node_id === nodeId
          && (expected.kind === "deferred" ? row.items === null : row.items !== null && row.items !== undefined && row.items.length > 0 && row.items.every((item) => item.kind === "text") && (expected.identity === undefined ? (token.manualAuthorized || expected.handle === undefined || autoQualified()) : row.items.some((item) => item.item_identity === expected.identity))))
        : false));
    const current = () => this.handle.peek() === handle && handle.liveEpoch() === lifetime
      && this.longReader.peek() === reader && this.threadReads === cancel && this.route.peek() === route;
    const unpin = bodies.pin(cacheKey);
    let text = cached?.text ?? "";
    let cursor = cached?.continuation;
    const keepPrefix = () => {
      if (tokens.get(cacheKey) !== token || !bodies.peek(cacheKey)?.loading) return;
      set(cursor === undefined ? cached : { text, loading: false, error: undefined, continuation: cursor });
    };
    const stop = token.cancel.add(() => {
      keepPrefix();
      unpin();
    });
    try {
      set({ text: cached?.text, loading: true, error: undefined, continuation: cursor });
      for (;;) {
        if (token.cancel.cancelled || !current() || !qualified() || tokens.get(cacheKey) !== token) return;
        const out = await this.ops.historyGet({ node_id: nodeId, ...(cursor !== undefined && { cursor }) }, { cancel: token.cancel });
        if (token.cancel.cancelled || !current() || !qualified() || tokens.get(cacheKey) !== token) return;
        if (!out.ok) {
          if (out.error.kind !== "cancelled") set({ text: cursor === undefined ? undefined : text, loading: false, error: errorMessage(out.error), continuation: cursor });
          return;
        }
        if (out.value.node_id !== nodeId) {
          set({ text: undefined, loading: false, error: "history body node mismatch" });
          return;
        }
        const next = text + out.value.text;
        const continuation = out.value.next_cursor;
        set({ text: next, loading: continuation !== undefined, error: undefined, continuation });
        text = next;
        if (continuation === undefined) return;
        if (continuation === cursor) {
          set({ text, loading: false, error: "History body continuation did not advance", continuation: cursor });
          return;
        }
        cursor = continuation;
      }
    } finally {
      keepPrefix();
      stop();
      unpin();
      forget?.();
      if (tokens.get(cacheKey) === token) tokens.delete(cacheKey);
    }
  }

  // ---- actions (state changes arrive through hints and re-reads) ----

  async send(text: string, onReserved?: () => void): Promise<boolean> {
    const threadId = this.selectedId.value;
    if (threadId === undefined || text.trim() === "") return false;
    return this.deliver(threadId, text, undefined, onReserved);
  }

  private refuseDraftMessage(pending: PendingOwnMessage, failure: SendState): boolean {
    const draft = this.draftSubmission;
    const owner = this.data.owner.peek();
    const instance = owner.state === "connected" ? owner.info.instance_id : this.draftOwner;
    if (this.pendingOwnMessage.peek() !== pending || !draft || draft.operationId !== pending.operationId
      || draft.target.instance !== instance || draft.target.thread !== pending.threadId) return false;
    const path = this.pageDrafts.get(draft.target).pathAttachment;
    if (path) {
      if (path.key !== pending.operationId || !pending.receiptId || path.message.kind !== "uncertain"
        || path.message.id !== pending.receiptId) return false;
      this.pageDrafts.settleMessage(draft.target, pending.operationId, pending.receiptId, "refused");
    } else this.pageDrafts.finishImages(draft.target);
    this.draftSubmission = undefined;
    this.releaseOwnSends([pending.operationId]);
    this.pendingOwnMessage.value = undefined;
    this.sendState.value = failure;
    return true;
  }

  /** Read a known operation's receipt; inconclusive checks never write or retire the draft. */
  async checkSendReceipt(original?: PendingOwnMessage): Promise<boolean> {
    const pending = this.pendingOwnMessage.peek();
    if (!pending || (original && original !== pending) || pending.phase !== "unconfirmed" || !pending.receiptId) return false;
    const current = this.ownSendCurrent;
    const receipt = await this.ops.sendReceipt(pending.receiptId, pending.threadId);
    if (this.pendingOwnMessage.peek() !== pending) return false;
    const draft = this.draftSubmission?.operationId === pending.operationId ? this.draftSubmission : undefined;
    if (!receipt.ok) {
      if (receipt.error.kind === "not_applied") this.refuseDraftMessage(pending, { kind: "failed", message: receipt.error.message });
      return false;
    }
    if (!current?.() && !draft) return this.discardUnconfirmed();
    this.publishOwnSend(pending, receipt.value);
    return true;
  }

  /** Plain path messages can replay their frozen request; managed attachment submit stays receipt-only. */
  canReplayPathSend(pending = this.pendingOwnMessage.value): boolean {
    const target = this.composerTarget();
    const path = this.pageDrafts.get(target).pathAttachment;
    return !!target && !!pending && this.pendingOwnMessage.value === pending && pending.phase === "unconfirmed"
      && target.thread === pending.threadId && path?.key === pending.operationId
      && path.message.kind === "uncertain" && path.message.payload.command === "message.send";
  }

  replayPathSend(pending = this.pendingOwnMessage.peek()): Promise<boolean> {
    if (!pending || !this.canReplayPathSend(pending)) return Promise.resolve(false);
    return this.deliver(pending.threadId, pending.text, pending.operationId, undefined, this.composerTarget());
  }

  /** Explicitly send again only when no Core operation ID was ever announced. */
  async resend(original?: PendingOwnMessage): Promise<boolean> {
    const threadId = this.selectedId.value;
    const pending = this.pendingOwnMessage.peek();
    if (!pending || (original && original !== pending) || !this.ownSendCurrent?.() || threadId !== pending.threadId || !["failed", "unconfirmed"].includes(pending.phase)) return false;
    if (pending.phase === "unconfirmed" && pending.receiptId || this.draftSubmission?.operationId === pending.operationId) return false;
    // A local pending key is not sent to Core; Send again gets a fresh Core ID.
    return this.deliver(threadId, pending.text, pending.operationId);
  }

  discardUnconfirmed(): boolean {
    const pending = this.pendingOwnMessage.peek();
    if (pending?.phase !== "unconfirmed") return false;
    if (this.draftSubmission?.operationId === pending.operationId) {
      this.pageDrafts.clear(this.draftSubmission.target);
      this.draftSubmission = undefined;
    }
    this.releaseOwnSends([pending.operationId]);
    batch(() => {
      this.pendingOwnMessage.value = undefined;
      this.sendState.value = { kind: "idle" };
      this.ownSendCurrent = undefined;
    });
    return true;
  }

  localSendAdmission(text:string) {
    const handle=this.handle.value;
    if(!handle||handle.threadId!==this.selectedId.value)return "unavailable" as const;
    const admission=localSendAdmission(!!this.pendingOwnMessage.value,this.acceptedOwnMessages.value,text);
    if(admission!=="ready")return admission;
    return this.data.owner.value.state==="connected"?admission:"unavailable" as const;
  }
  canResend(original?:PendingOwnMessage):boolean {
    const pending=this.pendingOwnMessage.value;
    return (!original||original===pending) && this.data.owner.value.state==="connected" && !!pending && this.draftSubmission?.operationId !== pending.operationId && (pending.phase === "failed" || (pending.phase === "unconfirmed" && !pending.receiptId)) && this.handle.value?.threadId===pending.threadId && this.selectedId.value===pending.threadId && ["failed","unconfirmed"].includes(pending.phase) && this.pendingOwnIsCurrent();
  }
  ownSendBlocked(): boolean {
    return !!this.pendingOwnMessage.value || this.acceptedOwnMessages.value.length >= 8;
  }

  ownMutationScope(): string { return this.acceptedOwnMessages.value[0]?.scope ?? this.pendingOwnMessage.value?.scope ?? "history"; }
  ownMutationRows(scope: string): readonly PendingOwnMessage[] {
    const accepted=this.acceptedOwnMessages.value, pending=this.pendingOwnMessage.value;
    return [...accepted,...(pending?[pending]:[])].filter(row=>row.scope===scope);
  }
  pendingOwnIsCurrent(): boolean { return !!this.ownSendCurrent?.(); }
  private applyCommittedOwnRegion(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot): void {
    const plan = snapshot.displayPlan;
    const current = () => this.longReader.peek() === reader && this.handle.peek() === handle
      && reader.acceptedView.isCurrent(snapshot) && plan?.capability === reader.acceptedView.currentCapability;
    if (!plan || !current()) return;
    const region = plan.localRegion;
    if (!region.retire.length || !this.ownSendCurrent?.()) return;
    const rows = this.ownMutationRows(region.scope);
    const sameRow = (a: PendingOwnMessage, b: PendingOwnMessage) => a.operationId === b.operationId
      && a.threadId === b.threadId && a.scope === b.scope && a.messageId === b.messageId
      && a.phase === b.phase && a.plainMessageSend === b.plainMessageSend && a.attachmentDraftSend === b.attachmentDraftSend;
    if (rows.length !== region.cohort.length || rows.some((row, index) => !sameRow(row, region.cohort[index]!)) || !current()) return;
    const retiring = new Set(region.retire.map(row => row.operationId));
    this.releaseOwnSends(retiring);
    const previous = this.acceptedOwnMessages.peek();
    const kept = previous.filter(row => !retiring.has(row.operationId));
    const pending = this.pendingOwnMessage.peek();
    batch(() => {
      if (kept.length !== previous.length) this.acceptedOwnMessages.value = kept;
      if (pending && retiring.has(pending.operationId)) {
        this.pendingOwnMessage.value = undefined;
        this.sendState.value = { kind: "idle" };
      }
      this.ownSendCapacityReason.value = false;
    });
  }

  private releaseOwnSends(ids: Iterable<string> = this.ownSendHolds.keys()): void {
    const wanted = new Set(ids);
    batch(() => {
      for (const key of this.ownSendHolds.keys()) {
        if (!wanted.has(key)) continue;
        const release = this.ownSendHolds.peek(key);
        this.ownSendHolds.delete(key);
        release?.();
      }
    });
  }

  private publishOwnSend(pending: PendingOwnMessage, accepted: MessageAccepted, diagnosticId = pending.receiptId): void {
    const draft = this.draftSubmission?.operationId === pending.operationId ? this.draftSubmission : undefined;
    if (draft) {
      if (pending.receiptId && this.pageDrafts.get(draft.target).pathAttachment)
        this.pageDrafts.settleMessage(draft.target, pending.operationId, pending.receiptId, "applied");
      else this.pageDrafts.clear(draft.target);
      this.draftSubmission = undefined;
      if (!this.ownSendCurrent?.()) {
        this.releaseOwnSends([pending.operationId]);
        this.pendingOwnMessage.value = undefined;
        this.sendState.value = { kind: "idle" };
        return;
      }
    }
    batch(() => {
      this.acceptedOwnMessages.value = [...this.acceptedOwnMessages.peek(), {
        ...pending, phase: "accepted", messageId: accepted.message_id,
        ...(accepted.delivery_status === "held" && { heldAtAcceptance: { hint: typeof accepted.hint === "string" ? accepted.hint : undefined, operationId: diagnosticId } }),
      }];
      this.pendingOwnMessage.value = undefined;
      this.sendState.value = { kind: "idle" };
    });
  }

  private async deliver(threadId: string, text: string, operationId = this.ops.localMutationKey(), onReserved?: () => void, draftTarget?: DraftTarget): Promise<boolean> {
    const handle = this.handle.peek(), route = this.route.peek();
    if (!handle || handle.threadId !== threadId) return false;
    const old = this.pendingOwnMessage.peek();
    if (old && (old.operationId !== operationId || old.text !== text)) return false;
    if (old?.operationId === operationId && old.phase === "sending") return false;
    if (!old) {
      const admission=localSendAdmission(false,this.acceptedOwnMessages.peek(),text);
      if(admission!=="ready"){this.ownSendCapacityReason.value=true;return false;}
    }
    this.ownSendCapacityReason.value=false;
    const owner = this.data.owner.peek(), scope = "history";
    if (owner.state !== "connected") return false;
    if (!old) {
      const release = this.ownSendHolds.pin(operationId);
      if (!this.ownSendHolds.set(operationId, release, 512 + retainedStringBytes(threadId) + retainedStringBytes(operationId) + retainedStringBytes(text))) {
        release();
        this.ownSendCapacityReason.value = true;
        return false;
      }
    }
    const current = () => {
      const now = this.data.owner.peek();
      return this.handle.peek() === handle && this.route.peek() === route &&
        (now.state !== "connected" || now.info.instance_id === owner.info.instance_id);
    };
    const pathAttachment = draftTarget ? this.pageDrafts.get(draftTarget).pathAttachment : undefined;
    const withImages = draftTarget && this.pageDrafts.get(draftTarget).images.length > 0 ? draftTarget : undefined;
    if (pathAttachment && !owner.info.operation_epoch) { this.releaseOwnSends([operationId]); return false; }
    const nextStepId = () => `${owner.info.operation_epoch}:${this.ops.localMutationKey()}`;
    this.ownSendCurrent = current;
    if (draftTarget && (withImages || pathAttachment)) this.draftSubmission = { operationId, target: draftTarget };
    const resumeRecovery = old ? old.resumeRecovery : route.view === "conversation" && this.recovery.peek() ? true : undefined;
    this.pendingOwnMessage.value = {threadId,scope,operationId,text,resumeRecovery,receiptId:old?.phase === "failed" ? old.receiptId : undefined,phase:"sending",...(withImages ? { attachmentDraftSend: true } : { plainMessageSend: true }),clientOrdinal:old?.clientOrdinal ?? this.nextTailOrdinal()};
    this.sendState.value = { kind: "sending" };
    let originalPlainOperation=this.pendingOwnMessage.peek();
    if(current()&&originalPlainOperation?.operationId===operationId){
      // A UI observer cannot orphan an already-owned send by throwing.
      try { if (draftTarget && !withImages && !pathAttachment) this.pageDrafts.clear(draftTarget); onReserved?.(); } catch { /* The pending operation still owns the text. */ }
    }
    if(!current()||this.data.owner.peek().state!=="connected"||!originalPlainOperation||this.pendingOwnMessage.peek()!==originalPlainOperation||this.sendState.peek().kind!=="sending"){
      if(this.pendingOwnMessage.peek()===originalPlainOperation){
        this.pendingOwnMessage.value={...originalPlainOperation!,phase:"failed"};
        this.sendState.value={kind:"failed",message:"Send reservation is no longer current"};
      }
      return false;
    }
    const announce = (announced: string) => {
      if (this.pendingOwnMessage.peek() !== originalPlainOperation) return;
      originalPlainOperation = { ...originalPlainOperation!, receiptId: announced };
      this.pendingOwnMessage.value = originalPlainOperation;
    };
    const dispatchCurrent = () => {
      const now = this.data.owner.peek();
      return now.state === "connected" && now.info.instance_id === owner.info.instance_id
        && (pathAttachment ? this.draftSubmission?.operationId === operationId : current())
        && this.pendingOwnMessage.peek()?.operationId === operationId;
    };
    const resetReservation = () => {
      if (this.pendingOwnMessage.peek()?.operationId !== operationId) return;
      if (draftTarget) this.pageDrafts.finishImages(draftTarget);
      this.draftSubmission = undefined;
      this.releaseOwnSends([operationId]);
      this.pendingOwnMessage.value = undefined;
      this.sendState.value = { kind: "idle" };
    };
    const selected = pathAttachment && draftTarget ? { selectedInstance: draftTarget.instance, canSend: dispatchCurrent, onSent() {} } : undefined;
    if (!dispatchCurrent()) { resetReservation(); return false; }
    if (pathAttachment && draftTarget && selected && pathAttachment.attachment.kind !== "confirmed") {
      const step = pathAttachment.attachment.kind === "uncertain" ? pathAttachment.attachment : {
        id: nextStepId(), payload: { thread: threadId, path: pathAttachment.path, kind: pathAttachment.kind },
      };
      this.pageDrafts.reserveAttachment(draftTarget, operationId, step.id, step.payload);
      const { thread, path, kind } = step.payload;
      const attached = await this.ops.addPathAttachment(thread, path, kind, selected, step.id);
      if (this.draftSubmission?.operationId !== operationId || this.pendingOwnMessage.peek()?.operationId !== operationId) return false;
      if (!attached.ok) {
        if (!draftOutcomeUncertain(attached.error)) this.pageDrafts.settleAttachment(draftTarget, operationId, step.id, "refused");
        resetReservation();
        if (current()) this.sendState.value = { kind: "failed", message: errorMessage(attached.error) };
        return false;
      }
      this.pageDrafts.settleAttachment(draftTarget, operationId, step.id, "confirmed");
      if (!dispatchCurrent()) { resetReservation(); return false; }
    }
    const frozenMessage = pathAttachment?.message.kind === "uncertain" ? pathAttachment.message : undefined;
    const snapshot = !frozenMessage && withImages ? await this.pageDrafts.prepare(withImages, dispatchCurrent, this.ops) : undefined;
    if ((!frozenMessage && withImages && !snapshot) || !dispatchCurrent()) { resetReservation(); return false; }
    const payload: DraftMessagePayload = frozenMessage?.payload ?? (snapshot
      ? { command: "draft.submit", thread: threadId, draft: snapshot }
      : { command: "message.send", args: { thread_id: threadId, text, deliver: "next", ...(resumeRecovery ? { resume_recovery: true } : {}) } });
    const messageOperation = pathAttachment ? frozenMessage?.id ?? nextStepId() : old?.phase === "failed" ? old.receiptId : undefined;
    if (pathAttachment && draftTarget && messageOperation) {
      this.pageDrafts.reserveMessage(draftTarget, operationId, messageOperation, payload);
      announce(messageOperation);
    }
    const out: Outcome<MessageAccepted> = payload.command === "draft.submit" && withImages
      ? await this.ops.submitAttachmentDraft(payload.thread, withImages.instance, payload.draft, dispatchCurrent, announce, messageOperation)
      : payload.command === "message.send" ? await this.ops.messageSend(payload.args, messageOperation, announce, selected)
      : { ok: false, error: { kind: "not_applied", message: "Image draft is no longer available" } };
    if (!originalPlainOperation || this.pendingOwnMessage.peek() !== originalPlainOperation) return false;
    if (out.ok && (current() || this.draftSubmission?.operationId === operationId)) {
      this.publishOwnSend(originalPlainOperation, out.value, out.ownerOperationId);
      return true;
    }
    const uncertain = !out.ok && (out.error.kind === "unconfirmed" || out.error.kind === "invalid_response"
      || ((withImages || pathAttachment) && draftOutcomeUncertain(out.error)));
    if (out.ok) {
      this.releaseOwnSends([operationId]);
      this.pendingOwnMessage.value = undefined;
      this.sendState.value = { kind: "idle" };
      return false;
    }
    const failure: SendState = { kind: "failed", message: errorMessage(out.error), diagnostic: { ...(out.error.kind === "owner" ? { code: out.error.code, hint: out.error.hint } : out.error.kind === "bridge" ? { code: out.error.code } : {}), operationId: out.ownerOperationId }, ...(out.error.kind === "owner" && needsConnectionSetup(out.error.code, out.error.details) ? { configuration: true } : {}) };
    if (!uncertain && (withImages || pathAttachment)) {
      this.refuseDraftMessage(originalPlainOperation, current() ? failure : { kind: "idle" });
      return false;
    }
    if (!current() && !uncertain) {
      this.releaseOwnSends([operationId]);
      this.pendingOwnMessage.value = undefined;
      this.sendState.value = { kind: "idle" };
      return false;
    }
    this.pendingOwnMessage.value = { ...originalPlainOperation, phase: uncertain ? "unconfirmed" : "failed" };
    this.sendState.value = uncertain ? { kind: "unconfirmed", operationId, text } : failure;
    return false;
  }

  async createAppRequest(text: string, cwd: string): Promise<boolean> {
    if (!text.trim() || !cwd.trim() || this.appRequestState.peek().kind === "sending" || this.appRequestState.peek().kind === "unconfirmed") return false;
    this.appRequestState.value = { kind: "sending" };
    const created = await this.ops.threadCreate({ cwd: cwd.trim() });
    if (!created.ok) {
      this.appRequestState.value = { kind: created.error.kind === "unconfirmed" ? "unconfirmed" : "failed", message: created.error.kind === "unconfirmed" ? this.t.value("work.cancelUnconfirmed", { id: created.error.operationId ?? "unknown" }) : errorMessage(created.error) };
      return false;
    }
    const id = created.value.thread_id;
    const sent = await this.ops.messageSend({ thread_id: id, text });
    if (!sent.ok) {
      this.appRequestState.value = { kind: "unconfirmed", message: `${id}: ${sent.error.kind === "unconfirmed" ? this.t.value("work.cancelUnconfirmed", { id: sent.error.operationId ?? "unknown" }) : errorMessage(sent.error)}` };
      return false;
    }
    this.appRequestState.value = { kind: "idle" };
    this.openThread(id);
    return true;
  }

  bindPanelPreference(preference: PanelPreference): () => void {
    this.panelPreference = preference;
    return () => { if (this.panelPreference === preference) this.panelPreference = undefined; };
  }

  togglePanel(): void {
    const preference = this.panelPreference;
    if (preference?.visible()) preference.write(!preference.collapsed());
  }

  private expandPanel(): void {
    if (this.panelPreference?.visible() && this.panelPreference.collapsed()) this.panelPreference.write(false);
  }

  observeThreadAnalytics(threadId: string) {
    const cancel = new Cancel();
    let reading = false, again = false;
    const usage = signal<UsageFacts | undefined>(undefined);
    const compactions = signal<{ rows: readonly CompactionEvent[]; complete: boolean } | undefined>(undefined);
    const status = signal({ loading: true, usageLoaded: false, usageFailed: false, compactionsFailed: false });
    const refresh = async () => {
      if (reading) { again = true; return; }
      reading = true;
      do {
        again = false;
        const [totals, recent] = await Promise.all([
          this.ops.usageGet({ thread_id: threadId }, { cancel }),
          this.ops.compactList({ thread_id: threadId, limit: 3 }, { cancel }),
        ]);
        if (cancel.cancelled) return;
        batch(() => {
          const validTotals = totals.ok && totals.value.thread_id === threadId;
          const rows = recent.ok ? recent.value.items.map(readCompactionEvent) : undefined;
          const validRecent = recent.ok && rows !== undefined && rows.every(row => row !== undefined);
          if (validTotals) usage.value = usageFacts(totals.value);
          if (validRecent) {
            const coverage = recent.value.coverage as { candidate_limit_reached?: unknown; latest_complete?: unknown };
            compactions.value = {
              rows: rows.slice(0, 3),
              complete: !recent.value.more && coverage.candidate_limit_reached === false
                && (coverage.latest_complete === undefined || coverage.latest_complete === true),
            };
          }
          status.value = { loading: false, usageLoaded: status.peek().usageLoaded || validTotals, usageFailed: !validTotals, compactionsFailed: !validRecent };
        });
      } while (again);
      reading = false;
    };
    const hints = this.data.watchHints(threadId, () => void refresh());
    void refresh();
    return { usage, compactions, status, close: () => { cancel.cancel(); hints?.close(); } };
  }

  setPanelTab(tab: RightPanelTab): void {
    batch(() => { this.panelTab.value = tab; this.panelDetail.value = undefined; this.expandPanel(); });
  }

  observeContextCommands(threadId: string): () => void {
    return this.contextCommands.observe(threadId, async (cursor, cancel, lease) => {
      const read = await this.ops.contextList(threadId, cursor, { cancel, retain: { scope: threadId, lease } });
      return read.ok ? { ok: true, value: { page: read.value } } : read;
    });
  }

  openInPanel(target: RightPanelTarget, opener?: () => boolean, fromPanel = false, activityRowOnPhone = false): void {
    if (!fromPanel && this.panelPreference && !this.panelPreference.visible()) return;
    const tab: RightPanelTab = (target.kind === "attachment" || target.kind === "artifact") ? "possessions" : target.kind === "reply"
      ? target.replySide === "owed_by" ? "reply-needed" : "awaiting-reply"
      : "work";
    batch(() => {
      this.panelTab.value = tab;
      this.panelOpener.value = { ...this.panelOpener.peek(), [tab]: target };
      this.panelDetail.value = { ...target, opener, ...(activityRowOnPhone ? { activityRowOnPhone } : {}) };
      this.expandPanel();
    });
  }

  closePanelDetail(): void { this.panelDetail.value = undefined; }

  private panelOperationFacts() {
    const handle = this.handle.value;
    const work = handle?.work.value;
    return {
      pending: work?.value && !work.loading && !work.stale && !work.error ? work.value : undefined,
      owed_by: this.replyPages.owed_by.value,
      asked_by: this.replyPages.asked_by.value,
    };
  }

  private settlePanelOperations(): void {
    const { pending, owed_by, asked_by } = this.panelOperationFacts();
    const current = this.panelOperations.peek();
    let next: Map<string, PanelOperation> | undefined;
    for (const [id, operation] of current) {
      if (operation.disposition !== "pending") continue;
      const state = operation.source === "pending"
        ? pending?.items.find(row => row.kind === "message" && row.message_id === id)?.state
        : (operation.source === "owed_by" ? owed_by : asked_by).items.some(row => row.message_id === id) ? "pending" : undefined;
      const page = operation.source === "owed_by" ? owed_by : asked_by;
      const complete = operation.source === "pending" ? pending !== undefined && pending.next_cursor === undefined : !page.loading && page.complete;
      if (state === undefined ? complete : state !== operation.state) (next ??= new Map(current)).delete(id);
    }
    if (next) this.panelOperations.value = next;
  }

  definitionActionReason(kind: DefinitionKind, threadId: string, target: ShellDefinition | string) {
    const handle = this.handle.value;
    if (this.data.owner.value.state !== "connected") return "activity.actionDisconnected";
    const facts = handle?.definitions[kind].value;
    const id = typeof target === "string" ? target : target.id;
    const current = facts?.value?.get(id);
    if (handle?.threadId !== threadId || !facts || facts.stale || facts.loading || facts.error || !current || (typeof target !== "string" && current !== target)) return "activity.actionRefused";
  }

  async runDefinitionAction(kind: DefinitionKind, threadId: string, target: ShellDefinition | string, action: DefinitionAction) {
    if (this.definitionActionReason(kind, threadId, target)) return { ok: false, refused: true } as const;
    const id = typeof target === "string" ? target : target.id;
    return action === "start" || action === "stop" ? this.ops.serviceAction(action, id) : this.ops.scheduleAction(action, id);
  }

  panelAction(id: string, action: PanelAction) {
    const facts = this.panelOperationFacts();
    const side = action.kind === "answer" ? action.side ?? "asked_by" : "asked_by";
    const source: "pending" | ReplySide = action.kind === "cancel" && action.target === "pending" ? "pending" : side;
    const reply = source === "pending" ? undefined : facts[source].items.find(row => row.message_id === id);
    if (action.kind === "answer" && (!reply || source !== "owed_by" && !(reply.recipient.kind === "name" && reply.recipient.name === "human"))) return { kind: "absent" } as const;
    const handle = this.handle.value;
    if (!handle || this.connection.value !== "connected") return { kind: "blocked", reason: "activity.actionDisconnected" } as const;
    const operations = this.panelOperations.value;
    const previous = operations.get(id);
    if (previous?.disposition === "pending") return { kind: "blocked", reason: "activity.actionPending" } as const;
    if (previous?.disposition === "unconfirmed") return { kind: "blocked", reason: "activity.actionUnconfirmed" } as const;
    const evict = !previous && operations.size >= PANEL_OPERATION_LIMIT
      ? [...operations].find(([, operation]) => operation.disposition === "failed")?.[0] : undefined;
    if (!previous && operations.size >= PANEL_OPERATION_LIMIT && evict === undefined) return { kind: "blocked", reason: "activity.actionLimit" } as const;
    const state = source === "pending"
      ? facts.pending?.items.find(row => row.kind === "message" && row.message_id === id)?.state
      : reply ? "pending" : undefined;
    return state === undefined ? { kind: "refused", reason: "activity.actionRefused", handle, evict } as const : { kind: "ready", handle, source, state, evict } as const;
  }

  async runPanelOperation(id: string, action: Extract<PanelAction, { kind: "cancel" }> | (Extract<PanelAction, { kind: "answer" }> & { text: ReplyInput })): Promise<void> {
    const decision = this.panelAction(id, action);
    if (decision.kind === "blocked" || decision.kind === "absent") return;
    const { handle, evict } = decision;
    if (this.selectedId.peek() !== handle.threadId) return;
    const next = new Map(this.panelOperations.peek());
    if (evict !== undefined) next.delete(evict);
    if (decision.kind === "refused") {
      next.set(id, { kind: action.kind, disposition: "failed", error: this.t.peek()(decision.reason) });
      this.panelOperations.value = next;
      return;
    }
    const { source, state } = decision;
    const pending: PanelOperation = { kind: action.kind, disposition: "pending", source, state };
    next.set(id, pending);
    this.panelOperations.value = next;
    const result = action.kind === "cancel" ? await this.cancelPending(id, action.target) : await this.submitReply(id, action.text);
    // Success is settled by the source, not the RPC. Late failures cannot recreate a record.
    if (!result || this.handle.peek() !== handle || this.selectedId.peek() !== handle.threadId || this.panelOperations.peek().get(id) !== pending) return;
    this.panelOperations.value = new Map(this.panelOperations.peek()).set(id, { kind: action.kind, ...result });
  }

  private panelFailure(error: OpError, cancel = false): PanelFailure {
    return error.kind === "unconfirmed" ? { disposition: "unconfirmed", error: cancel ? this.t.peek()("work.cancelUnconfirmed", { id: error.operationId ?? "unknown" }) : errorMessage(error) }
      : { disposition: "failed", error: errorMessage(error), field: answerErrorPointer(error) };
  }

  private async submitReply(id: string, text: ReplyInput): Promise<PanelFailure | undefined> {
    const out = await this.ops.messageReply(id, text);
    return out.ok ? undefined : this.panelFailure(out.error);
  }

  private async cancelPending(messageId: string, kind: "pending" | "reply"): Promise<PanelFailure | undefined> {
    const out = await this.ops.messageCancel(messageId);
    if (!out.ok) return this.panelFailure(out.error, true);
    const failure = messageCancelFailure(out.value, messageId, kind);
    if (failure !== undefined) return { disposition: "failed", error: failure };
  }

  async stopModel(turnId: string): Promise<void> {
    this.report("action.interrupt", await this.ops.turnInterrupt(turnId));
  }

  async stopRun(runId: string): Promise<void> {
    this.report("action.stop", await this.ops.runStop(runId));
  }

  canActOnShell(executionId: string): boolean {
    return this.connection.value === "connected" && this.shellObservations.value.get(executionId)?.workState === "running";
  }

  async backgroundShell(executionId: string): Promise<void> {
    if (!this.canActOnShell(executionId)) return;
    this.report("action.shellBackground", await this.ops.shellBackground(executionId));
  }

  async stopShell(executionId: string): Promise<void> {
    if (!this.canActOnShell(executionId)) return;
    this.report("action.shellStop", await this.ops.shellStop(executionId));
  }

  async stopRecovery(target: RecoveryRunTarget): Promise<void> {
    if (sameRecoveryRun(this.recovery.peek()?.stop, target)) await this.stopRun(target.runId);
  }

  changeRecoveryModel(target: NonNullable<RecoveryProjection["changeModel"]>): void {
    const current = this.recovery.peek()?.changeModel;
    if (current?.ownerId === target.ownerId && current.threadId === target.threadId) this.openModelPicker();
  }

  async retryRecovery(target: RecoveryRunTarget): Promise<void> {
    const retry = this.recovery.peek()?.retry;
    if (retry && "target" in retry && sameRecoveryRun(retry.target, target)) await this.retryRun(target.runId);
  }

  /** Explicit Thread retry reads the named Thread's current Run. */
  async retry(threadId: string): Promise<void> {
    const details = await this.ops.threadGet(threadId);
    if (!details.ok) return this.report("action.retry", details);
    const runId = details.value.run_id;
    if (runId === undefined) { this.actionError.value = { kind: "error", text: this.t.value("action.retryNoRun") }; return; }
    await this.retryRun(runId);
  }

  private async retryRun(runId: string): Promise<void> {
    this.report("action.retry", await this.ops.runRetry(runId));
  }

  async archive(threadId: string): Promise<void> {
    this.report("action.archive", await this.ops.threadArchive([threadId]));
  }

  async createThread(): Promise<void> {
    const cwd = this.details.value?.cwd;
    const out = await this.ops.threadCreate(cwd !== undefined ? { cwd } : {});
    this.report("action.new", out);
    if (out.ok) this.openThread(out.value.thread_id);
  }

  private report(action: "action.stop" | "action.interrupt" | "action.retry" | "action.archive" | "action.new" | "action.shellBackground" | "action.shellStop", out: { ok: true } | { ok: false; error: OpError }): void {
    this.actionError.value = out.ok
      ? { kind: "success", text: this.t.value("action.succeeded", { action: this.t.value(action) }) }
      : { kind: "error", text: this.t.value("action.failed", { action: this.t.value(action), message: errorMessage(out.error) }) };
  }
}
