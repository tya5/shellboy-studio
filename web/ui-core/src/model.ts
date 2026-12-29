import { reduceConversationTabs, revealConversationAddress, type ConversationTabRecord, type ConversationTabs, type TabAct } from "./conversation-tabs";
import { refusalDiagnostic, refusalWords, type RefusalOperation } from "./refusal-words";
import type { PendingHoldCut } from "../../data/src/pending-hold";
import { HISTORY_IMAGE_CAPABILITY } from "../../data/src/history-image";
import type { EnrolledAnswers } from "../../data/src/enrolled-answers";
import type { TrimAskSettlement } from "./thread-trim";
import { ShellActivity } from "./shell-activity";
export type { OutputState } from "./shell-activity";
import { applySelectionRoute, deleteSelection, initialSelection, observeSelectionRead, requestedOpen, selectedThread, settleOpen, syncSelection } from "./selection";
import { RightPanel, type PanelPreference, type RightPanelTab, type RightPanelTarget } from "./right-panel";
import type { DesignScheduler } from "./design";
import { answerErrorPointer, type ReplyInput } from "../../data/src/typed-answer";
import { InstructionLayers } from "./instruction-layers";
import { GuideSources } from "./guide-sources";
import { PageDrafts, draftHasContent, draftMessageText, draftOutcomeUncertain, draftStepExpired, type DraftMessagePayload, type DraftTarget } from "./page-drafts";
import { definitionActionReason, transitionDefinitionAction } from "./definition-action";
import type { DefinitionAction, DefinitionKind, ShellDefinition } from "../../data/src/schedules";
import type { MessageHeldBy, MessageProvenance, MessageSendArgs, ReceivedAsk } from "../../data/src/protocol";
import { RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import { CopyMirror, type SessionCopy } from "../../data/src/session-copy";
import { localCopyScope, localCopyValues, restoredEntry } from "./reload-copy";
import { HistoryBodies, RetainedBodies, type BodyState } from "./history-bodies";
import { bodyHydrates } from "./viewport-planner";
export type { BodyState } from "./history-bodies";
import { readThreadSettings } from "./resources";
import { localDateKey } from "./format";
import { observeThreadAnalytics } from "./thread-analytics";
import { bindRouteTools } from "./route-tools";
import { seedUnreadMarkers, isUnread, markUnread } from "./sidebar-unread";
import type { UnreadPreferences } from "./prefs";
import { firstSidebarThread, threadAncestry } from "./sidebar";
import { listedMember, sameMembers, type ListedMember } from "../../data/src/store-index";
import { captureConversationInput, createConversationIdentity, type ConversationSemanticInput } from "./conversation-input";
import {localSendAdmission} from "./local-send-admission";
import { ownSendPresentation, ownSendAtTail, projectDeferredOwnInputs } from "./own-send-presentation";
import { SenderTitles } from "./sender-titles";
import { senderFact } from "../../data/src/sender";
import { BranchCompare } from "./branch-compare";
import { Pairing } from "./pairing";
import { AppRequests } from "./app-request";
// Screen logic over the data layer: which Thread is open, what the views show, the send, stop,
// retry and archive flows. Saved facts stay in the data layer; nothing here is optimistic.
import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { Cancel, messageCancelFailure, type Handle, type ArchiveResult, type MessageAccepted, type Operations, type OpError, type Outcome, type ShellboyData, type ThreadContext, type ThreadDetails, type ThreadSummary, type ThreadHandle } from "../../data/src";
import { ThreadPanelReads, CAPABILITY_HISTORY_WINDOW, CAPABILITY_HISTORY_WINDOW_PLACEMENT, type ReplySide } from "../../data/src";
import { threadWork, type ThreadWork } from "./work";
import { forgetReadingPlace, ConversationWindow, type WindowAcceptedSnapshot } from "./window";
import { collectExecutionSteps, materializeHistoryPresentation, type ConversationRow, type StepRow } from "./conversation";
import { translator, type Lang, type MessageKey, type Translate } from "./i18n";
import { pressFailureKey } from "./reply-failure";
import { AppsModel } from "./apps";
import { observeHistoryBranchMarks } from "./history-branch-marks";
import { Branches, branchScope, ThreadActions } from "./branching"
import { ThreadDeleteOutcome } from "./thread-delete-outcome";
import { BandFeedback, type FeedbackClaim } from "./band-feedback";
import { CAPABILITY_CONFIG, ConfigEditor } from "./config";
import { Insights } from "./insights";
import { EmbeddingSetup } from "./embedding";
import { ConnectionSetup } from "./setup";
import { type PendingAdapter } from "./pending";
import { HumanInbox } from "../../data/src";
import { formatRoute, type Route, type ViewName } from "./route";
import { threadControls, type RecoveryProjection, type RecoveryRunTarget, type ThreadControls } from "./status"
import { projectThread, rowsOf, type ThreadPresentation } from "./threads"
import { contextFacts, needsConnectionSetup, recoveryFacts, isRefusal, type ContextFacts, type RecoveryFacts } from "./usage";

import { countFromCut, lastAcceptedPage, type CountEvidence } from "./accepted-page";
import type { OwnerScope, ScreenData } from "./owner-connection";
import { NamedInbox } from "../../data/src/named-inbox";
import { ModelPicker } from "./model-picker";

export type ConnectionView = import("../../data/src").OwnerAvailability;

/** Why Core refused a send; it shows only in the composer of the send's Thread (#613). */
export type SendFailure = { readonly message: string; readonly configuration?: boolean; readonly diagnostic?: { diagnosticText?: string; code?: string; hint?: string; operationId?: string } };

export type { RightPanelTab, RightPanelTarget, RightPanelDetail } from "./right-panel";
type PanelAction = { kind: "cancel"; target: "pending" | "reply" } | { kind: "answer"; side?: ReplySide };
type PanelOperation = Readonly<{ kind: "cancel" | "answer" } & (
  { disposition: "pending"; source: "pending" | ReplySide; state: string } | PanelFailure
)>;
export function admitPanelIntent(id: string, action: PanelAction, source: "pending" | ReplySide,
  pending: ReturnType<AppModel["panelOperationFacts"]>["pending"], hasReply: boolean) {
  const state = source === "pending"
    ? pending?.items.find(row => row.kind === "message" && row.message_id === id)?.state
    : hasReply ? "pending" : undefined;
  return state === undefined
    ? { kind: "refused", reason: "activity.actionRefused", failure: { kind: action.kind, disposition: "failed", error: { key: "activity.actionRefused" } } } as const
    : { kind: "ready", source, state } as const;
}

/** One sentence by key; a typed answer's field error carries Core's words to its field (Studio issue 625). */
type PanelFailure = { disposition: "failed" | "unconfirmed"; error: { key: MessageKey }; field?: { pointer: string; message: string } | undefined };



function sameRecoveryRun(current: RecoveryRunTarget | undefined, target: RecoveryRunTarget): boolean {
  return current?.ownerId === target.ownerId && current.runId === target.runId;
}

/**
 * One record per own send (Studio #618): its Thread, the instance its ID was first sent to, the one operation ID the
 * page made before the first dispatch, its text and its state. Everything the composer and the conversation show of
 * a send is derived from it.
 */
export interface OwnSend {
  readonly thread: string;
  readonly instance: string;
  readonly operationId: string;
  /** A plain in-page slot and its reservation survive a fresh-ID retry. Not copied on reload. */
  readonly slotKey?: string;
  readonly text: string;
  readonly kind: "plain" | "files" | "path";
  readonly place: "tail" | "pending";
  readonly preparing?: true;
  readonly state: "sending" | "unconfirmed" | "refused" | "accepted";
  /** The exact arguments of a plain send; Retry sends them again with the same ID. */
  readonly args?: MessageSendArgs;
  /** The path draft's own key in PageDrafts. */
  readonly draftKey?: string;
  readonly failure?: SendFailure;
  readonly messageId?: string;
  readonly heldAtAcceptance?: { hint?: string; operationId?: string };
  readonly resumeRecovery?: true;
}
/**
 * A refused send whose text or draft went back to its composer keeps only its diagnosis; the draft owns the text. It
 * is charged like any record, does not block Send and ends at the next Send in its Thread (#618).
 */
export interface ReturnedSend {
  readonly thread: string;
  readonly operationId: string;
  readonly state: "returned";
  readonly kind: OwnSend["kind"];
  readonly failure: SendFailure;
}
export type OwnSendEntry = OwnSend | ReturnedSend;
export const ownSendKey = (row: OwnSendEntry): string => ("slotKey" in row ? row.slotKey : undefined) ?? row.operationId;
/** Only preparation, dispatch and Unconfirmed occupy the live-send gate. */
export const isOpenSend = (row: OwnSendEntry): row is OwnSend => row.state === "sending" || row.state === "unconfirmed";
/** Records the conversation shows as own rows: all but a refused one whose text went back. */
export const shownSend = (row: OwnSendEntry): row is OwnSend => row.state !== "returned";
/**
 * What a record holds of the page's retained bytes (#618): a fixed part for its ID, state and arguments, its Thread, and
 * its text, or for a returned send its diagnosis instead of the text.
 */
function ownSendCharge(thread: string, held: { text: string } | { failure: SendFailure }): number {
  const strings = "text" in held ? [held.text]
    : [held.failure.message, held.failure.diagnostic?.diagnosticText, held.failure.diagnostic?.code, held.failure.diagnostic?.hint, held.failure.diagnostic?.operationId];
  return strings.reduce((sum, value) => sum + (value === undefined ? 0 : retainedStringBytes(value)), 512 + retainedStringBytes(thread));
}
/** The conversation projection's key scope for own rows. */
const HISTORY_SCOPE = "history";

const PANEL_OPERATION_LIMIT = 64;
const COARSE_TICK_MS = 30_000;

export interface AppModelOptions {
  scheduler: DesignScheduler;
  rescueConversation?: boolean;
  /** The tab's reload copy of what the person typed (Studio #650); none: nothing survives a reload. */
  copy?: SessionCopy | undefined;
  unreadPreferences?: UnreadPreferences;
  data: ShellboyData;
  pending?: PendingAdapter;
  enrolledAnswers?: EnrolledAnswers | undefined;
  lang?: Lang;
  /** Current time source for ages. */
  nowMs?: () => number;
  /** Minutes east of UTC, for calendar days in Analytics. */
  offsetMinutes?: () => number;
  /** Writes the route to wherever the location lives (the fragment in a browser). */
  onNavigate?: (hash: string, route: Route, mode: "push" | "replace") => void;
  conversationTabRecord?: ConversationTabRecord;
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
  // Browser page memory only; a draft belongs to its Thread in the connected data directory (#613).
  readonly pageDrafts = new PageDrafts();
  composerTarget(): DraftTarget | undefined {
    const thread = this.handle.value?.threadId;
    return thread ? { thread } : undefined;
  }
  sendComposer(target: DraftTarget, text: string): Promise<boolean> {
    const current = this.composerTarget();
    const draft = this.pageDrafts.get(target);
    const message = draftMessageText(draft);
    if (current?.thread !== target.thread || draft.text !== text || !draftHasContent(draft)) return Promise.resolve(false);
    return this.deliver(target.thread, message, undefined, target);
  }

  private readonly pairingTool: Pairing;
  readonly pairing: Pairing["view"];
  loadPairingHosts(): Promise<void> { return this.pairingTool.hosts(); }
  createPairing(host: string): Promise<void> { return this.pairingTool.create(host); }

  readonly threadSettings = computed(() => { const details = this.details.value; const saved = this.handle.value?.savedSettings.value; return details && saved ? readThreadSettings(details, saved) : undefined; });
  readonly pendingTrimReview = signal<{ threadId: string; instance: string; epoch: string }>();

  openThreadTrim(threadId: string, instance: string, epoch: string): void {
    const owner = this.source.owner.peek();
    if (!this.source.coreManagement.peek() || owner.state !== "connected" || owner.info.instance_id !== instance || owner.info.operation_epoch !== epoch) return;
    batch(() => {
      this.navigate({ view: "conversation", threadId });
      if (this.route.peek().view === "conversation" && this.selectedId.peek() === threadId)
        this.pendingTrimReview.value = { threadId, instance, epoch };
    });
  }

  readonly pendingSettingFocus = signal<string | undefined>(undefined);
  private readonly picker: ModelPicker;
  readonly modelPicker: ModelPicker["view"];
  openModelPicker(): void { this.picker.open(); }
  closeModelPicker(): void { this.picker.close(); }
  readonly browseModels = (names: () => readonly string[]) => this.picker.browse(names);
  selectPickerModel(choice: { connection: string; model: string }): Promise<void> { return this.picker.write({ kind: "catalog", choice }); }
  commitPickerModelId(id: string, filteredConnection?: string): Promise<void> {
    return this.picker.write({ kind: "typed", id, connection: filteredConnection });
  }
  selectPickerEffort(effort: string): Promise<void> { return this.picker.write({ kind: "effort", effort }); }
  readonly coreActivityThread = signal<string>();
  readonly coreShutdownRefusal = signal<{ instance: string; error: OpError }>();
  /** The data layer as screens hold it: no raw owner view, link state or link (Studio 558 step 12). */
  readonly data: ScreenData;
  private readonly source: ShellboyData;
  get ownerContext() { return this.source.ownerContext; }
  /** The Inbox's named-request reader over this owner. */
  createNamedInbox(): NamedInbox { return new NamedInbox(this.source); }
  readonly retainedBodies: RetainedBodies;
  readonly ops: Operations;
  /** A Thread delete's failure in the Thread list and its unconfirmed delete; same-directory Core replacement keeps them (#653). */
  readonly threadDelete = new ThreadDeleteOutcome(ids => this.onThreadSetDeleted(ids));
  readonly threadActions = computed(() => new ThreadActions(this.ops, this.source.threadActionScope.value, this.threadDelete));
  /** The page-owned error slot outlives same-directory Core replacement (Studio 641). */
  readonly bandFeedback = signal(new BandFeedback());
  readonly pending: PendingAdapter;
  readonly enrolledAnswers?: EnrolledAnswers | undefined;
  private readonly emptyPanelReads: ThreadPanelReads;
  get replyPages() { return (this.handle.value?.panelReads ?? this.emptyPanelReads).replies; }
  private readonly selection = signal(initialSelection());
  private readonly tabs = signal<ConversationTabs>();
  private readonly deletedTabIds = signal<ReadonlySet<string>>(new Set());
  readonly conversationTabs = computed(() => this.tabs.value);
  readonly conversationTabRows: ReadonlySignal<ReadonlyMap<string, ThreadPresentation>> = (() => {
    // Construct lazily: the data source is assigned by the constructor.
    let rows: ReturnType<typeof rowsOf> | undefined;
    return computed(() => (rows ??= rowsOf(this.source, () => this.tabs.value?.ids ?? [])).value);
  })();
  tabDeleted(id: string): boolean { return this.deletedTabIds.value.has(id); }
  canPlaceConversationTab(id: string): boolean {
    const current = this.selectedId.value;
    return this.route.value.view === "conversation" && !!current && !!this.source.ownerDataDir.value &&
      !this.rescueConversation && current !== id && !this.tabDeleted(id);
  }
  readonly selectedTabDeleted = computed(() => this.route.value.view === "conversation" && this.tabs.value !== undefined && this.deletedTabIds.value.has(this.tabs.value.selected));
  readonly route = computed(() => this.selection.value.route);
  /** Analytics, Resources and Settings reads. Nothing runs until one of those views opens. */
  readonly insights: Insights;
  readonly branches: Branches;
  readonly branchCompare: BranchCompare;
  readonly config: ConfigEditor;
  readonly guideSources: GuideSources;
  readonly instructionLayers: InstructionLayers;
  readonly setup: ConnectionSetup;
  readonly embedding: EmbeddingSetup;
  readonly apps: AppsModel;
  /** Conversation: node id to branches leaving there, for the open Thread. Empty when it has no family. */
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
  /** Use the keyed row, or the accepted occurrence if only its sidebar lease retained it. */
  readonly sidebarRow: (accepted: ThreadSummary) => ThreadPresentation;
  readonly t: ReadonlySignal<Translate>;

  /** Retained awaiting-you questions; inexact while Core has more than the loaded pages. */
  /** Total awaiting you: the human page cut the Inbox rows show (#308; Studio issue 558 step 4). */
  readonly pendingCount: ReadonlySignal<CountEvidence>;
  readonly connection: ReadonlySignal<ConnectionView>;

  /** The Thread the conversation shows: from the route, else the last one, else the sidebar's first. */
  readonly selectedThreadContext = computed(() => {
    const id = selectedThread(this.selection.value) ?? firstSidebarThread(this.source, this.selection.value.deletedFallback) ?? undefined;
    return id === undefined ? undefined : this.source.threadContext(id);
  });
  /** No Thread is chosen yet and the sidebar cannot answer its first one yet (Studio issue 587): the main area loads. */
  readonly firstThreadPending = computed(() => selectedThread(this.selection.value) === undefined && firstSidebarThread(this.source, this.selection.value.deletedFallback) === undefined);
  readonly selectedId = computed(() => this.selectedThreadContext.value?.threadId);
  /** The selected Thread's row and its ancestors in the row cache, nearest first: the sidebar's reveal (Studio issue 587). */
  // Membership only, so a content commit of an ancestor does not publish a new ancestry (Studio issue 593).
  readonly selectedAncestry: ReadonlySignal<readonly ListedMember[]> = (() => {
    let last: readonly ListedMember[] = [];
    return computed(() => {
      const next = threadAncestry(this.selectedId.value, id => this.data.threadRows.value.get(id)).map(listedMember);
      return last = sameMembers(last, next) ? last : next;
    });
  })();
  executionFor(threadId: string) {
    const selection = this.source.execution.value;
    return selection?.owned && selection.threadId === threadId ? selection : undefined;
  }

  readonly selectedExecution = computed(() => {
    const id = this.selectedId.value;
    return id ? this.executionFor(id) : undefined;
  });


  readonly handle = computed(() => this.selection.value.active?.handle);
  /** The long-thread reader, while the owner reads by position by position and the Conversation is open. */
  readonly longReader: Signal<ConversationWindow | undefined> = signal(undefined);
  get historySupport(): "unknown" | "supported" | "unsupported" {
    const owner = this.source.owner.value;
    if (this.source.connection.value !== "open" || owner.state !== "connected") return "unknown";
    return owner.info.capabilities.includes(CAPABILITY_HISTORY_WINDOW) ? "supported" : "unsupported";
  }
  readonly details: ReadonlySignal<ThreadDetails | undefined>;
  readonly selectedRow: ReadonlySignal<ThreadPresentation | undefined>;
  /** The selected Thread's title, from its row or else its details: a commit that keeps the title changes nothing here. */
  readonly selectedTitle: ReadonlySignal<string | undefined>;
  readonly conversation: ReadonlySignal<ConversationRow[]>;
  readonly context: ReadonlySignal<ContextFacts | undefined>;
  /** The connected owner instance an action targets, else undefined. */
  readonly connectedOwnerId = computed(() => {
    const owner = this.source.owner.value;
    return this.connection.value === "connected" && owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  });
  /** Stop and Retry for the selected Thread (`threadControls`): every surface for it reads this. */
  readonly controls: ReadonlySignal<ThreadControls | undefined>;
  readonly recovery: ReadonlySignal<RecoveryProjection | undefined>;
  /** The selected Thread's one Work projection (`threadWork`): status row, held row and Work tab read it. */
  readonly work: ReadonlySignal<ThreadWork>;

  private readonly shellActivity: ShellActivity;
  get shells() { return this.shellActivity.shells; }
  get outputs() { return this.shellActivity.outputs; }

  watchOutput(id: string): () => void { return this.shellActivity.watchOutput(id); }

  bodyState(nodeId: string, itemIdentity?: string): BodyState | undefined {
    return this.longReader.value?.bodies.get(nodeId, itemIdentity);
  }
  get attachmentSection() { return (this.handle.value?.panelReads ?? this.emptyPanelReads).attachments; }
  get contextCommands() { return (this.handle.value?.panelReads ?? this.emptyPanelReads).commands; }
  get artifacts() { return (this.handle.value?.panelReads ?? this.emptyPanelReads).artifacts; }
  private readonly panel = new RightPanel();
  readonly panelTab = this.panel.tab;
  readonly panelLayoutTab = this.panel.layoutTab;
  readonly panelOpener = this.panel.opener;
  readonly panelOperations: Signal<ReadonlyMap<string, PanelOperation>> = signal(new Map());
  readonly panelDetail = this.panel.detail;
  readonly selectedReply = computed(() => {
    const detail = this.panelDetail.value;
    return detail?.kind === "reply" ? this.replyPages[detail.replySide ?? "asked_by"].value.items.find(row => row.message_id === detail.id) : undefined;
  });
  readonly selectedStepId: ReadonlySignal<string | undefined> = computed(() => this.panelDetail.value?.kind === "step" ? this.panelDetail.value.id : undefined);
  readonly selectedStep: ReadonlySignal<StepRow | undefined>;
  /** Every own send of this page, one record each (Studio #618). */
  readonly ownSends: Signal<readonly OwnSendEntry[]> = signal([]);
  readonly acceptedSends: ReadonlySignal<readonly OwnSend[]> = computed(() => this.ownSends.value.filter((row): row is OwnSend => row.state === "accepted"));
  private readonly shownSends: ReadonlySignal<readonly OwnSend[]> = computed(() => this.ownSends.value.filter(shownSend));
  /** The one own row that is not accepted, for the conversation identity. */
  private readonly ownSendHolds: RetainedMap<string, () => void>;
  /** The tab's reload copy (#650), and the mirror that keeps the connected directory's copy equal to page memory. */
  readonly sessionCopy: SessionCopy | undefined;
  private readonly reloadCopy: CopyMirror | undefined;
  /** The receipt question in flight per connection and operation. */
  private readonly receiptQuestions = new Map<string, Promise<boolean>>();
  /** The tab's first detail admission is distinct from obtaining the watch. A refresh refusal does not revoke accepted content. */
  readonly conversationOpen = computed(() => {
    const handle = this.handle.value;
    const watchError = this.selection.value.error;
    if (watchError) return { kind: "watch-refused", error: watchError } as const;
    if (!handle || this.selectedTabDeleted.value) return { kind: "absent" } as const;
    if (this.tabs.value && this.route.value.view === "conversation") {
      const detail = handle.detail.value;
      if (!detail.value) return detail.error ? { kind: "detail-refused", error: detail.error, handle } as const : { kind: "pending" } as const;
    }
    return { kind: "admitted", handle } as const;
  });
  readonly admittedConversation = computed(() => {
    const open = this.conversationOpen.value;
    return open.kind === "admitted" ? open.handle : undefined;
  });
  readonly threadOpenError = computed(() => {
    const open = this.conversationOpen.value;
    return open.kind === "watch-refused" || open.kind === "detail-refused" ? refusalWords(this.t.value, "read", open.error) : undefined;
  });
  readonly storageConsult: AppRequests;
  private readonly appRequests: AppRequests;
  readonly appRequestState: AppRequests["view"];

  private readonly ownHoldProjection = signal<{ context: ThreadContext; facts: ReadonlyMap<string, MessageHeldBy | null> } | undefined>(undefined);
  panelMessageHolder(context: ThreadContext, messageId: string): MessageHeldBy | undefined {
    const projection = this.ownHoldProjection.value;
    return projection?.context.owner === context.owner && projection?.context.threadId === context.threadId
      ? projection.facts.get(messageId) ?? undefined : undefined;
  }
  private readonly nowMs: () => number;
  private readonly onNavigate: AppModelOptions["onNavigate"];
  private readonly conversationTabRecord: AppModelOptions["conversationTabRecord"];
  private tabDirectory?: string;
  private listHandle: Handle | undefined;
  private readerThread: string | undefined;
  private readerTick = 0;
  private shellScan?: { reader: ConversationWindow; rows: WindowAcceptedSnapshot['rows'] };
  private disposers: (() => void)[] = [];
  /** Cancels reads for the open Thread (steps, bodies, marks) when another opens or the view is left. */
  private threadReads = new Cancel();


  readonly senderTitles: SenderTitles;
  private readonly senderPage = signal(0);
  senderPageSelected(): void { this.senderPage.value++; }
  senderPageAfter(read: () => Promise<void>): void {
    const owner = this.source.owner.peek();
    const route = this.route.peek();
    const handle = this.handle.peek();
    void read().then(() => {
      if (this.source.owner.peek() === owner && this.route.peek() === route && this.handle.peek() === handle && route.view === "conversation") this.senderPageSelected();
    });
  }

  private readonly unreadPreferences: UnreadPreferences | undefined;
  private readonly unreadMarkers = computed(() => new Map(
    (this.unreadPreferences?.marks() ?? []).map(record => [record.thread, record]),
  ));

  sidebarUnread(row: ThreadSummary): boolean {
    return isUnread(this.unreadMarkers.value.get(row.thread_id), row.last_end_message);
  }

  markSidebarUnread(row: ThreadSummary, manual: boolean): void {
    if (row.last_end_message?.node_id) this.recordSidebarRead(row.thread_id, row.last_end_message, manual);
  }

  private recordSidebarRead(thread: string, end: ThreadSummary["last_end_message"], manual = false): void {
    this.unreadPreferences?.update(marks => markUnread(marks, thread, end, manual));
  }

  private trackSidebarRead(): void {
    const prefs = this.unreadPreferences;
    if (!prefs) return;
    // The row store seeds a Thread's marker when it accepts the Thread's row (Studio issues 587, 610); a later
    // read of a held row seeds nothing.
    this.disposers.push(this.source.observeEnteredRows(rows => untracked(() => prefs.update(marks => seedUnreadMarkers(marks, rows)))));
    let cursor: ReturnType<typeof observeSelectionRead>["cursor"] = {};
    this.disposers.push(effect(() => {
      const id = this.route.value.view === "conversation" ? this.selectedId.value : undefined;
      const handle = this.handle.value;
      let detail: ThreadDetails | undefined;
      if (id && handle?.threadId === id) {
        handle.detail.value;
        detail = handle.captureDetail()?.value;
      }
      const { cursor: next, record } = observeSelectionRead(cursor, id, detail);
      cursor = next;
      if (record && (!record.requiresVisibility || prefs.visible())) untracked(() => this.recordSidebarRead(record.thread, record.end));
    }));
  }

  readonly scheduler: AppModelOptions["scheduler"];

  private readonly rescueConversation: boolean;
  constructor(options: AppModelOptions) {
    this.rescueConversation = options.rescueConversation === true;
    this.scheduler = options.scheduler;
    this.unreadPreferences = options.unreadPreferences;
    this.source = options.data;
    this.data = options.data;
    this.enrolledAnswers = options.enrolledAnswers;
    this.sessionCopy = options.copy;
    this.reloadCopy = options.copy && new CopyMirror(options.copy);
    this.shellActivity = new ShellActivity({ data: this.source, handle: this.handle, route: this.route,
      connection: () => this.connection, accepted: () => this.longReader.value?.acceptedView.current.rows ?? [],
      running: () => this.work.value.running, holds: () => {
        const projection = this.ownHoldProjection.value;
        const handle = this.handle.value;
        return projection && handle && projection.context.owner === handle.context.owner && projection.context.threadId === handle.threadId
          ? [...projection.facts.values()].flatMap(hold => hold?.kind === "foreground_shell" ? [hold.execution_id] : []) : [];
      }, threadCancel: () => this.threadReads });
    this.retainedBodies = new RetainedBodies(this.source.retainedBudget);
    this.disposers.push(() => { this.retainedBodies.clear(); this.shellActivity.clearOutputs(); });
    let bodyOwner: string | undefined;
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      if (instance !== bodyOwner) { bodyOwner = instance; this.retainedBodies.clear(); this.shellActivity.clearOutputs(true); }
    }));
    this.emptyPanelReads = new ThreadPanelReads(this.source);
    this.ops = options.data.operations;
    this.instructionLayers = new InstructionLayers(this.ops, this.source.retainedBudget, { observePageTransport: notify => this.source.observePageTransport(notify),
      readable: () => this.source.availability.peek() === "connected" && this.source.capabilities.peek().includes(CAPABILITY_CONFIG),
      instance: () => { const owner = this.source.owner.peek(); return owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined; } });
    this.disposers.push(() => this.instructionLayers.dispose());
    this.guideSources = new GuideSources(this.source, this.route);
    this.disposers.push(() => this.guideSources.dispose());
    this.pending = options.pending ?? new HumanInbox(options.data);
    this.lang = signal(options.lang ?? "en");
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.now = signal(this.nowMs());
    this.localDate = computed(() => localDateKey(this.now.value));
    this.coarseNow = signal(this.now.peek());
    this.onNavigate = options.onNavigate;
    this.conversationTabRecord = options.conversationTabRecord;
    this.insights = new Insights(this.ops, {
      observeUsageTransport: notify => this.data.observePageTransport(notify),
      nowMs: this.nowMs,
      retentionGeneration: () => this.source.retentionChanged.peek(),
      offsetMinutes: options.offsetMinutes ?? (() => -new Date(this.nowMs()).getTimezoneOffset()),
    });
    let index = this.source.indexChanged.peek();
    this.disposers.push(effect(() => {
      const next = this.source.indexChanged.value;
      if (next === index) return;
      index = next;
      untracked(() => this.insights.indexChanged());
    }));
    let retention = this.source.retentionChanged.peek();
    this.disposers.push(effect(() => {
      const next = this.source.retentionChanged.value;
      if (next === retention) return;
      retention = next;
      untracked(() => this.insights.retentionChanged());
    }));
    this.t = computed(() => translator(this.lang.value));
    this.pairingTool = new Pairing(this.nowMs);
    this.pairing = this.pairingTool.view;
    this.appRequests = new AppRequests(this.ops, () => this.source.owner.peek(), () => this.t.peek(), thread => this.openThread(thread));
    this.storageConsult = new AppRequests(this.ops, () => this.source.owner.peek(), () => this.t.peek(), thread => this.openThread(thread));
    this.appRequestState = this.appRequests.view;
    this.branches = new Branches(this.ops, this.source.retainedBudget, () => { const owner = this.source.owner.peek(); return owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined; }, () => this.selectedId.peek(), () => this.source.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW), () => {
      const owner = this.source.owner.peek();
      return owner.state === "connected" ? owner.info.operation_epoch ?? undefined : undefined;
    }, () => branchScope(this.source.sidebarOwner.peek(), this.source.ownerDataDir.peek()));
    this.branchCompare = new BranchCompare(this.ops, this.source.ownerContext);
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const route = this.route.value;
      const connected = owner.state === "connected";
      const id = connected ? owner.info.instance_id : undefined;
      // Choosing a message (route nodeId) keeps the comparison; another Thread or data directory starts over, and a
      // lost or new instance of the same directory only pauses its reads (Studio issue 651).
      const scope = branchScope(this.source.sidebarOwner.value, this.source.ownerDataDir.value);
      this.branchCompare.context(JSON.stringify([scope, route.view, route.threadId]), connected && this.source.connection.value === "open" && !!id && route.view === "branches" && this.source.capabilities.value.includes(CAPABILITY_HISTORY_WINDOW));
    }));
    this.senderTitles = new SenderTitles(this.ops, this.ownerContext, this.source.retainedBudget);
    this.config = new ConfigEditor(this.ops, { observePageTransport: notify => this.source.observePageTransport(notify),
      readable: () => this.source.availability.peek() === "connected" && this.source.capabilities.peek().includes(CAPABILITY_CONFIG) }, () => this.t.peek());
    this.disposers.push(() => this.config.dispose());
    this.ops.onConfigWrite = fields => this.config.trackConfigWrite(fields);
    this.disposers.push(() => { this.ops.onConfigWrite = undefined; });
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
      const settingsOwner = (owner.state === "connected" && instance && owner.info.operation_epoch
        && this.source.connection.value === "open" ? { instance, epoch: owner.info.operation_epoch } : undefined);
      this.config.observeAgentOwner(this.source.coreManagement.value ? settingsOwner : undefined);
      untracked(() => this.config.observeSettingsOwner(this.source.capabilities.peek().includes(CAPABILITY_CONFIG) ? settingsOwner : undefined));
      if (instance) untracked(() => this.config.observeInstance(instance));
    }));
    this.disposers.push(effect(() => {
      if (this.source.configChanged.value > 0 && this.source.capabilities.peek().includes(CAPABILITY_CONFIG)) {
        untracked(() => void this.config.configChanged());
      }
    }));
    this.setup = new ConnectionSetup(this.ops, () => this.t.peek());
    this.embedding = new EmbeddingSetup(this.ops, this.setup, () => this.t.peek());
    this.ownSendHolds = new RetainedMap(this.source.retainedBudget);
    this.receivedAsks = new RetainedMap(this.source.retainedBudget, undefined, true);
    this.apps = new AppsModel(this.ops, this.source, () => this.t.peek());

    this.sidebarRow = projectThread;
    this.pendingCount = computed(() => countFromCut({ loaded: this.pending.loaded?.value, complete: this.pending.complete?.value }, this.pending.items.value.length));
    this.connection = this.source.availability;
    this.picker = new ModelPicker(this.source, this.config, { route: this.route, handle: this.handle, selected: this.selectedId });
    this.modelPicker = this.picker.view;
    const settingsSession = computed(() => this.route.value.view === "settings" || (this.route.value.view === "setup" && this.route.value.step === "share")
      || this.modelPicker.value.open);
    // The open Conversation reads its connection's kind from the same snapshot (#601).
    const conversationShown = computed(() => this.route.value.view === "conversation" && this.selectedId.value !== undefined);
    const readable = computed(() => this.connection.value === "connected" && this.source.capabilities.value.includes(CAPABILITY_CONFIG));
    this.disposers.push(effect(() => {
      const session = settingsSession.value, conversation = conversationShown.value, canRead = readable.value;
      untracked(() => {
        if (!session) this.config.leave();
        if ((session || conversation) && canRead) this.config.ensure();
      });
    }));
    this.details = computed(() => this.handle.value?.detail.value.value);
    // The selected Thread's row by its ID: a commit of another Thread notifies neither it nor the work (Studio issue 612).
    const selectedRows = rowsOf(this.source, () => { const id = this.selectedId.value; return id === undefined ? [] : [id]; });
    this.selectedRow = computed(() => {
      const id = this.selectedId.value;
      return id === undefined ? undefined : selectedRows.value.get(id);
    });
    this.work = computed(() => {
      const handle = this.handle.value;
      const connected = this.source.owner.value.state === "connected" && this.connection.value === "connected";
      // The model step is placed by the Thread's row; the connection blocks actions, not rows (#603).
      const modelStep = this.selectedRow.value?.summary.activity === "awaiting_model"
        ? { model: handle?.detail.value.value?.model ?? undefined } : undefined;
      return threadWork({ read: handle?.work.value, shells: handle?.panelReads.shellRows.value ?? new Map(), shellSummary: this.t.value("output.shellSummary"),
        savedMessageIds: handle && this.acceptedSavedMessageIds(handle.context), messageBodies: handle?.workBodies.value, connected, modelStep });
    });
    this.selectedTitle = computed(() => this.selectedRow.value?.summary.title ?? this.details.value?.title);
    this.conversation = computed(() => {
      const historyWindow = this.longReader.value;
      return historyWindow ? materializeHistoryPresentation(historyWindow.rangeItems(), this.shells.value, historyWindow.acceptedView.peek().revision ?? 0).rows : [];
    });
    const marks = observeHistoryBranchMarks(this.source, this.ops, this.route, this.handle, this.longReader);
    this.rowMarks = marks.value;
    this.disposers.push(marks.close);
    this.context = computed(() => {
      const details = this.details.value;
      return contextFacts(details, details && this.config.connectionKind(details.connection));
    });
    // The open Thread's own facts: its row-cache activity (read by ID, in the list or not), its execution
    // image, and thread.get. The merged attention mark is not consulted: an open question must not hide recovery.
    this.controls = computed(() => {
      const threadId = this.selectedId.value;
      if (threadId === undefined) return undefined;
      // thread.get is evidence only where this tab reads it: the open Thread's handle. Without one, the summary alone.
      const handle = this.handle.value;
      const detail = handle && handle.context.threadId === threadId ? handle.detail.value.value ?? "reading" : undefined;
      return threadControls({ threadId, summary: this.selectedRow.value?.summary, execution: this.selectedExecution.value, detail, ownerId: this.connectedOwnerId.value });
    });
    this.recovery = computed(() => this.controls.value?.recovery);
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
    this.listHandle = this.source.trackThreadList();
    this.disposers.push(effect(() => {
      const directory = this.source.ownerDataDir.value;
      if (directory === undefined || directory === this.tabDirectory) return;
      untracked(() => batch(() => {
        this.tabDirectory = directory;
        if (this.selection.peek().deletedFallback) this.selection.value = { ...this.selection.peek(), deletedFallback: undefined };
        this.deletedTabIds.value = new Set();
        const saved = this.conversationTabRecord?.read(directory);
        this.tabs.value = saved;
        if (saved) this.changeRoute(this.route.peek());
      }));
    }));
    this.disposers.push(effect(() => this.syncOpenThread()));
    this.disposers.push(effect(() => {
      if (!this.tabs.value) return;
      const handle = this.handle.value;
      const error = handle?.detail.value.error;
      if (handle && error?.kind === "owner" && error.code === "thread_not_found")
        untracked(() => this.onThreadSetDeleted([handle.threadId]));
    }));
    this.disposers.push(effect(() => {
      const id = this.route.value.view === "conversation" ? this.selectedId.value : undefined;
      const owner = this.source.owner.value;
      const open = this.source.connection.value === "open";
      if (open && (id === undefined || owner.state === "connected" && owner.info.capabilities.includes("events.thread_execution"))) {
        untracked(() => this.source.selectExecution(id));
      }
    }));
    this.trackSidebarRead();
    // Pending-reply detail admits the first lease; transient detail changes do not release it.
    const replyHandle = computed(() => {
      const handle = this.handle.value;
      if (!handle || this.route.value.view !== "conversation") return;
      return this.details.value?.pending_replies || handle.panelReads.replies.owed_by.peek().loaded || handle.panelReads.replies.asked_by.peek().loaded ? handle : undefined;
    });
    this.disposers.push(effect(() => {
      const handle = replyHandle.value;
      if (handle) return untracked(() => handle.panelReads.replies.observe(handle.context));
    }));
    this.disposers.push(effect(() => {
      const detail = this.panelDetail.value;
      const route = this.route.value;
      if (route.view !== "conversation" || detail?.kind !== "human-question") return;
      untracked(() => this.pending.handoff?.(detail.id));
      return () => {
        if (this.route.peek().view !== "inbox" && this.pending.exact?.peek()?.id === detail.id) this.pending.keepHandoff?.(undefined);
      };
    }));
    this.disposers.push(effect(() => this.settlePanelOperations()));
    this.disposers.push(effect(() => this.syncWindow()));
    this.observeOwnHolds();
    this.observeOwnSendCancellation();
    this.observeReceivedAsks();
    const mirror = this.reloadCopy;
    // The copy follows page memory; it writes only once this page bound a data directory and read its copy (#650).
    if (mirror) this.disposers.push(effect(() => {
      const directory = this.source.ownerDataDir.value;
      const values = localCopyValues(this.pageDrafts.all(), this.ownSends.value, this.pending.drafts?.value);
      untracked(() => mirror.sync(directory === undefined ? undefined : localCopyScope(directory), values));
    }));
    this.disposers.push(effect(() => {
      const connection = this.source.ownerConnection.value;
      if (connection?.identity === "moved") {
        this.bandFeedback.peek().reset();
        this.threadDelete.reset();
      // Core reachable again in the same data directory: the unconfirmed delete is asked once (#666).
      } else if (connection) untracked(() => this.threadActions.value.checkUnconfirmed());
    }));
    let ownerConnection: number | undefined;
    this.disposers.push(effect(() => {
      this.source.owner.value; // Redraw held actions on disconnect as well as on connect.
      const connection = this.source.ownerConnection.value;
      const fresh = connection && connection.serial !== ownerConnection;
      if (fresh) ownerConnection = connection.serial;
      untracked(() => {
        this.branches.overConnection(fresh ? connection.identity : undefined);
        if (fresh) this.draftsOverConnection(connection.identity);
      });
    }));
    this.disposers.push(effect(() => {
      this.route.value; this.selectedId.value;
      // An accepted record whose Thread is not shown ends at once: History has it. Every other record stays (#618).
      untracked(() => {
        const gone = this.ownSends.peek().filter(row => row.state === "accepted" && !this.threadShown(row.thread));
        if (!gone.length) return;
        this.releaseOwnSends(gone.map(ownSendKey));
        this.ownSends.value = this.ownSends.peek().filter(row => !gone.includes(row));
      });
    }));
    // A new owner snapshot starts a sender scope; the window it finds open is not read again until it changes.
    let senderOwnerGeneration = 0;
    const senderOwner = computed(() => {
      const owner = this.source.owner.value;
      const win = this.longReader.peek();
      return { owner, generation: ++senderOwnerGeneration, oldWindow: win as unknown, oldVersion: win?.version.peek() ?? 0 };
    });
    // The sender IDs the page names. Rows are not read here, so a commit of a Thread walks no window (Studio issue 612).
    const senderNames = computed(() => {
      const { owner, generation, oldWindow, oldVersion } = senderOwner.value;
      const h = this.handle.value;
      const route = this.route.value;
      const connected = this.source.connection.value === "open" && owner.state === "connected" && typeof owner.info.instance_id === "string" && owner.info.instance_id !== "";
      const page = this.senderPage.value;
      const reply = this.selectedReply.value;
      const detailIds = reply ? [reply.sender.thread_id, reply.recipient.kind === "thread" ? reply.recipient.thread_id : undefined]
        .filter((id): id is string => typeof id === "string") : [];
      const win = this.longReader.value;
      if (win) win.version.value;
      const items = win ? (win === oldWindow && win.version.peek() === oldVersion ? [] : win.rangeItems()) : [];
      const ids: string[] = [];
      for (const item of items) { const fact = senderFact(item.provenance?.sender); if (fact.kind === "model") ids.push(fact.threadId); }
      for (const row of this.replyPages.owed_by.value.items) if (row.sender.kind === "model" && row.sender.thread_id) ids.push(row.sender.thread_id);
      const scope = connected && h && route.view === "conversation" ? JSON.stringify([generation, owner.info.instance_id, route.view, h.threadId, page]) : undefined;
      return { scope, ids, detailIds };
    });
    // Titles come from the named rows only (Studio issues 587, 612); another data directory clears them, the same one keeps its rows.
    const senderRows = rowsOf(this.source, () => { const { ids, detailIds } = senderNames.value; return [...ids, ...detailIds]; });
    this.disposers.push(effect(() => {
      const { scope, ids, detailIds } = senderNames.value;
      const rows = senderRows.value;
      untracked(() => this.senderTitles.update(scope, ids, [...rows.values()].map(row => row.summary), detailIds));
    }));
    this.disposers.push(effect(() => {
      if (!this.longReader.value) this.retainToolState(this.conversation.value);
    }));
    this.disposers.push(bindRouteTools({
      route: this.route, connection: this.connection, data: this.source, selectedThreadContext: this.selectedThreadContext,
      setup: this.setup, embedding: this.embedding, insights: this.insights, apps: this.apps, branches: this.branches,
      navigate: route => this.navigate(route),
    }));
    this.disposers.push(effect(() => {
      const h = this.handle.value;
      const active = this.route.value.view === "conversation";
      if (!h) return;
      untracked(() => h.setWorkActive(active));
      return () => untracked(() => h.setWorkActive(false));
    }));
    this.shellActivity.bind(this.disposers);
    this.source.start();
  }

  private readonly receivedAsks: RetainedMap<string, RetainedReceivedAsk>;

  receivedAsk(id: string, history: MessageProvenance | undefined): MessageProvenance | undefined {
    const handle = this.handle.value;
    const owner = this.source.owner.value;
    const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
    const cached = handle && instance ? this.receivedAsks.get(JSON.stringify([instance, handle.threadId, id])) : undefined;
    return acceptedReceivedAsk(history, cached) ?? history;
  }

  private readonly trimAsk = signal<{ instance: string; thread: string; id: string; settle: (value: TrimAskSettlement) => void }>();

  observeTrimAsk(instance: string, thread: string, id: string, settle: (value: TrimAskSettlement) => void): () => void {
    const interest = { instance, thread, id, settle };
    this.trimAsk.value = interest;
    return () => { if (this.trimAsk.peek() === interest) this.trimAsk.value = undefined; };
  }

  private observeReceivedAsks(): void {
    const rows = this.receivedAsks;
    const save = (key: string, row: RetainedReceivedAsk) => rows.set(key, row, retainedReceivedAskBytes(key, row));
    let factOwner: string | undefined;
    this.disposers.push(() => rows.clear());
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      if (instance !== factOwner) { factOwner = instance; rows.clear(); }
      const handle = this.handle.value;
      const reader = this.longReader.value;
      const epoch = handle?.liveEpochSignal.value;
      if (!handle || !instance) return;
      const keyOf = (id: string) => JSON.stringify([instance, handle.threadId, id]);
      const settled = signal(0);
      const visited = new Set<string>();
      let lastTick = handle.historyTick.peek();
      let lastChange = this.source.trimReviewChange.peek();
      let lastInterest: typeof this.trimAsk.value;
      let dirty = false;
      let remaining: string[] = [];
      let pending: { key: string; cancel: Cancel } | undefined;
      const cancelPending = () => {
        pending?.cancel.cancel();
        pending = undefined;
      };
      const stop = effect(() => {
        const snapshot = reader?.acceptedView.current;
        const interest = this.trimAsk.value;
        const tracked = interest?.instance === instance && interest.thread === handle.threadId ? interest : undefined;
        const explicitKey = tracked ? keyOf(tracked.id) : undefined;
        const change = this.source.trimReviewChange.value;
        if (change !== lastChange) {
          lastChange = change;
          if (tracked && (!change.ids || change.ids.includes(tracked.thread))) dirty = true;
        }
        if (tracked !== lastInterest) {
          if (lastInterest && pending?.key === keyOf(lastInterest.id)) cancelPending();
          lastInterest = tracked;
          if (explicitKey) visited.delete(explicitKey);
        }
        const tick = handle.historyTick.value;
        if (tick !== lastTick) { lastTick = tick; dirty = true; }
        settled.value;
        const connected = this.source.connection.value === "open";
        const measured = reader?.measuredRequestNodes;
        const visibleIds = snapshot && reader?.acceptedView.isCurrent(snapshot) && measured?.generation === snapshot.generation
          ? measured.ids : undefined;
        const eligible = visibleIds || explicitKey ? new Map<string, string>() : undefined;
        if (snapshot?.disposed) rows.select(new Set());
        if (eligible) {
          const pins = new Set<string>();
          const updates: [string, ReceivedAsk][] = [];
          if (tracked && explicitKey) {
            pins.add(explicitKey);
            eligible.set(explicitKey, tracked.id);
          }
          for (const row of visibleIds ? snapshot?.rows ?? [] : []) {
            const id = row.node_id;
            if (!id || !visibleIds?.has(id) || row.provenance?.message?.expect_reply !== true) continue;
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
        if (snapshot?.disposed || !connected || (pending && eligible && !eligible.has(pending.key))) cancelPending();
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
          const exact = key === explicitKey ? tracked : undefined;
          const current = () => !cancel.cancelled && pending?.cancel === cancel && handle.liveEpoch() === epoch;
          void (async () => {
            const out = await this.ops.messageReceipt(handle.context, id, { cancel, ...(exact ? { selectedInstance: instance } : {}) });
            if (!current()) return;
            const fact = out.ok ? out.value.receivedAsk : undefined;
            const prior = rows.peek(key);
            if (fact && (!prior || !isTerminalAsk(prior.fact))) save(key, { fact, exact: true });
            let outcome: TrimAskSettlement | undefined;
            if (exact && this.trimAsk.peek() === exact) {
              if (!out.ok) outcome = { kind: "failed", error: out.error };
              else if (!fact) outcome = { kind: "failed", error: { kind: "invalid_response", diagnosticText: "Core returned no matching Ask receipt" } };
              else if (fact.reply_state === "ignored" || fact.reply_state === "cancelled") outcome = { kind: "closed" };
              else if (fact.reply_state === "replied") {
                const body = await this.ops.askReplyBody(handle.context, fact.reply_node_id, instance, cancel);
                if (!current() || this.trimAsk.peek() !== exact) return;
                outcome = body.ok ? { kind: "answered", text: body.value.text, partial: !!body.value.next_cursor }
                  : { kind: "failed", error: body.error };
              }
            }
            if (!current()) return;
            pending = undefined;
            batch(() => {
              if (outcome && exact && this.trimAsk.peek() === exact) {
                this.trimAsk.value = undefined;
                exact.settle(outcome);
              }
              settled.value = settled.peek() + 1;
            });
          })();
        }
      });
      return () => {
        stop();
        cancelPending();
        rows.select(new Set());
      };
    }));
  }

  private observeOwnSendCancellation(): void {
    this.disposers.push(effect(() => {
      const handle = this.handle.value;
      const owner = this.source.owner.value;
      if (!handle || this.route.value.view !== "conversation" || owner.state !== "connected" || !owner.info.instance_id) return;
      const instance = owner.info.instance_id;
      const asked = new WeakMap<OwnSend, object>();
      const cancel = new Cancel();
      const stop = effect(() => {
        const work = handle.work.value;
        const rows = this.ownSends.value;
        const page = work.value;
        if (!page || work.stale || work.error) return;
        // Either the held acknowledgement or the Work page can arrive first. Omission only asks for exact proof.
        for (const row of rows) {
          if (row.thread !== handle.threadId || row.state !== "accepted" || !row.heldAtAcceptance || !row.messageId
            || asked.get(row) === page || page.items.some(item => item.kind === "message" && item.message_id === row.messageId)) continue;
          asked.set(row, page);
          void this.ops.messageReceipt(handle.context, row.messageId, { cancel, selectedInstance: instance }).then(out => {
            if (cancel.cancelled || this.handle.peek() !== handle || this.source.owner.peek() !== owner || !this.ownSends.peek().includes(row)) return;
            if (out.ok ? out.value.delivery_status === "cancelled" : out.error.kind === "owner" && out.error.code === "target_unavailable") this.endSend(row);
          });
        }
      });
      return () => { stop(); cancel.cancel(); };
    }));
  }

  private observeOwnHolds(): void {
    const selected = computed(() => this.route.value.view === "conversation" ? this.handle.value : undefined);
    this.disposers.push(effect(() => {
      const handle = selected.value;
      const owner = this.source.owner.value;
      const connected = owner.state === "connected" && this.source.connection.value === "open";
      if (!handle || !connected) return;
      let sequence = -1;
      let acceptedIds = new Set<string>();
      let latestIds: ReadonlySet<string> = new Set();
      let request: Cancel | undefined;
      let needsBaseline = true;
      const uncoveredSends = new Set<string>();
      const retainProofs = (facts: ReadonlyMap<string, MessageHeldBy | null> | undefined,
        accepted: ReadonlySet<string>, pending: readonly { id: string }[]) => {
        if (!facts) return undefined;
        const relevant = new Set([...latestIds, ...accepted, ...pending.map(row => row.id)]);
        return [...facts.keys()].some(id => !relevant.has(id))
          ? new Map([...facts].filter(([id]) => relevant.has(id)))
          : facts;
      };
      const adopt = (cut: PendingHoldCut) => {
        if (cut.sequence <= sequence) return false;
        sequence = cut.sequence;
        latestIds = new Set(cut.items.keys());
        const previous = this.ownHoldProjection.peek()?.facts;
        const facts = new Map(cut.complete ? undefined : retainProofs(previous, acceptedIds, this.work.peek().pending));
        for (const [id, held] of cut.items) {
          facts.set(id, held);
          uncoveredSends.delete(id);
        }
        this.ownHoldProjection.value = { context: handle.context, facts };
        return true;
      };
      const reconcile = () => {
        if (request || (!needsBaseline && !uncoveredSends.size)) return;
        // Consume this read's demand once. A later loss needs another qualified cut,
        // and a later send is covered only if the running read proves its exact ID.
        needsBaseline = false;
        uncoveredSends.clear();
        const cancel = request = new Cancel();
        void this.ops.pendingHoldCut(handle.context, cancel).then(result => {
          if (cancel.cancelled || request !== cancel) return;
          request = undefined;
          if (result.ok) adopt(result.value);
          reconcile();
        });
      };
      const unregister = this.source.observePendingHold(handle.threadId, cut => {
        if (cut) {
          if (adopt(cut) && cut.complete) needsBaseline = false;
        } else {
          needsBaseline = true;
          reconcile();
        }
      });
      const stop = effect(() => {
        const nextIds = new Set(this.acceptedSends.value.flatMap(row =>
          row.thread === handle.threadId && row.messageId ? [row.messageId] : []));
        const facts = this.ownHoldProjection.peek()?.facts;
        const retained = retainProofs(facts, nextIds, this.work.value.pending);
        if (retained && retained !== facts) {
          this.ownHoldProjection.value = { context: handle.context, facts: retained };
        }
        for (const id of uncoveredSends) if (!nextIds.has(id)) uncoveredSends.delete(id);
        for (const id of nextIds) if (!acceptedIds.has(id) && !facts?.has(id)) uncoveredSends.add(id);
        acceptedIds = nextIds;
        reconcile();
      });
      return () => {
        stop();
        unregister();
        request?.cancel();
        this.ownHoldProjection.value = undefined;
      };
    }));
  }

  dispose(): void {
    // A page that ends is not the person clearing what they typed: its copy stays for the next page (#650).
    this.reloadCopy?.suspend();
    this.bandFeedback.peek().reset();
    this.threadDelete.reset();
    this.releaseOwnSends();
    this.config.leave();
    this.emptyPanelReads.close();
    this.panelOperations.value = new Map();
    this.panel.close();
    this.picker.dispose();
    this.senderTitles.close();
    this.branchCompare.leave();
    this.branches.dispose();
    this.insights.dispose();
    this.pending.close?.();
    // Stop model effects before reader retirement invalidates their accepted-view dependencies.
    for (const d of this.disposers) d();
    this.disposers = [];
    this.releaseConversationReader(false);
    this.cancelThreadReads();
    this.apps.leaveCatalogue();
    this.listHandle?.close();
    this.listHandle = undefined;
    this.handle.value?.close();
    this.selection.value = { ...this.selection.peek(), active: undefined };
    this.source.stop();
  }

  /** A display tick for ages and elapsed time. Not a data read. */
  tick(): void {
    const now = this.nowMs();
    this.now.value = now;
    if (now - this.coarseNow.peek() >= COARSE_TICK_MS) this.coarseNow.value = now;
  }

  // ---- navigation ----

  /** The location changed from outside (a link, the back button). */
  applyRoute(route: Route): void {
    // Both popstate and hashchange may report the same replay.
    this.changeRoute(route);
  }

  private setTabs(tabs: ConversationTabs | undefined): void {
    const before = this.tabs.peek();
    if (before === tabs) return;
    this.tabs.value = tabs;
    for (const id of before?.ids ?? []) if (!tabs?.ids.includes(id)) forgetReadingPlace(this.source.reads, id);
    const deleted = this.deletedTabIds.peek();
    const retained = new Set([...deleted].filter(id => tabs?.ids.includes(id)));
    if (retained.size !== deleted.size) this.deletedTabIds.value = retained;
    if (this.tabDirectory !== undefined) this.conversationTabRecord?.write(this.tabDirectory, tabs);
  }

  private changeRoute(route: Route): boolean {
    return batch(() => {
      const next = revealConversationAddress(this.tabs.peek(), route);
      this.setTabs(next.tabs);
      return this.tryRoute(next.route);
    });
  }

  conversationTabAct(act: TabAct): void {
    if (this.route.peek().view !== "conversation" || (act.kind === "place" && !this.canPlaceConversationTab(act.id)) ||
      (act.kind === "reveal" && this.deletedTabIds.peek().has(act.id))) return;
    const before = this.tabs.peek(), id = this.selectedId.peek();
    const after = reduceConversationTabs(before, id, act);
    if (!after || before === after) return;
    batch(() => {
      if (after.ids.length === 1 && this.tabDeleted(after.selected)) {
        this.leaveDeletedArrangement(after.selected, this.deletedTabIds.peek());
        return;
      }
      this.setTabs(after);
      if (after.selected === id) return;
      const route: Route = { view: "conversation", threadId: after.selected };
      this.tryRoute(route);
      this.onNavigate?.(formatRoute(route), route, act.kind === "close" ? "replace" : "push");
    });
  }

  retryConversationOpen(): void {
    const route = this.route.peek();
    if (route.view !== "conversation" || !this.tabs.peek() || this.selectedTabDeleted.peek()) return;
    const open = this.conversationOpen.peek();
    if (open.kind === "detail-refused") open.handle.retryRead("thread");
    else if (open.kind === "watch-refused" && route.threadId) this.activateThread(route.threadId);
  }

  private tryRoute(route: Route): boolean {
    return batch(() => {
      const current = this.selection.peek().route;
      if (route.view === "enrolled" && current.view === "enrolled" && route.threadId === current.threadId && route.endpoint === current.endpoint) return true;
      const id = requestedOpen(this.selection.peek(), route);
      const tabTarget = route.view === "conversation" ? this.tabs.peek() : undefined;
      if (tabTarget) {
        if (current.view === "conversation" && current.threadId === route.threadId) return true;
      } else if (id && !this.activateThread(id)) return false;
      const next = applySelectionRoute(this.selection.peek(), route);
      if (next.clearFocus) {
        this.pendingSettingFocus.value = undefined;
        this.bandFeedback.peek().dismiss();
      }
      this.pending.keepHandoff?.(route.view === "inbox" ? route.messageId : undefined);
      this.selection.value = next.state;
      if (tabTarget && id) {
        const active = next.state.active?.handle.threadId;
        this.retireActiveConversation(active !== undefined && tabTarget.ids.includes(active) && !this.tabDeleted(active));
      }
      return true;
    });
  }

  /** An accepted exact set can retire local conversation state, but only owner events refresh the list. */
  onThreadSetDeleted(ids: readonly string[]): void {
    const deleted = new Set(ids);
    const active = this.selectedId.peek();
    // Deleted from this page: every record of those Threads ends and their drafts go (#618).
    const gone = this.ownSends.peek().filter(row => deleted.has(row.thread));
    batch(() => {
      if (gone.length) {
        this.releaseOwnSends(gone.map(ownSendKey));
        this.ownSends.value = this.ownSends.peek().filter(row => !gone.includes(row));
      }
      for (const thread of deleted) {
        this.pageDrafts.clear({ thread });
        forgetReadingPlace(this.source.reads, thread);
      }
      const tabs = this.tabs.peek();
      if (tabs) {
        const matched = tabs.ids.filter(id => deleted.has(id));
        if (!matched.length) return;
        const known = new Set([...this.deletedTabIds.peek(), ...matched]);
        this.deletedTabIds.value = known;
        if (tabs.ids.length === 1) this.leaveDeletedArrangement(tabs.selected, new Set([...known, ...deleted]));
        else if (known.has(tabs.selected)) this.retireActiveConversation(false);
        return;
      }
      if (active && deleted.has(active)) this.applyDeletionFallback(active, deleted);
    });
  }

  private leaveDeletedArrangement(thread: string, deleted: ReadonlySet<string>): void {
    this.setTabs(undefined);
    this.retireActiveConversation(false);
    this.applyDeletionFallback(thread, deleted);
  }

  private applyDeletionFallback(thread: string, deleted: ReadonlySet<string>): void {
    const fallback = untracked(() => firstSidebarThread(this.data, deleted) ?? undefined);
    const next = deleteSelection(this.selection.peek(), thread, deleted, fallback)!;
    this.selection.value = next.state;
    if (next.route) this.navigate(next.route);
  }

  navigate(route: Route): void {
    if (this.changeRoute(route)) {
      const chosen = this.route.peek();
      this.onNavigate?.(formatRoute(chosen), chosen, "push");
    }
  }

  openInboxQuestion(id: string): void {
    this.pending.handoff?.(id);
    this.navigate({ view: "inbox", messageId: id });
  }

  openSentQuestionInInbox(id: string): void {
    const detail = this.panelDetail.peek();
    const context = this.handle.peek()?.context;
    if (this.route.peek().view !== "conversation" || detail?.kind !== "reply" || detail.replySide !== "asked_by"
      || detail.id !== id || !context || context.owner !== this.source.ownerContext) return;
    const page = this.replyPages.asked_by.peek();
    if (!page.loaded || page.context?.owner !== context.owner || page.context.threadId !== context.threadId) return;
    const row = page.items.find(item => item.message_id === id);
    if (!row || row.recipient.kind !== "name" || row.recipient.name !== "human") return;
    this.pending.handoff?.(id, { context, row });
    this.navigate({ view: "inbox", messageId: id });
  }

  navigateToSettingFocus(route: Route, settingId: string): void {
    batch(() => {
      this.pending.keepHandoff?.(undefined);
      this.pendingSettingFocus.value = settingId;
      this.selection.value = { ...this.selection.peek(), route };
      this.onNavigate?.(formatRoute(route), route, "push");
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
    if (this.selectedId.peek() === threadId && this.source.connection.peek() === "open"
      && this.source.capabilities.peek().includes("events.thread_execution")) this.source.selectExecution(threadId, true);
  }

  private releaseConversationReader(remember = true): void {
    const reader = this.longReader.peek();
    batch(() => {
      this.readerThread = undefined;
      this.shellScan = undefined;
      this.longReader.value = undefined;
      reader?.dispose(remember);
    });
  }

  /** One reader per open Thread while the Conversation shows and the owner has the positional read. */
  private syncWindow(): void {
    const h = this.tabs.value ? this.admittedConversation.value : this.handle.value;
    const selected = this.route.value.view === "conversation" && h !== undefined;
    const cur = this.longReader.peek();
    if (cur && (!selected || this.readerThread !== h?.threadId)) this.releaseConversationReader();
    if (!selected || !h) return;
    // Live epoch qualifies reads, not the selected Thread's mounted History.
    h.liveEpochSignal.value;
    if (this.historySupport !== "supported") {
      cur?.pauseOwner();
      return;
    }
    const readerForSelection = this.longReader.peek();
    if (readerForSelection?.resumeOwner(h)) {
      this.readerTick = h.historyTick.value;
      return;
    }
    if (!this.longReader.peek()) {
      this.readerThread = h.threadId;
      this.readerTick = h.historyTick.peek();
      const scheduler = this.scheduler;
      const reader: ConversationWindow = new ConversationWindow({ read: (args, cancel) => {
        if (!this.source.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT)) return h.readWindow(args, cancel);
        const ids = this.shownSends.peek().flatMap(row => row.thread === h.threadId ? [row.operationId] : []);
        const snapshot = reader.acceptedView.peek();
        const terminal_reply_id = snapshot.outstandingReplyId;
        return h.readWindow({ ...args, include_placement: true, outstanding_operation_ids: ids, terminal_reply_id }, cancel);
      } }, {
        ownerPlacement: () => this.source.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT),
        historyImages: () => this.source.capabilities.peek().includes(HISTORY_IMAGE_CAPABILITY),
        bodyStore: this.retainedBodies, budget: this.source.retainedBudget, cache: h.readCache, scope: h.threadId,
        setTimer: (callback, ms) => scheduler.timeout(callback, ms),
      });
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
    const offered = tickChanged ? h.takeHistoryOffer() : undefined;
    const applied = offered !== undefined && untracked(() => reader.applyHistoryImage(offered));
    this.composeWindowDisplay(reader, h);
    this.retainReaderToolState(reader);
    if (tickChanged && !applied && this.longReader.peek() === reader && this.handle.peek() === h) reader.changed();
  }

  private windowConversationSource(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[]) {
    const scope = HISTORY_SCOPE;
    const capability = reader.acceptedView.currentCapability;
    const lifetime = handle.liveEpoch();
    const current = () => this.handle.peek() === handle
      && handle.liveEpoch() === lifetime && reader.acceptedView.currentCapability === capability;
    const records = replacement ?? handle.handoff.value;
    const cohort = this.shownSends.value.filter(row => row.thread === handle.threadId);
    const identity = createConversationIdentity({ scope, rows: snapshot.rows, revision: snapshot.revision, records, current: current() }, cohort);
    return { scope, current, records, cohort, identity };
  }

  private captureWindowConversation(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[], retiring?: ReadonlySet<string>) {
    const { scope, current, records, cohort, identity } = this.windowConversationSource(reader, handle, snapshot, replacement);
    const input = captureConversationInput(snapshot, { scope, threadId: handle.threadId, records, current, retiring });
    const decide = (projection: typeof input.projection, matched?: ReturnType<typeof ownSendPresentation>["deferredInputs"]) =>
      ownSendPresentation(current() ? cohort : [], snapshot.rows, input.liveTail ?? [], projection, snapshot.placement, snapshot.ownerPlacement, matched);
    const base = decide(input.projection);
    const projection = base.deferredInputs ? projectDeferredOwnInputs(input.projection, base.deferredInputs) : input.projection;
    const decision = base.deferredInputs ? decide(projection, base.deferredInputs) : base;
    return { ...input, identity, projection,
      decision: { cohortVersion: cohort, localRegion: decision },
      isCurrent: () => current() && (replacement !== undefined || handle.handoff.peek() === input.identity.records) };
  }

  private composeWindowDisplay(reader: ConversationWindow, handle: ThreadHandle): void {
    const snapshot = reader.acceptedView.peek();
    if (!reader.acceptedView.isCurrent(snapshot)) return;
    reader.refreshConversationInput(snapshot, () => this.windowConversationSource(reader, handle, snapshot).identity);
    const currentSnapshot = reader.acceptedView.peek();
    const tailComplete = currentSnapshot.total === 0 || currentSnapshot.range?.last === currentSnapshot.total - 1;
    const candidate = tailComplete ? latestAssistant(currentSnapshot.rows) : undefined;
    // The newest prose prefix, and every held reply the tail planner keeps until its body is complete.
    const demand = new Set(currentSnapshot.replyBodies);
    if (candidate?.node_id && bodyHydrates(candidate)) demand.add(candidate.node_id);
    for (const node of demand) {
      const key = HistoryBodies.key(node);
      // Body cleanup is not new demand. A later accepted-view observation can resume an abandoned prefix.
      const cached = reader.bodies.peek(key);
      if (reader.bodies.reads.has(key) || cached?.error || cached?.text !== undefined && cached.continuation === undefined) continue;
      void this.loadBody(node, { handle, reader, kind: "typed" });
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
    this.threadReads.cancel();
    this.threadReads = new Cancel();
    this.shellActivity.retireScope();
  }

  private syncOpenThread(): void {
    const id = this.selectedId.value;
    this.route.value;
    if (this.selectedTabDeleted.value || (this.tabs.peek() && this.selection.peek().error)) return;
    const next = syncSelection(this.selection.peek(), id);
    switch (next.kind) {
      case "pause":
        this.selection.value = next.state;
        this.shellActivity.releaseOutputWatches();
        next.handle.pause();
        this.cancelThreadReads();
        break;
      case "resume":
        this.selection.value = next.state;
        next.handle.resume();
        break;
      case "open": this.activateThread(next.id); break;
      case "remember": this.selection.value = next.state; break;
    }
  }

  private retireActiveConversation(remember: boolean): void {
    const selected = this.selection.peek();
    if (!selected.active) return;
    this.clearConversationBinding(selected.active.handle, remember);
    selected.active.handle.readCache.invalidate(selected.active.handle.threadId);
    this.selection.value = { ...selected, active: undefined };
  }

  private clearConversationBinding(handle: ThreadHandle | undefined, remember: boolean): void {
    this.cancelThreadReads();
    if (handle) {
      this.releaseConversationReader(remember);
      handle.close();
    }
    this.shellActivity.resetFacts();
    this.panel.reset();
    this.panelOperations.value = new Map();
    this.shellActivity.releaseOutputWatches();
    this.openToolGroups.value = new Set();
    this.toolStepChoices.value = new Map();
  }

  private activateThread(id: string): boolean {
    let ordinal = 0;
    const nextOrdinal = () => ++ordinal;
    const settled = settleOpen(this.selection.peek(), this.source.openThread(this.source.threadContext(id), nextOrdinal));
    if (settled.kind === "refused") {
      this.selection.value = settled.state;
      return false;
    }
    this.clearConversationBinding(settled.previous, true);
    this.selection.value = settled.state;
    return true;
  }

  // ---- reads on demand ----

  /** Read one message beyond its excerpt. On request only. */
  async loadBody(nodeId: string, expected?: { handle?: ThreadHandle; reader?: ConversationWindow; kind: "deferred" | "typed"; identity?: string }, panel?: HistoryBodies): Promise<void> {
    const handle = expected?.handle ?? this.handle.peek();
    const reader = expected !== undefined && Object.prototype.hasOwnProperty.call(expected, "reader") ? expected.reader : this.longReader.peek();
    const route = this.route.peek();
    const bodies = panel ?? reader?.bodies;
    if (!handle || !bodies || this.longReader.peek() !== reader || (!panel && reader && !reader.ownerReadReady)) return;
    const cacheKey = HistoryBodies.key(nodeId, expected?.identity);
    const position = { nodeId, ordinal: panel ? undefined : reader?.acceptedView.peek().rows.find(row => row.node_id === nodeId)?.selection?.ordinal };
    const tokens = bodies.reads;
    const set = (body: BodyState | undefined) => bodies.set(cacheKey, body);
    const autoQualified = () => {
      if (reader === undefined) return false;
      const snapshot = reader.acceptedView.peek();
      if (!reader.acceptedView.isCurrent(snapshot)) return false;
      if (snapshot.replyBodies?.includes(nodeId)) return true;
      if (snapshot.range?.last !== snapshot.total - 1) return false;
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
      if (expected?.handle === undefined) {
        existing.manualAuthorized = true;
        const reading = bodies.peek(cacheKey);
        if (reading?.loading && !reading.asked) set({ ...reading, asked: true });
      }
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
      set({ text: cached?.text, loading: true, error: undefined, continuation: cursor, ...(token.manualAuthorized && { asked: true as const }) });
      for (;;) {
        if (token.cancel.cancelled || !current() || !qualified() || tokens.get(cacheKey) !== token) return;
        const out = await this.ops.historyGet(handle.context, { node_id: nodeId, ...(cursor !== undefined && { cursor }) }, { cancel: token.cancel });
        if (token.cancel.cancelled || !current() || !qualified() || tokens.get(cacheKey) !== token) return;
        if (!out.ok) {
          if (out.error.kind !== "cancelled") set({ text: cursor === undefined ? undefined : text, loading: false, error: refusalWords(this.t.peek(), "read", out.error), continuation: cursor });
          return;
        }
        if (out.value.node_id !== nodeId) {
          set({ text: undefined, loading: false, error: "history body node mismatch" });
          return;
        }
        const next = text + out.value.text;
        const continuation = out.value.next_cursor;
        set({ text: next, loading: continuation !== undefined, error: undefined, continuation, ...(continuation !== undefined && token.manualAuthorized && { asked: true as const }) });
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

  /** A text that is not the composer's draft (Continue). */
  async send(text: string): Promise<boolean> {
    const threadId = this.selectedId.value;
    if (threadId === undefined || text.trim() === "") return false;
    return this.deliver(threadId, text);
  }

  /** The open send of a Thread, by default the shown one; an open send blocks Send only in its own Thread (#618). */
  private openSend(thread = this.selectedId.peek()): OwnSend | undefined { return this.ownSends.peek().find((row): row is OwnSend => row.thread === thread && isOpenSend(row)); }
  /** Conversation content, including a send presented outside the History tail. */
  conversationHasOwnSend(thread: string): boolean {
    return this.ownSends.value.some(row => row.thread === thread && shownSend(row) && !row.preparing);
  }
  ownSendTail(thread: string | undefined): readonly OwnSend[] {
    return this.shownSends.value.filter(row => row.thread === thread && ownSendAtTail(row));
  }
  ownSendPendingRows(thread: string | undefined): readonly OwnSend[] {
    return this.shownSends.value.filter(row => row.thread === thread && row.kind === "plain" && row.place === "pending");
  }
  /** Attachment dispatch still uses its draft/receipt footer rather than a plain-send outcome row. */
  attachmentFooterSend(thread: string | undefined): OwnSend | undefined {
    return [...this.shownSends.value].reverse().find(row => row.thread === thread && row.kind !== "plain"
      && (row.state === "unconfirmed" || !row.preparing && row.place === "pending"));
  }
  /** The record of a Thread that is not accepted: sending, unconfirmed, refused or its returned diagnosis. It shows only in its Thread. */
  ownSendIn(thread: string | undefined): OwnSendEntry | undefined {
    const rows = this.ownSends.value;
    return rows.find(row => row.thread === thread && isOpenSend(row))
      ?? [...rows].reverse().find(row => row.thread === thread && row.state !== "accepted");
  }
  /** Whether the conversation of this Thread is the one shown. */
  private threadShown(thread: string): boolean {
    return this.route.peek().view === "conversation" && this.selectedId.peek() === thread;
  }
  private setSend(previous: OwnSendEntry, next: OwnSendEntry | undefined): boolean {
    const rows = this.ownSends.peek();
    if (!rows.includes(previous)) return false;
    this.ownSends.value = next ? rows.map(row => row === previous ? next : row) : rows.filter(row => row !== previous);
    return true;
  }
  private endSend(record: OwnSendEntry): void {
    if (!this.ownSends.peek().includes(record)) return;
    this.releaseOwnSends([ownSendKey(record)]);
    this.setSend(record, undefined);
  }

  /**
   * A connection to the owner (#613, #618). Another data directory is other Threads: every record ends and every draft
   * goes. A new instance of the same directory keeps the drafts; an open send ends only by what Core saved, so the hook
   * offers each unconfirmed send to the one receipt path.
   */
  /**
   * Reads the reload copy of the connected data directory into page memory, once per activation of that directory
   * (#650). Nothing was typed in this activation yet: this runs in the step that binds the page's memory to it. The
   * admission of a typed entry applies: the retained budget of a send, the bound of the Inbox drafts.
   */
  private restoreCopy(): void {
    const directory = this.source.ownerDataDir.peek();
    if (!this.reloadCopy || directory === undefined) return;
    const entries = this.reloadCopy.activate(localCopyScope(directory));
    batch(() => {
      for (const [target, value] of entries) {
        const entry = restoredEntry(target, value);
        if (entry?.kind === "question") this.pending.editDraft?.(entry.question, entry.draft);
        if (entry?.kind !== "thread") continue;
        if (entry.text) this.pageDrafts.text({ thread: entry.thread }, entry.text);
        const send = entry.send;
        if (!send || this.ownSends.peek().some(row => row.thread === send.thread || row.operationId === send.operationId)) continue;
        const release = this.ownSendHolds.pin(send.operationId);
        if (!this.ownSendHolds.set(send.operationId, release, ownSendCharge(send.thread, send.state === "returned" ? { failure: send.failure } : { text: send.text }))) {
          release();
          continue;
        }
        this.ownSends.value = [...this.ownSends.peek(), send];
      }
    });
  }

  private draftsOverConnection(identity: "first" | "replaced" | "moved" | undefined): void {
    if (identity === "moved") {
      this.pageDrafts.reset();
      this.releaseOwnSends();
      this.ownSends.value = [];
    }
    if (identity === "replaced") this.pageDrafts.rebind();
    // The page's memory is bound to a data directory here, so its reload copy is read here, once (#650).
    if (identity === "first" || identity === "moved") this.restoreCopy();
    if (this.source.owner.peek().state !== "connected") return;
    for (const row of this.ownSends.peek()) if (row.state === "unconfirmed") void this.checkSendReceipt(row);
  }

  /**
   * Core refused a send. A files or path draft is editable again. Plain text stays in its slot (#664),
   * including when a restored unresolved send settles in this page.
   */
  private refuseSend(record: OwnSend, failure: SendFailure): void {
    if (!this.ownSends.peek().includes(record)) return;
    batch(() => {
      this.settleSendDraft(record, "refused");
      if (record.kind !== "plain") this.returnSend(record, failure);
      else this.setSend(record, { ...record, state: "refused", failure });
    });
  }

  /** The text went back: the record becomes its diagnosis, and its charge becomes the diagnosis's (#618). */
  private returnSend(record: OwnSend, failure: SendFailure): void {
    const returned: ReturnedSend = { thread: record.thread, operationId: record.operationId, state: "returned", kind: record.kind, failure };
    const key = ownSendKey(record);
    const release = this.ownSendHolds.peek(key);
    // A diagnosis the page's retained budget cannot hold ends with the send; its text is already in the draft.
    if (!release || !this.ownSendHolds.set(key, release, ownSendCharge(record.thread, { failure }))) this.endSend(record);
    else this.setSend(record, returned);
  }

  /**
   * The one path that asks for a send's receipt (#613, #618): one question per operation and connection. An
   * inconclusive, failed or late answer leaves the send Unconfirmed, and Check outcome may ask again; an answer of an
   * earlier connection changes nothing.
   */
  checkSendReceipt(record = this.openSend()): Promise<boolean> {
    if (!record || record.state !== "unconfirmed" || !this.ownSends.peek().includes(record)) return Promise.resolve(false);
    const connection = this.source.ownerConnection.peek()?.serial;
    const key = `${connection}\u0000${record.operationId}`;
    const asked = this.receiptQuestions.get(key);
    if (asked) return asked;
    const question = this.ops.sendReceipt(record.operationId, record.thread).then(receipt => {
      if (!this.ownSends.peek().includes(record) || this.source.ownerConnection.peek()?.serial !== connection) return false;
      if (!receipt.ok) {
        if (receipt.error.kind === "not_applied") this.refuseSend(record, { message: refusalWords(this.t.peek(), "draft.submit", receipt.error) });
        return false;
      }
      this.publishOwnSend(record, receipt.value);
      return true;
    }).finally(() => this.receiptQuestions.delete(key));
    this.receiptQuestions.set(key, question);
    return question;
  }

  /** Plain path messages can replay their frozen request; managed attachment submit stays receipt-only. */
  canReplayPathSend(record = this.openSendShown()): boolean {
    const target = this.composerTarget();
    const path = this.pageDrafts.get(target).pathAttachment;
    // Only the instance that minted its ID can take it again; after that instance has ended Core refuses the ID (#613).
    const owner = this.source.owner.value;
    return !!target && !!record && this.ownSends.value.includes(record) && record.state === "unconfirmed" && record.kind === "path"
      && owner.state === "connected" && owner.info.instance_id === record.instance && target.thread === record.thread
      && !!path && path.key === record.draftKey && path.message.kind === "uncertain" && path.message.payload.command === "message.send";
  }

  replayPathSend(record = this.openSend()): Promise<boolean> {
    if (!record || !this.canReplayPathSend(record)) return Promise.resolve(false);
    return this.deliver(record.thread, record.text, record, this.composerTarget());
  }

  /** A plain send again: unconfirmed with its own ID, refused with a new one, both with its exact arguments (#618). */
  async resend(record = this.openSend()): Promise<boolean> {
    if (!record || !this.canResend(record)) return false;
    return this.deliver(record.thread, record.text, record);
  }

  /** Discard is the person's word and always ends the record (#618): plain text is dropped, never put back. */
  discardSend(record = this.openSend()): boolean {
    if (!record || !this.ownSends.peek().includes(record) || (record.state !== "unconfirmed" && record.state !== "refused")) return false;
    if (record.kind !== "plain" && record.state === "unconfirmed") {
      const target = { thread: record.thread }, owner = this.source.owner.peek();
      // With the instance it went to, Discard drops the draft too. Otherwise that instance may have ended without
      // taking it: Discard drops only the send, and the draft is editable again, never lost by it (#613).
      if (owner.state === "connected" && owner.info.instance_id === record.instance) this.pageDrafts.clear(target);
      else this.settleSendDraft(record, "refused");
    }
    this.endSend(record);
    return true;
  }

  canEditSend(record: OwnSend): boolean {
    if (record.state !== "refused" || record.kind !== "plain" || !this.ownSends.value.includes(record) || !this.threadShown(record.thread)) return false;
    const draft = this.pageDrafts.get({ thread: record.thread });
    return draft.text.length === 0 && !draftHasContent(draft) && !draft.pathAttachment && !draft.preparingImages;
  }
  editSend(record: OwnSend): boolean {
    if (!this.canEditSend(record)) return false;
    batch(() => {
      this.pageDrafts.text({ thread: record.thread }, record.text);
      this.endSend(record);
    });
    return true;
  }

  localSendAdmission(text:string) {
    const handle=this.handle.value;
    if(!handle||handle.threadId!==this.selectedId.value)return "unavailable" as const;
    const admission=this.sendAdmission(handle.threadId,text);
    if(admission!=="ready")return admission;
    return this.source.owner.value.state==="connected"?admission:"unavailable" as const;
  }
  canResend(record = this.openSendShown()): boolean {
    const owner = this.source.owner.value;
    if (!record || !this.ownSends.value.includes(record) || record.kind !== "plain" || owner.state !== "connected") return false;
    // Unconfirmed: its own ID, only to the instance it was first sent to. Refused with its text: a new ID (#618).
    const sendable = record.state === "unconfirmed" ? owner.info.instance_id === record.instance : record.state === "refused";
    return sendable && this.handle.value?.threadId === record.thread && this.selectedId.value === record.thread
      && this.sendAdmission(record.thread, record.text, record) === "ready";
  }
  /** Send is blocked in a Thread by its own open send or by its count of unsaved accepted rows (#618). */
  ownSendBlocked(thread = this.selectedId.value): boolean {
    if (thread === undefined) return false;
    const rows = this.ownSends.value.filter(row => row.thread === thread);
    const admission = localSendAdmission(rows.some(isOpenSend), rows.filter(shownSend).length, [], "", () => true);
    return admission === "pendingphase" || admission === "slotsfull";
  }
  /** The shown Thread's open send, read reactively. */
  private openSendShown(): OwnSend | undefined {
    const thread = this.selectedId.value;
    return this.ownSends.value.find((row): row is OwnSend => row.thread === thread && isOpenSend(row));
  }
  /**
   * The one local admission of a send in a Thread (#618): its open send, its count, then the page's bytes, both the
   * retained text bound and whether the page's retained budget can hold the new record's charge.
   */
  private sendAdmission(thread: string, text: string, replacing?: OwnSend) {
    const rows = this.ownSends.value.filter(row => row !== replacing);
    return localSendAdmission(rows.some(row => row.thread === thread && isOpenSend(row)),
      rows.filter(row => row.thread === thread && shownSend(row)).length, rows.filter(shownSend), text,
      () => replacing && text === replacing.text && this.ownSendHolds.get(ownSendKey(replacing)) !== undefined
        || this.source.retainedBudget.admits(ownSendCharge(thread, { text })).value);
  }

  /** History of a Thread that holds a send's operation ID ends that record, in any state, as accepted (#618). */
  private applyCommittedOwnRegion(reader: ConversationWindow, handle: ThreadHandle, snapshot: WindowAcceptedSnapshot): void {
    const plan = snapshot.displayPlan;
    const current = () => this.longReader.peek() === reader && this.handle.peek() === handle
      && reader.acceptedView.isCurrent(snapshot) && plan?.capability === reader.acceptedView.currentCapability;
    if (!plan || !current()) return;
    const region = plan.localRegion;
    if (!region.retire.length) return;
    const rows = this.ownSends.peek().filter(shownSend).filter(row => row.thread === handle.threadId);
    const sameRow = (a: OwnSend, b: OwnSend) => a.operationId === b.operationId && a.thread === b.thread
      && a.messageId === b.messageId && a.state === b.state && a.kind === b.kind && a.preparing === b.preparing && a.place === b.place;
    if (rows.length !== region.cohort.length || rows.some((row, index) => !sameRow(row, region.cohort[index]!)) || !current()) return;
    const retiring = new Set(region.retire.map(row => row.operationId));
    batch(() => {
      for (const row of rows) if (retiring.has(row.operationId)) this.settleSendDraft(row, "applied");
      this.releaseOwnSends(rows.filter(row => retiring.has(row.operationId)).map(ownSendKey));
      const previous = this.ownSends.peek();
      const kept = previous.filter(row => !retiring.has(row.operationId));
      if (kept.length !== previous.length) this.ownSends.value = kept;
    });
  }

  private settleSendDraft(record: OwnSend, outcome: "applied" | "refused"): void {
    if (record.kind !== "plain") this.pageDrafts.settleSend({ thread: record.thread }, record.operationId, outcome);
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

  /** Core took a send. An accepted record whose Thread is not shown ends at once: History has it (#618). */
  private publishOwnSend(record: OwnSend, accepted: MessageAccepted | "completed", diagnosticId: string = record.operationId): void {
    batch(() => {
      this.settleSendDraft(record, "applied");
      if (!this.threadShown(record.thread)) { this.endSend(record); return; }
      const message = accepted === "completed" ? undefined : accepted;
      this.setSend(record, { ...record, state: "accepted", ...(message && { messageId: message.message_id }),
        ...(message?.delivery_status === "held" && { heldAtAcceptance: { hint: typeof message.hint === "string" ? message.hint : undefined, operationId: diagnosticId } }) });
    });
  }

  private async deliver(threadId: string, text: string, retry?: OwnSend, draftTarget?: DraftTarget): Promise<boolean> {
    const handle = this.handle.peek();
    if (!handle || handle.threadId !== threadId) return false;
    const open = this.openSend(threadId);
    if (open && open !== retry) return false;
    if (retry && (retry.state === "sending" || retry.state === "accepted" || retry.text !== text || !this.ownSends.peek().includes(retry))) return false;
    if (untracked(() => this.sendAdmission(threadId, text, retry)) !== "ready") return false;
    if (retry?.kind === "plain" && !untracked(() => this.canResend(retry))) return false;
    const owner = this.source.owner.peek();
    if (owner.state !== "connected") return false;
    // The page makes every operation ID, in the owner's epoch, before the first dispatch (#618).
    const epoch = owner.info.operation_epoch, instance = owner.info.instance_id;
    if (!epoch || !instance) return false;
    // A refused record whose text went back ends at the next Send in its Thread.
    for (const row of this.ownSends.peek()) if (row.state === "returned" && row.thread === threadId) this.endSend(row);
    const pathAttachment = draftTarget ? this.pageDrafts.get(draftTarget).pathAttachment : undefined;
    const withImages = draftTarget && this.pageDrafts.get(draftTarget).images.length > 0 ? draftTarget : undefined;
    const frozenMessage = pathAttachment?.message.kind === "uncertain" ? pathAttachment.message : undefined;
    const nextId = () => `${epoch}:${this.ops.localMutationKey()}`;
    // Only an unconfirmed send goes again with its ID; Core replays the saved refusal of a refused ID, so that one takes a new ID.
    const sameId = retry?.state === "unconfirmed";
    const operationId = sameId ? retry.operationId : frozenMessage?.id ?? nextId();
    const chargeKey = retry ? ownSendKey(retry) : operationId;
    if (!retry) {
      const release = this.ownSendHolds.pin(chargeKey);
      if (!this.ownSendHolds.set(chargeKey, release, ownSendCharge(threadId, { text }))) {
        release();
        return false;
      }
    }
    const kind: OwnSend["kind"] = withImages ? "files" : pathAttachment ? "path" : "plain";
    const resumeRecovery = retry ? retry.resumeRecovery : this.route.peek().view === "conversation" && this.recovery.peek() ? true : undefined;
    const args: MessageSendArgs = retry?.args ?? { thread_id: threadId, text, deliver: "next", ...(resumeRecovery ? { resume_recovery: true } : {}) };
    let record: OwnSend = { thread: threadId, place: retry?.place ?? (!this.rescueConversation && this.selectedRow.peek()?.status === "running" ? "pending" : "tail"),
      ...(kind === "plain" && { slotKey: chargeKey }),
      ...((withImages || pathAttachment && pathAttachment.attachment.kind !== "confirmed") && { preparing: true as const }), instance: sameId ? retry.instance : instance, operationId, text, kind, state: "sending",
      ...(kind === "plain" && { args }), ...(pathAttachment && { draftKey: pathAttachment.key }), ...(resumeRecovery && { resumeRecovery }) };
    if (retry) {
      this.setSend(retry, record);
    } else this.ownSends.value = [...this.ownSends.peek(), record];
    const live = () => this.ownSends.peek().includes(record);
    // An upload and a dispatch go on while the instance they started on answers, whichever Thread is shown (#618).
    const dispatchCurrent = () => {
      const now = this.source.owner.peek();
      return now.state === "connected" && now.info.instance_id === owner.info.instance_id && live();
    };
    const resetReservation = () => {
      if (!live()) return;
      this.settleSendDraft(record, "refused");
      this.endSend(record);
    };
    const selected = pathAttachment && draftTarget ? { selectedInstance: instance, canSend: dispatchCurrent, onSent() {} } : undefined;
    if (pathAttachment && draftTarget && selected && pathAttachment.attachment.kind !== "confirmed") {
      const step = pathAttachment.attachment.kind === "uncertain" ? pathAttachment.attachment : {
        id: nextId(), payload: { thread: threadId, path: pathAttachment.path, kind: pathAttachment.kind },
      };
      this.pageDrafts.reserveAttachment(draftTarget, pathAttachment.key, step.id, step.payload);
      const { thread, path, kind: fileKind } = step.payload;
      const attached = await this.ops.addPathAttachment(thread, path, fileKind, selected, step.id);
      if (!live()) return false;
      if (!attached.ok) {
        // An ID of an ended instance that Core holds no receipt for was not taken: Core keeps the receipt of an
        // attachment that still waits for its message, so the step is refused and the next Send takes a new ID (#613).
        if (!draftOutcomeUncertain(attached.error) || draftStepExpired(attached.error)) this.pageDrafts.settleAttachment(draftTarget, pathAttachment.key, step.id, "refused");
        this.returnSend(record, { message: refusalWords(this.t.peek(), "attachment.add", attached.error) });
        return false;
      }
      this.pageDrafts.settleAttachment(draftTarget, pathAttachment.key, step.id, "confirmed");
      if (!dispatchCurrent()) { resetReservation(); return false; }
    }
    const snapshot = !frozenMessage && withImages ? await this.pageDrafts.prepare(withImages, instance, operationId, dispatchCurrent, this.ops) : undefined;
    if ((!frozenMessage && withImages && !snapshot) || !dispatchCurrent()) { resetReservation(); return false; }
    if (record.preparing) {
      const { preparing: _, ...sending } = record;
      this.setSend(record, sending);
      record = sending;
    }
    const payload: DraftMessagePayload = frozenMessage?.payload ?? (snapshot
      ? { command: "draft.submit", thread: threadId, draft: snapshot } : { command: "message.send", args });
    if (pathAttachment && draftTarget) this.pageDrafts.reserveMessage(draftTarget, pathAttachment.key, operationId, payload);
    // A plain send takes its text out of the draft at its dispatch; the record owns it from here (#618).
    if (kind === "plain" && draftTarget) this.pageDrafts.clear(draftTarget);
    const out: Outcome<MessageAccepted> = payload.command === "draft.submit" && withImages
      ? await this.ops.submitAttachmentDraft(payload.thread, instance, payload.draft, dispatchCurrent, operationId)
      : payload.command === "message.send" ? await this.ops.messageSend(payload.args, operationId, selected)
      : { ok: false, error: { kind: "not_applied", diagnosticText: "Image draft is no longer available" } };
    if (!live()) return false;
    if (out.ok) {
      this.publishOwnSend(record, out.value, out.ownerOperationId);
      return true;
    }
    // A repeat can fail even before Core checks the original receipt (including IPC admission).
    // Its failure does not settle the original; a saved receipt or History can still do so.
    const uncertain = sameId || (!draftStepExpired(out.error) && (out.error.kind === "unconfirmed" || out.error.kind === "invalid_response"
      || (kind !== "plain" && draftOutcomeUncertain(out.error))));
    if (uncertain) {
      const unconfirmed: OwnSend = { ...record, state: "unconfirmed" };
      this.setSend(record, unconfirmed);
      // Its instance ended while it was open and another one already answers: it offers itself to the receipt path (#613).
      const now = this.source.owner.peek();
      if (now.state === "connected" && now.info.instance_id !== instance) void this.checkSendReceipt(unconfirmed);
      return false;
    }
    this.refuseSend(record, { message: refusalWords(this.t.peek(), "draft.submit", out.error), diagnostic: refusalDiagnostic(out.error, out.ownerOperationId), ...(out.error.kind === "owner" && needsConnectionSetup(out.error.code, out.error.details) ? { configuration: true } : {}) });
    return false;
  }

  createAppRequest(text: string, cwd: string) { return this.appRequests.create(text, cwd); }

  bindPanelPreference(preference: PanelPreference): () => void { return this.panel.bind(preference); }
  togglePanel(): void { this.panel.toggle(); }

  /** The mounted history publication can retire only its own Thread's queued identities. */
  acceptedSavedMessageIds(context: import("../../data/src").ThreadContext): ReadonlySet<string> {
    const selected = this.handle.value?.context;
    const publication = selected?.owner === context.owner && selected.threadId === context.threadId ? this.longReader.value?.acceptedView.current : undefined;
    return new Set((publication?.displayPlan?.entries ?? []).flatMap(entry => entry.item.source.nodeId ? [entry.item.source.nodeId] : []));
  }

  observeThreadAnalytics(context: import("../../data/src").ThreadContext) { return observeThreadAnalytics(this.source, context); }

  setPanelTab(tab: RightPanelTab): void { this.panel.select(tab); }

  setPanelLayoutTab(id: string): void { this.panel.selectLayoutTab(id); }

  openInPanel(target: RightPanelTarget, opener?: () => boolean, fromPanel = false, activityRowOnPhone = false): void {
    this.panel.open(target, opener, fromPanel, activityRowOnPhone);
  }
  closePanelDetail(): void { this.panel.close(); }

  private panelOperationFacts() {
    const handle = this.handle.value;
    const work = handle?.work.value;
    return {
      pending: lastAcceptedPage(work),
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

  private definitionActionState(kind: DefinitionKind) {
    const handle = this.handle.value;
    const connected = this.source.owner.value.state === "connected";
    return { connected, threadId: handle?.threadId, facts: connected ? handle?.definitions[kind].value : undefined };
  }

  definitionActionReason(kind: DefinitionKind, threadId: string, target: ShellDefinition | string) {
    return definitionActionReason(this.definitionActionState(kind), threadId, target);
  }

  async runDefinitionAction(kind: DefinitionKind, threadId: string, target: ShellDefinition | string, action: DefinitionAction) {
    const { command } = transitionDefinitionAction(this.definitionActionState(kind), threadId, target, action);
    if (!command) return { ok: false, refused: true } as const;
    return command.kind === "service" ? this.ops.serviceAction(command.action, command.id) : this.ops.scheduleAction(command.action, command.id);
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
    return { ...admitPanelIntent(id, action, source, facts.pending, !!reply), handle, evict };
  }

  async runPanelOperation(id: string, action: Extract<PanelAction, { kind: "cancel" }> | (Extract<PanelAction, { kind: "answer" }> & { text: ReplyInput })): Promise<void> {
    const decision = this.panelAction(id, action);
    if (decision.kind === "blocked" || decision.kind === "absent") return;
    const { handle, evict } = decision;
    if (this.selectedId.peek() !== handle.threadId) return;
    const next = new Map(this.panelOperations.peek());
    if (evict !== undefined) next.delete(evict);
    if (decision.kind === "refused") {
      next.set(id, decision.failure);
      this.panelOperations.value = next;
      return;
    }
    const { source, state } = decision;
    const pending: PanelOperation = { kind: action.kind, disposition: "pending", source, state };
    next.set(id, pending);
    this.panelOperations.value = next;
    const cancelledSend = action.kind === "cancel" && action.target === "pending"
      ? this.ownSends.peek().find(row => row.state === "accepted" && row.thread === handle.threadId && row.messageId === id) : undefined;
    const result = action.kind === "cancel" ? await this.cancelPending(id, action.target) : await this.submitReply(id, action.text);
    if (!result && cancelledSend && this.ownSends.peek().includes(cancelledSend)) this.endSend(cancelledSend);
    // Success is settled by the source, not the RPC. Late failures cannot recreate a record.
    if (!result || this.handle.peek() !== handle || this.selectedId.peek() !== handle.threadId || this.panelOperations.peek().get(id) !== pending) return;
    this.panelOperations.value = new Map(this.panelOperations.peek()).set(id, { kind: action.kind, ...result });
  }

  /** The panel has no read after its press: an unreadable outcome is unknown, any other failure was not accepted. */
  private panelFailure(error: OpError, cancel = false): PanelFailure {
    const key = pressFailureKey(cancel ? "withdraw" : "answer", error);
    if (error.kind === "unconfirmed" || error.kind === "invalid_response") return { disposition: "unconfirmed", error: { key } };
    const pointer = cancel ? undefined : answerErrorPointer(error);
    return { disposition: "failed", error: { key }, ...pointer && { field: { pointer, message: refusalWords(this.t.peek(), cancel ? "message.cancel" : "message.reply", error) } } };
  }

  private async submitReply(id: string, text: ReplyInput): Promise<PanelFailure | undefined> {
    const out = await this.ops.messageReply(id, text);
    return out.ok ? undefined : this.panelFailure(out.error);
  }

  private async cancelPending(messageId: string, kind: "pending" | "reply"): Promise<PanelFailure | undefined> {
    const out = await this.ops.messageCancel(messageId);
    if (!out.ok) return this.panelFailure(out.error, true);
    const failure = messageCancelFailure(out.value, messageId, kind);
    if (failure !== undefined) return { disposition: "failed", error: { key: "inbox.withdrawNotAccepted" } };
  }

  async stopModel(turnId: string): Promise<void> {
    const claim = this.claimReport();
    claim.settle(this.failure("turn.interrupt", await this.ops.turnInterrupt(turnId)));
  }

  async stopRun(runId: string, report?: FeedbackClaim): Promise<void> {
    const claim = report ?? this.claimReport();
    claim.settle(this.failure("run.stop", await this.ops.runStop(runId)));
  }

  /** A shell is shown as running, so its menu has its place (#603); `canActOnShell` decides whether it may act. */
  shellRunning(executionId: string): boolean {
    return this.shellActivity.shellObservations.value.get(executionId)?.workState === "running";
  }

  canActOnShell(executionId: string): boolean {
    return this.connection.value === "connected" && this.shellRunning(executionId);
  }

  async backgroundShell(executionId: string, report?: FeedbackClaim): Promise<void> {
    if (!this.canActOnShell(executionId)) return;
    const claim = report ?? this.claimReport();
    claim.settle(this.failure("shell.background", await this.ops.shellBackground(executionId)));
  }

  async stopShell(executionId: string, report?: FeedbackClaim): Promise<void> {
    if (!this.canActOnShell(executionId)) return;
    const claim = report ?? this.claimReport();
    claim.settle(this.failure("shell.stop", await this.ops.shellStop(executionId)));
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
    if (retry && "target" in retry && sameRecoveryRun(retry.target, target)) await this.retryRun(target.runId, this.claimReport());
  }

  /** Explicit Thread retry reads the named Thread's current Run. */
  async retry(threadId: string): Promise<void> {
    const claim = this.claimReport();
    const details = await this.ops.threadGet(this.source.threadContext(threadId));
    if (!details.ok) return claim.settle(this.failure("run.retry", details));
    if (isRefusal(recoveryFacts(details.value))) return claim.settle(this.t.value("recovery.agentFailure.refused"));
    const runId = details.value.run_id;
    if (runId === undefined) return claim.settle(this.t.value("action.retryNoRun"));
    await this.retryRun(runId, claim);
  }

  private async retryRun(runId: string, claim: FeedbackClaim): Promise<void> {
    claim.settle(this.failure("run.retry", await this.ops.runRetry(runId)));
  }

  async archive(threadId: string, target?: { instance: string; epoch: string }): Promise<Outcome<ArchiveResult> | undefined> {
    const owner = this.source.owner.peek();
    const current = () => !target || (this.source.owner.peek() === owner && owner.state === "connected"
      && owner.info.instance_id === target.instance && owner.info.operation_epoch === target.epoch
      && this.connection.peek() === "connected" && this.source.coreManagement.peek() && this.source.rescue.peek() === null);
    if (!current()) return;
    const claim = target ? undefined : this.claimReport();
    // Children follow their parent into Archive (Studio issue 587, rule 3).
    const result = await this.ops.threadArchive([threadId], { descendants: true }, undefined, target ? {
      selectedInstance: target.instance, canSend: current, onSent() {},
    } : undefined);
    if (!current()) return;
    claim?.settle(this.failure("thread.archive", result));
    return result;
  }

  async createThread(): Promise<void> {
    const cwd = this.details.value?.cwd;
    const claim = this.claimReport();
    const out = await this.ops.threadCreate(cwd !== undefined ? { cwd } : {});
    claim.settle(this.failure("thread.create", out));
    if (out.ok) this.openThread(out.value.thread_id);
  }

  private claimReport(): FeedbackClaim { return this.bandFeedback.peek().claim(); }

  private failure(action: RefusalOperation, out: { ok: true } | { ok: false; error: OpError }): string | undefined {
    return out.ok ? undefined : refusalWords(this.t.peek(), action, out.error, "band");
  }
}
