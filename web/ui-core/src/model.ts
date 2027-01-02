import { PendingOffer } from "./pending-offer";
import { ShortcutSelection } from "./shortcut-selection";
import type { KeysClient } from "./kept-keys";
import { StartSelection, type StartClient } from "./start-selection";
import { appDocument, routeDocument, panesOf, arrangementIds, arrangementThreads, threadArrangement, currentPane, documentRoute, isThreadDocument, currentThreadPane, hasMultiplePanes, oneColumn, offersSplit, paneFor, project, reduceArrangement, revealArrangementAddress, type Arrangement, type ArrangementAct, type ArrangementSize, type SplitDirection, type TabMove } from "./arrangement";
import type { ArrangementRecord } from "./arrangement-record";
import { refusalDiagnostic, refusalWords, type RefusalOperation } from "./refusal-words";
import type { PendingHoldCut } from "../../data/src/pending-hold";
import { ConversationBinding } from "./conversation-binding";
import type { EnrolledAnswers } from "../../data/src/enrolled-answers";
import type { TrimAskSettlement } from "./thread-trim";
import type { RetainedShellOutputs } from "./shell-activity";
export type { OutputState } from "./shell-activity";
import { applySelectionRoute, deleteSelection, initialSelection, observeSelectionRead, selectAddress, selectedThread } from "./selection";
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
import { receivedAskFact, statedRelation } from "../../data/src/message-provenance";
import { CopyMirror, type SessionCopy } from "../../data/src/session-copy";
import { localCopyScope, localCopyValues, restoredEntry } from "./reload-copy";
import { RetainedBodies } from "./history-bodies";
export type { BodyState } from "./history-bodies";
import { readThreadSettings } from "./resources";
import { localDateKey } from "./format";
import { observeThreadAnalytics } from "./thread-analytics";
import { bindRouteTools } from "./route-tools";
import { seedUnreadMarkers, isUnread, markUnread } from "./sidebar-unread";
import type { UnreadPreferences } from "./prefs";
import { firstSidebarThread, firstSidebarThreadFailed, threadAncestry } from "./sidebar";
import { listedMember, sameMembers, type ListedMember } from "../../data/src/store-index";
import {localSendAdmission} from "./local-send-admission";
import { ownSendAtTail } from "./own-send-presentation";
import { SenderTitles } from "./sender-titles";
import { BranchCompare } from "./branch-compare";
import { Pairing } from "./pairing";
import { AppRequests } from "./app-request";
// Screen logic over the data layer: which Thread is open, what the views show, the send, stop,
// retry and archive flows. Saved facts stay in the data layer; nothing here is optimistic.
import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { Cancel, messageCancelFailure, type Handle, type ArchiveResult, type MessageAccepted, type Operations, type OpError, type Outcome, type ShellboyData, type ThreadContext, type ThreadDetails, type ThreadSummary, type ThreadHandle } from "../../data/src";
import { ThreadPanelReads, CAPABILITY_HISTORY_WINDOW, type ReplySide } from "../../data/src";
import { threadWork, type ThreadWork } from "./work";
import { forgetReadingPlace, type WindowAcceptedSnapshot } from "./window";
import { collectExecutionSteps, type ConversationRow, type StepRow } from "./conversation";
import { translator, type Lang, type MessageKey, type Translate } from "./i18n";
import { openFailureKey, pressFailureKey } from "./reply-failure";
import { AppsModel } from "./apps";
import { Branches, branchScope, ThreadActions } from "./branching"
import { ThreadDeleteOutcome } from "./thread-delete-outcome";
import { BandFeedback, type FeedbackClaim } from "./band-feedback";
import { CAPABILITY_CONFIG, ConfigEditor } from "./config";
import { Insights } from "./insights";
import { EmbeddingSetup } from "./embedding";
import { ConnectionSetup } from "./setup";
import { type PendingAdapter } from "./pending";
import { HumanInbox } from "../../data/src";
import { formatRoute, settingsSection, type InboxOpener, type Route, type ViewName } from "./route";
import { type RecoveryProjection, type RecoveryRunTarget, type ThreadControls } from "./status"
import { displayThreadTitle, projectThread, rowsOf, type ThreadPresentation } from "./threads"
import { contextFacts, needsConnectionSetup, recoveryFacts, isRefusal, type ContextFacts, type RecoveryFacts } from "./usage";

import { countFromCut, lastAcceptedPage, type CountEvidence } from "./accepted-page";
import { bridgeOpen, recordInfo, type OwnerScope, type ScreenData } from "./owner-connection";
import type { AppScreen, OpenApp } from "./apps";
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
  /** Goes to the Studio screen before this one; false when there is none. */
  back?: () => boolean;
  arrangementRecord?: ArrangementRecord;
  /** Studio's own choices. They are one person's: nobody has them while a Team front serves the page, or while that is not known. */
  choices?: { keys: KeysClient; start: StartClient; personal: ReadonlySignal<boolean> };
}

type RetainedReceivedAsk = { fact: ReceivedAsk; exact?: boolean };
const isTerminalAsk = (ask: ReceivedAsk) => ask.reply_state !== "pending" && ask.reply_state !== "awaiting_own_ask";

function acceptedReceivedAsk(history: MessageProvenance | undefined, cached: RetainedReceivedAsk | undefined): ReceivedAsk | undefined {
  if (history === undefined) return cached?.fact;
  if (!history.expect_reply) return undefined;
  // A History request marker alone is not an observed receipt state.
  if (history.reply_state === undefined) return cached?.fact;
  const saved = receivedAskFact(history);
  if (!cached) return saved;
  if (isTerminalAsk(cached.fact)) return cached.fact;
  return isTerminalAsk(saved) || !cached.exact ? saved : cached.fact;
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
    const thread = this.binding.value?.handle?.threadId;
    return thread ? { thread } : undefined;
  }
  sendComposer(binding: ConversationBinding | undefined, target: DraftTarget, text: string): Promise<boolean> {
    const draft = this.pageDrafts.get(target);
    const message = draftMessageText(draft);
    if (binding?.threadId !== target.thread || draft.text !== text || !draftHasContent(draft)) return Promise.resolve(false);
    return this.deliver(binding, message, undefined, target);
  }

  private readonly pairingTool: Pairing;
  readonly pairing: Pairing["view"];
  loadPairingHosts(): Promise<void> { return this.pairingTool.hosts(); }
  createPairing(host: string): Promise<void> { return this.pairingTool.create(host); }

  readonly threadSettings = computed(() => { const details = this.details.value; const saved = this.binding.value?.handle?.savedSettings.value; return details && saved ? readThreadSettings(details, saved) : undefined; });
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
  readonly retainedShellOutputs: RetainedShellOutputs;
  readonly ops: Operations;
  /** A Thread delete's failure in the Thread list and its unconfirmed delete; same-directory Core replacement keeps them (#653). */
  readonly threadDelete = new ThreadDeleteOutcome(ids => this.onThreadSetDeleted(ids));
  readonly threadActions = computed(() => new ThreadActions(this.ops, this.source.threadActionScope.value, this.threadDelete));
  /** The page-owned error slot outlives same-directory Core replacement (Studio 641). */
  readonly bandFeedback = signal(new BandFeedback());
  readonly pending: PendingAdapter;
  readonly enrolledAnswers?: EnrolledAnswers | undefined;
  private readonly emptyPanelReads: ThreadPanelReads;
  get replyPages() { return (this.binding.value?.handle?.panelReads ?? this.emptyPanelReads).replies; }
  private readonly selection = signal(initialSelection());
  private arrangementLifetime = 0;
  private readonly arrangementState = signal<Arrangement>();
  private readonly deletedTabIds = signal<ReadonlySet<string>>(new Set());
  /** The tabs the conversation area shows: none on the page of no Thread, which they wait behind. */
  readonly arrangement = computed(() => this.route.value.empty ? undefined : this.arrangementState.value);
  readonly conversationTabRows: ReadonlySignal<ReadonlyMap<string, ThreadPresentation>> = (() => {
    // Construct lazily: the data source is assigned by the constructor.
    let rows: ReturnType<typeof rowsOf> | undefined;
    return computed(() => (rows ??= rowsOf(this.source, () => arrangementThreads(this.arrangementState.value))).value);
  })();
  tabDeleted(id: string): boolean { return this.deletedTabIds.value.has(id); }
  canPlaceConversationTab(id: string, anchor?: number): boolean {
    const current = this.selectedId.value;
    // A Thread is placed beside the current one; an arrangement places any of its documents.
    return this.route.value.view === "conversation" && (!!current || !!this.arrangement.value) && !!this.source.ownerKey.value &&
      !this.rescueConversation && (anchor === undefined || !!paneFor(this.arrangement.value, anchor)) && !this.tabDeleted(id);
  }
  readonly route = computed(() => this.selection.value.route);
  /** The shown entry's visit, by identity: a replay keeps it; leaving and coming back does not. */
  readonly visit = computed(() => this.selection.value.visit);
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
  readonly lang: Signal<Lang>;
  readonly now: Signal<number>;
  /** Shared local date derived from the display clock; changes only across a local midnight. */
  readonly localDate: ReadonlySignal<string>;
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


  private readonly slots = signal<ReadonlyMap<string, Outcome<ConversationBinding>>>(new Map());
  readonly conversationComposerFocus = signal<string>();
  private readonly conversationSize = signal<ArrangementSize>({ width: 0, height: 0 });
  setConversationSize(size: ArrangementSize): void {
    const before = this.conversationSize.peek();
    if (before.width !== size.width || before.height !== size.height) this.conversationSize.value = size;
  }
  readonly conversationProjection = computed(() => {
    const state = this.arrangement.value;
    return state && project(state, this.conversationSize.value);
  });
  /**
   * The surface rendered as current, independent of the address and retained pane geometry: the pane of the current
   * Thread, which alone has the inspector and the Thread commands. Every visible Thread pane keeps its
   * own composer, status and held rows.
   */
  conversationView(narrow: boolean) {
    const projection = narrow ? undefined : this.conversationProjection.value;
    const state = this.arrangement.value;
    const threadPane = projection && state && currentThreadPane(state, projection.panes);
    // A narrow screen draws one document: an App there has no Thread's inspector or commands.
    return { projection, threadPane, thread: projection ? threadPane?.selected : this.route.value.appName === undefined ? this.selectedId.value : undefined };
  }

  /**
   * An inspector action from inside a pane (Studio #734): while the Conversation view is shown and that pane still shows
   * `thread`, it becomes the current pane. True only if `thread` is then the current Thread, so the action may open the
   * inspector for it; otherwise nothing changes.
   */
  currentFromPane(pane: number | undefined, thread: string | undefined): boolean {
    if (this.route.peek().view !== "conversation" || !thread) return false;
    if (pane === undefined) return this.selectedId.peek() === thread;
    const shown = this.conversationProjection.peek()?.panes.find(rect => rect.selected.key === pane)?.selected;
    if (shown?.selected !== thread) return false;
    if (this.arrangement.peek()?.current !== pane) this.conversationTabAct({ kind: "focus", pane });
    const state = this.arrangement.peek(), projection = this.conversationProjection.peek();
    return !!state && !!projection && currentThreadPane(state, projection.panes)?.selected === thread;
  }

  private threadTitle(row: ThreadPresentation | undefined, detail: ThreadDetails | undefined) {
    return displayThreadTitle(this.t.value, row?.summary ?? detail);
  }

  appScreen(narrow: boolean): AppScreen {
    if (this.route.value.view !== "conversation") return { state: "none" };
    const { thread } = this.conversationView(narrow);
    const connection = this.connection.value;
    if (connection !== "connected") {
      if (thread) return connection === "connecting" && !recordInfo(this.data)
        ? { state: "opening", thread_id: thread } : { state: "unavailable", thread_id: thread };
      return this.firstThreadPending.value && connection === "connecting" ? { state: "opening" } : { state: "none" };
    }
    const surface = this.conversationSurface(thread);
    if (surface.kind === "pending") return thread ? { state: "opening", thread_id: thread } : { state: "opening" };
    if (!thread || surface.kind === "empty") return { state: "none" };
    if (surface.kind !== "admitted") return { state: "unavailable", thread_id: thread };
    const summary = this.data.threadRows.value.get(thread);
    const row = summary && projectThread(summary);
    const detail = surface.binding.handle.detail.value.value;
    const title = this.threadTitle(row, detail);
    if (title === undefined) return { state: "opening", thread_id: thread };
    return { state: "ready", thread_id: thread, title,
      ...(row?.status !== undefined && { status: row.status }),
      ...(row?.attention !== undefined && { attention: row.attention }),
      ...(row?.awaiting !== undefined && { awaiting: row.awaiting }) };
  }

  readonly visibleThreadIds = computed(() => {
    if (this.route.value.view !== "conversation") return [];
    const projected = this.conversationProjection.value;
    const current = this.selectedId.value;
    return projected ? projected.panes.map(group => group.selected.selected).filter(isThreadDocument) : current && this.route.value.appName === undefined ? [current] : [];
  });
  bindingFor(thread: string | undefined): ConversationBinding | undefined {
    const slot = thread === undefined ? undefined : this.slots.value.get(thread);
    return slot?.ok ? slot.value : undefined;
  }
  readonly binding = computed(() => this.bindingFor(this.selectedId.value));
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



  get attachmentSection() { return (this.binding.value?.handle?.panelReads ?? this.emptyPanelReads).attachments; }
  get contextCommands() { return (this.binding.value?.handle?.panelReads ?? this.emptyPanelReads).commands; }
  get artifacts() { return (this.binding.value?.handle?.panelReads ?? this.emptyPanelReads).artifacts; }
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
  /** The first detail admits a tab; only confirmed deletion revokes accepted content. */
  conversationSurface(thread: string | undefined) {
    if (this.route.value.view !== "conversation") return { kind: "empty" } as const;
    const tabbed = !!this.arrangement.value;
    const slot = thread === undefined ? undefined : this.slots.value.get(thread);
    const legacyError = !tabbed ? this.selection.value.error : undefined;
    const refuse = (error: OpError, retry?: () => void) => ({ kind: "refused", error, retry } as const);
    if (thread && tabbed && this.tabDeleted(thread)) return { kind: "deleted" } as const;
    if (slot && !slot.ok) return refuse(slot.error, tabbed && thread ? () => {
      if (this.visibleThreadIds.peek().includes(thread) && this.slots.peek().get(thread) === slot) this.openBinding(thread, true);
    } : undefined);
    if (!slot) return legacyError ? refuse(legacyError) : { kind: thread || this.firstThreadPending.value ? "pending" : "empty" } as const;
    const binding = slot.value;
    if (tabbed) {
      const detail = binding.handle.detail.value;
      if (!detail.value) return detail.error ? refuse(detail.error, () => {
        if (binding.handle.detail.peek() === detail && binding.capture(() => true)()) binding.handle.retryRead("thread");
      }) : { kind: "pending" } as const;
    } else {
      const missing = binding.missingThread.value;
      if (missing) return refuse(missing);
    }
    return { kind: "admitted", binding, error: legacyError } as const;
  }
  readonly surface = computed(() => this.conversationSurface(this.selectedId.value));
  readonly storageConsult: AppRequests;
  private readonly appRequests: AppRequests;
  readonly appRequestState: AppRequests["view"];

  panelMessageHolder(context: ThreadContext, messageId: string): MessageHeldBy | undefined {
    const binding = this.bindingFor(context.threadId);
    return binding?.context.owner === context.owner && binding.context.threadId === context.threadId
      ? binding.holdFacts.value?.get(messageId) ?? undefined : undefined;
  }
  private readonly nowMs: () => number;
  private readonly onNavigate: NonNullable<AppModelOptions["onNavigate"]>;
  private readonly back: AppModelOptions["back"];
  private readonly arrangementRecord: AppModelOptions["arrangementRecord"];
  private readonly arrangementDirectory = signal<string>();
  private listHandle: Handle | undefined;
  private disposers: (() => void)[] = [];


  readonly senderTitles: SenderTitles;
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
      const handle = this.binding.value?.handle;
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
  private readonly choices = signal<ReturnType<AppModel["openChoices"]>>();
  get pendingOffer(): PendingOffer | undefined { return this.choices.value?.pending; }
  get shortcuts(): ShortcutSelection | undefined { return this.choices.value?.shortcuts; }
  get startSelection(): StartSelection | undefined { return this.choices.value?.start; }

  constructor(options: AppModelOptions) {
    this.rescueConversation = options.rescueConversation === true;
    this.scheduler = options.scheduler;
    this.unreadPreferences = options.unreadPreferences;
    this.source = options.data;
    this.data = options.data;
    if (options.choices) {
      const { keys, start, personal } = options.choices;
      this.disposers.push(effect(() => {
        if (!personal.value) return;
        const choices = untracked(() => this.openChoices(keys, start));
        this.choices.value = choices;
        return () => { this.choices.value = undefined; choices.close(); };
      }));
    }

    this.enrolledAnswers = options.enrolledAnswers;
    this.sessionCopy = options.copy;
    this.reloadCopy = options.copy && new CopyMirror(options.copy);
    this.retainedBodies = new RetainedBodies(this.source.retainedBudget);
    this.retainedShellOutputs = new RetainedMap(this.source.retainedBudget, undefined, true);
    this.disposers.push(() => { this.retainedBodies.clear(); this.retainedShellOutputs.clear(); });
    let bodyOwner: string | undefined;
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      if (instance !== bodyOwner) untracked(() => {
        bodyOwner = instance;
        this.retainedBodies.clear();
        this.retainedShellOutputs.clear();
        for (const slot of this.slots.peek().values()) if (slot.ok) slot.value.shellActivity.resetOutputWatches();
      });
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
    this.onNavigate = (hash, route, mode) => {
      this.choices.peek()?.start.moved(route);
      options.onNavigate?.(hash, route, mode);
    };
    this.back = options.back;
    this.arrangementRecord = options.arrangementRecord;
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
    }, () => branchScope(this.source.sidebarOwner.peek(), this.source.ownerKey.peek()));
    this.branchCompare = new BranchCompare(this.ops, this.source.ownerContext);
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const route = this.route.value;
      const connected = owner.state === "connected";
      const id = connected ? owner.info.instance_id : undefined;
      // Choosing a message (route nodeId) keeps the comparison; another Thread or data directory starts over, and a
      // lost or new instance of the same directory only pauses its reads (Studio issue 651).
      const scope = branchScope(this.source.sidebarOwner.value, this.source.ownerKey.value);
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
    this.picker = new ModelPicker(this.source, this.config, { route: this.route, handle: computed(() => this.binding.value?.handle), selected: this.selectedId });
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
    this.details = computed(() => this.binding.value?.handle?.detail.value.value);
    // The selected Thread's row by its ID: a commit of another Thread notifies neither it nor the work (Studio issue 612).
    const selectedRows = rowsOf(this.source, () => { const id = this.selectedId.value; return id === undefined ? [] : [id]; });
    this.selectedRow = computed(() => {
      const id = this.selectedId.value;
      return id === undefined ? undefined : selectedRows.value.get(id);
    });
    const noWork = (connected: boolean) => threadWork({ read: undefined, connected, shells: new Map(), shellSummary: "" });
    const idleWork = noWork(true), unavailableWork = noWork(false);
    this.work = computed(() => this.binding.value?.work.value ?? (this.connection.value === "connected" ? idleWork : unavailableWork));
    this.selectedTitle = computed(() => this.threadTitle(this.selectedRow.value, this.details.value));
    this.conversation = computed(() => this.binding.value?.rows.value ?? []);
    this.context = computed(() => {
      const details = this.details.value;
      return contextFacts(details, details && this.config.connectionKind(details.connection));
    });
    this.controls = computed(() => this.binding.value?.controls.value);
    this.recovery = computed(() => this.controls.value?.recovery);
    this.selectedStep = computed(() => {
      const id = this.selectedStepId.value;
      if (!id) return undefined;
      const binding = this.binding.value;
      const w = binding?.longReader.value;
      if (w) w.version.value;
      const steps = collectExecutionSteps(w?.heldSteps() ?? [], binding?.shellActivity.shells.value);
      return steps.find(step => step.executionId === id);
    });
  }

  start(): void {
    this.listHandle = this.source.trackThreadList();
    this.disposers.push(effect(() => {
      const directory = this.source.ownerKey.value;
      if (directory === undefined || directory === this.arrangementDirectory.peek()) return;
      untracked(() => batch(() => {
        const moved = this.arrangementDirectory.peek() !== undefined;
        if (moved) {
          for (const id of this.slots.peek().keys()) this.retireBinding(id, "removed");
          this.resetConversationPanel();
          // An open question of the directory before names nothing in this one; another Core's question is not this owner's.
          const open = this.route.peek();
          if (open.view === "inbox" && (open.messageId !== undefined || open.inboxRow && "recipient" in open.inboxRow)) this.navigate({ view: "inbox" }, "replace");
        }
        this.arrangementDirectory.value = directory;
        const selection = this.selection.peek();
        if (moved || selection.deletedFallback) this.selection.value = { ...selection, deletedFallback: undefined, error: moved ? undefined : selection.error };
        this.deletedTabIds.value = new Set();
        const saved = this.arrangementRecord?.read(directory);
        this.conversationComposerFocus.value = undefined;
        this.arrangementLifetime++;
        this.arrangementState.value = saved;
        // The address keeps its own document: an App asked for before the directory was known has its tab again.
        const route = this.route.peek();
        if (saved || route.appName !== undefined) this.changeRoute(route);
      }));
    }));
    this.disposers.push(effect(() => { const start = this.startSelection; if (start) this.openStartApp(start); }));
    this.disposers.push(effect(() => {
      const visible = this.visibleThreadIds.value;
      const showing = this.route.value.view === "conversation";
      const deleted = this.deletedTabIds.value;
      const arrangement = this.arrangement.value;
      const legacyError = !arrangement && this.selection.value.error;
      this.source.ownerKey.value;
      untracked(() => this.syncBindings(visible, showing, deleted, !!arrangement, !!legacyError));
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
      const handle = this.binding.value?.handle;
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
      if (route.view !== "conversation" || detail?.kind !== "human-question" || !detail.binding.mounted.value) return;
      untracked(() => this.pending.handoff?.(detail.id));
      return () => {
        if (this.route.peek().view !== "inbox" && this.pending.exact?.peek()?.id === detail.id) this.pending.keepHandoff?.(undefined);
      };
    }));
    this.disposers.push(effect(() => this.settlePanelOperations()));
    let receiptInstance: string | undefined;
    this.disposers.push(effect(() => {
      const owner = this.source.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      if (instance !== receiptInstance) untracked(() => { receiptInstance = instance; this.receivedAsks.clear(); });
    }));
    this.disposers.push(() => this.receivedAsks.clear());
    const mirror = this.reloadCopy;
    // The copy follows page memory; it writes only once this page bound a data directory and read its copy (#650).
    if (mirror) this.disposers.push(effect(() => {
      const directory = this.source.ownerKey.value;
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
      this.visibleThreadIds.value;
      // An accepted record whose Thread is not shown ends at once: History has it. Every other record stays (#618).
      untracked(() => {
        const gone = this.ownSends.peek().filter(row => row.state === "accepted" && !this.threadShown(row.thread));
        if (!gone.length) return;
        this.releaseOwnSends(gone.map(ownSendKey));
        this.ownSends.value = this.ownSends.peek().filter(row => !gone.includes(row));
      });
    }));
    const senderIds = computed(() => {
      const panes = this.visibleThreadIds.value.map(id => this.bindingFor(id)?.senderIds.value ?? []);
      const wanted = new Set<string>();
      // The held windows are oldest-first. Alternate panes from their newest rows.
      for (let offset = 1, length = Math.max(0, ...panes.map(ids => ids.length)); offset <= length; offset++) {
        for (const ids of panes) { const id = ids.at(-offset); if (id) wanted.add(id); }
      }
      if (this.route.value.view === "conversation") {
        const reply = this.selectedReply.value;
        for (const id of [reply?.sender.thread_id, reply?.recipient.kind === "thread" ? reply.recipient.thread_id : undefined]) if (id) wanted.add(id);
        for (const row of this.replyPages.owed_by.value.items) if (row.sender.kind === "model" && row.sender.thread_id) wanted.add(row.sender.thread_id);
      }
      return wanted;
    });
    const senderRows = rowsOf(this.source, () => [...senderIds.value]);
    this.disposers.push(effect(() => {
      const directory = this.source.ownerKey.value;
      const generation = this.source.connectionGeneration.value;
      const available = this.source.owner.value.state === "connected" && this.source.connection.value === "open";
      const ids = senderIds.value;
      const rows = senderRows.value;
      untracked(() => this.senderTitles.update(directory, generation, ids, [...rows.values()].map(row => row.summary), available));
    }));
    this.disposers.push(bindRouteTools({
      route: this.route, connection: this.connection, data: this.source, selectedThreadContext: this.selectedThreadContext,
      setup: this.setup, embedding: this.embedding, insights: this.insights, apps: this.apps, branches: this.branches,
      navigate: route => this.navigate(route), answerAddress: (asked, tab) => this.answerAddress(asked, tab),
    }));
    this.source.start();
  }

  private readonly receivedAsks: RetainedMap<string, RetainedReceivedAsk>;

  private readonly receiptPins = new Map<ConversationBinding, ReadonlySet<string>>();
  private pinReceipts(binding: ConversationBinding, pins?: ReadonlySet<string>): void {
    if (pins?.size) this.receiptPins.set(binding, pins);
    else this.receiptPins.delete(binding);
    this.receivedAsks.select(new Set([...this.receiptPins.values()].flatMap(keys => [...keys])));
  }

  receivedAsk(binding: ConversationBinding, id: string, history: MessageProvenance | undefined): MessageProvenance | undefined {
    const { handle } = binding;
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

  private observeReceivedAsks(binding: ConversationBinding): () => void {
    const rows = this.receivedAsks;
    const save = (key: string, row: RetainedReceivedAsk) => rows.set(key, row, retainedReceivedAskBytes(key, row));
    return effect(() => {
      const owner = this.source.owner.value;
      const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
      const { handle } = binding;
      const reader = binding.longReader.value;
      const epoch = handle.liveEpochSignal.value;
      if (!binding.mounted.value || !instance) return;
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
        if (snapshot?.disposed) this.pinReceipts(binding);
        if (eligible) {
          const pins = new Set<string>();
          const updates: [string, ReceivedAsk][] = [];
          if (tracked && explicitKey) {
            pins.add(explicitKey);
            eligible.set(explicitKey, tracked.id);
          }
          for (const row of visibleIds ? snapshot?.rows ?? [] : []) {
            const id = row.node_id;
            const asked = statedRelation(row);
            if (!id || !visibleIds?.has(id) || asked?.expect_reply !== true) continue;
            const key = keyOf(id);
            const cached = rows.peek(key);
            const accepted = acceptedReceivedAsk(asked, cached);
            pins.add(key);
            if (!accepted || !isTerminalAsk(accepted)) eligible.set(key, id);
            if (accepted && accepted.reply_state !== cached?.fact.reply_state) updates.push([key, accepted]);
          }
          this.pinReceipts(binding, pins);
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
        this.pinReceipts(binding);
      };
    });
  }

  private observeOwnSendCancellation(binding: ConversationBinding): () => void {
    return effect(() => {
      const owner = this.source.owner.value;
      if (!binding.mounted.value || owner.state !== "connected" || !owner.info.instance_id) return;
      const handle = binding.handle;
      handle.liveEpochSignal.value;
      const instance = owner.info.instance_id;
      const asked = new WeakMap<OwnSend, object>();
      const cancel = new Cancel();
      const current = binding.capture(() => !cancel.cancelled && this.source.owner.peek() === owner);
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
            if (!current() || !this.ownSends.peek().includes(row)) return;
            if (out.ok ? out.value.delivery_status === "cancelled" : out.error.kind === "owner" && out.error.code === "target_unavailable") this.endSend(row);
          });
        }
      });
      return () => { stop(); cancel.cancel(); };
    });
  }

  private observeOwnHolds(binding: ConversationBinding): () => void {
    return effect(() => {
      const owner = this.source.owner.value;
      const connected = owner.state === "connected" && this.source.connection.value === "open";
      if (!binding.mounted.value || !connected) return;
      const handle = binding.handle;
      handle.liveEpochSignal.value;
      const current = binding.capture(() => this.source.owner.peek() === owner);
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
        const previous = binding.holdFacts.peek();
        const facts = new Map(cut.complete ? undefined : retainProofs(previous, acceptedIds, binding.work.peek().pending));
        for (const [id, held] of cut.items) {
          facts.set(id, held);
          uncoveredSends.delete(id);
        }
        binding.holdFacts.value = facts;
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
          if (!current() || cancel.cancelled || request !== cancel) return;
          request = undefined;
          if (result.ok) adopt(result.value);
          reconcile();
        });
      };
      const unregister = this.source.observePendingHold(handle.threadId, cut => {
        if (!current()) return;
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
        const facts = binding.holdFacts.peek();
        const retained = retainProofs(facts, nextIds, binding.work.value.pending);
        if (retained && retained !== facts) {
          binding.holdFacts.value = retained;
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
        binding.holdFacts.value = undefined;
      };
    });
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
    for (const id of this.slots.peek().keys()) this.retireBinding(id, "removed");
    this.apps.leaveCatalogue();
    this.listHandle?.close();
    this.listHandle = undefined;
    this.source.stop();
  }

  /** A display tick for ages and elapsed time. Not a data read. */
  tick(): void {
    const now = this.nowMs();
    this.now.value = now;
    if (now - this.coarseNow.peek() >= COARSE_TICK_MS) this.coarseNow.value = now;
  }

  /** Studio's own choices for the time they are offered: the shortcuts with their trial, and the App of a start. */
  private openChoices(keys: KeysClient, startClient: StartClient) {
    const pending = new PendingOffer(() => {
      const owner = this.source.owner.value, binding = this.route.value.view === "conversation" ? this.binding.value : undefined;
      return { binding: binding && this.visibleThreadIds.value.includes(binding.threadId) && !binding.missingThread.value ? binding : undefined,
        directory: this.data.ownerDataDir.value, instance: owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined,
        connected: this.data.availability.value === "connected" };
    });
    const shortcuts = new ShortcutSelection(keys, this.data.dataDir, () => bridgeOpen(this.data), pending, this.data.bridgeOwnerKey);
    let directory: string | undefined;
    const readKeys = effect(() => {
      const next = this.data.bridgeOwnerKey.value, open = bridgeOpen(this.data);
      untracked(() => {
        if (directory !== next) { directory = next; shortcuts.directoryChanged(); }
        if (open) void shortcuts.read();
      });
    });
    const start = new StartSelection(startClient, this.data.dataDir, this.data.bridgeOwnerKey);
    const open = computed(() => bridgeOpen(this.data));
    const shown = computed(() => this.route.value.view === "settings" && settingsSection(this.route.value) === "general");
    let wasShown = false;
    // Read when the bridge opens, and again when its card is opened.
    const readStart = effect(() => {
      void this.data.bridgeOwnerKey.value;
      void open.value;
      const now = shown.value, left = wasShown && !now;
      wasShown = now;
      untracked(() => { if (!open.value) start.away(); else if (!left) void start.read(); });
    });
    return { pending, shortcuts, start, close: () => { readKeys(); readStart(); start.close(); shortcuts.close(); pending.close(); } };
  }

  // ---- navigation ----

  /** The location changed from outside (a link, the back button). */
  applyRoute(route: Route): void {
    this.choices.peek()?.start.moved(route);
    // Both popstate and hashchange may report the same replay.
    this.changeRoute(route);
  }

  private setArrangement(state: Arrangement | undefined): void {
    const before = this.arrangementState.peek();
    if (before === state) return;
    if (!state || !before) this.arrangementLifetime++;
    this.arrangementState.value = state;
    const ids = arrangementIds(state);
    // A tab that leaves the arrangement takes its Thread's binding or its App with it.
    for (const id of arrangementIds(before)) if (!ids.includes(id)) {
      const { appName, appQuery } = documentRoute(id);
      if (appName === undefined) { this.retireBinding(id, "removed"); continue; }
      this.apps.leaveLaunch(appName, appQuery);
      if (appQuery !== undefined) this.apps.close(appName, appQuery);
    }
    const deleted = this.deletedTabIds.peek();
    const retained = new Set([...deleted].filter(id => ids.includes(id)));
    if (retained.size !== deleted.size) this.deletedTabIds.value = retained;
    const directory = this.arrangementDirectory.peek();
    if (directory !== undefined) this.arrangementRecord?.write(directory, state);
  }

  private changeRoute(route: Route): boolean {
    return batch(() => {
      this.conversationComposerFocus.value = undefined;
      const before = this.selection.peek().route;
      const next = revealArrangementAddress(this.arrangementState.peek(), route, before.view === "conversation" ? before.threadId : undefined);
      this.setArrangement(next.state);
      return this.tryRoute(next.route);
    });
  }

  captureConversationPlacement(id: string, kind: "place" | SplitDirection): (() => boolean) | undefined {
    const anchor = this.arrangement.value?.current;
    const thread = this.selectedId.value;
    const directory = this.source.ownerKey.value;
    const lifetime = this.arrangementLifetime;
    const act = { kind, id, anchor } as const;
    const before = this.arrangement.value;
    if (!this.canPlaceConversationTab(id, anchor)) return;
    if (kind !== "place" && !this.splitOffered(before, thread, act, this.conversationSize.value)) return;
    return () => this.arrangementLifetime === lifetime && this.source.ownerKey.peek() === directory &&
      (anchor !== undefined || this.selectedId.peek() === thread) && this.conversationTabAct(act);
  }

  captureTabMove(id: string) {
    const lifetime = this.arrangementLifetime;
    const directory = this.source.ownerKey.value;
    const valid = () => this.arrangementLifetime === lifetime && this.source.ownerKey.value === directory &&
      this.canPlaceConversationTab(id) && arrangementIds(this.arrangement.value).includes(id);
    if (!valid()) return;
    const can = (act: TabMove | { kind: SplitDirection; id: string; anchor: number }) => {
      if (act.id !== id || !valid()) return false;
      const before = this.arrangement.value, thread = this.selectedId.value;
      const after = reduceArrangement(before, thread, act);
      if (!after || after === before) return false;
      return act.kind === "move" || this.splitOffered(before, thread, act, this.conversationSize.value, after);
    };
    return { valid, can, commit: (act: Parameters<typeof can>[0]) => can(act) && this.conversationTabAct(act) };
  }

  private splitOffered(before: Arrangement | undefined, thread: string | undefined,
    act: { kind: "place" | SplitDirection; id: string; anchor?: number }, size: ArrangementSize,
    after = reduceArrangement(before, thread, act)): boolean {
    if (!after || act.kind === "place" || !before && !thread) return false;
    const original = before ?? oneColumn([thread!], thread!);
    return offersSplit(original, after, act.anchor ?? original.current, act.kind, size);
  }

  /**
   * Where a started App goes: the pane pressed, while the view it was pressed in still shows and that pane still shows
   * the same document: `holds` is asked at the answer, before a tab is published; `place` shows it there, and at its
   * address only when that pane is still the current one. A press in any other view has no pane: the App goes to its address.
   */
  captureAppPlacement(thread?: string): { holds(): boolean; place(tab: OpenApp): void } {
    const route = this.route.peek(), state = this.arrangementState.peek();
    const inPlace = route.view === "conversation";
    const pane = inPlace && state && (panesOf(state).find(pane => pane.selected === thread && pane.key === state.current) ?? panesOf(state).find(pane => pane.selected === thread) ?? currentPane(state));
    const shows = pane ? pane.selected : route.threadId;
    const holds = () => {
      const now = this.arrangementState.peek();
      return this.route.peek().view === route.view && (!inPlace || (pane ? !!now && paneFor(now, pane.key)?.selected === shows : !now && this.route.peek().threadId === shows));
    };
    return { holds, place: tab => {
      const now = this.arrangementState.peek();
      if (!holds()) return;
      const address: Route = { view: "conversation", appName: tab.name, appQuery: tab.query };
      if (!pane || !now || pane.key === now.current) { this.navigate(address); return; }
      const next = reduceArrangement(now, undefined, { kind: "show", id: appDocument(tab.name, tab.query), anchor: pane.key })!;
      const selected = currentPane(next).selected;
      if (selected === currentPane(now).selected) { this.setArrangement(next); return; }
      const route = documentRoute(selected);
      batch(() => { this.setArrangement(next); this.tryRoute(route); });
      this.onNavigate(formatRoute(route), route, "replace");
    } };
  }

  /** The answer to an App's address takes the place of exactly the tab that asked; it shows at its address only if that tab still does. */
  answerAddress(asked: Route, tab: OpenApp): void {
    const from = appDocument(asked.appName!, asked.appQuery), id = appDocument(tab.name, tab.query), state = this.arrangementState.peek();
    if (from === id || !state || !arrangementIds(state).includes(from)) return;
    const next = reduceArrangement(state, undefined, { kind: "reveal", id, replacing: from })!;
    if (formatRoute(this.route.peek()) !== formatRoute(asked)) { this.setArrangement(next); return; }
    const route = documentRoute(id);
    this.choices.peek()?.start.answered(from, id);
    batch(() => { this.setArrangement(next); this.tryRoute(route); });
    this.onNavigate(formatRoute(route), route, "replace");
  }

  /** Closes a tab. The last one, an App's, leaves the ordinary Conversation. */
  closeDocument(id: string): void {
    const ids = arrangementIds(this.arrangementState.peek());
    if (ids.length > 1 || !ids.includes(id)) { this.conversationTabAct({ kind: "close", id }); return; }
    const route: Route = { view: "conversation" };
    batch(() => { this.setArrangement(undefined); this.tryRoute(route); });
    this.onNavigate(formatRoute(route), route, "replace");
  }

  /** Back from an App's page on the phone: the screen before it, or the list of all Apps when nothing is before it. */
  leaveApp(): void { if (!this.back?.()) this.navigate({ view: "apps" }, "replace"); }

  conversationTabAct(act: ArrangementAct, mode: "push" | "replace" = "push"): boolean {
    const split = act.kind === "right" || act.kind === "below";
    const size = this.conversationSize.peek();
    if (this.route.peek().view !== "conversation" ||
      ((act.kind === "place" || split) && !this.canPlaceConversationTab(act.id, act.anchor)) ||
      (act.kind === "move" && !this.canPlaceConversationTab(act.id)) ||
      (act.kind === "resize" && (size.width !== act.size.width || size.height !== act.size.height)) ||
      ((act.kind === "reveal" || act.kind === "select") && this.tabDeleted(act.id))) return false;
    const before = this.arrangementState.peek(), id = this.selectedId.peek();
    const after = reduceArrangement(before, id, act);
    if (!after || before === after || (split && !this.splitOffered(before, id, act, size, after))) return false;
    const selected = currentPane(after).selected;
    batch(() => {
      if (arrangementIds(after).length === 1 && this.tabDeleted(selected)) {
        this.leaveDeletedArrangement(selected, this.deletedTabIds.peek());
        return;
      }
      this.setArrangement(after);
      if (split || selected !== id) this.conversationComposerFocus.value = split ? selected : undefined;
      if (selected === id && !this.route.peek().appName) return;
      const route = documentRoute(selected);
      this.tryRoute(route);
      this.onNavigate(formatRoute(route), route, (act.kind === "close" || act.kind === "focus") ? "replace" : mode);
    });
    return true;
  }

  private tryRoute(route: Route): boolean {
    return batch(() => {
      const current = this.selection.peek().route;
      if (route.view === "enrolled" && current.view === "enrolled" && route.threadId === current.threadId && route.endpoint === current.endpoint) return true;
      const tabbed = route.view === "conversation" && !route.empty && this.arrangementState.peek();
      if (tabbed && formatRoute(current) === formatRoute(route)) return true;
      const id = route.view === "conversation" ? route.threadId : undefined;
      // Without tabs an explicit refused open leaves the previous route and binding intact.
      if (!tabbed && id && !this.slots.peek().get(id)?.ok) {
        const opened = this.openBinding(id, false);
        if (!opened.ok) {
          this.selection.value = { ...this.selection.peek(), error: opened.error };
          return false;
        }
      }
      const next = applySelectionRoute(this.selection.peek(), route);
      if (next.clearFocus) {
        this.pendingSettingFocus.value = undefined;
        this.bandFeedback.peek().dismiss();
      }
      this.pending.keepHandoff?.(route.view === "inbox" ? route.messageId : undefined);
      this.selection.value = next.state;
      if (next.clearFocus && current.threadId !== route.threadId && route.view === "conversation") this.resetConversationPanel(hasMultiplePanes(tabbed || undefined));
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
        this.retireBinding(thread, "removed");
      }
      const tabs = this.arrangementState.peek();
      if (tabs) {
        const idsInArrangement = arrangementIds(tabs);
        const selected = currentPane(tabs).selected;
        const matched = idsInArrangement.filter(id => deleted.has(id));
        if (!matched.length) return;
        const known = new Set([...this.deletedTabIds.peek(), ...matched]);
        this.deletedTabIds.value = known;
        if (idsInArrangement.length === 1) this.leaveDeletedArrangement(selected, new Set([...known, ...deleted]));
        else if (known.has(selected)) this.resetConversationPanel(hasMultiplePanes(tabs));
        return;
      }
      if (active && deleted.has(active)) this.applyDeletionFallback(active, deleted);
    });
  }

  private leaveDeletedArrangement(thread: string, deleted: ReadonlySet<string>): void {
    this.setArrangement(undefined);
    this.resetConversationPanel();
    this.applyDeletionFallback(thread, deleted);
  }

  private applyDeletionFallback(thread: string, deleted: ReadonlySet<string>): void {
    const fallback = untracked(() => firstSidebarThread(this.data, deleted) ?? undefined);
    const next = deleteSelection(this.selection.peek(), thread, deleted, fallback)!;
    this.selection.value = next.state;
    if (next.route) this.navigate(next.route);
  }

  navigate(route: Route, mode: "push" | "replace" = "push"): void {
    if (this.changeRoute(route)) {
      const chosen = this.route.peek();
      this.onNavigate(formatRoute(chosen), chosen, mode);
    }
  }

  /**
   * Opens the chosen App once, at its address, with the conversation as the entry and the tab before it. The newest read
   * of the choice, this owner's arrangement and the Thread it shows come first; until then the intent waits.
   */
  private openStartApp(start: StartSelection): void {
    if (!start.starting.value) return;
    const found = start.newest.value;
    if (!found) return;
    if (found === "failed" || found.kind !== "kept") { start.starting.value = false; return; }
    if (this.connection.value !== "connected" || this.source.ownerKey.value !== this.arrangementDirectory.value) return;
    const tabs = this.arrangementState.value, threads = tabs && threadArrangement(tabs);
    const arranged = threads && currentPane(threads).selected;
    if (arranged === undefined && this.firstThreadPending.value && !firstSidebarThreadFailed(this.source)) return;
    untracked(() => {
      const thread = arranged ?? this.selectedId.peek();
      this.navigate({ view: "conversation", ...(thread === undefined ? { empty: true } : { threadId: thread }) }, "replace");
      // Without launch values, as a card does: the App says whether it needs any, and then its form asks.
      this.navigate({ view: "conversation", appName: found.record.artifact_id });
      start.opened.value = routeDocument(this.route.peek());
    });
  }

  openInboxQuestion(id: string, fromList?: InboxOpener, mode?: "push" | "replace"): void {
    this.pending.handoff?.(id);
    this.navigate({ view: "inbox", messageId: id, fromList }, mode);
  }

  /** From a question that stands alone to the Inbox list: a step back when the list opened it, else the list in its place. */
  leaveInboxQuestion(): void { if (!this.route.peek().fromList || !this.back?.()) this.navigate({ view: "inbox" }, "replace"); }

  openSentQuestionInInbox(id: string): void {
    const detail = this.panelDetail.peek();
    const context = this.binding.peek()?.handle?.context;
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
      this.selection.value = selectAddress(this.selection.peek(), route);
      this.onNavigate(formatRoute(route), route, "push");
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

  private syncBindings(visible: readonly string[], showing: boolean, deleted: ReadonlySet<string>, tabbed: boolean, legacyError: boolean): void {
    batch(() => {
      const wanted = new Set(visible.filter(id => !deleted.has(id)));
      for (const [id, slot] of this.slots.peek()) {
        if (deleted.has(id) || (showing && !wanted.has(id))) {
          this.retireBinding(id, deleted.has(id) ? "removed" : "hidden", tabbed);
        } else if (slot.ok && showing !== slot.value.mounted.peek()) {
          if (showing) slot.value.resume();
          else slot.value.pause();
        }
      }
      if (!showing || legacyError) return;
      for (const id of wanted) if (!this.slots.peek().has(id)) this.openBinding(id, true);
      const id = this.selectedId.peek();
      if (id && this.slots.peek().get(id)?.ok && this.selection.peek().last !== id)
        this.selection.value = { ...this.selection.peek(), last: id };
    });
  }

  private retireBinding(id: string, reason: "hidden" | "removed", invalidate = reason === "removed"): void {
    const slot = this.slots.peek().get(id);
    const remember = reason === "hidden";
    if (!remember && (!slot?.ok || !slot.value.longReader.peek())) forgetReadingPlace(this.source.reads, id);
    if (!slot) return;
    const next = new Map(this.slots.peek());
    next.delete(id);
    this.slots.value = next;
    if (slot.ok) {
      slot.value.dispose(remember);
      if (invalidate) slot.value.handle.readCache.invalidate(id);
    }
  }

  private resetConversationPanel(keepTab = false): void {
    this.panel.reset(keepTab);
    this.panelOperations.value = new Map();
  }

  private openBinding(id: string, keepRefusal: boolean): Outcome<ConversationBinding> {
    let ordinal = 0;
    const opened = this.source.openThread(this.source.threadContext(id), () => ++ordinal);
    const slot = !opened.ok ? opened : { ...opened, value: new ConversationBinding(opened.value, {
      data: this.source, scheduler: this.scheduler, bodies: this.retainedBodies,
      translate: () => this.t.peek(), language: () => this.lang.peek(), historySupported: () => this.historySupport === "supported",
      sends: () => this.shownSends.value.filter(row => row.thread === id),
      connection: this.connection,
      retainedShellOutputs: this.retainedShellOutputs, shellSummary: () => this.t.value("output.shellSummary"),
      commit: (snapshot, current) => this.applyCommittedOwnRegion(id, snapshot, current),
    }) };
    if (slot.ok || keepRefusal) this.slots.value = new Map(this.slots.peek()).set(id, slot);
    if (slot.ok) {
      const binding = slot.value, handle = binding.handle;
      binding.start();
      binding.own(effect(() => {
        if (binding.mounted.value) {
          untracked(() => handle.setWorkActive(true));
          return () => untracked(() => handle.setWorkActive(false));
        }
      }));
      binding.own(effect(() => {
        if (this.conversationSurface(id).kind === "admitted") binding.syncHistory();
      }));
      binding.own(effect(() => {
        if (this.arrangementState.value && binding.missingThread.value) untracked(() => this.onThreadSetDeleted([id]));
      }));
      binding.own(this.observeReceivedAsks(binding));
      binding.own(this.observeOwnHolds(binding));
      binding.own(this.observeOwnSendCancellation(binding));
    }
    return slot;
  }

  // ---- actions (state changes arrive through hints and re-reads) ----

  /** A text that is not the composer's draft (Continue). */
  async send(binding: ConversationBinding | undefined, text: string): Promise<boolean> {
    if (!binding || text.trim() === "") return false;
    return this.deliver(binding, text);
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
  /** Whether this Thread still has a visible slot. */
  private threadShown(thread: string): boolean {
    return this.visibleThreadIds.peek().includes(thread);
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
    const directory = this.source.ownerKey.peek();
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
  canReplayPathSend(record: OwnSend | undefined, binding: ConversationBinding | undefined): boolean {
    const target = binding && { thread: binding.threadId };
    const path = this.pageDrafts.get(target).pathAttachment;
    // Only the instance that minted its ID can take it again; after that instance has ended Core refuses the ID (#613).
    const owner = this.source.owner.value;
    return !!target && !!record && this.ownSends.value.includes(record) && record.state === "unconfirmed" && record.kind === "path"
      && owner.state === "connected" && owner.info.instance_id === record.instance && target.thread === record.thread
      && !!path && path.key === record.draftKey && path.message.kind === "uncertain" && path.message.payload.command === "message.send";
  }

  replayPathSend(record: OwnSend | undefined, binding: ConversationBinding | undefined): Promise<boolean> {
    if (!record || !this.canReplayPathSend(record, binding)) return Promise.resolve(false);
    return binding ? this.deliver(binding, record.text, record, { thread: record.thread }) : Promise.resolve(false);
  }

  /** A plain send again: unconfirmed with its own ID, refused with a new one, both with its exact arguments (#618). */
  async resend(record: OwnSend | undefined, binding: ConversationBinding | undefined): Promise<boolean> {
    if (!record || !this.canResend(record, binding)) return false;
    return binding ? this.deliver(binding, record.text, record) : false;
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

  canEditSend(record: OwnSend, binding = this.binding.value): boolean {
    if (record.state !== "refused" || record.kind !== "plain" || !this.ownSends.value.includes(record) || binding?.threadId !== record.thread || !binding.mounted.value) return false;
    const draft = this.pageDrafts.get({ thread: record.thread });
    return draft.text.length === 0 && !draftHasContent(draft) && !draft.pathAttachment && !draft.preparingImages;
  }
  editSend(record: OwnSend, binding = this.binding.value): boolean {
    if (!binding?.capture(() => true)() || !this.canEditSend(record, binding)) return false;
    batch(() => {
      this.pageDrafts.text({ thread: record.thread }, record.text);
      this.endSend(record);
    });
    return true;
  }

  localSendAdmission(text: string, binding = this.binding.value) {
    return binding?.mounted.value && this.source.owner.value.state === "connected"
      ? this.sendAdmission(binding.threadId, text) : "unavailable" as const;
  }
  canResend(record: OwnSend | undefined, binding: ConversationBinding | undefined): boolean {
    const owner = this.source.owner.value;
    if (!record || !binding?.mounted.value || binding.threadId !== record.thread || !this.ownSends.value.includes(record) || record.kind !== "plain" || owner.state !== "connected") return false;
    const sendable = record.state === "unconfirmed" ? owner.info.instance_id === record.instance : record.state === "refused";
    return sendable && this.sendAdmission(record.thread, record.text, record) === "ready";
  }
  /** Send is blocked in a Thread by its own open send or by its count of unsaved accepted rows (#618). */
  ownSendBlocked(thread = this.selectedId.value): boolean {
    if (thread === undefined) return false;
    const rows = this.ownSends.value.filter(row => row.thread === thread);
    const admission = localSendAdmission(rows.some(isOpenSend), rows.filter(shownSend).length, [], "", () => true);
    return admission === "pendingphase" || admission === "slotsfull";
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
  private applyCommittedOwnRegion(thread: string, snapshot: WindowAcceptedSnapshot, current: () => boolean): void {
    const plan = snapshot.displayPlan;
    if (!plan || !current()) return;
    const region = plan.localRegion;
    if (!region.retire.length) return;
    const rows = this.ownSends.peek().filter(shownSend).filter(row => row.thread === thread);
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

  private async deliver(binding: ConversationBinding, text: string, retry?: OwnSend, draftTarget?: DraftTarget): Promise<boolean> {
    if (!binding.capture(() => binding.context.owner === this.source.ownerContext)()) return false;
    const { threadId } = binding;
    const open = this.openSend(threadId);
    if (open && open !== retry) return false;
    if (retry && (retry.state === "sending" || retry.state === "accepted" || retry.text !== text || !this.ownSends.peek().includes(retry))) return false;
    if (untracked(() => this.sendAdmission(threadId, text, retry)) !== "ready") return false;
    if (retry?.kind === "plain" && !untracked(() => this.canResend(retry, binding))) return false;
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
    const summary = this.source.threadRows.peek().get(threadId);
    const recovery = binding.controls.peek().recovery;
    const resumeRecovery = retry ? retry.resumeRecovery : recovery ? true : undefined;
    const args: MessageSendArgs = retry?.args ?? { thread_id: threadId, text, deliver: "next", ...(resumeRecovery ? { resume_recovery: true } : {}) };
    let record: OwnSend = { thread: threadId, place: retry?.place ?? (!this.rescueConversation && summary && projectThread(summary).status === "running" ? "pending" : "tail"),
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
    const payload: DraftMessagePayload = frozenMessage?.payload ?? (snapshot
      ? { command: "draft.submit", thread: threadId, draft: snapshot } : { command: "message.send", args });
    if (pathAttachment && draftTarget) this.pageDrafts.reserveMessage(draftTarget, pathAttachment.key, operationId, payload);
    // The send leaves preparation and takes the draft's place in History in one publication.
    batch(() => {
      if (record.preparing) {
        const { preparing: _, ...sending } = record;
        this.setSend(record, sending);
        record = sending;
      }
      if (kind === "plain" && draftTarget) this.pageDrafts.clear(draftTarget);
      if (!retry && draftTarget) this.choices.peek()?.pending.dispatched(threadId);
    });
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
    const binding = this.bindingFor(context.threadId);
    return binding?.context.owner === context.owner && binding.threadId === context.threadId ? binding.savedMessageIds.value : new Set();
  }

  observeThreadAnalytics(context: import("../../data/src").ThreadContext) { return observeThreadAnalytics(this.source, context); }

  setPanelTab(tab: RightPanelTab): void { this.panel.select(tab); }

  setPanelLayoutTab(id: string): void { this.panel.selectLayoutTab(id); }

  openInPanel(target: RightPanelTarget, opener?: () => boolean, fromPanel = false, activityRowOnPhone = false): void {
    if (target.kind === "human-question" && !target.binding.capture(() => this.route.peek().view === "conversation")()) return;
    this.panel.open(target, opener, fromPanel, activityRowOnPhone);
  }
  closePanelDetail(): void { this.panel.close(); }

  private panelOperationFacts() {
    const handle = this.binding.value?.handle;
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
    const handle = this.binding.value?.handle;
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
    const handle = this.binding.value?.handle;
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
    const binding = this.binding.peek();
    if (!binding) return;
    const decision = this.panelAction(id, action);
    if (decision.kind === "blocked" || decision.kind === "absent") return;
    const { handle, evict } = decision;
    const current = binding.capture(() => binding.handle === handle);
    if (!current()) return;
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
    if (!result || !current() || this.panelOperations.peek().get(id) !== pending) return;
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
    if (failure !== undefined) return { disposition: "failed", error: { key: openFailureKey("withdraw", failure) } };
  }

  async stopModel(binding: ConversationBinding | undefined, turnId: string): Promise<void> {
    const current = binding?.capture(() => true);
    const interrupt = binding?.controls.peek().interruptTurn;
    if (!current?.() || !interrupt || !("turnId" in interrupt) || interrupt.turnId !== turnId) return;
    const claim = this.claimReport();
    const out = await this.ops.turnInterrupt(turnId);
    if (current() || this.stopUnconfirmedHere(binding, out)) claim.settle(this.failure("turn.interrupt", out));
  }

  async stopRun(binding: ConversationBinding | undefined, runId: string, report?: FeedbackClaim): Promise<void> {
    const current = binding?.capture(() => true);
    if (!current?.()) return;
    const claim = report ?? this.claimReport();
    const out = await this.ops.runStop(runId);
    if (current() || this.stopUnconfirmedHere(binding, out)) claim.settle(this.failure("run.stop", out));
  }

  private stopUnconfirmedHere(binding: ConversationBinding | undefined, out: Outcome<unknown>): boolean {
    // Losing a connection retires reads, not an unanswered Stop pressed in this mounted pane.
    return !out.ok && out.error.kind === "unconfirmed" && !!binding &&
      binding.mounted.peek() && this.bindingFor(binding.threadId) === binding;
  }

  async actOnShell(binding: ConversationBinding, executionId: string, action: "background" | "stop", report?: FeedbackClaim): Promise<void> {
    const current = binding.capture(() => this.connection.peek() === "connected");
    if (!current() || !binding.shellActivity.isRunning(executionId)) return;
    const claim = report ?? this.claimReport();
    const result = await (action === "background" ? this.ops.shellBackground(executionId) : this.ops.shellStop(executionId));
    if (current()) claim.settle(this.failure(action === "background" ? "shell.background" : "shell.stop", result));
  }

  async stopRecovery(binding: ConversationBinding, target: RecoveryRunTarget): Promise<void> {
    if (sameRecoveryRun(binding.controls.peek().recovery?.stop, target)) await this.stopRun(binding, target.runId);
  }

  changeRecoveryModel(binding: ConversationBinding, target: NonNullable<RecoveryProjection["changeModel"]>): void {
    const current = binding.controls.peek().recovery?.changeModel;
    if (this.binding.peek() === binding && current?.ownerId === target.ownerId && current.threadId === target.threadId) this.openModelPicker();
  }

  async retryRecovery(binding: ConversationBinding, target: RecoveryRunTarget): Promise<void> {
    const current = binding.capture(() => true);
    const retry = binding.controls.peek().recovery?.retry;
    if (!current() || !retry || !("target" in retry) || !sameRecoveryRun(retry.target, target)) return;
    const claim = this.claimReport();
    const out = await this.ops.runRetry(target.runId);
    if (current()) claim.settle(this.failure("run.retry", out));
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
    const visit = this.selection.peek().visit;
    const cwd = this.details.value?.cwd;
    const claim = this.claimReport();
    const out = await this.ops.threadCreate(cwd !== undefined ? { cwd } : {});
    claim.settle(this.failure("thread.create", out));
    if (out.ok && this.selection.peek().visit === visit) this.openThread(out.value.thread_id);
  }

  private claimReport(): FeedbackClaim { return this.bandFeedback.peek().claim(); }

  private failure(action: RefusalOperation, out: { ok: true } | { ok: false; error: OpError }): string | undefined {
    return out.ok ? undefined : refusalWords(this.t.peek(), action, out.error, "band");
  }
}
