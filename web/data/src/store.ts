import { ENROLLED_TREE } from "./enrolled-tree-wire";
import { TreeReadAdmission } from "./tree-read-admission";
import type { NamedWatch } from "./named-request-cut";
import { pendingHoldEnvelope, type PendingHoldCut } from "./pending-hold";
import { activePosition, applyActivePage, chainStep, type ActivePage } from "./active-cut";
import { decodeHistoryEnds, decodeHistoryOffers, HISTORY_IMAGE_CAPABILITY, type HistoryOffer } from "./history-image";
import { summaryImages, SUMMARY_IMAGE_CAPABILITY, type SummaryEnvelope } from "./summary-image";
import { ReadLifecycle, followTransport, indexAction, initialLifecycle, readActivity, type Lifecycle as ReadState, type Accepted, type ReadResult, type Request } from "./read-lifecycle";
import { PageRun } from "./page-run";
import { ThreadPanelReads } from "./thread-panel-reads";
import { ArtifactFiles } from "./artifacts";
import { ShownFiles } from "./shown-files";
import { ThreadExporter, type PageFileEffects } from "./thread-export";
import { OwnerBinding, type BoundThread, type OwnerAvailability, type OwnerContext, type ThreadContext } from "./owner-context";
import { EMPTY_WORK_BODIES, beginThreadWork, initThreadWork, markThreadWork, projectCoreWork, retireLabels, settleLabels, settleThreadWork, workDemand, type CoreWorkCut, type WorkReceipt, type WorkScope } from "./store-work";
export { coreWorkKey } from "./store-work";
import { advancesLiveEpoch, beginDefinition, canReadDefinitions, beginDetail, canObserve, commitSavedSettings, currentDetail, definitionsNeeded, initObservation, qualifyObservedSettings, retireObservation, settleDefinition, settleDetail, settleWindow, threadRefresh, transitionObservation, windowRefusal, type EntryScope, type ObservationState, type SavedThreadSettings } from "./store-thread-observation";
import { INDEX_RETENTION_REFUSAL, applyCommittedRows as commitRows, listAdmits, listedMember, sameMembers, type ListedMember, rowDecidesMembership, sameRow, type CutExact, admitsChildTotals, settleChildTotals, admitsRow, admitsDisplayRow, exactFacts, nextListPage, observeCut, projectRows, rowShape, qualifiedRows, qualifiesBoundary, newerPlacement, removeOccurrence, settleDisplayedObservation, sortsBefore, sameListFilter, settleCut, startList, type ChildPageState, type ChildTotalCut, type CutObservation, type ListFilter, type ExactReceipt, type RowFence, type RowProof, type PagedState, type PendingMember, type ThreadListState, type IndexValue, type IndexPage, type PlacementReceipt } from "./store-index";
import { ThreadActionScope } from "./thread-action-scope";
import { admitSessionWatch, deliverWatch, initSession, MAX_WATCHED_THREADS, sessionLifecycle, shouldRequalifyRead, transitionSession, type Lifecycle, type OwnerView, type SessionEvent, type WatchDemand } from "./store-session";
export { MAX_WATCHED_THREADS, type OwnerView } from "./store-session";
export type { ChildPageState, ListFilter, ListedMember, PagedState } from "./store-index";
export { sameRow } from "./store-index";
import { LIST_READ_SCOPE, ReadCache, ReadLease, ReadCharge } from "./read-cache";
import { RetainedBudget, RetainedMap, retainedStringBytes, type RetainedReservation } from "./retained-budget";
import type { DefinitionKind, ShellDefinition } from "./schedules";
import type { HistoryWindowInput } from './history-input';
import { Handoff, type HandoffRecord } from "./handoff";
// The view-model: signals holding saved facts re-read through the proxy, never invented.
// Saved row images require explicit owner and read qualification.
import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { lostConnection, type OpError, type Outcome } from "./errors";
import { Link, type BridgeActions, type ConnectionState, type LinkEvent } from "./link";
import { microtaskSchedule, type Preview, type PreviewDiscardReason, type Schedule } from "./live";
import { Cancel, ownerReadKey, Operations, type ListQuery } from "./operations";

import type {
  HistoryItem,
  HistoryWindowArgs,
  HistoryWindowResult,
  ServerFrame,
  ThreadDetails,
  ThreadOpenCalls,
  ThreadSummary,
  WorkItem,
  Page,
} from "./protocol";
import { Refresher } from "./refresher";
import type { Transport } from "./transport";

/** Default page size for list reads (the owner's own maximum applies). */
export const PAGE_LIMIT = 50;
/** The owner reads `history.window` (Shellboy #268). With it, history is read by position and never walked. */
export const CAPABILITY_HISTORY_WINDOW = "history.window";
export const CAPABILITY_HISTORY_WINDOW_PLACEMENT = "history.window.placement";
const NO_CALLS: ThreadOpenCalls = { calls: [], omitted: 0, exact: true }, UNKNOWN_CALLS: ThreadOpenCalls = { ...NO_CALLS, exact: false };
const CAPABILITY_THREAD_TAGS = "thread.tags";

export interface Resource<T> {
  value: T | undefined;
  loading: boolean;
  /** Last read failed or the link/owner dropped since the value was read. */
  stale: boolean;
  error: OpError | undefined;
}

export type OwnerConnection = { readonly serial: number; readonly identity: "first" | "replaced" | "moved" | undefined };

/** One paged `thread.list` read into the row cache: the sidebar's All list or its Archive band. */
interface ListPages {
  key?: string;
  machine: ReadLifecycle<IndexValue, Readonly<ListFilter>>;
  hint: Signal<number>;
  action: ReadonlySignal<ReturnType<typeof indexAction>>;
  readonly state: Signal<ThreadListState>;
  readonly args: (filter: ListFilter) => ListQuery;
  readonly parent?: ThreadContext;
}

type HintKind = "owner" | "data";

/** `owner-replaced`: a new instance for the same owner key; `owner-moved`: a different owner key. */
/**
 * The store's qualified owner lifecycle for readers (Studio #668): `returned` is a new read generation of the same
 * instance, with or without a seen disconnect (an announcement or a resync), which retires every read in flight;
 * `available` is readable with no new generation (a subscription's first notify).
 */
export type PageTransport = "unavailable" | "available" | "returned" | "owner-replaced" | "owner-moved";
export interface HintWatch extends Handle { cool(): void }

export interface Handle {
  close(): void;
}

export function childPageKey(parent: string, archiveMode: "only" | "exclude"): string {
  return JSON.stringify([archiveMode, parent]);
}

/** A list a sidebar row was placed by: a band (`main`, `archive`, `pinned`) or a `childPageKey`. */
export type ListSource = "main" | "archive" | "pinned" | (string & {});

/** A list's membership and read state, as the sidebar places rows (Studio issue 593). */
export interface ListMembership extends Pick<PagedState<string>, "nextCursor" | "loaded" | "loading" | "emptyAllowed" | "action" | "actionBusy" | "error"> {
  /** The accepted members in list order; undefined until a read is accepted. */
  members?: readonly ListedMember[];
  filter?: Readonly<ListFilter>;
  /** The read reached the list's end (Studio issue 587: Archive answers the first Thread only after a complete, empty All). */
  complete?: boolean;
  /** The accepted cut was kept over a lost link and no read has accepted it again (Studio issue 654). */
  unconfirmed?: boolean;
}
export interface ChildMembership extends Omit<ChildPageState, "rows" | "items"> { rows: readonly ListedMember[] }

/** A computed that keeps its last value while `same` holds, so readers are not notified of an equal value. */
function stableComputed<T>(compute: () => T, same: (a: T, b: T) => boolean): ReadonlySignal<T> {
  let last: { value: T } | undefined;
  return computed(() => {
    const next = compute();
    if (last && same(last.value, next)) return last.value;
    last = { value: next };
    return next;
  });
}

/**
 * A membership projection that keeps the places it shows while a round of list reads runs (Studio issue 614):
 * `keep` puts the shown placement together with the live content. Outside a round it is the live value.
 */
type HeldPlaces<T> = ReadonlySignal<T> & { reviseShown(revise: (shown: T) => T): void; shown(): T | undefined };

function heldPlaces<T>(compute: () => T, same: (a: T, b: T) => boolean, held: () => boolean, keep: (shown: T, next: T) => T): HeldPlaces<T> {
  let last: { value: T } | undefined;
  const projected = computed(() => {
    let next = compute();
    if (last && held()) next = keep(last.value, next);
    if (last && same(last.value, next)) return last.value;
    last = { value: next };
    return next;
  });
  return Object.assign(projected, { shown: () => last?.value, reviseShown(revise: (shown: T) => T) { if (last) last.value = revise(last.value); } });
}

/** The shown members, with the awaiting count of the ones still listed: the count is content, not a place. */
function liveMarks(shown: readonly ListedMember[], next: readonly ListedMember[] | undefined): readonly ListedMember[] {
  const live = new Map(next?.map(member => [member.thread_id, member]));
  let same = true;
  const marked = shown.map(member => {
    const now = live.get(member.thread_id);
    if (!now || now.awaiting_named_count === member.awaiting_named_count) return member;
    same = false;
    return { ...member, awaiting_named_count: now.awaiting_named_count };
  });
  return same ? shown : marked;
}

/** A band's places held over a round: members, next cursor and completeness, for the filter it showed. */
function keepListPlaces(shown: ListMembership, next: ListMembership): ListMembership {
  if (!shown.loaded || !shown.members || !sameListFilter(shown.filter, next.filter)) return next;
  return { ...next, loaded: true, members: liveMarks(shown.members, next.members), nextCursor: shown.nextCursor, complete: shown.complete };
}

function sameTotals(a: ReadonlyMap<string, { count?: number; running?: number }>, b: ReadonlyMap<string, { count?: number; running?: number }>): boolean {
  return a.size === b.size && [...a].every(([key, left]) => { const right = b.get(key); return !!right && left.count === right.count && left.running === right.running; });
}

function sameView<T extends object>(a: T, b: T): boolean {
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => key === "members" || key === "rows"
    ? sameMembers(left[key] as readonly ListedMember[] | undefined, right[key] as readonly ListedMember[] | undefined)
    : Object.is(left[key], right[key]));
}

/** One borrowed detail observation, qualified by its successful read's owner epoch. */
export interface ThreadDetailObservation {
  readonly context: ThreadContext;
  readonly value: ThreadDetails;
  isCurrent(): boolean;
}

export interface SavedSettingsAction {
  readonly threadId: string;
  readonly connection?: string | null;
  isCurrent(): boolean;
  /** Shows the owner's committed `thread.set` answer for this capture's owner; an equal or newer saved revision wins. */
  commit(details: ThreadDetails): void;
}

export interface ThreadHandle extends Handle {
  readonly context: ThreadContext;
  captureSavedSettings(): SavedSettingsAction | undefined;
  savedSettingsPublication(): Promise<void> | undefined;
  captureDetail(): ThreadDetailObservation | undefined;
  readonly threadId: string;
  readonly detail: ReadonlySignal<Resource<ThreadDetails>>;
  readonly savedSettings: ReadonlySignal<SavedThreadSettings | undefined>;
  readonly work: ReadonlySignal<Resource<Page<WorkItem>>>;
  readonly workBodies: ReadonlySignal<ReadonlyMap<string, string>>;
  readonly panelReads: ThreadPanelReads;
  setWorkActive(active: boolean): void;
  /** Reads the Thread detail, Work or a definition list again after a failed read: its Section's Retry (#603). */
  retryRead(kind: "thread" | "work" | DefinitionKind): void;
  readonly definitions: Readonly<Record<DefinitionKind, ReadonlySignal<Resource<ReadonlyMap<string, ShellDefinition>>>>>;
  observeDefinitions(): () => void;
  readonly preview: ReadonlySignal<Preview>;
  readonly handoff: ReadonlySignal<readonly HandoffRecord[]>;
  readonly handoffOverflow: ReadonlySignal<boolean>;
  liveEpoch(): number;
  readonly liveEpochSignal: ReadonlySignal<number>;
  captureHandoffReplacement(): readonly HandoffRecord[] | undefined;
  commitHandoffReplacement(): void;
  /** Release one live record by its key (`HandoffRecord.key`). */
  releaseAcceptedHandoff(key: string): void;
  /** Counts hints for this Thread's history while the owner has `history.window`; the window reader follows it. */
  readonly historyTick: ReadonlySignal<number>;
  takeHistoryOffer(): HistoryOffer | undefined;
  /** One positional read. Nothing is sent for a closed or paused Thread. */
  readonly readCache: ReadCache;
  readWindow(args: Omit<HistoryWindowArgs, "thread_id">, cancel: Cancel): Promise<import("./errors").ThreadReadOutcome<HistoryWindowInput>>;
  /** Cancels this Thread's reads (what leaving the view does). */
  cancelReads(): void;
  refresh(): Promise<void>;
  /** Stops reads and hints for this Thread, keeping what it has. */
  pause(): void;
  resume(): void;
}

export interface DataOptions {
  ownerContext: OwnerContext;
  connect(endpoint: string): Transport;
  rescueSession?: string;
  /** Only the page composition grants same-origin file effects; rescue has none. */
  pageFiles?: PageFileEffects;
  retainedBudget: RetainedBudget;
  /** UUID source for client-local pending keys. Defaults to `crypto.randomUUID`. */
  newId?: () => string;
  /** When live text is shown: called once per burst of frames. The app passes an animation frame. */
  schedule?: Schedule;
  /** End-of-task watch coalescing, separate from live preview frames. */
  deferWatch?: Schedule;
}

const emptyPaged = (): ThreadListState => ({
  items: [],
  loaded: false,
  loading: false,
  loadingMore: false,
  emptyAllowed: false,
  stale: false,
  error: undefined,
});

type LabelEffects = { cancel: Cancel; lease: ReadLease; detach: () => void };

class ThreadEntry {
  panelReads?: ThreadPanelReads;
  readonly retained: RetainedMap<string, true>;
  readonly observation = signal(initObservation());
  transition(event: Parameters<typeof transitionObservation>[1]): void {
    this.observation.value = transitionObservation(this.observation.peek(), event);
  }
  get closed(): boolean { return this.observation.peek().lifetime === "closed"; }
  get paused(): boolean { return this.observation.peek().lifetime === "paused"; }
  readonly detail = computed(() => this.observation.value.detail);
  readonly savedSettings = computed(() => this.observation.value.savedSettings?.source as SavedThreadSettings | undefined);
  private detailLease?: ReadLease;
  private savedLease?: ReadLease;

  publishDetail(state: ObservationState, epoch: number, revision?: number, lease = this.detailLease): void {
    const previous = this.observation.peek();
    const next = qualifyObservedSettings(state, epoch, revision);
    // The two views can share one pin. Keep the older pin only while it backs Settings.
    const savedLease = !next.savedSettings ? undefined : next.savedSettings === previous.savedSettings ? this.savedLease : lease;
    const retired = new Set([this.detailLease, this.savedLease]);
    this.detailLease = lease;
    this.savedLease = savedLease;
    batch(() => {
      this.observation.value = next;
      for (const pin of retired) if (pin !== lease && pin !== savedLease) pin?.close();
    });
  }

  commitSaved(epoch: number, details: ThreadDetails): void {
    const previous = this.observation.peek();
    const next = commitSavedSettings(previous, epoch, details);
    if (next === previous) return;
    // The committed answer is not a cached read; the pin that backed the older value is released.
    const retired = this.savedLease;
    this.savedLease = undefined;
    batch(() => {
      this.observation.value = next;
      if (retired !== this.detailLease) retired?.close();
    });
  }

  retireDetail(): void {
    this.detailLease?.close();
    this.savedLease?.close();
    this.detailLease = this.savedLease = undefined;
  }
  readonly definitions = {
    schedule: computed(() => this.observation.value.definitions.schedule),
    service: computed(() => this.observation.value.definitions.service),
  };
  readonly historyTick = computed(() => this.observation.value.historyTick);
  historyOffer?: HistoryOffer;
  notifyHistory(offer?: HistoryOffer): void {
    this.historyOffer = offer;
    this.transition("historyNotification");
  }
  readonly displayed = new Map<string, ReadLease>();
  display(key: string, lease: ReadLease): void {
    this.displayed.get(key)?.close();
    this.displayed.set(key, lease);
  }
  readonly workState = signal(initThreadWork());
  readonly work = computed(() => this.workState.value.status);
  readonly workBodies = computed(() => this.workState.value.labels?.bodies ?? EMPTY_WORK_BODIES);
  get workRefs(): number { return this.workState.peek().refs; }
  labelEffects?: LabelEffects;
  workLeases = new Cancel();
  /** Unsaved model text; its signal is the handle's `preview`. */
  live: Handoff;
  /** Cancels this Thread's reads: dropped if queued, a `cancel` frame if sent. Replaced on resume. */
  definitionLeases = new Cancel();
  cancel = new Cancel();
  get id() { return this.context.threadId; }
  liveOrdinal?: () => number;
  liveRefs = 0;
  ordinaryReaders = 0;
  ordinaryStarted = false;
  constructor(readonly context: ThreadContext, schedule: Schedule, budget: RetainedBudget) {
    this.live = new Handoff(schedule, () => this.liveOrdinal!(), budget);
    this.retained = new RetainedMap(budget, undefined, true);
  }
  retainHandle(): void {
    this.retained.pin("handle");
    this.retained.set("handle", true, 768 + retainedStringBytes(this.id));
  }
  get preview(): ReadonlySignal<Preview> {
    return this.live.preview;
  }
}

/** Negative body exclusivity needs complete attribution across the bounded observed Thread scope. */


type RetainedThreadRow = { row?: ThreadSummary; exact?: ExactReceipt; proof?: RowProof & { ownerEpoch: number } };
const rowBytes = (row: ThreadSummary) => 192 + retainedStringBytes(row.thread_id) + retainedStringBytes(JSON.stringify(row));


declare const ownerSourceBrand: unique symbol;
/**
 * A value that carries the store's raw owner members (owner view, link state, link). Only ui-core's
 * owner-connection facts read them; a screen input names this plus the members it reads (Studio 558 step 12).
 */
export type OwnerSource = { readonly [ownerSourceBrand]: true };

export class ShellboyData {
  declare readonly [ownerSourceBrand]: true;
  readonly ownerContext: OwnerContext;

  threadContext(threadId: string): ThreadContext {
    return Object.freeze({ owner: this.ownerContext, threadId });
  }

  /** The row a list accepted for this Thread: what a sidebar row node reads by key (Studio issue 593). */
  listedRow(source: ListSource, id: string): ThreadSummary | undefined {
    // While places are held, a row shows the row the store holds: the newest content, also for a held place whose
    // row already left its list, or whose list's read is still on the wire (Studio issue 614).
    const listed = this.listedRows.value.get(source)?.get(id);
    return this.holdsPlaces() ? this.threadRows.value.get(id) ?? listed : listed;
  }
  readonly link: Link;
  /** The named bridge actions screens take; the same link, without its generic call. */
  readonly bridge: BridgeActions;
  readonly binding: OwnerBinding;
  readonly operations: Operations;
  readonly artifactFiles: ArtifactFiles;
  readonly shownFiles: ShownFiles;
  readonly threadExporter: ThreadExporter;

  private readonly session = signal(initSession());
  private readonly deferWatch: Schedule;
  private get readQualificationEpoch() { return this.session.peek().readEpoch; }
  readonly connectionGeneration = computed(() => this.session.value.connectionGeneration);
  readonly desktop = computed(() => this.session.value.desktop);
  readonly loginStartup = computed(() => this.session.value.loginStartup);
  readonly team = computed(() => this.session.value.team);
  readonly localAttachments = computed(() => this.session.value.localAttachments);
  readonly canAttach = computed(() => {
    const { localAttachments, owner } = this.session.value;
    return localAttachments && owner.state === "connected" && !!owner.info.instance_id;
  });
  readonly desktopDiagnostic = computed(() => this.session.value.desktopDiagnostic);
  readonly rescue = computed(() => this.session.value.rescue);
  readonly releaseNotice = computed(() => this.session.value.releaseNotice);
  readonly launcher = computed(() => this.session.value.launcher);
  readonly managedInstance = computed(() => this.launcher.value?.instance_id ?? null);
  readonly startupProgress = computed(() => this.session.value.startupProgress);
  readonly startupStage = computed(() => this.session.value.startupStage);
  readonly ownerLocations = computed(() => this.session.value.locations);
  readonly revealPlatform = computed(() => this.session.value.revealPlatform);
  readonly enrolledOwner = computed(() => this.session.value.enrolledOwner);
  readonly pathBrowse = computed(() => this.session.value.pathBrowse);
  readonly coreManagement = computed(() => this.session.value.coreManagement);
  readonly bundledServicesVersion = computed(() => this.session.value.bundledServicesVersion);
  /** The Core record's running Core, for display (Studio issue 674). */
  readonly runningCore = computed(() => this.session.value.runningCore);
  private readonly coreWorkLife = signal<ReadState<CoreWorkCut>>(initialLifecycle());
  private readonly coreWorkReader = new ReadLifecycle<CoreWorkCut>(life => { this.coreWorkLife.value = life; });
  private coreWorkRefs = 0;
  readonly coreWork = computed(() => projectCoreWork(this.coreWorkLife.value));

  /**
   * Core settings' demand for the work list (Studio issue 674). A released page's cut is no proof any more: it is shown
   * again at once on the next open and read again. The reader follows the owner from the first demand on.
   */
  watchCoreStatus(): Handle {
    if (this.coreWorkRefs++ === 0) {
      const request = this.coreWorkRequest();
      if (this.coreWorkLife.peek().mode.attachment === "cooled") this.coreWorkReader.dispatch({ type: "warm", request });
      else {
        this.coreWorkReader.dispatch({ type: "demand", newScope: true, available: this.canRead() && this.coreManagement.peek(), request });
        this.observePageTransport(event => this.followCoreWork(event));
      }
      this.scheduleWatch();
    }
    let closed = false;
    return { close: () => {
      if (closed) return;
      closed = true;
      if (--this.coreWorkRefs) return;
      batch(() => {
        this.coreWorkReader.dispatch({ type: "cancel", unconfirm: true });
        this.coreWorkReader.dispatch({ type: "cool" });
      });
      this.scheduleWatch();
    } };
  }

  /**
   * A return of the same instance is no proof either: a frame may be missed while the connection was away, so the kept cut
   * waits for the new generation's own walk. Without core management nothing is read.
   */
  private followCoreWork(event: PageTransport): void {
    const managed = this.coreManagement.peek();
    const unavailable = { type: "cancel", unavailable: true, unconfirm: true } as const;
    batch(() => {
      if (event === "returned") this.coreWorkReader.dispatch(unavailable);
      if (managed || event === "owner-moved") this.coreWorkReader.dispatch(followTransport(event, this.coreWorkRequest(), { keep: true, unconfirmOnLoss: true }));
      if (!managed) this.coreWorkReader.dispatch(unavailable);
      this.dropEndedCoreWork();
    });
  }

  /**
   * The list stays over a lost connection as long as the session still knows a running Core. Without one it would read as
   * still running (Studio issue 674). Whether the reader may read stays the transport's alone.
   */
  private dropEndedCoreWork(): void {
    const { owner, runningCore } = this.session.peek();
    if (!runningCore && owner.state !== "connected" && this.coreWorkLife.peek().cut) this.coreWorkReader.dispatch({ type: "cancel", drop: true });
  }

  /** Stop a Core started outside Studio. After its accepted answer nothing of that Core stays once its connection ends. */
  async shutdownCore(instance: string): Promise<Outcome<true>> {
    const result = await this.operations.ownerShutdown(instance);
    if (result.ok) this.sessionEvent({ kind: "coreEnded", instance });
    return result;
  }

  private coreWorkRequest(): Request<CoreWorkCut> {
    return { intent: "hint", execute: cancel => this.walkCoreWork(cancel) };
  }

  /** The list-change hint, and the Retry of a read that failed. */
  refreshCoreWork(): void {
    this.coreWorkReader.dispatch({ type: "demand", request: this.coreWorkRequest() });
  }

  /** At most four pages of one instance's list, accepted whole; a longer list is accepted as incomplete. */
  private async walkCoreWork(cancel: Cancel): Promise<ReadResult<CoreWorkCut>> {
    const owner = this.owner.peek();
    const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
    if (!instance || !this.coreManagement.peek()) return { kind: "cancelled" };
    let bytes = 128 + retainedStringBytes(instance), accepted = false;
    const charge = ReadCharge.pinned(this.retainedBudget, bytes);
    const off = cancel.add(() => charge.close());
    const pages: Page<WorkItem>[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      do {
        if (cursor !== undefined) cursors.add(cursor);
        const out = await this.operations.coreStatus(instance, cursor, { cancel });
        if (cancel.cancelled) return { kind: "cancelled" };
        // A read the connection ended is no result: the transport's next event asks again.
        if (!out.ok) return out.error.kind === "cancelled" || lostConnection(out.error) ? { kind: "cancelled" } : { kind: "failed", error: out.error };
        pages.push(out.value);
        charge.resize(bytes += retainedStringBytes(JSON.stringify(out.value)));
        cursor = out.value.next_cursor;
      } while (cursor !== undefined && !cursors.has(cursor) && pages.length < 4);
      accepted = true;
      return { kind: "accepted", value: { instance, pages }, depth: pages.length, complete: cursor === undefined, leases: [charge], replace: "all" };
    } finally {
      off();
      if (!accepted) charge.close();
    }
  }
  private readonly listSig = signal<ThreadListState>(emptyPaged());
  /**
   * A round of list reads runs (Studio issue 614): the bands keep the places they show, and every accepted place
   * moves in one step when the round ends. The person's own act, or a lost connection, ends the hold at once.
   */
  private readonly placesHeld = signal(false);
  private readonly holdsPlaces = () => this.placesHeld.value && this.owner.value.state === "connected";
  /** The lists the next round reads. */
  private readonly owedLists = new Set<ListPages>();
  /** The lists of the round that runs; the hold ends when the last of them ends its read. */
  private round?: { targets: readonly ListPages[]; settled: () => void };
  private readonly childTotalDemand = new Map<string, { parent: ThreadContext; archiveMode: "only" | "exclude"; cancel: Cancel }>();
  private readonly childTotalCuts = signal<ReadonlyMap<string, ChildTotalCut>>(new Map());
  /** Per tracked total, how often a committed row could have changed it (Studio issue 593). */
  private readonly totalHints = new Map<string, number>();
  // Hints and read epochs qualify replacements, not the already displayed facts.
  /** The shown numbers of each tracked total; the same map while no number changes (Studio issue 593). */
  readonly childTotals: ReadonlySignal<ReadonlyMap<string, { count?: number; running?: number }>> = stableComputed(
    () => new Map([...this.childTotalCuts.value].map(([key, { count, running }]) => [key, { count, running }])), sameTotals);

  trackChildTotals(parent: ThreadContext, archiveMode: "only" | "exclude"): Handle {
    return this.binding.thread(parent, thread => this.trackBoundChildTotals(thread, archiveMode), () => { throw new Error("Child totals require their parent owner"); });
  }

  private trackBoundChildTotals(parent: BoundThread, archiveMode: "only" | "exclude"): Handle {
    const key = childPageKey(parent.threadId, archiveMode);
    const demand = { parent, archiveMode, cancel: new Cancel() };
    this.childTotalDemand.set(key, demand);
    this.refreshChildTotals();
    return { close: () => {
      if (this.childTotalDemand.get(key) !== demand) return;
      this.childTotalDemand.delete(key);
      this.totalHints.delete(key);
      demand.cancel.cancel();
      const cuts = new Map(this.childTotalCuts.peek());
      cuts.delete(key);
      this.childTotalCuts.value = cuts;
    } };
  }

  /**
   * Read the child totals that changed (Studio issue 593): `touched` names the parents whose totals a
   * committed row can have changed, "all" every tracked one; without it, only totals not read yet.
   */
  private refreshChildTotals(touched?: ReadonlySet<string> | "all"): void {
    if (touched) for (const [key, demand] of this.childTotalDemand) {
      if (touched === "all" || touched.has(demand.parent.threadId)) this.totalHints.set(key, (this.totalHints.get(key) ?? 0) + 1);
    }
    if (touched !== undefined && touched !== "all" && !touched.size) return;
    if (this.listRefs && this.childTotalDemand.size && this.canRead() && (!this.authorizeEachRead || this.enrolledTree.peek())) void this.refresher.requestFresh("child-totals");
  }

  private async readChildTotals(onSent: () => void): Promise<void> {
    const owner = this.owner.peek();
    if (owner.state !== "connected" || !owner.info.instance_id || (this.authorizeEachRead && !this.enrolledTree.peek())) return;
    const epoch = this.readQualificationEpoch;
    const current = (key: string) => {
      const lease = this.childTotalDemand.get(key);
      if (!this.listRefs || !this.canRead() || !lease) return;
      return { epoch: this.readQualificationEpoch, hint: this.totalHints.get(key) ?? 0, lease };
    };
    for (const [key, demand] of [...this.childTotalDemand]) {
      const hint = this.totalHints.get(key) ?? 0;
      const receipt = { epoch, hint, lease: demand };
      if (!admitsChildTotals(receipt, current(key))) continue;
      const cut = this.childTotalCuts.peek().get(key);
      if (cut?.epoch === epoch && cut.hint === hint && !cut.owed) continue;
      const read = { selectedInstance: owner.info.instance_id, onSent, cancel: demand.cancel };
      if (this.authorizeEachRead && demand.archiveMode !== "exclude") continue;
      const query = (state?: "running") => {
        const send = () => this.operations.childCount(demand.parent, demand.archiveMode, state, read);
        return this.authorizeEachRead ? this.treeAdmission.read(false, demand.cancel, send) : send();
      };
      const count = await query();
      if (!count || !admitsChildTotals(receipt, current(key))) continue;
      const running = await query("running");
      if (!running) continue;
      const settled = settleChildTotals(receipt, current(key), { count, running }, cut);
      if (settled) this.childTotalCuts.value = new Map(this.childTotalCuts.peek()).set(key, settled);
    }
  }

  private readonly childPages = new Map<string, ListPages & { parent: ThreadContext; refs: number }>();
  private readonly childCuts = signal<ReadonlyMap<string, { parent: ThreadContext; cut: ThreadListState }>>(new Map());
  readonly childLists = computed<ReadonlyMap<string, ChildPageState>>(() => {
    const cuts = this.childCuts.value;

    return new Map([...cuts].map(([key, { parent, cut }]) => {
      const { shape, leasedRows, exactRows, pages: _pages, continuation, ...state } = cut;
      const pages = this.childPages.get(key);
      const projection = pages?.action.value;
      const action = projection?.busy ? "busy" : projection?.action;
      return [key, { ...state, parent, firstLoading: !state.loaded && state.loading, partial: !state.complete,
        nextCursor: continuation?.cursor, actionBusy: projection?.busy, readRetryBlocked: !this.canRead(), action: action === "refresh" ? undefined : action,
        rows: projectRows(state.items, shape, leasedRows, exactRows) }];
    }));
  });
  /**
   * The child pages as the sidebar places them: membership only (Studio issue 593). An entry keeps its object
   * while only row content changes; a row node reads its content with `listedRow`.
   */
  private readonly shownChildPlaces = (() => {
    let last: ReadonlyMap<string, ChildMembership> = new Map();
    const projected = computed(() => {
      const pages = this.childLists.value;
      const next = new Map<string, ChildMembership>();
      let same = pages.size === last.size;
      const held = last.size > 0 && this.holdsPlaces();
      for (const [key, { rows, items: _items, ...state }] of pages) {
        let view: ChildMembership = { ...state, rows: rows.map(listedMember) };
        const prior = last.get(key);
        // A page that showed its rows keeps their places over a round (Studio issue 614).
        if (held && prior?.loaded) view = { ...view, loaded: true, rows: liveMarks(prior.rows, view.rows), nextCursor: prior.nextCursor };
        const kept = prior && sameView(prior, view) ? prior : view;
        same &&= kept === prior;
        next.set(key, kept);
      }
      return last = same ? last : next;
    });
    return Object.assign(projected, { shown: (key: string) => last.get(key), reviseShown(key: string, ids: ReadonlySet<string>) {
      const shown = last.get(key);
      if (!shown || !shown.rows.some(row => ids.has(row.thread_id))) return;
      last = new Map(last).set(key, { ...shown, rows: shown.rows.filter(row => !ids.has(row.thread_id)) });
    } });
  })();
  readonly childMembership: ReadonlySignal<ReadonlyMap<string, ChildMembership>> = this.shownChildPlaces;
  private readonly listPages: ListPages = this.makeListPages(this.listSig, filter => listArgs(filter, (this.treeList || filter.enrolledRoots === true) && !flatList(filter)));
  /** The Archive band: the same filter with `archived: "only"`, in pages like the list. */
  private readonly archivePages: ListPages = this.makeListPages(signal(emptyPaged()), filter => listArgs({ ...filter, archived: "only" }, this.treeList && !flatList(filter)));
  private readonly retainedRows: RetainedMap<string, RetainedThreadRow>;
  /** Rows a by-ID read is in flight for: a list baseline shares it (one read positions every list holding the row). */
  private readonly exactReads = new Map<string, { epoch: number; generation: number }>();
  private listCacheWatch?: () => void;
  private readonly threadRowsSig = signal<ReadonlyMap<string, ThreadSummary>>(new Map());
  private readonly pinnedCut = signal<ThreadListState>(emptyPaged());
  private readonly pinnedPages = this.makeListPages(this.pinnedCut, filter => listArgs({ ...filter, archived: "exclude", tags: [...(filter.tags ?? []), "pin"] }, false));
  private activeFlight?: { cancel: Cancel; pages: { page: ActivePage; charge: ReadCharge }[]; size: number; through: number; unfenced: boolean };
  private activeAt?: number;
  /** The summary chain (Studio issue 593): every change page from `from` through `at` was seen in this epoch and generation. */
  private summaryChain?: { epoch: number; generation: number; instance: string; from: number; at: number };
  private readonly activeThreadIdsSig = signal<readonly string[]>([]);
  readonly activePartial = signal(false);
  private readonly rowSources = signal<ReadonlySet<() => Iterable<string>>>(new Set());
  private stopRowSources?: () => void;
  private heldIdCharge?: RetainedReservation;
  /** Held IDs whose row no accepted read has brought since they were added or since a resync. */
  private readonly heldUnread = new Set<string>();
  /** The last read of the open Threads' rows was not accepted: rule 3 of Studio issue 593 asks for it again. */
  private openRowsOwed = false;
  /** Accepted owner identity for tree focus and reveal, unchanged by transport gaps. */
  /** The Core record's instance: the last connected owner's, kept over a lost connection (Studio issue 603). */
  readonly sidebarOwner = computed(() => this.session.value.ownerRecord?.instance_id);
  /** The Core record (Studio issue 603): the last connected owner's facts, for display. Read it through `recordInfo`. */
  readonly ownerRecord = computed(() => this.session.value.ownerRecord);
  private readonly threadActionScopeSig = signal(new ThreadActionScope(false));
  readonly threadActionScope: ReadonlySignal<ThreadActionScope> = this.threadActionScopeSig;
  private exactReadSequence = 0;
  private readonly pagePlacement = new WeakMap<object, PlacementReceipt>();
  private readonly bandDemand: Partial<Record<"archive" | "pinned", { filter: Readonly<ListFilter>; epoch: number; hint: number }>> = {};
  private readonly pendingCuts = new Set<{
    epoch: number; generation: number; members: Map<string, PendingMember>;
    holds: Map<string, ReadCharge>; disqualified: boolean;
  }>();
  private listFactGeneration = 0;
  private indexOwnerEpoch = 0;
  /** The read epoch of the last move to another data directory: a cut read before it is no reread's base. */
  private directoryEpoch = 0;
  private readonly heldThreadIdsSig = signal<readonly string[]>([]);
  private readonly filterSig = signal<ListFilter>({});
  private listRefs = 0;
  private entries = new Map<string, ThreadEntry>();
  private readonly deletionHint = signal<{ ids?: readonly string[] }>({});
  /** A hint without IDs invalidates every open deletion preview. */
  readonly deletePreviewHint: ReadonlySignal<{ ids?: readonly string[] }> = this.deletionHint;
  /**
   * Every keyed or owner-wide change. For readers that are not Thread lists and get no committed row (the
   * Inboxes without the named watch, the named Inbox, the App catalogue, the filter names, Large Threads, the Set parent picker);
   * the Thread lists, the child totals and the awaiting read take their own hints (Studio issue 593).
   */
  readonly listHint = signal(0);
  private readonly trimChange = signal<{ ids?: readonly string[] }>({});
  readonly trimReviewChange: ReadonlySignal<{ ids?: readonly string[] }> = this.trimChange;
  readonly indexChanged = signal(0);
  readonly configChanged = signal(0);
  readonly retentionChanged = signal(0);
  private readonly hintWatchers = new Map<string, Map<(kind: HintKind) => void, boolean>>();
  private readonly schedule: Schedule;
  private readonly refresher: Refresher;

  readonly connection: ReadonlySignal<ConnectionState>;
  /** Connection status is separate from successful reads that happen to be empty. */
  readonly availability = computed<OwnerAvailability>(() => {
    if (this.connection.value !== "open") return this.link.refusal.value ?? "connecting";
    const owner = this.owner.value;
    if (owner.state === "connected") return "connected";
    return owner.state === "unknown" ? "connecting" : "ownerDown";
  });
  readonly owner: ReadonlySignal<OwnerView>;
  /** Features the owner advertises (empty until protocol 3). Enable features from this. */
  readonly capabilities: ReadonlySignal<string[]>;
  readonly bridgeVersion: ReadonlySignal<string | undefined>;
  /** Which owner this bridge talks to. Only after sign-in. */
  readonly dataDir: ReadonlySignal<string | undefined>;
  /** The data directory of the last connected owner (Studio issue 590); it changes only when the owner moves. */
  readonly ownerDataDir: ReadonlySignal<string | undefined>;
  /** Accepted scope for held views and tab copies. */
  readonly ownerKey = computed(() => this.session.value.ownerKey);
  /** The same key from hello, for bridge-owned facts available before Core connects. */
  readonly bridgeOwnerKey = computed(() => this.session.value.socketOwnerKey);
  /**
   * Each connection to an owner, with the session's one answer to whose facts these are (`ownerIdentityChange`,
   * Studio issues 590, 613): `undefined` identity is the same instance again. Undefined before the first connection.
   */
  get ownerConnection(): ReadonlySignal<OwnerConnection | undefined> { return this.ownerConnectionSig; }
  private readonly ownerConnectionSig = signal<OwnerConnection | undefined>(undefined);
  readonly listen: ReadonlySignal<string | undefined>;
  /** Undecodable frames seen (count and last reason); a bug indicator, not a user message. */
  readonly invalidFrames: ReadonlySignal<{ count: number; last: string | undefined }>;
  /** Last `error` frame from the bridge (e.g. an invalid watch). */
  readonly bridgeError: ReadonlySignal<{ code: string; message: string } | undefined>;
  readonly threadList: ReadonlySignal<PagedState<ThreadSummary> & Pick<ThreadListState, "filter" | "complete" | "unconfirmed">>;
  readonly threadRows: ReadonlySignal<ReadonlyMap<string, ThreadSummary>>;
  readonly pinnedThreads: ReadonlySignal<readonly ThreadSummary[]>;
  readonly listThreadIds: ReadonlySignal<readonly string[]>;
  readonly threadListMeta: ReadonlySignal<Omit<ThreadListState, "items" | "continuation"> & Pick<PagedState<string>, "nextCursor">>;
  readonly pinnedThreadIds: ReadonlySignal<readonly string[]>;
  /**
   * A pin set for the current filter has been accepted, or the owner has no pins (no `thread.tags`); a filter
   * change retires it (Studio issue 587).
   */
  readonly pinSetAccepted: ReadonlySignal<boolean>;
  readonly pinnedError: ReadonlySignal<OpError | undefined>;
  readonly pinnedRetryPending: ReadonlySignal<boolean>;
  /** Archived Threads for the sidebar's Archive band (`thread.list` with `archived: "only"`). */
  readonly archivedList: ReadonlySignal<PagedState<ThreadSummary> & Pick<ThreadListState, "filter" | "complete">>;
  readonly noThreads: ReadonlySignal<boolean>;
  readonly archivedThreadIds: ReadonlySignal<readonly string[]>;
  /** The main list as the sidebar places it: membership and read state, unchanged by row content (Studio issue 593). */
  readonly listMembership: HeldPlaces<ListMembership>;
  /** The Archive band's membership, like `listMembership`. */
  readonly archiveMembership: HeldPlaces<ListMembership>;
  /** The Pinned band's membership, like `listMembership`. */
  readonly pinnedMembership: ReadonlySignal<readonly ListedMember[]>;
  private readonly listedRows: ReadonlySignal<ReadonlyMap<ListSource, ReadonlyMap<string, ThreadSummary>>>;
  readonly activeThreadIds: ReadonlySignal<readonly string[]>;
  readonly heldThreadIds: ReadonlySignal<readonly string[]>;
  readonly listFilter: ReadonlySignal<ListFilter>;

  readonly retainedBudget: RetainedBudget;
  readonly reads: ReadCache;
  readonly authorizeEachRead: boolean;
  /** The sidebar is a tree whose top-level rows are the roots read; a flat-only route reads the plain list. */
  private readonly treeList: boolean;
  private readonly enrolledTree = signal(false);
  private readonly treeAdmission = new TreeReadAdmission();

  constructor(options: DataOptions) {
    this.ownerContext = options.ownerContext;
    this.binding = new OwnerBinding(this.ownerContext);
    this.artifactFiles = new ArtifactFiles(this.binding, options.pageFiles?.request);
    this.shownFiles = new ShownFiles(options.pageFiles);
    this.threadExporter = new ThreadExporter(this.binding, options.pageFiles);
    const endpoint = options.rescueSession === undefined ? this.ownerContext.endpoint
      : this.ownerContext.endpoint.replace(/\/ws$/, `/rescue-ws/${encodeURIComponent(options.rescueSession)}`);
    const transport = options.connect(endpoint);
    this.authorizeEachRead = transport.authorizeEachRead === true;
    this.treeList = transport.flatThreadList !== true;
    this.retainedBudget = options.retainedBudget;
    this.reads = new ReadCache(this.retainedBudget, (scope, invalidate) => {
      if (typeof scope === "string") return this.watchHints(scope, invalidate);
      if (scope !== LIST_READ_SCOPE) return undefined;
      this.listCacheWatch = invalidate;
      this.scheduleWatch();
      return { cool() {}, close: () => { this.listCacheWatch = undefined; this.scheduleWatch(); } };
    }, this.authorizeEachRead);
    this.retainedRows = new RetainedMap(this.retainedBudget, id => {
      const next = new Map(this.threadRowsSig.peek());
      next.delete(id);
      this.threadRowsSig.value = next;
    }, true);
    this.link = new Link(transport);
    this.bridge = this.link;
    this.schedule = options.schedule ?? microtaskSchedule;
    this.deferWatch = options.deferWatch ?? microtaskSchedule;
    const newId = options.newId ?? defaultNewId;
    this.operations = new Operations(this.link, newId, () => this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW), this.reads, {
      binding: this.binding,
      generation: () => this.readQualificationEpoch,
      availability: () => this.availability.peek(),
    });
    this.refresher = new Refresher((key, onSent) => this.read(key, onSent));
    this.connection = this.link.connection;
    this.owner = computed(() => this.session.value.owner);
    this.capabilities = computed(() => {
      const o = this.owner.value;
      return o.state === "connected" ? o.info.capabilities : [];
    });
    this.bridgeVersion = computed(() => this.session.value.bridgeVersion);
    this.dataDir = computed(() => this.session.value.dataDir);
    this.ownerDataDir = computed(() => this.session.value.ownerDataDir);
    this.listen = computed(() => this.session.value.listen);
    this.invalidFrames = computed(() => this.session.value.invalidFrames);
    this.bridgeError = computed(() => this.session.value.bridgeError);
    const rowsOf = ({ shape, leasedRows, exactRows, pages: _pages, continuation, ...state }: ThreadListState) => {
      const items = projectRows(state.items, shape, leasedRows, exactRows);
      return { ...state, items, nextCursor: continuation?.cursor, acceptedRows: shape === undefined ? undefined : items };
    };
    this.threadList = computed(() => ({ ...rowsOf(this.listSig.value), action: this.listPages.action.value.action, actionBusy: this.listPages.action.value.busy }));
    this.archivedList = computed(() => ({ ...rowsOf(this.archivePages.state.value), action: this.archivePages.action.value.action, actionBusy: this.archivePages.action.value.busy }));
    this.noThreads = computed(() => sameListFilter(this.filterSig.value, {}) &&
      [this.listSig.value, this.archivePages.state.value].every(cut => cut.emptyAllowed && !cut.stale && !cut.loading && sameListFilter(cut.filter, {})));
    this.archivedThreadIds = computed(() => this.archivePages.state.value.items);
    const membership = ({ acceptedRows, nextCursor, loaded, loading, emptyAllowed, action, actionBusy, error, filter, complete, unconfirmed }: ShellboyData["threadList"]["value"]): ListMembership =>
      ({ members: acceptedRows?.map(listedMember), nextCursor, loaded, loading, emptyAllowed, action, actionBusy, error, filter, complete, unconfirmed });
    this.listMembership = heldPlaces(() => membership(this.threadList.value), sameView, this.holdsPlaces, keepListPlaces);
    this.archiveMembership = heldPlaces(() => membership(this.archivedList.value), sameView, this.holdsPlaces, keepListPlaces);
    this.threadRows = this.threadRowsSig;
    this.pinnedThreads = computed(() => {
      const { items, shape, leasedRows, exactRows } = this.pinnedCut.value;
      return projectRows(items, shape, leasedRows, exactRows);
    });
    this.listThreadIds = computed(() => this.listSig.value.items);
    this.threadListMeta = computed(() => { const { items: _ids, exactRows: _exactRows, pages: _pages, continuation, ...meta } = this.listSig.value; return { ...meta, nextCursor: continuation?.cursor }; });
    // The pin set's places, held over a round like the other bands' (Studio issue 614).
    const pins = heldPlaces(() => ({ loaded: this.pinnedCut.value.loaded === true, filter: this.pinnedCut.value.filter, members: this.pinnedThreads.value.map(listedMember) as readonly ListedMember[] }),
      (a, b) => a.loaded === b.loaded && sameListFilter(a.filter, b.filter) && sameMembers(a.members, b.members), this.holdsPlaces,
      (shown, next) => shown.loaded && sameListFilter(shown.filter, next.filter) ? { ...next, loaded: true, members: liveMarks(shown.members, next.members) } : next);
    this.pinnedMembership = stableComputed(() => pins.value.members, sameMembers);
    this.pinnedThreadIds = computed(() => this.pinnedMembership.value.map(row => row.thread_id));
    this.listedRows = computed(() => {
      const index = new Map<ListSource, ReadonlyMap<string, ThreadSummary>>();
      const add = (source: ListSource, rows: readonly ThreadSummary[]) => index.set(source, new Map(rows.map(row => [row.thread_id, row])));
      add("main", this.threadList.value.items);
      add("archive", this.archivedList.value.items);
      add("pinned", this.pinnedThreads.value);
      for (const [key, page] of this.childLists.value) add(key, page.rows);
      return index;
    });
    // An owner without `thread.tags` has no pins: an accepted, empty set. The enrolled route never reads tags, so its set
    // stays accepted over an outage and a `pin` tag never moves an enrolled row out of All (Studio issue 654).
    this.pinSetAccepted = computed(() => this.pinnedCut.value.loaded === true || this.authorizeEachRead
      || this.owner.value.state === "connected" && !this.capabilities.value.includes(CAPABILITY_THREAD_TAGS));
    this.pinnedError = computed(() => this.pinnedCut.value.error);
    this.pinnedRetryPending = computed(() => this.pinnedCut.value.actionBusy === true);
    this.activeThreadIds = this.activeThreadIdsSig;
    this.heldThreadIds = this.heldThreadIdsSig;
    this.listFilter = this.filterSig;
    this.link.subscribe((e) => this.onEvent(e));
  }

  start(): void {
    this.link.start();
    if (this.authorizeEachRead) this.applyWatch(deliverWatch(this.session.peek(), this.watchDemand(), true));
  }
  stop(): void { this.runLifecycle({ kind: "stop" }); }

  /** Retire the selected store after an explicit grant denial. */
  retireReadOwner(): void {
    batch(() => {
      this.awaitingHuman.deny();
      this.retireOwnerIndex();
      this.stop();
    });
  }

  private admitWatch(id: string): boolean {
    const occupied = new Set([...this.entries.keys(), ...this.hintWatchers.keys()]);
    const cold = [...this.hintWatchers].filter(([key, watchers]) =>
      !this.entries.has(key) && ![...watchers.values()].some(Boolean)).map(([key]) => key);
    const admission = admitSessionWatch(occupied, cold, id);
    if (admission === "refuse") return false;
    if (admission !== "admit") {
      const watchers = this.hintWatchers.get(admission.evict)!;
      this.hintWatchers.delete(admission.evict);
      for (const notify of watchers.keys()) notify("data");
      this.scheduleWatch();
    }
    return true;
  }

  /** Cold subscriptions invalidate retained facts but can never block an active read. */
  watchHints(id: string, notify: (kind: HintKind) => void): HintWatch | undefined {
    if (!this.admitWatch(id)) return;
    let listeners = this.hintWatchers.get(id);
    if (!listeners) this.hintWatchers.set(id, listeners = new Map());
    listeners.set(notify, true);
    this.scheduleWatch();
    return {
      cool: () => { if (listeners.has(notify)) listeners.set(notify, false); },
      close: () => {
        listeners.delete(notify);
        if (!listeners.size && this.hintWatchers.get(id) === listeners) this.hintWatchers.delete(id);
        this.scheduleWatch();
      },
    };
  }

  /**
   * `history: false` is a change that left the selected path at its revision (`history_unchanged`):
   * a History cut in flight is still that revision's cut, and nothing would read its successor (#554).
   */
  private invalidateThreadReads(id: string, history = true): void {
    this.reads.invalidate(id);
    const entry = this.entries.get(id);
    entry?.transition("invalidateReads");
    if (history) entry?.transition("invalidateHistory");
    for (const notify of [...this.hintWatchers.get(id)?.keys() ?? []]) notify("data");
  }

  private readonly pageTransportListeners = new Set<(event: PageTransport) => void>();

  /** Active exact-page readers consume the store's qualified owner lifecycle. */
  observePageTransport(notify: (event: PageTransport) => void): () => void {
    this.pageTransportListeners.add(notify);
    notify(this.canRead() ? "available" : "unavailable");
    return () => { this.pageTransportListeners.delete(notify); };
  }

  private publishPageTransport(event: PageTransport): void {
    for (const notify of [...this.pageTransportListeners]) notify(event);
  }

  private notifyHints(kind: HintKind): void {
    for (const notify of [...this.hintWatchers.values()].flatMap(listeners => [...listeners.keys()])) notify(kind);
  }

  // ---- tracking ----

  readonly awaitingHuman = new PageRun<ThreadSummary>(this, row => row.thread_id, "Invalid human attention continuation");
  /**
   * The awaiting read's membership, the same array while a new cut brings the same members: the folded-parent
   * mark subscribes to this, so neither a reread that changes nothing nor a content commit redraws the page
   * (Studio issues 587, 593).
   */
  readonly awaitingMembership: ReadonlySignal<readonly ListedMember[]> = stableComputed(() => this.awaitingHuman.state.value.items.map(listedMember), sameMembers);
  private namedReader?: { demand: NamedWatch; receive: (result: unknown, request?: NamedWatch, reset?: boolean) => void };

  /** Only the accepted human pager may demand this owner's named extension. */
  observeNamedRequests(demand: NamedWatch, receive: (result: unknown, request?: NamedWatch, reset?: boolean) => void) {
    if (this.namedReader) throw new Error("Named request pager already attached");
    const reader = { demand, receive };
    this.namedReader = reader;
    this.scheduleWatch();
    return {
      replace: (demand: NamedWatch) => {
        if (this.namedReader !== reader) return;
        reader.demand = demand;
        this.scheduleWatch();
      },
      close: () => {
        if (this.namedReader !== reader) return;
        this.namedReader = undefined;
        this.scheduleWatch();
      },
    };
  }

  private readonly pendingHoldObservers = new Map<string, (cut: PendingHoldCut | undefined) => void>();

  observePendingHold(threadId: string, publish: (cut: PendingHoldCut | undefined) => void): () => void {
    this.pendingHoldObservers.set(threadId, publish);
    return () => { if (this.pendingHoldObservers.get(threadId) === publish) this.pendingHoldObservers.delete(threadId); };
  }

  private readonly enrolledQuestionHints = new Set<() => void>();

  watchEnrolledQuestions(notify: () => void): Handle {
    this.enrolledQuestionHints.add(notify);
    this.scheduleWatch();
    return { close: () => {
      this.enrolledQuestionHints.delete(notify);
      this.scheduleWatch();
    } };
  }

  /** Notify on each later list hint, never for the current one. */
  readonly watchListHints = (notify: () => void): Handle => {
    let seen = this.listHint.peek();
    return { close: effect(() => {
      const hint = this.listHint.value;
      if (hint === seen) return;
      seen = hint;
      untracked(notify);
    }) };
  };

  private readonly awaitingHints = new Set<() => void>();

  /**
   * The awaiting read's hint (Studio issue 593). Who awaits a human is the row's own `awaiting_named_count`,
   * so a committed or by-ID row that changes it, the parent or the archived state (or is new or gone) is the
   * hint, as is every read of the lists again; without images, every keyed change.
   */
  private readonly watchAwaitingHints = (notify: () => void): Handle => {
    this.awaitingHints.add(notify);
    return { close: () => { this.awaitingHints.delete(notify); } };
  };

  private notifyAwaiting(): void {
    for (const notify of [...this.awaitingHints]) notify();
  }

  private awaitingHumanRefs = 0;

  /** Each cut admits its own rows: none while it is kept unconfirmed or its last read failed (Studio issue 654). */
  acceptsListedThread(thread: ThreadContext): boolean {
    return untracked(() => this.listAdmitsThread(thread));
  }

  listedThreadTitleRow(id: string): ThreadSummary | undefined {
    return this.listAdmitsThread(this.threadContext(id)) ? this.threadRows.value.get(id) : undefined;
  }

  private listAdmitsThread(thread: ThreadContext): boolean {
    if (thread.owner !== this.ownerContext || !this.canRead()) return false;
    const list = this.threadList.value;
    if (!list.unconfirmed && !list.error && list.acceptedRows?.some(row => row.thread_id === thread.threadId)) return true;
    if (!this.enrolledTree.value) return false;
    for (const { cut } of this.childCuts.value.values()) {
      if (!cut.unconfirmed && !cut.error && cut.items.includes(thread.threadId)) return true;
    }
    return false;
  }

  acceptedAwaitingThread(thread: ThreadContext): ThreadSummary | undefined {
    const page = this.awaitingHuman.state.peek();
    if (thread.owner !== this.ownerContext || this.awaitingHumanRefs === 0 || page.unavailable || !page.transportReady) return;
    return page.items.find(row => row.thread_id === thread.threadId);
  }

  trackAwaitingHuman(): Handle {
    if (++this.awaitingHumanRefs === 1) {
      if (!this.awaitingHuman.resume()) this.awaitingHuman.observeOwner(this.watchAwaitingHints, async (cursor, cancel, lease) => {
        // The Inbox rule: Core's Inbox has no archive filter, so archived Threads' questions count (Studio issue 587).
        const out = await this.operations.threadList({ order: "created", limit: PAGE_LIMIT, awaiting: "human", archived: "include", ...(cursor !== undefined && { cursor }) },
          { cancel, retain: { scope: LIST_READ_SCOPE, lease } });
        return out.ok ? { ok: true, value: { page: out.value } } : out;
      });
      this.scheduleWatch();
    }
    let closed = false;
    return { close: () => {
      if (closed) return;
      closed = true;
      if (--this.awaitingHumanRefs === 0) { this.awaitingHuman.cool(); this.scheduleWatch(); }
    } };
  }

  /** Show the Thread list: re-read on list hints until the handle is closed. */
  trackThreadList(): Handle {
    this.listRefs++;
    if (this.listRefs === 1) {
      // The list watch starts again: its first page starts a new summary chain.
      this.summaryChain = undefined;
      this.pinRows();
      this.scheduleWatch();
      if (this.canRead()) {
        this.refreshChildTotals("all");
        for (const pages of this.childPages.values()) void this.refresher.requestFresh(`children:${pages.key}`);
        if (this.listPages.machine.state.mode.attachment === "cooled") void this.refresher.requestFresh("list");
        else void this.refresher.request("list");
        if (!this.authorizeEachRead) void this.refresher.requestFresh("active");
      }
      else this.markListsStale();
    }
    let closed = false;
    return {
      close: () => {
        if (closed) return;
        closed = true;
        if (--this.listRefs === 0) {
          this.releasePlaces();
          this.retireActive();
          this.activeThreadIdsSig.value = [];
          this.activePartial.value = false;
          if (this.authorizeEachRead) this.listPages.machine.dispatch({ type: "cool" });
          else this.retireList(this.listPages);
          this.retireBands();
          this.retireChildLists();
          this.pinRows(); this.scheduleWatch();
        }
      },
    };
  }

  /** Sidebar and inspector share the same exact owner-qualified child query. */
  trackParentChildren(parent: ThreadContext, archiveMode: "only" | "exclude"): Handle {
    return this.binding.thread(parent, thread => this.trackBoundParentChildren(thread, archiveMode), () => { throw new Error("Child pager requires its parent owner"); });
  }

  private trackBoundParentChildren(parent: BoundThread, archiveMode: "only" | "exclude"): Handle {
    const key = childPageKey(parent.threadId, archiveMode);
    let pages = this.childPages.get(key);
    if (pages) pages.refs++;
    else {
      pages = { ...this.makeListPages(signal({ ...emptyPaged(), filter: {} }), () => ({ archived: archiveMode, limit: PAGE_LIMIT }), parent), key, parent, refs: 1 };
      // The person opened a parent: the bands show their places now (Studio issue 614).
      this.releasePlaces();
      this.childPages.set(key, pages);
      this.publishChildLists();
      if (this.listRefs > 0 && this.canRead()) {
        if (this.authorizeEachRead) void this.readList(pages, () => {}, undefined, false, true);
        else void this.refresher.requestFresh(`children:${key}`);
      }
    }
    const tracked = pages;
    let closed = false;
    return { close: () => {
      if (closed) return;
      closed = true;
      if (this.childPages.get(key) !== tracked || --tracked.refs > 0) return;
      this.releasePlaces();
      this.childPages.delete(key);
      this.retireList(tracked);
      this.publishChildLists();
      this.pinRows();
    } };
  }

  loadMoreParentChildren(parent: ThreadContext, archiveMode: "only" | "exclude", action: "more" | "retry" | "retry-read" = "more"): Promise<readonly string[] | undefined> {
    return this.binding.thread(parent, thread => {
      const pages = this.childPages.get(childPageKey(thread.threadId, archiveMode));
      if (!pages) return Promise.resolve(undefined);
      this.releasePlaces();
      if (action !== "more" && this.enrolledTree.peek()) this.refreshChildTotals(new Set([thread.threadId]));
      const prior = new Set(pages.machine.state.cut?.value.items ?? []);
      return this.readList(pages, () => {}, action === "retry-read" ? "retry" : action, action !== "retry-read").then(result => result?.items.filter(id => !prior.has(id)));
    }, () => Promise.resolve(undefined));
  }

  /** A row read that changed no child page publishes nothing, so a reader of the pages is not notified (Studio issue 612). */
  private publishChildLists(): void {
    const prior = this.childCuts.peek();
    const next = new Map([...this.childPages].map(([key, pages]) => [key, { parent: pages.parent, cut: pages.state.peek() }]));
    if (next.size === prior.size && [...next].every(([key, { parent, cut }]) => prior.get(key)?.parent === parent && prior.get(key)?.cut === cut)) return;
    this.childCuts.value = next;
  }

  private invalidateChildReads(): void {
    for (const pages of this.childPages.values()) pages.machine.dispatch({ type: "cancel", unavailable: true, unconfirm: this.authorizeEachRead });
  }

  private retireChildLists(): void {
    for (const pages of this.childPages.values()) this.retireList(pages);
    this.publishChildLists();
  }

  private retireList(target: ListPages): void {
    target.machine.dispatch({ type: "retire" });
  }

  private retireBands(): void {
    delete this.bandDemand.archive;
    delete this.bandDemand.pinned;
    this.retireList(this.archivePages);
    this.retireList(this.pinnedPages);
  }

  /** A read for the old filter is no use: it's cancelled, and one for the new filter follows. */
  setListFilter(filter: ListFilter): void {
    const previous = this.filterSig.peek();
    if (sameListFilter(previous, filter)) return;
    batch(() => {
      this.releasePlaces();
      this.filterSig.value = { ...filter };
      // Both band queries override the main archive selector; all other query facts carry through.
      if (!sameListFilter({ ...previous, archived: "only" }, { ...filter, archived: "only" })) this.retireBands();
      if (this.listRefs > 0 && this.canRead()) void this.readList(this.listPages, () => {});
      else this.retireList(this.listPages);
      this.pinRows();
    });
  }

  private indexKey(target: ListPages): string {
    return target.parent ? `children:${target.key}` : target === this.listPages ? "list" : "archive";
  }

  private requestHintedIndex(key: string): void {
    if (this.listRefs && this.canRead()) void this.refresher.requestFresh(key);
  }

  private ensureBandDemand(key: "archive" | "pinned"): void {
    const filter = this.bandFilter();
    if (!filter || !this.canRead()) return;
    const demand = { filter, epoch: this.readQualificationEpoch, hint: (key === "archive" ? this.archivePages : this.pinnedPages).hint.peek() };
    const prior = this.bandDemand[key];
    if (prior?.epoch === demand.epoch && prior.hint === demand.hint && sameListFilter(prior.filter, filter)) return;
    this.bandDemand[key] = demand;
    void this.refresher.requestFresh(key);
  }

  canLoadMoreThreads(): boolean { const { action, busy } = this.listPages.action.value; return action === "more" && !busy; }
  canLoadMoreArchived(): boolean { const { action, busy } = this.archivePages.action.value; return action === "more" && !busy; }

  /** A band's own action; the pin set is one read, so its only action is Retry (Studio issue 587). */
  readThreadListAction(band: "main" | "archive", action: "more" | "retry" | "refresh"): Promise<void>;
  readThreadListAction(band: "pinned", action: "retry"): Promise<void>;
  readThreadListAction(band: "main" | "archive" | "pinned", action: "more" | "retry" | "refresh"): Promise<void> {
    // The person's act: the bands show their places now, and the act runs as it does outside a round (Studio issue 614).
    this.releasePlaces();
    if (band === "pinned") return this.readPinned(() => {});
    return this.readList(band === "main" ? this.listPages : this.archivePages, () => {}, action).then(() => {});
  }

  /** Track one Thread (detail, history, live preview). */
  openThread(context: ThreadContext, nextOrdinal: () => number): Outcome<ThreadHandle> {
    return this.binding.thread(context, thread => this.openBoundThread(thread, nextOrdinal),
      (): Outcome<never> => ({ ok: false, error: { kind: "not_applied", diagnosticText: "Thread belongs to a different owner context" } }));
  }

  /** An inspector lease shares the existing bounded Thread entry without consuming its live tail. */
  observeThread(context: ThreadContext): Outcome<Pick<ThreadHandle, "context" | "threadId" | "detail" | "savedSettings" | "captureSavedSettings" | "work" | "workBodies" | "definitions" | "observeDefinitions" | "panelReads" | "setWorkActive" | "retryRead" | "close">> {
    return this.binding.thread(context, thread => this.openBoundThread(thread),
      (): Outcome<never> => ({ ok: false, error: { kind: "not_applied", diagnosticText: "Thread belongs to a different owner context" } }));
  }

  private readInitialThread(entry: ThreadEntry): void {
    const threadId = entry.id;
    if (this.canRead()) {
      const key = ownerReadKey("thread.get", { thread_id: threadId });
      const ref = this.reads.find<ThreadDetails>(threadId, key);
      const value = ref?.peek();
      if (ref && value) {
        const lease = new ReadLease();
        lease.hold(ref, ref.pin);
        const scope = this.entryScope(entry);
        const settled = settleDetail(entry.observation.peek(), { ...scope, hint: entry.observation.peek().detailHint }, scope, { ok: true, value })!;
        entry.publishDetail(settled.state, scope.ownerEpoch, this.savedSettingsRevision(threadId), lease);
      }
      if (!entry.observation.peek().savedSettings) {
        // A cached execution image must not satisfy the initial saved-settings read.
        if (ref) this.reads.invalidateKey(threadId, key);
        void this.requestThread(threadId, false);
      }
      void this.refreshThreadRows([threadId]);
    }
    else entry.transition("initiallyUnavailable");
  }

  private openBoundThread(context: BoundThread, nextOrdinal?: () => number): Outcome<ThreadHandle> {
    const { threadId } = context;
    let entry = this.entries.get(threadId);
    if (!entry) {
      if (!this.admitWatch(threadId))
        return { ok: false, error: { kind: "busy", diagnosticText: `At most ${MAX_WATCHED_THREADS} Threads can be watched at once` } };
      entry = new ThreadEntry(context, this.schedule, this.retainedBudget);
      entry.retainHandle();
      this.entries.set(threadId, entry);
    }
    if (nextOrdinal) {
      entry.liveOrdinal ??= nextOrdinal;
      entry.liveRefs++;
    }
    entry.transition("attach");
    const e = entry;
    const data = this;
    let closed = false;
    let ordinary = false;
    const setOrdinary = (held: boolean) => {
      if (ordinary === held) return;
      ordinary = held;
      if (held ? ++e.ordinaryReaders === 1 : --e.ordinaryReaders === 0) {
        if (held) this.resumeEntry(e);
        else this.pauseEntry(e);
      }
    };
    setOrdinary(true);
    let watchingWork = false;
    const setWorkActive = (active: boolean) => {
      if (closed || watchingWork === active) return;
      watchingWork = active;
      const demand = this.setWorkDemand(e, active);
      if (demand.request) void this.refresher.requestFresh(`work:${threadId}`);
    };
    const readable = () => canObserve(e.observation.peek(), this.entryScope(e), !closed);
    const captureSavedSettings = () => {
      const receipt = this.entryScope(e);
      const { savedSettings: saved, savedSettingsCurrent } = e.observation.value;
      if (!saved || saved.ownerEpoch !== receipt.ownerEpoch || !saved.committed && !savedSettingsCurrent) return undefined;
      const { detail_revision: revision, connection } = saved.source;
      const { token: qualified, committed } = saved;
      const isCurrent = () => {
        const state = e.observation.peek(), now = this.entryScope(e);
        if (state.savedSettings?.token !== qualified || saved.ownerEpoch !== now.ownerEpoch) return false;
        if (!committed) return currentDetail(state, receipt, now, !closed) && state.detail.value?.detail_revision === revision
          && this.savedSettingsRevision(threadId) === revision;
        // The committed answer needs no re-read of its own. A pending hint's re-read is awaited as for a read
        // basis, whether or not it matches; any newer revision seen by a read or the row retires it.
        const listed = this.savedSettingsRevision(threadId), seen = state.detail.value?.detail_revision;
        return canObserve(state, now, !closed) && !state.detail.stale && receipt.owner === now.owner && receipt.ownerEpoch === now.ownerEpoch
          && receipt.cancellation === now.cancellation && saved.ownerEpoch === now.ownerEpoch
          && (listed === undefined || listed <= revision) && (seen === undefined || seen <= revision);
      };
      const commit = (details: ThreadDetails) => {
        const now = this.entryScope(e);
        if (closed || details.thread_id !== threadId || !now.attached || now.cancelled || now.owner !== receipt.owner
          || now.ownerEpoch !== receipt.ownerEpoch || now.cancellation !== receipt.cancellation) return;
        e.commitSaved(receipt.ownerEpoch, details);
      };
      return isCurrent() ? { threadId, connection, isCurrent, commit } : undefined;
    };
    const handle: ThreadHandle = {
      context,
      get panelReads() { return e.panelReads ??= new ThreadPanelReads(data, e.work); },
      captureSavedSettings,
      savedSettingsPublication: () => {
        if (!readable()) return;
        const detail = this.refresher.inFlight(`thread:${threadId}`);
        const rows = this.savedSettingsRevision(threadId) === undefined ? this.refresher.inFlight("open-rows") : undefined;
        return detail && rows ? Promise.all([detail, rows]).then(() => undefined) : detail ?? rows;
      },
      captureDetail: () => {
        const receipt = this.entryScope(e);
        const valid = () => currentDetail(e.observation.peek(), receipt, this.entryScope(e), !closed);
        const value = e.detail.peek().value;
        return value && valid() ? { context, value, isCurrent: valid } : undefined;
      },
      threadId,
      detail: e.detail,
      savedSettings: e.savedSettings,
      work: e.work,
      workBodies: e.workBodies,
      setWorkActive,
      retryRead: (kind: "thread" | "work" | DefinitionKind) => {
        if (!closed && (kind === "schedule" || kind === "service" ? canReadDefinitions(e.observation.peek(), this.entryScope(e, e.definitionLeases)) : readable())) void this.refresher.requestFresh(`${kind}:${threadId}`);
      },
      definitions: e.definitions,
      observeDefinitions: () => {
        if (closed) return () => {};
        e.transition("observeDefinitions");
        if (e.paused) this.scheduleWatch();
        if (e.observation.peek().definitionRefs === 1 && canReadDefinitions(e.observation.peek(), this.entryScope(e, e.definitionLeases))) for (const kind of definitionsNeeded(e.observation.peek())) {
          void this.refresher.requestFresh(`${kind}:${threadId}`);
        }
        let observing = true;
        return () => {
          if (!observing) return;
          observing = false;
          batch(() => {
            e.transition("releaseDefinitions");
            if (!e.observation.peek().definitionRefs) {
              const retired = e.definitionLeases;
              e.definitionLeases = new Cancel();
              retired.cancel();
              if (e.paused) this.scheduleWatch();
            }
          });
        };
      },
      preview: e.preview,
      handoff: e.live.records,
      handoffOverflow: e.live.overflow,
      liveEpoch: () => e.live.epoch,
      liveEpochSignal: e.live.epochSignal,
      captureHandoffReplacement: () => e.live.captureReplacement(),
      commitHandoffReplacement: () => e.live.commitReplacement(),
      releaseAcceptedHandoff: key => { if (!closed && !e.closed) e.live.releaseAccepted(key); },
      historyTick: e.historyTick,
      takeHistoryOffer: () => {
        const offer = e.historyOffer;
        e.historyOffer = undefined;
        return offer;
      },
      readCache: this.reads,
      readWindow: async (args, cancel) => {
        const observation = e.observation.peek();
        const refused = windowRefusal(observation, !closed, this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW));
        if (refused) return refused;
        const receipt = { ownerEpoch: this.readQualificationEpoch, liveEpoch: e.live.epoch, hint: observation.historyHint };
        const owner = this.owner.peek();
        const out = await this.operations.historyWindow(e.context, args, { cancel });
        if (out.ok && args.include_placement) {
          const placement = out.value.placement;
          const ids = args.outstanding_operation_ids ?? [];
          if (owner.state !== 'connected' || placement?.instance_id !== owner.info.instance_id
            || (placement.terminal !== undefined && placement.terminal.reply_id !== args.terminal_reply_id)
            || placement.outstanding_inputs.length !== ids.length
            || placement.outstanding_inputs.some((input, i) => input.client_operation_id !== ids[i])) {
            return { ok: false, error: { kind: 'invalid_response', diagnosticText: 'History placement does not match its owner or request' } };
          }
        }
        return settleWindow(e.observation.peek(), receipt, {
          handleOpen: !closed, attached: this.entries.get(threadId) === e, cancelled: cancel.cancelled,
          readable: this.canRead(), ownerEpoch: this.readQualificationEpoch, liveEpoch: e.live.epoch,
        }, out);
      },
      cancelReads: () => batch(() => { e.live.advanceEpoch(); e.cancel.cancel(); }),
      refresh: () => { this.invalidateThreadReads(threadId); return this.requestThread(threadId); },
      pause: () => { if (!closed && nextOrdinal) setOrdinary(false); },
      resume: () => { if (!closed && nextOrdinal) setOrdinary(true); },
      close: () => {
        if (closed) return;
        closed = true;
        // setWorkActive normally rejects a closed handle; release its ownership directly.
        if (watchingWork) { watchingWork = false; this.setWorkDemand(e, false); }
        setOrdinary(false);
        e.transition("release");
        if (nextOrdinal && --e.liveRefs === 0 && !e.closed) {
          e.liveOrdinal = undefined;
          e.live.close();
        }
        if (e.closed) {
          e.panelReads?.close();
          e.live.close();
          e.cancel.cancel();
          this.entries.delete(threadId);
          for (const lease of e.displayed.values()) lease.close();
          e.displayed.clear();
          e.retireDetail();
          this.pinRows();
          e.retained.clear();
          e.observation.value = retireObservation(e.observation.peek());
          e.workState.value = markThreadWork(e.workState.peek(), "close");
          this.retireWorkLabels(e);
          this.scheduleWatch();
        }
      },
    };
    return { ok: true, value: handle };
  }

  /** Stops reading a Thread nobody is looking at, and keeps what it has. */
  private pauseEntry(entry: ThreadEntry): void {
    if (entry.paused || entry.closed) return;
    batch(() => {
      entry.transition("pause");
      entry.live.cancelPublications();
      entry.workState.value = markThreadWork(entry.workState.peek(), "pause");
      entry.live.advanceEpoch();
      entry.cancel.cancel();
      this.scheduleWatch();
    });
  }

  /** A later read asks only for what's new, unless a first walk was cancelled before it finished. */
  private resumeEntry(entry: ThreadEntry): void {
    if (!entry.paused || entry.closed) return;
    const first = !entry.ordinaryStarted;
    entry.ordinaryStarted = true;
    batch(() => {
      entry.transition("resume");
      entry.cancel = new Cancel();
      entry.live.advanceEpoch();
      this.scheduleWatch();
    });
    if (!first) { if (this.canRead()) void this.requestThread(entry.id); return; }
    this.readInitialThread(entry);
  }

  /** Re-read everything tracked (what `resync` and `owner: restarted` trigger). */
  resyncAll(): Promise<void> {
    const jobs: Promise<void>[] = [];
    if (this.listRefs > 0) {
      this.refreshChildTotals("all");
      const round = this.oweLists(this.indexEntries(), target => target.parent ? this.refresher.requestFresh(this.indexKey(target))
        : target === this.pinnedPages ? this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS) ? this.refresher.request("pinned") : undefined
        : this.refresher.request(this.indexKey(target)));
      if (round) jobs.push(round);
      if (!this.authorizeEachRead) jobs.push(this.refresher.request("active"));
    }
    for (const id of this.entries.keys()) jobs.push(this.requestThread(id));
    // An open Thread's row is its own fact, read by ID whether or not a list page holds it.
    if (this.entries.size) jobs.push(this.refresher.request("open-rows"));
    if (this.heldThreadIdsSig.peek().length) {
      for (const id of this.heldThreadIdsSig.peek()) this.heldUnread.add(id);
      jobs.push(this.refresher.requestFresh("held-rows"));
    }
    return Promise.all(jobs).then(() => undefined);
  }

  private executionSelection = 0;
  private readonly selectedExecution = signal<{
    threadId: string;
    number: number;
    owned: boolean;
    execution?: import("./protocol").ThreadExecution;
  } | undefined>();
  readonly execution = computed(() => this.selectedExecution.value);

  selectExecution(threadId: string | undefined, reselect = false): void {
    const current = this.selectedExecution.peek();
    if (this.authorizeEachRead || (current?.threadId === threadId && (!reselect || current?.owned))) return;
    const number = ++this.executionSelection;
    this.selectedExecution.value = threadId ? { threadId, number, owned: true } : undefined;
    this.link.selectExecution(number, threadId ?? null);
  }

  /** The latest list of the calls external agents run now (#765). Kept over a lost connection, as a running shell's row is. */
  private readonly openCallsCut = signal<{ readonly threads: ReadonlyMap<string, ThreadOpenCalls>; readonly incomplete: boolean } | undefined>();

  /** One Thread's part of it. A list that left a Thread out does not say that an unnamed Thread has none. */
  openCalls(threadId: string): ThreadOpenCalls | undefined {
    const cut = this.openCallsCut.value;
    return cut && (cut.threads.get(threadId) ?? (cut.incomplete ? UNKNOWN_CALLS : NO_CALLS));
  }

  private acceptOpenCalls(f: Extract<ServerFrame, { t: "open_calls" }>): void {
    const before = this.openCallsCut.peek()?.threads;
    this.openCallsCut.value = { incomplete: f.incomplete === true, threads: new Map(f.threads.map(thread => {
      const next: ThreadOpenCalls = { calls: thread.calls, omitted: thread.omitted ?? 0, exact: true };
      const held = before?.get(thread.thread_id);
      // Another Thread's call leaves this one's part, and what reads it, as it is.
      return [thread.thread_id, held && JSON.stringify(held) === JSON.stringify(next) ? held : next];
    })) };
  }

  private invalidateExecution(): void {
    const current = this.selectedExecution.peek();
    if (current) this.selectedExecution.value = { ...current, execution: undefined };
  }

  // ---- frames ----

  private onEvent(e: LinkEvent): void {
    switch (e.kind) {
      case "open":
      case "closed":
        this.runLifecycle(e);
        break;
      case "enrolled_changes": {
        if (!this.authorizeEachRead) break;
        const { baseline, reset, reconcile, threadIds, named } = e.changes;
        if (named) this.namedReader?.receive(named.result, named.request, reset);
        else if (reset) this.namedReader?.receive(undefined, undefined, true);
        if (!baseline && !reset && !reconcile && !threadIds.length) break;
        const scoped = baseline || reset || reconcile;
        // A granted scan has no image-admission fence. Reconcile, never replace it.
        for (const id of scoped ? this.hintWatchers.keys() : threadIds) this.invalidateThreadReads(id);
        this.listHint.value++;
        this.notifyAwaiting();
        if (this.enrolledTree.peek()) this.rereadLists(this.indexEntries(), "all");
        else {
          this.listPages.hint.value++;
          this.requestHintedIndex("list");
        }
        for (const notify of this.enrolledQuestionHints) notify();
        break;
      }
      case "invalid_frame":
        this.sessionEvent({ kind: "invalidFrame", reason: e.reason });
        break;
      case "frame":
        this.onFrame(e.frame);
        break;
    }
  }

  private invalidateDeletePreviews(): void {
    this.deletionHint.value = {};
  }

  private onFrame(f: Extract<LinkEvent, { kind: "frame" }>["frame"]): void {
    switch (f.t) {
      case "hello":
        this.runLifecycle({ kind: "hello", frame: f });
        break;
      case "startup_stage":
      case "rescue_state":
      case "release_notice":
      case "launcher_state":
      case "launcher_diagnostic":
      case "owner_locations":
      case "error":
        this.sessionEvent({ kind: "frame", frame: f });
        break;
      case "owner":
        batch(() => {
          this.invalidateExecution();
          this.runLifecycle({ kind: "owner", frame: f });
        });
        break;
      case "resync":
        batch(() => {
          this.invalidateExecution();
          this.runLifecycle({ kind: "resync" });
        });
        break;
      case "open_calls":
        this.acceptOpenCalls(f);
        break;
      case "execution_selection": {
        const current = this.selectedExecution.peek();
        if (current?.number === f.selection) this.selectedExecution.value = { threadId: current.threadId, number: current.number, owned: f.owned };
        break;
      }
      case "execution": {
        const current = this.selectedExecution.peek();
        if (current?.number === f.selection && current.owned && (!f.execution || f.execution.thread_id === current.threadId)) {
          this.selectedExecution.value = { ...current, execution: f.execution ?? undefined };
        }
        break;
      }
      case "named_requests": {
        if (!this.authorizeEachRead) this.namedReader?.receive(f.offer);
        break;
      }
      case "pending_hold": {
        if (typeof f.thread_id === "string") {
          const hold = pendingHoldEnvelope(f, f.thread_id);
          if (hold) this.pendingHoldObservers.get(f.thread_id)?.(hold.cut);
        }
        break;
      }
      case "pending_hold_lost": {
        if (Array.isArray(f.thread_ids)) for (const id of new Set(f.thread_ids)) this.pendingHoldObservers.get(id)?.(undefined);
        break;
      }
      case "changed": {
        const historyCapable = this.capabilities.peek().includes(HISTORY_IMAGE_CAPABILITY);
        const historyEnds = historyCapable ? decodeHistoryEnds(f.history_ends, f.thread_ids) : undefined;
        const history = historyEnds && decodeHistoryOffers(f.history, f.thread_ids, historyEnds);
        const imageOffered = f.summaries !== undefined;
        const owner = this.session.peek().owner;
        const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
        const envelope = instance && imageOffered ? summaryImages(f.summaries, f.thread_ids, instance) : undefined;
        const globalMembership = f.index_changed === true || f.retention_changed === true;
        const keyed = f.thread_ids.length > 0;
        // The change's images and the hold of the round they may owe are one step (Studio issue 614): the bands
        // hold their places before an image places a row, and show it at once if the change owes no round.
        const holding = !!envelope && this.listRefs > 0 && !this.placesHeld.peek() && this.indexEntries().some(target => target.machine.state.cut);
        if (holding) this.placesHeld.value = true;
        // The summary chain takes every page, empty ones included (Studio issue 593).
        const summary = envelope && instance ? this.applySummaryPage(envelope, f.thread_ids, instance, !f.config_changed && !globalMembership) : undefined;
        const images = typeof summary === "object" ? summary : undefined;
        // A gap proves nothing about the accepted lists or the held rows: they are read again. A keyed frame
        // without a page ends the chain; its keys are read by ID, and the next page starts a new chain.
        const requalify = summary === "broken";
        if (requalify) this.requalifyHeldRows();
        if (keyed) this.askOwed();
        if (keyed && !envelope) this.summaryChain = undefined;
        const listOnly = globalMembership && !keyed;
        if (listOnly) {
          // Retain the displayed facts, but let reads launched after this hint qualify them again.
          this.listFactGeneration++;
          for (const entry of this.entries.values()) entry.publishDetail(entry.observation.peek(), this.readQualificationEpoch);
          // A list-only mark (index, retention or both) names no Thread, yet retires every open row's proof.
          // Requalify the open Threads, whose saved settings require an exact row rather than a list page;
          // a row retention removed comes back missing, which the exact read admits.
          if (this.entries.size) void this.refresher.requestFresh("open-rows");
          // The same hint discards a held read in flight; its IDs stay to read.
          if (this.heldUnread.size) void this.refresher.requestFresh("held-rows");
        }
        if (keyed) this.deletionHint.value = { ids: f.thread_ids };
        this.invalidateResourceCuts(f.index_changed === true, f.retention_changed === true);
        if (f.config_changed) this.configChanged.value++;
        for (const id of f.thread_ids) {
          const entry = this.entries.get(id);
          // An unmoved selected-path revision means no saved node changed: nothing to read, and the
          // History cut in flight stays current, so the window presents it when it lands (#538, #554).
          const unchanged = f.history_unchanged?.includes(id) === true;
          this.invalidateThreadReads(id, !unchanged);
          if (entry) {
            entry.transition("changed");
            entry.workState.value = markThreadWork(entry.workState.peek(), "hint");
          }
          const offer = history?.get(id);
          const ends = historyEnds?.get(id);
          if (entry && (offer || ends)) {
            batch(() => {
              if (entry.liveOrdinal && ends) for (const end of ends) entry.live.end(end.attempt_id, end.outcome, end.output_limit, end.reply_id);
              entry.notifyHistory(f.retention_changed ? undefined : offer);
            });
            entry.historyOffer = undefined;
          }
          if (entry) void this.requestThread(id, !offer && !ends && !unchanged, true);
        }
        const heldIds = this.heldThreadIdsSig.peek();
        const indexed = new Set(this.listRefs ? this.indexEntries().flatMap(target => target.state.peek().items) : []);
        // A key the page did not apply is read by ID. While the lists stay current, that row is applied to
        // them by their own predicates, so any key can change their membership; otherwise they are read again.
        const rows = f.thread_ids.filter(id => !images?.applied.has(id)
          && (images && this.listRefs > 0 || indexed.has(id) || this.entries.has(id) || heldIds.includes(id)));
        if (rows.length) {
          const epoch = this.readQualificationEpoch;
          // A read that was not accepted applied nothing: the page's position is a gap for these rows.
          void this.refreshThreadRows(rows).then(accepted => {
            if (!accepted && images && epoch === this.readQualificationEpoch) this.breakSummaryChain();
          });
        }
        if (globalMembership || keyed || requalify) {
          // A summary fence does not describe the request, work, or count projections.
          this.listCacheWatch?.();
          this.listHint.value++;
          if (!images || images.awaiting) this.notifyAwaiting();
          // A list refused its charge on this page: its read is owed to the next keyed page, not started now.
          this.rereadLists(this.indexEntries().filter(target => !images?.covered.has(target) && !images?.refused.has(target)), images?.totals ?? "all");
        }
        if (globalMembership || keyed || requalify) {
          this.refreshCoreWork();
        }
        if (listOnly || f.thread_ids.length) this.trimChange.value = listOnly ? {} : { ids: f.thread_ids };
        if (instance && (imageOffered || keyed)) this.observeActive(envelope, instance);
        if (holding && !this.refresher.inFlight("lists")) this.releasePlaces();
        break;
      }
      case "live":
        { const entry=this.entries.get(f.thread_id);
          if (!entry?.liveOrdinal) break;
          entry.live.apply(f);
          // The declared placement moved past this frame's cut: the one bounded re-read places it.
          if (f.position_superseded) entry.notifyHistory(); }
        break;
      case "attempt_end": {
        const entry = this.entries.get(f.thread_id);
        if (entry?.liveOrdinal) entry.live.end(f.attempt_id, f.outcome, f.output_limit, f.reply_id);
        if (entry && f.reply_id && this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT)) entry.notifyHistory();
        break;
      }
      case "live_end": {
        const entry = this.entries.get(f.thread_id);
        if (!entry?.liveOrdinal) break;
        entry.live.finish();
        if (entry.live.overflow.peek()) {
          this.invalidateThreadReads(f.thread_id);
          entry.notifyHistory();
        }
        void this.requestThread(f.thread_id, false); // history ownership is reconciled separately
        break;
      }
    }
  }

  private invalidateResourceCuts(index: boolean, retention: boolean): void {
    if (index) this.indexChanged.value++;
    if (retention) this.retentionChanged.value++;
  }

  private runLifecycle(event: Lifecycle): void {
    for (const cut of this.pendingCuts) this.disqualifyIndexCut(cut);
    const next = sessionLifecycle(this.session.peek(), event);
    switch (next.kind) {
      case "open": {
        this.session.value = next.state;
        this.reads.clear();
        this.applyWatch(deliverWatch(this.session.peek(), this.watchDemand(), true));
        return;
      }
      case "stop":
        this.session.value = next.state;
        this.clearSessionReads();
        this.publishPageTransport("unavailable");
        this.link.stop();
        return;
      case "resync":
        batch(() => {
          this.session.value = next.state;
          this.reads.clear();
          this.invalidateChildReads();
          this.listCacheWatch?.();
          this.invalidateDeletePreviews();
          this.configChanged.value++;
          this.invalidateResourceCuts(true, true);
          this.discardSessionPreviews("resync");
          this.trimChange.value = {};
        });
        for (const publish of this.pendingHoldObservers.values()) publish(undefined);
        this.listHint.value++;
        this.notifyAwaiting();
        for (const target of this.indexEntries()) target.hint.value++;
        break;
      case "closed":
        batch(() => {
          this.selectedExecution.value = undefined;
          this.session.value = next.state;
          this.reads.clear();
          this.markSessionStale();
          this.invalidateChildReads();
          this.discardSessionPreviews("connection_closed");
          this.publishPageTransport("unavailable");
        });
        return;
      case "announcement":
        batch(() => {
          // The session decides once whether the owner is a new instance or another data directory.
          const moved = next.identity === "moved", replaced = next.identity === "replaced" || moved;
          const connects = next.state.connectionGeneration !== this.session.peek().connectionGeneration;
          this.session.value = next.state;
          if (connects) this.ownerConnectionSig.value = { serial: next.state.connectionGeneration, identity: next.identity };
          this.invalidateDeletePreviews();
          this.clearSessionReads();
          const { owner } = next.state;
          if (this.authorizeEachRead && owner.state === "connected") this.enrolledTree.value = owner.info.capabilities.includes(ENROLLED_TREE);
          if (next.identity) {
            this.threadActionScopeSig.peek().retire();
            this.threadActionScopeSig.value = new ThreadActionScope();
            this.activeThreadIdsSig.value = [];
            this.activePartial.value = false;
          }
          if (replaced) {
            this.discardSessionPreviews("owner_restarted");
            this.requalifyOwnerIndex(moved);
          }
          if (!replaced) this.invalidateChildReads();
          if (next.unavailable) {
            this.markSessionStale();
            this.discardSessionPreviews("owner_unreachable");
          }
          if (next.restarted) this.discardSessionPreviews("owner_restarted");
          this.publishPageTransport(moved ? "owner-moved" : replaced ? "owner-replaced" : this.canRead() ? "returned" : "unavailable");
        });
        if (!next.refreshTracked) return;
        break;
    }
    // A resync retired every read in flight (a new read generation): an open read is asked again once, before the hints
    // that ask the other readers; a read the hints then ask waits behind it as a hint does (Studio #668).
    if (next.kind === "resync" && this.canRead()) this.publishPageTransport("returned");
    this.notifyHints(next.kind === "resync" ? "data" : "owner");
    if (this.canRead()) void this.resyncAll();
  }

  private clearSessionReads(): void {
    this.reads.clear();
    this.retireActive();
  }

  private discardSessionPreviews(reason: PreviewDiscardReason): void {
    this.clearSessionReads();
    for (const entry of this.entries.values()) {
      if (advancesLiveEpoch(reason)) entry.live.advanceEpoch();
      entry.live.discard(reason);
    }
  }

  private markSessionStale(): void {
    // The loss ends the body reads in flight; the bodies already read stay with their rows (Studio issue 603).
    for (const entry of this.entries.values()) this.endWorkLabelReads(entry);
    this.markAllStale();
  }

  private requalifyOwnerIndex(moved: boolean): void {
    this.indexOwnerEpoch = this.readQualificationEpoch;
    this.listFactGeneration++;
    if (moved) {
      this.childTotalCuts.value = new Map();
      this.retireList(this.listPages);
      this.retireBands();
      this.retireChildLists();

      this.directoryEpoch = this.readQualificationEpoch;
      for (const entry of this.entries.values()) {
        this.retireWorkLabels(entry);
        const state = entry.observation.peek();
        entry.publishDetail({ ...state, savedSettings: undefined, savedSettingsCurrent: false }, this.readQualificationEpoch);
      }
      // Another data directory: no row is this one's. The IDs screens hold stay as demand, and the resync
      // after this reads their rows; clearing drops the holds, so select them again.
      this.retainedRows.clear();
      this.pinRows();
      this.threadRowsSig.value = new Map();
      return;
    }
    this.markListsStale();
    this.invalidateChildReads();
    delete this.bandDemand.archive;
    delete this.bandDemand.pinned;
    // Same owner key: rows a screen holds or a cut selects stay until the new
    // instance's read replaces or removes them; the resync reads each of them again. The new generation
    // lets any new row replace a kept one, and savedSettingsRevision refuses a kept row's revision. The rest
    // of the cache goes now, so nothing deleted meanwhile stays unread in it.
    const selected = this.rowSelection();
    for (const id of [...this.retainedRows.keys()]) if (!selected.has(id)) this.retainedRows.delete(id);
    this.threadRowsSig.value = new Map([...this.threadRowsSig.peek()].filter(([id]) => selected.has(id)));
  }

  private retireOwnerIndex(): void {
    this.childTotalCuts.value = new Map();
    for (const entry of this.entries.values()) this.retireWorkLabels(entry);
    this.retainedRows.clear();
    this.retireList(this.listPages);
    this.retireBands();
    this.retireChildLists();
    this.heldIdCharge?.release(); this.heldIdCharge = undefined;
    this.threadRowsSig.value = new Map(); this.heldThreadIdsSig.value = []; this.heldUnread.clear();
  }

  private admitRows(rows: readonly ThreadSummary[], generation: number): void {
    if (generation !== this.listFactGeneration) return;
    this.admitThreadFacts(rows.map(row => [row.thread_id, row] as const));
  }

  private planThreadFact(id: string, row: ThreadSummary | undefined, proof?: RowProof) {
    const prior = this.retainedRows.peek(id);
    if (!admitsDisplayRow(this.listFactGeneration, prior?.proof, proof)) return;
    const same = row ? sameRow(prior?.row, row) : !prior?.row;
    if (prior && same && prior.proof === proof) return;
    const accepted = same && prior?.row ? prior.row : row;
    // A held row and its position are written together: a row taken without a receipt has no position.
    const value: RetainedThreadRow = { row: accepted, exact: same ? prior?.exact : undefined, proof: proof && { ...proof, ownerEpoch: this.readQualificationEpoch } };
    return { value, bytes: 32 + (accepted ? rowBytes(accepted) : retainedStringBytes(id)) };
  }

  private admitThreadFacts(facts: Iterable<readonly [string, ThreadSummary | undefined, RowFence?]>, order?: RowProof): boolean {
    let complete = true;
    const changed = new Map<string, ThreadSummary | undefined>();
    for (const [id, row, fence] of facts) {
      const proof = fence && order ? { generation: order.generation, sequence: order.sequence, fence } : order;
      const plan = this.planThreadFact(id, row, proof);
      if (!plan) { this.retainedRows.touch(id); continue; }
      if (this.retainedRows.set(id, plan.value, plan.bytes)) { changed.set(id, plan.value.row); continue; }
      complete = false;
      // Rule 1: a row and its position are written together, so a refused row takes the old position with it.
      const prior = this.retainedRows.peek(id);
      if (prior?.exact && plan.value.exact !== prior.exact)
        this.retainedRows.set(id, { ...prior, exact: undefined }, 32 + (prior.row ? rowBytes(prior.row) : retainedStringBytes(id)));
    }
    this.publishThreadFacts(changed);
    return complete;
  }

  private publishThreadFacts(changed: ReadonlyMap<string, ThreadSummary | undefined>): void {
    let next: Map<string, ThreadSummary> | undefined;
    const current = this.threadRowsSig.peek();
    const entered: ThreadSummary[] = [];
    for (const [id, row] of changed) {
      if (this.retainedRows.peek(id)?.row !== row) continue;
      const entry = this.entries.get(id);
      if (entry) entry.publishDetail(entry.observation.peek(), this.readQualificationEpoch, this.savedSettingsRevision(id));
      const prior = current.get(id);
      if (sameRow(row, prior)) continue;
      next ??= new Map(current);
      if (row) next.set(id, row);
      else next.delete(id);
      if (row && !prior) entered.push(row);
    }
    if (next) this.threadRowsSig.value = next;
    if (entered.length) for (const notify of [...this.enteredRowListeners]) notify(entered);
  }

  private readonly enteredRowListeners = new Set<(rows: readonly ThreadSummary[]) => void>();

  /**
   * Rows the store accepts while it holds no row for their Thread, first the rows it holds now (Studio issue
   * 610). The held row is the first-seen state, charged to the retained budget with it: a row the budget or
   * an owner change dropped is new again when a read brings it back.
   */
  observeEnteredRows(notify: (rows: readonly ThreadSummary[]) => void): () => void {
    this.enteredRowListeners.add(notify);
    const held = [...this.threadRowsSig.peek().values()];
    if (held.length) notify(held);
    return () => { this.enteredRowListeners.delete(notify); };
  }

  private savedSettingsRevision(id: string): number | undefined {
    const canonical = this.retainedRows.peek(id);
    const proof = canonical?.proof;
    return proof?.generation === this.listFactGeneration && proof.ownerEpoch === this.readQualificationEpoch ? canonical?.row?.detail_revision : undefined;
  }

  private advanceSummaryJoins(facts: Iterable<readonly [string, ThreadSummary | undefined]>, exact: ExactReceipt) {
    let complete = true;
    const joined = new Set<string>();
    for (const [id, row] of facts) {
      const prior = this.retainedRows.peek(id);
      // The position moves only with the row it belongs to.
      if (!sameRow(prior?.row, row) || !this.receiptAdmits(prior?.exact, exact)) continue;
      if (!this.retainedRows.set(id, { ...prior, exact }, 32 + (prior?.row ? rowBytes(prior.row) : retainedStringBytes(id)))) {
        complete = false;
        continue;
      }
      joined.add(id);
    }
    return { complete, joined };
  }

  private rowSelection(active = this.activeThreadIdsSig.peek()): Set<string> {
    const held = new Set([...this.entries.keys(), ...this.heldThreadIdsSig.peek()]);
    if (this.listRefs > 0) for (const id of [...active, ...this.listSig.peek().items, ...this.archivePages.state.peek().items, ...this.pinnedCut.peek().items, ...[...this.childPages.values()].flatMap(pages => pages.state.peek().items)]) held.add(id);
    return held;
  }

  private pinRows(): void {
    this.retainedRows.select(this.rowSelection());
  }

  private markListsStale(): void {
    for (const pages of [this.listPages, this.archivePages, this.pinnedPages]) pages.machine.dispatch({ type: "cancel", unavailable: true, unconfirm: this.authorizeEachRead });
  }

  private markAllStale(): void {
    this.markListsStale();
    for (const e of this.entries.values()) {
      e.transition("disconnected");
      e.workState.value = markThreadWork(e.workState.peek(), "disconnected");
    }
  }

  // ---- subscription ----

  private watchDemand(): WatchDemand {
    return {
      unpaused: [...this.entries.values()].filter(entry => !entry.paused || entry.observation.peek().definitionRefs > 0).map(entry => entry.id),
      hints: [...this.hintWatchers.keys()],
      named: this.namedReader?.demand,
      list: this.listRefs > 0 || this.awaitingHumanRefs > 0 || this.enrolledQuestionHints.size > 0 || this.coreWorkRefs > 0 || this.listCacheWatch !== undefined,
    };
  }

  private scheduleWatch(): void {
    this.sessionEvent({ kind: "queueWatch" });
  }

  private sessionEvent(event: SessionEvent): void {
    batch(() => {
      this.applyWatch(transitionSession(this.session.peek(), event));
      this.dropEndedCoreWork();
    });
  }

  private applyWatch({ state, command }: ReturnType<typeof transitionSession>): void {
    this.session.value = state;
    if (command?.kind === "deferWatch") {
      this.deferWatch(() => this.sessionEvent({ kind: "flushWatch", demand: this.watchDemand() }));
    } else if (command?.kind === "watch") {
      this.link.watch(command.threadIds, command.list, command.named);
    }
  }

  // ---- reads ----

  private canRead(): boolean {
    return this.link.connection.value === "open" && this.owner.value.state === "connected";
  }

  private requestThread(id: string, history = true, hinted = false): Promise<void> {
    const entry = this.entries.get(id);
    const kinds = threadRefresh(entry?.observation.peek(), history && this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW), !!entry?.workRefs);
    if (!kinds.length) return Promise.resolve();
    return Promise.all(kinds.map(kind => hinted && (kind === "thread" || kind === "work")
      ? this.refresher.requestFresh(`${kind}:${id}`) : this.refresher.request(`${kind}:${id}`))).then(() => undefined);
  }

  private async read(key: string, onSent: () => void): Promise<void> {
    const epoch = this.readQualificationEpoch;
    await this.readKey(key, onSent);
    // A queued read revoked by an owner change or resync runs once more.
    if (!key.startsWith("children:") && shouldRequalifyRead(this.session.peek(), epoch, this.link.connection.peek() === "open")) void this.refresher.requestFresh(key);
  }

  private readonly listReaders = {
    list: (onSent: () => void) => this.readList(this.listPages, onSent),
    archive: (onSent: () => void) => this.readList(this.archivePages, onSent),
    pinned: (onSent: () => void) => this.readPinned(onSent),
    active: (onSent: () => void) => this.readActive(onSent),
    children: (onSent: () => void, key: string) => {
      const pages = this.childPages.get(key);
      if (pages && this.canRead()) return this.readList(pages, onSent);
    },
  };

  private async readKey(key: string, onSent: () => void): Promise<void> {
    if (key === "child-totals") return this.readChildTotals(onSent);
    if (key === "held-rows") return this.readHeldRows();
    if (key === "open-rows") {
      const ids = [...this.entries.keys()];
      this.openRowsOwed = ids.length > 0 && !await this.refreshExactRows(ids, this.readQualificationEpoch);
      return;
    }
    if (key === "lists") { await this.readRound(onSent); return; }
    const listKey = key.startsWith("children:") ? "children" : key === "children" ? undefined : key;
    if (listKey && Object.hasOwn(this.listReaders, listKey)) {
      await this.listReaders[listKey as StoreListReader](onSent, key.slice("children:".length));
      return;
    }
    const sep = key.indexOf(":");
    const kind = key.slice(0, sep);
    const entry = this.entries.get(key.slice(sep + 1));
    if (!entry) return; // closed since the request
    if (kind === "thread") return this.readDetail(entry, onSent);
    if (kind === "schedule" || kind === "service") {
      const cancel = entry.definitionLeases;
      const issued = beginDefinition(entry.observation.peek(), kind, this.entryScope(entry, cancel));
      if (!issued) return;
      // A Thread hint unindexes the slot, but Refresher already queues a successor.
      const lease = new ReadLease(true);
      const off = cancel.add(() => lease.close());
      // Retire unfinished cache writes with the demand even if the wire call is still running.
      entry.observation.value = issued.state;
      // The answer tells of every change up to its sending; a later one queues its own read.
      let { receipt } = issued;
      const sent = () => { receipt = { ...receipt, hint: entry.observation.peek().detailHint }; onSent(); };
      const out = await this.operations.definitions(kind, entry.context, { onSent: sent, cancel, retain: { scope: entry.id, lease } });
      off();
      const settled = settleDefinition(entry.observation.peek(), receipt, this.entryScope(entry, entry.definitionLeases), out);
      if (settled?.display) entry.display(kind, lease);
      else lease.close();
      if (settled) entry.observation.value = settled.state;
      return;
    }
    if (kind === "work") return this.readWork(entry, onSent);
    if (kind !== "history" || !this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW)) return;
    entry.notifyHistory(); // notification only; positional reads own history admission
  }

  private idBytes(ids: Iterable<string>): number {
    let bytes = 128;
    for (const id of ids) bytes += this.walkIdBytes(id);
    return bytes;
  }

  private walkIdBytes(id: string): number { return 48 + retainedStringBytes(id); }

  private retireActive(): void {
    this.activeAt = undefined;
    const flight = this.activeFlight;
    this.activeFlight = undefined;
    flight?.cancel.cancel();
    for (const { charge } of flight?.pages ?? []) charge.close();
  }

  /** Commit one displayable membership transition, or leave the previous cut intact. */
  private acceptActive(next: ReturnType<typeof applyActivePage>, instance: string): boolean {
    if (!next) return false;
    const { ids, rows, at } = next;
    return batch(() => {
      const members = [...ids];
      const order = { generation: this.listFactGeneration, sequence: ++this.exactReadSequence };
      const candidates = new Map<string, NonNullable<ReturnType<ShellboyData["planThreadFact"]>>>();
      for (const { row, seq } of rows) {
        const plan = this.planThreadFact(row.thread_id, row, { ...order, fence: { instance, seq } });
        if (plan) candidates.set(row.thread_id, plan);
      }
      // Each member must have a pinned, charged row (whose charge includes its key).
      if ([...ids].some(id => !(candidates.get(id)?.value.row ?? this.retainedRows.peek(id)?.row))) return false;
      if (!this.retainedRows.setPinned(candidates, this.rowSelection(members))) return false;
      this.publishThreadFacts(new Map([...candidates].map(([id, plan]) => [id, plan.value.row])));
      this.activeAt = at;
      const current = this.activeThreadIdsSig.peek();
      if (ids.size !== current.length || current.some(id => !ids.has(id))) this.activeThreadIdsSig.value = members;
      return true;
    });
  }

  private extendActive(page: ActivePage, instance: string): boolean {
    const at = this.activeAt;
    return at !== undefined && (page.to <= at || this.acceptActive(applyActivePage(new Set(this.activeThreadIdsSig.peek()), at, page), instance));
  }

  private observeActive(envelope: SummaryEnvelope | undefined, instance: string): void {
    if (!this.listRefs || this.authorizeEachRead || !this.canRead()) return;
    const through = envelope?.through;
    const page = envelope?.membership;
    const flight = this.activeFlight;
    if (flight) {
      if (through === undefined) flight.unfenced = true;
      else flight.through = Math.max(flight.through, through);
      const size = page && Math.max(1, page.facts.length);
      if (page && size && flight.size + size <= 64) {
        const bytes = 64 + page.facts.reduce((sum, fact) => sum + 64 + retainedStringBytes(fact.id) + (fact.row ? rowBytes(fact.row) : 0), 0);
        const charge = ReadCharge.acquire(this.retainedBudget, bytes);
        if (charge) { flight.pages.push({ page, charge }); flight.size += size; }
      }
      return;
    }
    const at = this.activeAt;
    if (through !== undefined && at !== undefined && through <= at) return;
    if (page && this.extendActive(page, instance)) return;
    // Incomplete is not an invitation to retry on every later hint.
    if (at !== undefined || !this.activePartial.peek()) {
      this.activeAt = undefined;
      this.activePartial.value = true;
      void this.refresher.request("active");
    }
  }

  private async readActive(onSent: () => void, mayRecover = true): Promise<void> {
    const owner = this.session.peek().owner;
    if (!this.listRefs || this.authorizeEachRead || !this.canRead() || owner.state !== "connected" || !owner.info.instance_id) return;
    const instance = owner.info.instance_id;
    const epoch = this.readQualificationEpoch;
    const flight: NonNullable<typeof this.activeFlight> = { cancel: new Cancel(), pages: [], size: 0, through: 0, unfenced: false };
    this.activeFlight = flight;
    let complete = false;
    let baseline = false;
    try {
      const out = await this.operations.threadActive(instance, { onSent, cancel: flight.cancel });
      if (this.activeFlight !== flight || epoch !== this.readQualificationEpoch) return;
      this.activeFlight = undefined;
      batch(() => {
        // Evidence is now consumed synchronously; release the waiting charges
        // before the same budget admits the resulting display rows.
        for (const { charge } of flight.pages) charge.close();
        if (out.ok && out.value.coverage === "complete") {
          const { at, rows } = out.value;
          baseline = this.acceptActive({ at, ids: new Set(rows.map(({ row }) => row.thread_id)), rows }, instance);
          if (baseline) for (const { page } of flight.pages) {
            if (!this.extendActive(page, instance)) break;
          }
          complete = baseline && !flight.unfenced && this.activeAt! >= flight.through;
        }
        if (!complete) this.activeAt = undefined;
        this.activePartial.value = !complete;
      });
    } finally { for (const { charge } of flight.pages) charge.close(); }
    if (baseline && !complete && mayRecover && epoch === this.readQualificationEpoch) await this.readActive(onSent, false);
  }

  /**
   * The one owner of rows read by ID for the screens that name Threads (Studio issue 587). Each screen
   * gives the IDs it shows; the union is held in the row cache against eviction, IDs are read in pages
   * of 50 when they are added, kept current by hints, and the whole union is read again after a
   * reconnect or a Core restart. Closing releases it.
   */
  trackThreadRows(source: () => Iterable<string>): () => void {
    this.rowSources.value = new Set([...this.rowSources.peek(), source]);
    this.stopRowSources ??= effect(() => {
      const unique = new Set<string>();
      for (const read of this.rowSources.value) for (const id of read()) unique.add(id);
      untracked(() => void this.holdThreadRows([...unique]));
    });
    return () => {
      const sources = new Set(this.rowSources.peek());
      sources.delete(source);
      this.rowSources.value = sources;
      if (!sources.size) {
        this.stopRowSources?.();
        this.stopRowSources = undefined;
        untracked(() => void this.holdThreadRows([]));
      }
    };
  }

  holdThreadRows(unique: readonly string[]): Promise<void> {
    const prior = this.heldThreadIdsSig.peek();
    const next = new Set(unique);
    if (next.size === prior.length && prior.every(id => next.has(id))) return Promise.resolve();
    const before = new Set(prior);
    for (const id of next) if (!before.has(id)) this.heldUnread.add(id);
    for (const id of this.heldUnread) if (!next.has(id)) this.heldUnread.delete(id);
    if (!unique.length) { this.heldIdCharge?.release(); this.heldIdCharge = undefined; }
    else if (this.heldIdCharge) this.heldIdCharge.resize(this.idBytes(unique));
    else this.heldIdCharge = this.retainedBudget.reserve(this.idBytes(unique), () => {}, true);
    this.heldThreadIdsSig.value = unique;
    this.pinRows();
    return this.heldUnread.size && this.canRead() ? this.refresher.requestFresh("held-rows") : Promise.resolve();
  }

  /** The held IDs still to read; an ID leaves that set only when a read of its row is accepted. */
  private async readHeldRows(): Promise<void> {
    const epoch = this.readQualificationEpoch;
    const ids = this.heldThreadIdsSig.peek().filter(id => this.heldUnread.has(id));
    for (let start = 0; start < ids.length && epoch === this.readQualificationEpoch; start += PAGE_LIMIT) {
      const page = ids.slice(start, start + PAGE_LIMIT);
      if (await this.refreshThreadRows(page)) for (const id of page) this.heldUnread.delete(id);
    }
  }

  private async refreshExactRows(ids: Iterable<string>, epoch: number, current = () => true, shared = false): Promise<boolean> {
    let complete = true;
    let page: string[] = [];
    for (const id of ids) {
      if (epoch !== this.readQualificationEpoch || !current()) return false;
      page.push(id);
      if (page.length === PAGE_LIMIT) {
        const accepted = await this.refreshThreadRows(page, { shared });
        complete &&= accepted;
        page = [];
      }
    }
    if (page.length && epoch === this.readQualificationEpoch && current()) {
      const accepted = await this.refreshThreadRows(page, { shared });
      complete &&= accepted;
    }
    return complete && epoch === this.readQualificationEpoch && current();
  }

  private bandFilter(): Readonly<ListFilter> | undefined {
    return this.listRefs ? this.listPages.machine.state.cut?.value.filter : undefined;
  }

  private disqualifyIndexCut(cut: { disqualified: boolean; members: Map<string, PendingMember>; holds: Map<string, ReadCharge> }): void {
    cut.disqualified = true;
    cut.members.clear();
    for (const hold of cut.holds.values()) hold.close();
    cut.holds.clear();
  }

  private beginIndexCut(epoch: number, generation: number, cancel: Cancel) {
    const cut = { epoch, generation, members: new Map<string, PendingMember>(), holds: new Map<string, ReadCharge>(), disqualified: false };
    this.pendingCuts.add(cut);
    const retire = () => {
      this.pendingCuts.delete(cut);
      this.disqualifyIndexCut(cut);
    };
    const off = cancel.add(retire);
    return { cut, close: () => { off(); retire(); } };
  }

  private collectIndexPage(cut: ReturnType<ShellboyData["beginIndexCut"]>["cut"], rows: readonly ThreadSummary[]): void {
    for (const row of rows) {
      const id = row.thread_id;
      const prior = cut.members.get(id);
      if (cut.disqualified) return;
      if (prior?.row) continue;
      // An observation can precede the first occurrence; preserve page order.
      cut.members.delete(id);
      cut.members.set(id, { ...prior, row });
      const fact = this.retainedRows.peek(id);
      if (prior?.observation?.kind === "present" && sameRow(row, prior.observation.fact.row)) {
        this.observePending(cut, id, prior.exact!, row);
      } else if (!prior?.exact && fact?.exact && cut.generation === this.listFactGeneration && this.heldPosition(fact.exact)?.current) {
        // Rule 1: a current held row stands over the page's row; otherwise the page's row stands.
        this.observePending(cut, id, fact.exact, fact.row);
      }
    }
  }

  private retainCutCharge(bytes: number, previous?: ReadCharge): ReadCharge | undefined {
    return previous ? previous.resize(bytes) ? previous : undefined : ReadCharge.acquire(this.retainedBudget, bytes);
  }

  private observePending(cut: ReturnType<ShellboyData["beginIndexCut"]>["cut"], id: string, receipt: ExactReceipt, row?: ThreadSummary): void {
    const prior = cut.members.get(id);
    if (!this.receiptAdmits(prior?.exact, receipt)) return;
    const oldHold = cut.holds.get(id);
    const usesPage = !!row && sameRow(prior?.row, row);
    const hold = row ? usesPage ? undefined : this.retainCutCharge(rowBytes(row), oldHold) : !prior?.row
      ? this.retainCutCharge(64 + retainedStringBytes(id), oldHold) : undefined;
    if (!row && !prior?.row && !hold) { this.disqualifyIndexCut(cut); return; }
    // An equal page row keeps the held receipt with the page's own copy: no second charge, no read by ID.
    const observation = row ? usesPage ? { kind: "present", fact: { receipt, row: prior!.row! } } as const
      : hold ? { kind: "present", fact: { receipt, row } } as const : { kind: "refused" } as const
      : { kind: "absent" } as const;
    // A refusal for an unseen ID still needs a charged receipt, or we cannot settle this cut.
    if (observation.kind === "refused" && !prior?.row && !oldHold) { this.disqualifyIndexCut(cut); return; }
    if (hold) cut.holds.set(id, hold);
    if (hold || usesPage || observation.kind === "absent" && prior?.row) {
      if (oldHold !== hold) oldHold?.close();
      if (!hold) cut.holds.delete(id);
    }
    const decision = observeCut(cut.members, id, receipt, observation, (before, after) => this.receiptAdmits(before, after));
    if (decision) cut.members.set(id, decision);
  }

  private indexEntries(): ListPages[] {
    if (this.authorizeEachRead) return [this.listPages, ...(this.enrolledTree.peek() ? this.childPages.values() : [])];
    return [this.pinnedPages, this.listPages, this.archivePages, ...this.childPages.values()];
  }

  private canUseSummaryImages(): boolean {
    return !this.authorizeEachRead && this.canRead() && this.listRefs > 0
      && this.capabilities.peek().includes(SUMMARY_IMAGE_CAPABILITY);
  }

  /** Read these lists again in the next round, and the child totals named. */
  private rereadLists(targets: readonly ListPages[], totals: ReadonlySet<string> | "all"): void {
    for (const target of targets) target.hint.value++;
    if (!this.listRefs) { this.markListsStale(); return; }
    void this.oweLists(targets, target => {
      if (target === this.archivePages) this.ensureBandDemand("archive");
      else if (target === this.pinnedPages) {
        if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) this.ensureBandDemand("pinned");
      } else this.requestHintedIndex(this.indexKey(target));
    });
    this.refreshChildTotals(totals);
  }

  /**
   * One round (Studio issue 614): one Refresher job reads every list with accepted places owed at its start, and a
   * list owed meanwhile goes to the one round that follows. While a round runs, the bands keep the places they show;
   * the change that owes the lists starts that hold in the same step. A list without accepted places (a first read)
   * is read as before, by `first`, and holds nothing.
   */
  private oweLists(targets: Iterable<ListPages>, first: (target: ListPages) => Promise<void> | void): Promise<void> | undefined {
    if (!this.listRefs || !this.canRead()) return;
    const jobs: Promise<void>[] = [];
    for (const target of targets) {
      if (target.machine.state.cut) this.owedLists.add(target);
      else { const job = first(target); if (job) jobs.push(job); }
    }
    if (this.owedLists.size) {
      this.placesHeld.value = true;
      jobs.push(this.refresher.requestFresh("lists"));
    }
    return Promise.all(jobs).then(() => undefined);
  }

  private readRound(onSent: () => void): Promise<void> {
    const targets = [...this.owedLists];
    this.owedLists.clear();
    if (targets.length) this.placesHeld.value = true;
    const epoch = this.readQualificationEpoch;
    // The round ends when the last of its reads ends, in the same step as that read's publication.
    const ended = new Promise<void>(settled => { this.round = { targets, settled }; });
    // A read that ends without a publication (it never started) is checked when its call returns.
    const settle = () => this.settleRound();
    for (const target of targets) void (target === this.pinnedPages ? this.readPinned(onSent) : this.readList(target, onSent)).then(settle, settle);
    this.settleRound();
    return ended.then(() => {
      // A round an owner change or resync revoked is owed again: the job reads it once more.
      if (shouldRequalifyRead(this.session.peek(), epoch, this.link.connection.peek() === "open")) for (const target of targets) this.owedLists.add(target);
    });
  }

  /** The last read of the round ended (reply, failure or cancel): its places move in the same step. */
  private settleRound(): void {
    const round = this.round;
    if (!round || round.targets.some(target => target.machine.state.current || target.machine.state.queued)) return;
    this.round = undefined;
    this.releasePlaces();
    round.settled();
  }

  /** The round ended, or the person acted: every band shows its accepted places now (Studio issue 614). */
  private releasePlaces(): void {
    if (!this.placesHeld.peek()) return;
    this.placesHeld.value = false;
    // The projections take these places now, so a round that follows holds them, not the ones before.
    this.listMembership.peek(); this.archiveMembership.peek(); this.pinnedMembership.peek(); this.childMembership.peek();
  }

  /**
   * A read by ID for a page's keys applied nothing (Studio issue 593, rule 2): the chain restarts at its
   * present end, and everything is read again as after a gap.
   */
  private breakSummaryChain(): void {
    const chain = this.summaryChain;
    if (chain) this.summaryChain = { ...chain, from: chain.at };
    this.requalifyAfterGap();
  }

  /**
   * Rule 3 of Studio issue 593: a read this unit asks for is owed until its answer is accepted. A failed one
   * keeps the shown value; every page that names a key asks for what is still owed and still demanded.
   */
  private askOwed(): void {
    const totals = this.childTotalCuts.peek();
    if (this.listRefs && [...this.childTotalDemand.keys()].some(key => totals.get(key)?.owed)) void this.refresher.requestFresh("child-totals");
    if (this.awaitingHumanRefs && this.awaitingHuman.state.peek().error) this.notifyAwaiting();
    if (this.openRowsOwed && this.entries.size) void this.refresher.requestFresh("open-rows");
    if (this.heldUnread.size) void this.refresher.requestFresh("held-rows");
  }

  /** After a gap: every accepted list, the child totals, the awaiting read and the rows open Threads and screens hold. */
  private requalifyAfterGap(): void {
    this.notifyAwaiting();
    this.rereadLists(this.indexEntries(), "all");
    this.requalifyHeldRows();
  }

  /** The rows open Threads and screens hold, read by ID as a resync does: a gap can hide their commits too. */
  private requalifyHeldRows(): void {
    if (this.entries.size) void this.refresher.requestFresh("open-rows");
    for (const id of this.heldThreadIdsSig.peek()) this.heldUnread.add(id);
    if (this.heldUnread.size) void this.refresher.requestFresh("held-rows");
  }

  /** A list whose membership one committed row decides, read in its current filter (Studio issue 593). */
  private rowDecided(target: ListPages, filter: Readonly<ListFilter>): boolean {
    return rowDecidesMembership(target.args(filter));
  }

  /**
   * A list page has no change position. The rows a new cut did not take as a current held row are read by ID
   * once, which positions them and applies the rows read (Studio issue 593); until then an image defers to such a read.
   */
  private qualifySummaryBaseline(target: ListPages, value: IndexValue, ids: Iterable<string>, epoch: number, generation: number): void {
    // A roots list places no row, but its rows are replaced where they are when no Thread's place changed, which
    // needs their held rows current (Studio issue 587).
    if (!value.filter || !(this.rowDecided(target, value.filter) || target.args(value.filter).roots) || !this.canUseSummaryImages()) return;
    const unpositioned = [...ids].filter(id => !this.heldPosition(value.exactRows?.get(id)?.receipt)?.current);
    void this.refreshExactRows(unpositioned, epoch, () => this.listFactGeneration === generation && target.machine.state.cut?.value.filter === value.filter, true);
  }

  private connectedInstance(): string | undefined {
    const owner = this.session.peek().owner;
    return owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  }

  /**
   * Rule 1 of Studio issue 593, the one question every place asks before it prefers a held row: where the
   * receipt's fence lies on the change clock when it is of this epoch, generation and instance, and whether
   * it is current, that is inside the current summary chain. No chain, no current row.
   */
  private heldPosition(exact: ExactReceipt | undefined, instance = this.connectedInstance()): { at: number; current: boolean } | undefined {
    if (!instance || !exact?.fence || exact.generation !== this.listFactGeneration || exact.fence.epoch !== this.readQualificationEpoch) return;
    const at = activePosition(exact.fence.cursor, instance);
    if (at === undefined) return;
    const chain = this.currentChain(instance);
    return { at, current: chain !== undefined && at >= chain.from };
  }

  /** Whether `next` is not older than `prior`: by position when both lie on this clock, otherwise by send order. */
  private receiptAdmits(prior: ExactReceipt | undefined, next: ExactReceipt): boolean {
    const before = this.heldPosition(prior), after = this.heldPosition(next);
    return before && after ? before.at <= after.at : admitsRow(this.listFactGeneration, prior, next);
  }

  /** The current summary chain, or none after an epoch, generation or instance change. */
  private currentChain(instance: string | undefined) {
    const chain = this.summaryChain;
    return instance && chain?.epoch === this.readQualificationEpoch && chain.generation === this.listFactGeneration && chain.instance === instance ? chain : undefined;
  }

  /**
   * Advance the summary chain by one page (Studio issue 593, rule 2: the chain holds only what was applied).
   * "stale" for a page already passed. Undefined for a gap: lost coverage, a page that does not follow the
   * chain, or a page that names keys and does not apply them; the chain then starts at the page's end.
   * Otherwise the page extends or starts the chain.
   */
  private advanceSummaryChain(page: SummaryEnvelope, instance: string, applies: boolean): "stale" | "applied" | undefined {
    const chain = this.currentChain(instance);
    const step = chainStep(chain?.at, page.since, page.through);
    if (step === "stale") return "stale";
    const epoch = this.readQualificationEpoch, generation = this.listFactGeneration;
    const gap = step === "gap" || !page.rows || !applies;
    this.summaryChain = gap ? { epoch, generation, instance, from: page.through, at: page.through }
      : step === "extends" ? { ...chain!, at: page.through } : { epoch, generation, instance, from: page.since, at: page.through };
    return gap ? undefined : "applied";
  }

  /**
   * Apply one page's committed rows (Studio issue 593). Rule 1: a current held row is compared by position
   * (an older image than its fence changes nothing); a held row that is not current is read by ID; a row
   * this tab never held takes the image as its first fact. Each admitted row goes to every accepted list by
   * that list's own predicate. Rule 3: the counts are decided here, for every key the page names: from the
   * two rows when the held row is current, at or before the page's start, and the page has its image (a
   * merged page carries only the last image); otherwise every tracked total and the awaiting read.
   * Returns the lists that stay current, the keys that need no read, the child totals and whether the
   * awaiting read must be read again; "broken" for a gap.
   */
  private applySummaryPage(page: SummaryEnvelope, ids: readonly string[], instance: string, apply: boolean) {
    if (!this.canUseSummaryImages()) return;
    const step = this.advanceSummaryChain(page, instance, !ids.length || apply);
    if (step === "stale") return;
    if (step === undefined) return "broken" as const;
    const epoch = this.readQualificationEpoch;
    const generation = this.listFactGeneration;
    const receipt: ExactReceipt = { generation, sequence: ++this.exactReadSequence, fence: { epoch, cursor: page.to } };
    const facts = new Map<string, ThreadSummary>();
    // Rule 1: every key with an image goes to every list, with the newer of the image and the held row (or absence).
    const rows = new Map<string, CutExact | undefined>();
    const applied = new Set<string>();
    let totals: Set<string> | "all" = new Set();
    let awaiting = false;
    // A roots list is not read again when no Thread's place changed (Studio issue 587): every key's held row is
    // current, at or before the page's start, and has the image's parent and archive state.
    let placesKept = true;
    for (const id of ids) {
      const image = page.rows!.get(id);
      const prior = this.retainedRows.peek(id);
      const held = this.heldPosition(prior?.exact, instance);
      // Rule 3: the held row's position is its own (rule 1 writes them together), so two rows compare only
      // when that position is current and at or before the page's start.
      if (image && held?.current && held.at <= page.since) {
        totals = touchedTotals(totals, prior?.row, image.row);
        awaiting ||= touchesAwaiting(prior?.row, image.row);
        placesKept &&= keepsPlace(prior?.row, image.row);
      } else {
        totals = "all";
        awaiting = true;
        placesKept = false;
      }
      if (!image || prior !== undefined && !held?.current) continue;
      applied.add(id);
      if (held && image.proof.seq <= held.at) {
        rows.set(id, prior?.row && { receipt: prior.exact!, row: prior.row });
        continue;
      }
      facts.set(id, image.row);
      rows.set(id, { receipt, row: image.row });
    }
    return batch(() => {
      const covered = new Set<ListPages>(), refused = new Set<ListPages>();
      const moves = this.placementEdits();
      const pins = ids.map(id => this.retainedRows.pin(id));
      try {
        for (const target of this.indexEntries()) {
          const outcome = this.editCut(target, rows, "image", moves, placesKept);
          if (outcome === "refused") {
            this.refuseListCharge(target);
            refused.add(target);
            continue;
          }
          if (!outcome || outcome === "reread") continue;
          covered.add(target);
          // A row this list holds without a position is read by ID, which positions and applies it; the key
          // counts as applied only when every list has taken it.
          for (const id of outcome.deferred) applied.delete(id);
        }
        this.finishPlacementEdits(moves);
        this.admitThreadFacts([...facts].map(([id, row]) => [id, row, page.rows!.get(id)?.proof] as const), { generation, sequence: receipt.sequence });
        this.advanceSummaryJoins(facts, receipt);
        return { covered, refused, applied, totals, awaiting };
      } finally {
        for (const release of pins) release();
      }
    });
  }

  /**
   * The one edit of an accepted list by committed rows (Studio issue 593): the list's own predicate places
   * each row, the cut's charges are taken or rolled back together, and the edit is published. "image": the
   * rows of a summary page, only on a cut with no read in flight, deferring a copy the list holds without a
   * position; "read": rows read by ID, which position such a copy. Answers the keys that need a read by ID,
   * "reread" when the list cannot place a row, "refused" when it cannot take a row's charge, and undefined for
   * a list one row cannot decide. Rows read by ID leave a cut of another filter or owner to the read in flight,
   * which takes them by position when it is accepted.
   */
  private editCut(target: ListPages, facts: ReadonlyMap<string, CutExact | undefined>, source: "image" | "read", moves: ReturnType<ShellboyData["placementEdits"]>, placesKept = false): { deferred: string[] } | "reread" | "refused" | undefined {
    const filter = this.indexFilter(target.state, target.parent);
    if (!this.canUseSummaryImages() || !filter) return;
    const args = target.args(filter);
    // A roots list places no row (only Core knows who is top-level); when no key moved, its listed rows are
    // replaced where they are and the list is not read again (Studio issue 587).
    const roots = !!args.roots && source === "image" && placesKept;
    if (!roots && !this.rowDecided(target, filter)) return;
    const epoch = this.readQualificationEpoch;
    let answer: { deferred: string[] } | "reread" | "refused" | undefined = "reread";
    const prepare = (cut: IndexValue) => {
      if (!sameListFilter(cut.filter, filter) || (cut.ownerEpoch ?? 0) < this.indexOwnerEpoch) {
        if (source === "read") answer = undefined;
        return;
      }
      if (source === "image" && cut.boundary && (cut.boundary.epoch !== epoch || cut.boundary.hint !== target.hint.peek())) return;
      // In a roots list no key moved: each listed row is replaced where it is, its place being the one Core gave it.
      const scoped = this.placementScope(target, filter);
      const listed = new Map([...facts].filter(([id, fact]) => {
        if (roots && !cut.items.includes(id)) return false;
        const prior = scoped && this.occurrencePlacement(cut, id);
        if (!fact || !scoped) return true;
        const proof = this.exactPlacement(fact.receipt, epoch);
        if (prior && !newerPlacement(proof, prior)) return false;
        const current = cut.exactRows?.get(id)?.row ?? cut.leasedRows?.get(id);
        if (current && !keepsPlace(current, fact.row)) {
          // Retain the source until all admitted destinations have tried to take their charges.
          if (!roots && !listAdmits(args, fact.row, target.parent?.threadId) && scoped === "exclude"
            && !fact.row.archived_at && (source === "read" || cut.exactRows?.has(id))) {
            moves.sources.push({ target, id, fact, scope: scoped });
            return false;
          }
        }
        if (!current && this.placementCompetitor(target, scoped, id, fact, proof)) return false;
        return true;
      }));
      const next = commitRows(cut, args, target.parent?.threadId, listed, source === "read" || roots);
      if (next.kind === "reread") return;
      answer = { deferred: next.deferred };
      if (!next.value) return;
      const edits = new Map<string, ReadCharge | undefined>();
      for (const id of next.held) {
        const hold = this.retainCutCharge(rowBytes(next.value.exactRows!.get(id)!.row));
        if (!hold) {
          for (const charge of edits.values()) charge?.close();
          if (scoped) for (const added of next.held) if (!cut.items.includes(added)) {
            moves.refused.add(`${scoped}:${added}`);
          }
          answer = "refused";
          return;
        }
        edits.set(id, hold);
      }
      for (const id of next.released) edits.set(id, undefined);
      return { edits, value: next.value };
    };
    if (source === "image") {
      if (!facts.size) return target.machine.imageReady ? { deferred: [] } : "reread";
      let prepared = false;
      const edited = target.machine.summaryImage(cut => {
        const edit = prepare(cut);
        prepared = !!edit;
        return edit;
      });
      return prepared && !edited ? "reread" : answer;
    }
    const cut = target.machine.state.cut;
    if (target.machine.state.mode.attachment !== "active" || !cut) return;
    const prior = cut.value;
    const edit = prepare(prior);
    if (edit) target.machine.dispatch({ type: "revise", revise: current => current === prior ? edit.value : current, edits: edit.edits });
    return answer;
  }

  /**
   * A refused memory charge ends the list's read as a failure (Studio issue 593, rule 3): the shown rows and the
   * error with Retry stay, and the next keyed page asks for the list once. Nothing here starts the read again.
   */
  private refuseListCharge(target: ListPages): void {
    target.machine.dispatch({ type: "qualification-failed", error: INDEX_RETENTION_REFUSAL });
  }

  private applyExactToCuts(facts: readonly (readonly [string, ThreadSummary | undefined])[], receipt: ExactReceipt, epoch: number) {
    for (const cut of this.pendingCuts) {
      if (cut.epoch !== epoch || cut.generation !== receipt.generation) continue;
      for (const [id, row] of facts) {
        if (cut.disqualified) break;
        this.observePending(cut, id, receipt, row);
      }
    }
    const moves = this.placementEdits();
    for (const target of this.indexEntries()) {
      const { machine } = target;
      if (machine.state.mode.attachment !== "active") continue;
      const outcome = this.editCut(target, new Map(facts.map(([id, row]) => [id, row && { receipt, row }])), "read", moves);
      if (outcome === "refused") this.refuseListCharge(target);
      else if (outcome === "reread") this.rereadLists([target], new Set());
      if (outcome) continue;
      for (const [id, row] of facts) {
        const cut = machine.state.cut, prior = cut?.value;
        if (!prior?.items.includes(id) || (prior.ownerEpoch ?? 0) < this.indexOwnerEpoch) continue;
        const current = prior.exactRows?.get(id)?.row ?? prior.leasedRows?.get(id);
        if (row && sameRow(current, row)) continue;
        // Exact rows do not decide a Core-admitted roots placement.
        if (row && current && target.args(prior.filter ?? {}).roots && !keepsPlace(current, row)) continue;
        const old = cut?.keyed.get(id);
        const hold = row ? this.retainCutCharge(rowBytes(row), old instanceof ReadCharge ? old : undefined) : undefined;
        if (row && !hold) {
          machine.dispatch({ type: "qualification-failed", error: INDEX_RETENTION_REFUSAL });
          if (this.listRefs) this.requestHintedIndex(this.indexKey(target));
          break;
        }
        const observation = row ? { kind: "present", fact: { receipt, row } } as const : { kind: "absent" } as const;
        machine.dispatch({ type: "revise", revise: value => settleDisplayedObservation(value, id, observation), edits: new Map([[id, hold]]) });
      }
    }
    this.finishPlacementEdits(moves);
    this.publishChildLists();
  }

  private async readPinned(onSent: () => void): Promise<void> {
    if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) await this.readList(this.pinnedPages, onSent);
  }

  private makeListPages(state: Signal<ThreadListState>, args: ListPages["args"], parent?: ThreadContext): ListPages {
    const machine = new ReadLifecycle<IndexValue, Readonly<ListFilter>>(life => {
      const cut = life.cut;
      const value = cut?.value ?? { items: [], filter: state.peek().filter };
      const { boundary, ...rows } = value;
      const activity = readActivity(life, value => value.items.length === 0);
      state.value = { ...rows, continuation: boundary?.epoch === this.readQualificationEpoch && cut?.cursor !== undefined ? { cursor: cut.cursor, receipt: boundary } : undefined,
        loaded: !!cut, complete: cut?.complete, unconfirmed: cut?.unconfirmed === true, emptyAllowed: activity.emptyAllowed,
        loading: activity.loading && !activity.loadingMore, loadingMore: activity.loadingMore,
        stale: !!cut && (cut.unconfirmed || life.mode.readiness !== "ready" || !!life.failure || !!life.invalidated), error: !parent || life.failure?.kind === "section" ? life.failure?.error : undefined,
        ...(parent && { continuationError: life.failure?.kind === "continuation" ? life.failure.error : undefined,
          readRetryBusy: life.current?.work.request.action === "retry" && !life.current.work.request.continuation }) };
      if (parent) this.publishChildLists();
      if (this.round?.targets.some(target => target.machine === machine)) this.settleRound();
    });
    const hint = signal(0);
    const action = computed(() => {
      state.value;
      return this.indexAction(machine.state, parent !== undefined, this.indexFilter(state, parent), hint.value);
    });
    return { state, machine, action, args, parent, hint };
  }

  private qualifiedPages(pages: readonly IndexPage[], rows: ReadonlyMap<string, ThreadSummary>): IndexPage[] {
    return pages.map(page => ({ ...page, rows: page.rows.filter(row => rows.has(row.thread_id)) }));
  }

  private placementScope(target: ListPages, filter: ListFilter | undefined): "only" | "exclude" | undefined {
    if (!filter) return;
    const args = target.args(filter);
    if (args.query || args.awaiting || args.tags?.length || args.cwd || args.state) return;
    if (target.parent || args.roots) return args.archived === "only" ? "only" : "exclude";
  }

  private placementEdits() {
    return { sources: [] as { target: ListPages; id: string; fact: CutExact; scope: "only" | "exclude" }[], refused: new Set<string>() };
  }

  private placementCompetitor(target: ListPages, scope: "only" | "exclude", id: string, fact: CutExact, proof: PlacementReceipt) {
    return this.indexEntries().some(other => {
      const cut = other.machine.state.cut?.value;
      if (other === target || !cut?.items.includes(id) || this.placementScope(other, cut.filter) !== scope) return false;
      const incumbent = this.occurrencePlacement(cut, id);
      const current = cut.exactRows?.get(id)?.row ?? cut.leasedRows?.get(id);
      return incumbent && current && (!keepsPlace(current, fact.row) || !other.parent) && !newerPlacement(proof, incumbent);
    });
  }

  private finishPlacementEdits(moves: ReturnType<ShellboyData["placementEdits"]>): void {
    for (const { target, id, fact, scope } of moves.sources) {
      if (moves.refused.has(`${scope}:${id}`)) continue;
      const proof = this.exactPlacement(fact.receipt, this.readQualificationEpoch);
      if (this.placementCompetitor(target, scope, id, fact, proof)) continue;
      const destination = this.indexEntries().find(other => {
        const cut = other.machine.state.cut?.value;
        return other !== target && other.parent?.threadId === fact.row.parent_thread_id && cut?.items.includes(id)
          && this.placementScope(other, cut.filter) === scope && this.showsAcceptedPlace(other, cut, id);
      });
      this.removePlacedOccurrences(target, new Set([id]), destination ? new Set([id]) : new Set());
    }
  }

  private exactPlacement(exact: ExactReceipt, epoch: number): PlacementReceipt {
    return { epoch: exact.placementEpoch ?? exact.fence?.epoch ?? epoch, sequence: exact.sequence, position: this.heldPosition(exact)?.at };
  }

  private occurrencePlacement(cut: IndexValue, id: string): PlacementReceipt | undefined {
    const page = cut.pages?.find(page => page.rows.some(row => row.thread_id === id))?.placement;
    const exact = cut.exactRows?.get(id)?.receipt;
    if (!exact) return page;
    const positioned = this.exactPlacement(exact, cut.ownerEpoch ?? 0);
    return !page || newerPlacement(positioned, page) ? positioned : page;
  }

  private removeShownOccurrences(target: ListPages, ids: ReadonlySet<string>): void {
    if (!this.placesHeld.peek()) return;
    if (target.key) this.shownChildPlaces.reviseShown(target.key, ids);
    else if (target === this.listPages || target === this.archivePages) {
      const shown = target === this.listPages ? this.listMembership : this.archiveMembership;
      const filter = target.machine.state.cut?.value.filter;
      shown.reviseShown(view => !sameListFilter(filter, view.filter) || !view.members?.some(row => ids.has(row.thread_id))
        ? view : { ...view, members: view.members.filter(row => !ids.has(row.thread_id)) });
    }
  }

  private showsAcceptedPlace(target: ListPages, value: IndexValue, id: string): boolean {
    if (!this.placesHeld.peek()) return true;
    if (target.key) {
      const shown = this.shownChildPlaces.shown(target.key);
      return !shown?.loaded || shown.rows.some(row => row.thread_id === id);
    }
    const shown = (target === this.archivePages ? this.archiveMembership : this.listMembership).shown();
    return !shown?.loaded || !sameListFilter(shown.filter, value.filter) || !!shown.members?.some(row => row.thread_id === id);
  }

  /** A prior edit can already have trimmed the source cut while #614 still holds its shown place. */
  private removeHeldOnlyOccurrences(target: ListPages, value: IndexValue, ids: ReadonlySet<string>): void {
    const scope = this.placementScope(target, value.filter);
    if (!this.holdsPlaces() || !scope || !ids.size) return;
    for (const other of this.indexEntries()) {
      if (other === target) continue;
      const shown = other.key ? this.shownChildPlaces.shown(other.key)
        : other === this.listPages ? this.listMembership.shown()
          : other === this.archivePages ? this.archiveMembership.shown() : undefined;
      const cut = other.machine.state.cut?.value;
      if (!shown || !cut || this.placementScope(other, "rows" in shown ? cut.filter : shown.filter) !== scope) continue;
      const members = "rows" in shown ? shown.rows : shown.members;
      const heldOnly = new Set(members?.filter(row => ids.has(row.thread_id) && !cut.items.includes(row.thread_id)).map(row => row.thread_id));
      if (!heldOnly.size) continue;
      this.removeShownOccurrences(other, heldOnly);
      // Republish the existing cut to invalidate its membership projection, without touching any lease.
      other.machine.dispatch({ type: "revise", revise: cut => cut });
    }
  }

  private removePlacedOccurrences(target: ListPages, ids: ReadonlySet<string>, shown: ReadonlySet<string>): void {
    this.removeShownOccurrences(target, shown);
    target.machine.dispatch({ type: "revise", revise: cut => {
      for (const id of ids) cut = settleDisplayedObservation(cut, id, { kind: "absent" });
      return cut;
    }, edits: new Map([...ids].map(id => [id, undefined])) });
  }

  /** Decide only the place of rows this page actually brought, never the previous append prefix. */
  private settlePlacement(target: ListPages, value: IndexValue, incoming: readonly IndexPage[]) {
    const scope = this.placementScope(target, value.filter);
    const edits = new Map<ListPages, Set<string>>();
    if (!scope) return { value, edits };
    const brought = new Set(incoming.flatMap(page => page.rows.map(row => row.thread_id)));
    const competitors = new Map<string, { target: ListPages; proof: PlacementReceipt }[]>();
    for (const other of this.indexEntries()) {
      const cut = other.machine.state.cut?.value;
      if (other === target || !cut || this.placementScope(other, cut.filter) !== scope) continue;
      for (const id of cut.items) {
        if (!brought.has(id)) continue;
        const proof = this.occurrencePlacement(cut, id);
        if (!proof) continue;
        const matches = competitors.get(id) ?? [];
        matches.push({ target: other, proof });
        competitors.set(id, matches);
      }
    }
    for (const id of brought) {
      const matches = competitors.get(id);
      const proof = this.occurrencePlacement(value, id);
      if (!matches || !proof) continue;
      if (matches.some(other => !newerPlacement(proof, other.proof))) { value = removeOccurrence(value, id); continue; }
      for (const other of matches) {
        const ids = edits.get(other.target) ?? new Set<string>();
        ids.add(id);
        edits.set(other.target, ids);
      }
    }
    return { value, edits };
  }

  private indexAcceptance(previous: Accepted<IndexValue> | undefined, value: IndexValue,
    pending: ReturnType<ShellboyData["beginIndexCut"]>, qualified: NonNullable<ReturnType<typeof qualifiedRows>>, generation: number) {
    const edits = new Map<string, ReadCharge | undefined>();
    for (const [id, fact] of previous?.value.exactRows ?? []) if (value.exactRows?.get(id) !== fact) edits.set(id, undefined);
    for (const id of qualified.exactRows.keys()) {
      const hold = pending.cut.holds.get(id);
      if (!hold) continue;
      pending.cut.holds.delete(id);
      edits.set(id, hold);
    }
    return {
      edits, discard: () => pending.close(),
      afterPublish: () => {
        pending.close();
        this.pinRows();
        this.admitRows([...qualified.rows.values()].filter(row => !qualified.exactRows.has(row.thread_id)), generation);
      },
    };
  }

  private indexFilter(state: Signal<ThreadListState>, parent?: ThreadContext): Readonly<ListFilter> | undefined {
    if (parent) {
      if (this.authorizeEachRead && !this.enrolledTree.value) return;
      return {};
    }
    if (state === this.listSig) {
      const filter = this.filterSig.value;
      return filter && this.authorizeEachRead && this.enrolledTree.value ? { ...filter, enrolledRoots: true } : filter;
    }
    this.listSig.value;
    return this.bandFilter();
  }

  private indexAction(life: ReadState<IndexValue>, child: boolean, filter: Readonly<ListFilter> | undefined, hint: number) {
    return indexAction(life, this.canRead(), qualifiesBoundary(life.cut, filter,
      { epoch: this.session.value.readEpoch, hint }), child);
  }

  private async readList(target: ListPages, onSent: () => void, action?: "more" | "retry" | "refresh", continuation = false, priority = !!action): Promise<IndexValue | undefined> {
    const applied = () => this.indexFilter(target.state, target.parent);
    const filter = applied();
    if (!this.listRefs || !this.canRead() || !filter || target.parent && this.childPages.get(target.key!) !== target) return;
    const life = target.machine.state, prior = life.cut;
    if (action === "more" && prior?.unconfirmed) return;
    const keep = !!prior && this.authorizeEachRead && prior.value.filter?.enrolledRoots !== filter.enrolledRoots;
    const intent = action === "more" || (continuation && action === "retry" && prior?.cursor !== undefined) ? "extend" : action ? "reconcile" : "hint";
    const enrolledMore = this.enrolledTree.peek() && action === "more";
    const indexAction = (state: ReadState<IndexValue>) => this.indexAction(state, !!target.parent, applied(), target.hint.peek());
    if (enrolledMore && life.current?.work.request.intent === "hint" && indexAction(life).action === "more") {
      this.treeAdmission.promote(life.current.work.cancel);
    }
    return target.machine.request(intent, (cancel, cut, replanning) => {
      if (enrolledMore && !replanning && !qualifiesBoundary(cut, applied(), { epoch: this.readQualificationEpoch, hint: target.hint.peek() })) {
        return Promise.resolve({ kind: "cancelled" });
      }
      const sectionFailed = target.parent && target.machine.state.failure?.kind === "section";
      const plan = startList(cut, filter, replanning || (sectionFailed && intent === "extend") ? "replan" : intent === "extend" ? "more" : "prefix");
      return this.loadList(target, onSent, filter, applied, plan, cancel, cut, priority);
    }, { scope: { value: filter, matches: bound => sameListFilter(bound, filter) }, keep, available: true, warm: !action,
      action, continuation, requiresAccepted: enrolledMore, admits: action ? state => {
        if (target.parent && !continuation) return state.failure?.kind === "section" && !state.current?.work.request.action;
        const projected = indexAction(state);
        return !projected.busy && projected.action === action;
      } : undefined });
  }

  private async loadList(target: ListPages, onSent: () => void, filter: Readonly<ListFilter>, applied: () => Readonly<ListFilter> | undefined,
    { sameScope, append, limit }: ReturnType<typeof startList>, cancel: Cancel, accepted: Accepted<IndexValue> | undefined, priority: boolean): Promise<ReadResult<IndexValue>> {
    const main = target === this.listPages;
    const previous = accepted?.value ?? { items: [] };
    const epoch = this.readQualificationEpoch, hint = target.hint.peek(), generation = this.listFactGeneration;
    const receipt = { epoch, filter, hint };
    let transferred = false;
    const pages: IndexPage[] = [];
    const off = cancel.add(() => { for (const { lease } of pages) lease.close(); });
    const observation = this.beginIndexCut(epoch, generation, cancel);
    let cursor = append, depth = 0;
    const seen = new Set<string>();
    // A roots list (Studio issue 587): Core examines a window of Threads per request, so a reply may be short or
    // empty and still carry a cursor. One read goes on until it has a page of rows (first read, Show more), and is
    // accepted in one step. A reread of a list that had a cursor goes on until it has reached the last row shown
    // before; a reread of a complete list, and the pin set, go on until the cursor ends. After a move to another data
    // directory the old cut says nothing about the new data, so the read is a first read.
    const roots = !!target.args(filter).roots, pins = target === this.pinnedPages;
    const enrolledTree = this.enrolledTree.peek();
    const reread = roots && sameScope && !append && !!accepted && (previous.ownerEpoch ?? 0) >= this.directoryEpoch;
    const toEnd = pins || reread && accepted.complete;
    const end = reread && !accepted.complete ? previous.end : undefined;
    // Missing rows are counted by ID: the shown rows this read has not had yet.
    const missing = new Set(end ? previous.items : []);
    let rows = 0, reached = false;
    try {
      for (; roots || pins ? !reached : depth < limit; depth++) {
        if (cursor !== undefined) seen.add(cursor);
        const lease = new ReadLease(true);
        const contribution: IndexPage = { rows: [], lease };
        pages.push(contribution);
        const want = !roots ? undefined : toEnd ? PAGE_LIMIT : Math.min(PAGE_LIMIT, Math.max(1, end ? missing.size : PAGE_LIMIT - rows));
        const args = { ...target.args(filter), ...(want !== undefined && { limit: want }), ...(cursor ? { cursor } : {}) };
        let dispatched: PlacementReceipt | undefined;
        const instance = this.connectedInstance();
        const read = { onSent: () => {
          dispatched = { epoch, sequence: ++this.exactReadSequence };
          onSent();
        }, onFreshValue: (value: unknown) => {
          if (!dispatched || !value || typeof value !== "object") return;
          const cursor = (value as Page<ThreadSummary>).change_cursor;
          this.pagePlacement.set(value, { ...dispatched, position: instance && cursor ? activePosition(cursor, instance) : undefined });
        }, cancel, retain: { scope: LIST_READ_SCOPE, lease } };
        const send = (): Promise<Outcome<Page<ThreadSummary>>> => target.parent ? this.operations.childList(target.parent, args, read) : this.operations.threadList(args, read);
        const out = await (enrolledTree ? this.treeAdmission.read(priority, cancel, send) : send());
        if (!out) return { kind: "cancelled" };

        const attached = !target.parent || this.childPages.get(target.key!) === target;
        const page = nextListPage(receipt, { epoch: this.readQualificationEpoch,
          filter: applied(), leased: this.listRefs > 0 && attached && !cancel.cancelled }, seen, out);
        if (page.kind !== "page") return page.kind === "refused" ? { kind: "failed", error: page.error } : { kind: "cancelled" };
        cursor = page.cursor;
        contribution.rows = page.rows;
        if (out.ok) contribution.placement = this.pagePlacement.get(out.value);
        this.collectIndexPage(observation.cut, page.rows);
        rows += page.rows.length;
        for (const row of page.rows) missing.delete(row.thread_id);
        reached = end ? page.rows.some(row => row.thread_id === end.thread_id || sortsBefore(end, row)) : !toEnd && rows >= PAGE_LIMIT;
        if (cursor === undefined) { depth++; break; }
      }
      const qualified = !observation.cut.disqualified && qualifiedRows(observation.cut.members);
      if (!qualified) return { kind: "failed", error: INDEX_RETENTION_REFUSAL };
      const latest = target.machine.state.cut;
      const scoped = this.placementScope(target, filter) !== undefined;
      if (scoped) for (const [id, fact] of qualified.exactRows) {
        const prefix = append ? latest?.value : undefined;
        const raw = qualified.rows.get(id);
        const page = pages.find(page => page.rows.some(row => row.thread_id === id));
        const proof = this.exactPlacement(fact.receipt, epoch);
        if (prefix?.items.includes(id)) {
          const incumbent = this.occurrencePlacement(prefix, id);
          const row = prefix.exactRows?.get(id)?.row ?? prefix.leasedRows?.get(id);
          if (!keepsPlace(row, fact.row) || (incumbent && !newerPlacement(proof, incumbent))) qualified.exactRows.delete(id);
        } else if (!keepsPlace(raw, fact.row)) {
          // An exact row's words cannot move the page's membership to the wrong branch.
          qualified.exactRows.delete(id);
          // A root can still be Core-admitted after its recorded parent changes (for example, an orphan).
          const child = fact.row.parent_thread_id;
          const admittedChild = child && this.childPages.get(childPageKey(child, fact.row.archived_at ? "only" : "exclude"));
          if (page?.placement && newerPlacement(proof, page.placement)
            && (target.parent || admittedChild && admittedChild.machine.state.cut?.value.items.includes(id))) qualified.rows.delete(id);
        }
      }
      const incoming = this.qualifiedPages(pages, qualified.rows);
      const cut = settleCut(latest?.value ?? previous, receipt, incoming, append ? "append" : "replace", cursor, qualified.exactRows, scoped);
      const placed = this.settlePlacement(target, cut.state, incoming);
      for (const id of qualified.rows.keys()) if (!placed.value.items.includes(id)) {
        qualified.rows.delete(id);
        qualified.exactRows.delete(id);
      }
      const acceptance = this.indexAcceptance(latest, placed.value, observation, qualified, generation);
      transferred = true;
      return { kind: "accepted", value: placed.value, leases: pages.map(page => page.lease), replace: cut.release,
        depth: (append ? accepted?.depth ?? 0 : 0) + depth,
        cursor, complete: cursor === undefined,
        ...acceptance,
        afterPublish: () => {
          if (scoped) {
            const shown = new Set([...qualified.rows.keys()].filter(id => this.showsAcceptedPlace(target, placed.value, id)));
            for (const [other, ids] of placed.edits) {
              this.removePlacedOccurrences(other, ids, new Set([...ids].filter(id => shown.has(id))));
            }
            this.removeHeldOnlyOccurrences(target, placed.value, shown);
          }
          acceptance.afterPublish();
        },
        afterNotify: () => {
          this.qualifySummaryBaseline(target, placed.value, qualified.rows.keys(), epoch, generation);
          if (main && (!sameScope || !accepted)) {
            this.ensureBandDemand("archive");
            if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) this.ensureBandDemand("pinned");
          }
        },
      };
    } finally { off(); if (!transferred) { observation.close(); for (const { lease } of pages) lease.close(); } }
  }

  private entryScope(entry: ThreadEntry, cancellation = entry.cancel): EntryScope {
    return { owner: this.ownerContext, ownerEpoch: this.readQualificationEpoch, cancellation, cancelled: cancellation.cancelled,
      readable: this.canRead(), attached: this.entries.get(entry.id) === entry };
  }

  private async readDetail(entry: ThreadEntry, onSent: () => void): Promise<void> {
    const scope = this.entryScope(entry);
    const receipt = { ...scope, hint: entry.observation.peek().detailHint };
    const cancel = entry.cancel;
    entry.observation.value = beginDetail(entry.observation.peek());
    const lease = new ReadLease(true);
    const off = cancel.add(() => lease.close());
    const out = await this.operations.threadGet(entry.context, { onSent, cancel, retain: { scope: entry.id, lease } });
    off();
    const now = this.entryScope(entry);
    const settled = settleDetail(entry.observation.peek(), receipt, now, out);
    if (!settled?.display) lease.close();
    if (settled) entry.publishDetail(settled.state, now.ownerEpoch, this.savedSettingsRevision(entry.id), settled.display ? lease : undefined);
  }

  /**
   * Read rows by ID. A fenced read positions each row and applies it in the same step (Studio issue 593, rule
   * 1): it is compared by position with the held row and with each list's copy. A read whose position is
   * before the chain's start, or that was sent inside a chain that is gone, is dropped and read again. A read
   * by ID never decides a count (rule 3).
   */
  private async refreshThreadRows(ids: readonly string[], { shared = false } = {}): Promise<boolean> {
    if (!ids.length || !this.canRead()) return false;
    const epoch = this.readQualificationEpoch;
    const generation = this.listFactGeneration;
    const sentInChain = this.currentChain(this.connectedInstance()) !== undefined;
    const flight = { epoch, generation };
    const keys = [...new Set(ids)].filter(id => {
      const pending = this.exactReads.get(id);
      return !shared || !(pending?.epoch === epoch && pending.generation === generation);
    });
    if (!keys.length) return true;
    ids = keys;
    const exact: ExactReceipt = { generation, sequence: 0, placementEpoch: epoch };
    for (const id of keys) this.exactReads.set(id, flight);
    let out;
    try { out = await this.operations.threadList({ thread_ids: keys }, { onSent: () => { exact.sequence = ++this.exactReadSequence; } }); }
    finally { for (const id of keys) if (this.exactReads.get(id) === flight) this.exactReads.delete(id); }
    if (!out.ok || epoch !== this.readQualificationEpoch || exact.generation !== this.listFactGeneration) return false;
    let proof: RowProof = { generation, sequence: exact.sequence };
    const instance = this.connectedInstance();
    if (this.canUseSummaryImages() && out.value.change_cursor && out.value.next_cursor === undefined) {
      exact.fence = { epoch, cursor: out.value.change_cursor };
      const seq = instance && activePosition(out.value.change_cursor, instance);
      if (instance && typeof seq === "number") proof = { ...proof, fence: { instance, seq } };
    }
    const at = this.heldPosition(exact, instance)?.at;
    if (at !== undefined) {
      const chain = this.currentChain(instance);
      if (chain ? at < chain.from : sentInChain) return this.refreshThreadRows(ids, { shared });
    }
    // The newest receipt any holder has: the retained row, a list read in flight, each accepted list's copy.
    const receipts = new Map(ids.map(id => [id, this.retainedRows.peek(id)?.exact]));
    const newer = (id: string, observed: ExactReceipt | undefined) => {
      if (observed && this.receiptAdmits(receipts.get(id), observed)) receipts.set(id, observed);
    };
    for (const cut of this.pendingCuts) if (cut.epoch === epoch && cut.generation === exact.generation) {
      for (const id of ids) newer(id, cut.members.get(id)?.exact);
    }
    for (const { machine } of this.indexEntries()) for (const id of ids) newer(id, machine.state.cut?.value.exactRows?.get(id)?.receipt);
    const { eligible, facts } = exactFacts(ids, out.value, id => this.receiptAdmits(receipts.get(id), exact));
    const display = exactFacts(ids, out.value, () => true).facts;
    if (!eligible.length && !display.length) return true;
    let admitted = false;
    batch(() => {
      this.applyExactToCuts(facts, exact, epoch);
      const rowsAdmitted = this.admitThreadFacts(display, proof);
      const { complete } = this.advanceSummaryJoins(facts, exact);
      admitted = rowsAdmitted && complete;
      this.pinRows();
    });
    return admitted && out.value.next_cursor === undefined;
  }

  private setWorkDemand(entry: ThreadEntry, active: boolean) {
    const demand = workDemand(entry.workState.peek(), active, !entry.paused && this.canRead());
    batch(() => {
      entry.workState.value = demand.state;
      if (demand.retire) {
        const retired = entry.workLeases;
        entry.workLeases = new Cancel();
        retired.cancel();
      }
    });
    return demand;
  }

  private endWorkLabelReads(entry: ThreadEntry): void {
    const effects = entry.labelEffects;
    entry.labelEffects = undefined;
    effects?.detach();
    effects?.cancel.cancel();
    effects?.lease.close();
  }

  private retireWorkLabels(entry: ThreadEntry): void {
    this.endWorkLabelReads(entry);
    entry.workState.value = retireLabels(entry.workState.peek());
  }

  private workScope(entry: ThreadEntry): WorkScope {
    return { owner: this.owner.peek(), live: entry.live.epoch, cancellation: entry.cancel, hint: entry.observation.peek().detailHint,
      readable: !entry.closed && !entry.paused && !entry.cancel.cancelled && this.canRead() };
  }

  /** ADR-C1: one status resolver; bounded body reads enrich labels separately. */
  private async readWork(entry: ThreadEntry, onSent: () => void): Promise<void> {
    const issued = beginThreadWork(entry.workState.peek(), this.workScope(entry));
    if (!issued) return;
    const cancel = entry.cancel;
    const lease = new ReadLease(true);
    const detachStatus = cancel.add(() => lease.close());
    const detachDemand = entry.workLeases.add(() => lease.close());
    entry.workState.value = issued.state;
    try {
      const out = await this.operations.threadWork(entry.context, { onSent, cancel, retain: { scope: entry.id, lease } });
      detachDemand();
      const settled = settleThreadWork(entry.workState.peek(), issued.receipt, this.workScope(entry), out);
      if (settled.kind === "obsolete") return;
      if (settled.kind === "superseded" || settled.kind === "refused") { entry.workState.value = settled.state; return; }
      const effects = batch(() => {
        entry.display("work", lease);
        this.retireWorkLabels(entry);
        const effects: LabelEffects | undefined = settled.ids.length
          ? { cancel: new Cancel(), lease: new ReadLease(true), detach: () => {} } : undefined;
        if (effects) {
          entry.labelEffects = effects;
          effects.detach = cancel.add(() => {
            if (entry.labelEffects === effects) this.retireWorkLabels(entry);
          });
        }
        entry.workState.value = settled.state;
        return effects;
      });
      if (effects) void this.readWorkBodies(entry, effects, issued.receipt, settled.ids);
    } finally {
      detachDemand();
      detachStatus();
      if (entry.displayed.get("work") !== lease) lease.close();
    }
  }

  private async readWorkBodies(entry: ThreadEntry, effects: LabelEffects, receipt: WorkReceipt, ids: readonly string[]): Promise<void> {
    const readable = () => this.entries.get(entry.id) === entry && !entry.closed && !entry.paused && this.canRead();
    const bodies = await Promise.all(ids.map(async id => {
      const out = await this.operations.historyGet(entry.context, { node_id: id, limit_bytes: 1024 }, {
        cancel: effects.cancel, retain: { scope: entry.id, lease: effects.lease },
      });
      return [id, out.ok && out.value.kind === "user" ? out.value.text : undefined] as const;
    }));
    if (entry.labelEffects !== effects) return;
    const settled = settleLabels(entry.workState.peek(), receipt, this.owner.peek(), readable(), bodies);
    if (settled) {
      effects.detach();
      entry.workState.value = settled;
    } else this.retireWorkLabels(entry);
  }


}

/** A row change that moves no Thread in a roots list: the same parent and archive state (Studio issue 587). */
function keepsPlace(prior: ThreadSummary | undefined, row: ThreadSummary | undefined): boolean {
  return !!prior && !!row && prior.parent_thread_id === row.parent_thread_id && !!prior.archived_at === !!row.archived_at;
}

/** A row change that can change who awaits a human or where the mark sits (Studio issue 593). */
function touchesAwaiting(prior: ThreadSummary | undefined, row: ThreadSummary | undefined): boolean {
  return !prior || !row || prior.awaiting_named_count !== row.awaiting_named_count
    || prior.parent_thread_id !== row.parent_thread_id || prior.archived_at !== row.archived_at;
}

/**
 * Child totals a committed row can change (Studio issue 593): its old and new parent when its parent, its
 * archive or its running state moved; all of them when the previous row is unknown.
 */
function touchedTotals(into: Set<string> | "all", prior: ThreadSummary | undefined, row: ThreadSummary | undefined): Set<string> | "all" {
  if (into === "all" || !prior) return "all";
  const running = (summary: ThreadSummary | undefined) => summary?.state === "running";
  if (row && prior.parent_thread_id === row.parent_thread_id && !!prior.archived_at === !!row.archived_at && running(prior) === running(row)) return into;
  if (prior.parent_thread_id) into.add(prior.parent_thread_id);
  if (row?.parent_thread_id) into.add(row.parent_thread_id);
  return into;
}

function canLoadMore(pages: ListPages): boolean {
  const cur = pages.state.value;
  return cur.continuation !== undefined;
}

/** The Thread list family dispatched by the store, excluding count-only and by-ID reads. */
export type StoreListReader = keyof ShellboyData["listReaders"];

/**
 * A filter or search shows the owner's results flat; otherwise the sidebar is a tree whose top-level
 * rows are the roots read (Studio issue 587).
 */
export function flatList(filter: ListFilter | undefined): boolean {
  return !!(filter?.query || filter?.cwd || filter?.tags?.length || filter?.awaiting || (filter?.archived && filter.archived !== "exclude"));
}

function listArgs(filter: ListFilter, roots: boolean): ListQuery {
  return {
    ...(roots ? { roots: true } : {}),
    ...(filter.query !== undefined ? { query: filter.query } : {}),
    ...(filter.archived !== undefined ? { archived: filter.archived } : {}),
    ...(filter.awaiting !== undefined ? { awaiting: filter.awaiting } : {}),
    ...(filter.tags !== undefined ? { tags: filter.tags } : {}),
    ...(filter.cwd !== undefined ? { cwd: filter.cwd } : {}),
    order: "created",
    limit: PAGE_LIMIT,
  };
}

function defaultNewId(): string {
  const c = (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
  if (!c?.randomUUID) throw new Error("no crypto.randomUUID: pass newId");
  return c.randomUUID();
}
