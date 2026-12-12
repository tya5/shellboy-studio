import { ThreadPanelReads } from "./thread-panel-reads";
import { ArtifactFiles } from "./artifacts";
import { ThreadExporter, type PageFileEffects } from "./thread-export";
import { OwnerBinding, type BoundThread, type OwnerAvailability, type OwnerContext, type ThreadContext } from "./owner-context";
import { EMPTY_WORK_BODIES, beginThreadWork, coreDemand, corePage, initThreadWork, markThreadWork, projectCoreWork, retireLabels, selectCoreScope, settleLabels, settleThreadWork, workDemand, type CoreWorkCut, type CoreWorkState, type WorkReceipt, type WorkScope } from "./store-work";
export { coreWorkKey } from "./store-work";
import { advancesLiveEpoch, beginDefinition, beginDetail, canObserve, currentDetail, definitionsNeeded, initObservation, retireObservation, settleDefinition, settleDetail, settleWindow, threadRefresh, transitionObservation, windowRefusal, type EntryScope } from "./store-thread-observation";
import { ACTIVE_SOURCES, INDEX_RETENTION_REFUSAL, admitsChildTotals, settleChildTotals, admitsRow, bandsChanged, exactFacts, failList, nextActivePage, nextListPage, observeCut, projectRows, qualifiedRows, settleDisplayedObservation, sameListFilter, settleCut, startList, type ActivePosition, type ChildAction, type ChildPageState, type ChildTotalCut, type CutObservation, type ListFilter, type ExactReceipt, type PagedState, type PendingMember, type ThreadListState } from "./store-index";
import { ThreadActionScope } from "./thread-action-scope";
import { admitSessionWatch, deliverWatch, initSession, MAX_WATCHED_THREADS, sessionLifecycle, shouldRequalifyRead, transitionSession, type Lifecycle, type OwnerView, type SessionEvent, type WatchDemand } from "./store-session";
export { MAX_WATCHED_THREADS, type OwnerView } from "./store-session";
export type { ChildPageState, ListFilter, PagedState } from "./store-index";
import { LIST_READ_SCOPE, ReadCache, ReadLease } from "./read-cache";
import { RetainedBudget, RetainedMap, retainedStringBytes, type RetainedReservation } from "./retained-budget";
import type { DefinitionKind, ShellDefinition } from "./schedules";
import type { HistoryWindowInput } from './history-input';
import { Handoff, type HandoffRecord } from "./handoff";
// The view-model: signals holding saved facts re-read through the proxy, never invented.
// Hints (`changed`, `resync`, `owner`) are triggers only; their payloads carry no data.
import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals-core";
import type { OpError, Outcome } from "./errors";
import { Link, type ConnectionState, type LinkEvent } from "./link";
import { microtaskSchedule, type Preview, type PreviewDiscardReason, type Schedule } from "./live";
import { Cancel, ownerReadKey, Operations, type ListQuery } from "./operations";
import { isActiveThreadActivity } from "./activity";

import type {
  HistoryItem,
  HistoryWindowArgs,
  HistoryWindowResult,
  ThreadDetails,
  ThreadSummary,
  WorkItem,
  Page,
} from "./protocol";
import { Refresher } from "./refresher";
import type { Transport } from "./transport";

/** Default page size for list reads (the owner's own maximum applies). */
export const PAGE_LIMIT = 50;
/** Thread list rows held, however many exist; past this, a search finds the rest. */
export const MAX_LIST_ROWS = 1000;
/** The owner reads `history.window` (Shellboy #268). With it, history is read by position and never walked. */
export const CAPABILITY_HISTORY_WINDOW = "history.window";
export const CAPABILITY_HISTORY_WINDOW_PLACEMENT = "history.window.placement";
const CAPABILITY_THREAD_TAGS = "thread.tags";

export interface Resource<T> {
  value: T | undefined;
  loading: boolean;
  /** Last read failed or the link/owner dropped since the value was read. */
  stale: boolean;
  error: OpError | undefined;
}

/** One paged `thread.list` read into the row cache: the sidebar's All list or its Archive band. */
interface ListPages {
  key?: string;
  depth: number;
  request?: number;
  moreFor?: Readonly<ListFilter>;
  finishChildMore?: (rows?: readonly string[]) => void;
  displayed: ReadLease[];
  readonly state: Signal<ThreadListState>;
  cancel: Cancel | undefined;
  readonly args: (filter: ListFilter) => ListQuery;
  readonly parent?: ThreadContext;
}

type HintKind = "owner" | "data";
export type PageTransport = "unavailable" | "available" | "owner-replaced";
export interface HintWatch extends Handle { cool(): void }

export interface Handle {
  close(): void;
}

export function childPageKey(parent: string, archiveMode: "only" | "exclude"): string {
  return JSON.stringify([archiveMode, parent]);
}

/** One borrowed detail observation, qualified by its successful read's owner epoch. */
export interface ThreadDetailObservation {
  readonly context: ThreadContext;
  readonly value: ThreadDetails;
  isCurrent(): boolean;
}

export interface ThreadHandle extends Handle {
  readonly context: ThreadContext;
  captureDetail(): ThreadDetailObservation | undefined;
  readonly threadId: string;
  readonly detail: ReadonlySignal<Resource<ThreadDetails>>;
  readonly work: ReadonlySignal<Resource<Page<WorkItem>>>;
  readonly workBodies: ReadonlySignal<ReadonlyMap<string, string>>;
  readonly panelReads: ThreadPanelReads;
  setWorkActive(active: boolean): void;
  readonly definitions: Readonly<Record<DefinitionKind, ReadonlySignal<Resource<ReadonlyMap<string, ShellDefinition>>>>>;
  observeDefinitions(): () => void;
  readonly preview: ReadonlySignal<Preview>;
  readonly handoff: ReadonlySignal<readonly HandoffRecord[]>;
  readonly handoffOverflow: ReadonlySignal<boolean>;
  liveEpoch(): number;
  readonly liveEpochSignal: ReadonlySignal<number>;
  captureHandoffReplacement(): readonly HandoffRecord[] | undefined;
  commitHandoffReplacement(): void;
  releaseAcceptedHandoff(attemptId: string): void;
  /** Counts hints for this Thread's history while the owner has `history.window`; the window reader follows it. */
  readonly historyTick: ReadonlySignal<number>;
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
  readonly definitions = {
    schedule: computed(() => this.observation.value.definitions.schedule),
    service: computed(() => this.observation.value.definitions.service),
  };
  readonly historyTick = computed(() => this.observation.value.historyTick);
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

/** Accumulate each page without rewalking the accepted prefix. */
const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/** The same decoded row: every field equal (a hint can change any of them, `updated_at` or not). */
const sameRow = (a: ThreadSummary | undefined, b: ThreadSummary): boolean =>
  a === b || (a !== undefined && JSON.stringify(a) === JSON.stringify(b));

const rowBytes = (row: ThreadSummary) => 192 + retainedStringBytes(row.thread_id) + retainedStringBytes(JSON.stringify(row));


const isActiveSummary = (row: ThreadSummary): boolean =>
  (row.awaiting_named_count ?? 0) > 0 || isActiveThreadActivity(row.activity);

export class ShellboyData {
  readonly ownerContext: OwnerContext;

  threadContext(threadId: string): ThreadContext {
    return Object.freeze({ owner: this.ownerContext, threadId });
  }
  readonly link: Link;
  readonly binding: OwnerBinding;
  readonly operations: Operations;
  readonly artifactFiles: ArtifactFiles;
  readonly threadExporter: ThreadExporter;

  private readonly session = signal(initSession());
  private readonly deferWatch: Schedule;
  private get readQualificationEpoch() { return this.session.peek().readEpoch; }
  readonly desktop = computed(() => this.session.value.desktop);
  readonly desktopDiagnostic = computed(() => this.session.value.desktopDiagnostic);
  readonly rescue = computed(() => this.session.value.rescue);
  readonly releaseNotice = computed(() => this.session.value.releaseNotice);
  readonly launcher = computed(() => this.session.value.launcher);
  readonly managedInstance = computed(() => this.launcher.value?.instance_id ?? null);
  readonly startupProgress = computed(() => this.session.value.startupProgress);
  readonly startupStage = computed(() => this.session.value.startupStage);
  readonly ownerLocations = computed(() => this.session.value.locations);
  readonly localReveal = computed(() => this.session.value.localReveal);
  readonly pathBrowse = computed(() => this.session.value.pathBrowse);
  readonly coreManagement = computed(() => this.session.value.coreManagement);
  readonly bundledServicesVersion = computed(() => this.session.value.bundledServicesVersion);
  private readonly coreWorkState = signal<CoreWorkState>({ refs: 0 });
  private coreWorkCancel?: Cancel;
  private readonly coreWorkCache: RetainedMap<string, CoreWorkCut>;
  private lastCoreWorkOwner?: string | null;
  readonly coreWork = computed(() => {
    const state = this.coreWorkState.value;
    return projectCoreWork(state, state.scope ? this.coreWorkCache.get(state.scope.instance) : undefined);
  });

  private stopCoreWorkWatch?: () => void;
  watchCoreStatus(): Handle {
    const opened = coreDemand(this.coreWorkState.peek(), true);
    this.coreWorkState.value = opened.state;
    if (opened.start) {
      const instance = computed(() => {
        const owner = this.owner.value;
        return this.coreManagement.value && owner.state === "connected" ? owner.info.instance_id : undefined;
      });
      this.stopCoreWorkWatch = effect(() => {
        const id = instance.value;
        untracked(() => {
          this.retireCoreWork();
          if (id) {
            this.coreWorkCancel = new Cancel();
            this.coreWorkCache.select(new Set([id]));
            this.coreWorkState.value = selectCoreScope(this.coreWorkState.peek(), id);
            this.refreshCoreWork();
          }
          this.scheduleWatch();
        });
      });
    }
    let closed = false;
    return { close: () => {
      if (closed) return;
      closed = true;
      const released = coreDemand(this.coreWorkState.peek(), false);
      this.coreWorkState.value = released.state;
      if (released.stop) {
        this.stopCoreWorkWatch?.();
        this.stopCoreWorkWatch = undefined;
        this.retireCoreWork();
        this.scheduleWatch();
      }
    } };
  }

  private refreshCoreWork(): void {
    if (this.coreWorkState.peek().scope) void this.refresher.requestFresh("core-work");
  }

  private retireCoreWork(): void {
    this.coreWorkCancel?.cancel();
    this.coreWorkCancel = undefined;
    batch(() => {
      this.coreWorkState.value = selectCoreScope(this.coreWorkState.peek());
      this.coreWorkCache.select(new Set());
    });
  }

  private async readCoreWork(onSent: () => void): Promise<void> {
    const scope = this.coreWorkState.peek().scope;
    const cancel = this.coreWorkCancel;
    const owner = this.owner.peek();
    if (!scope || !cancel || owner.state !== "connected" || owner.info.instance_id !== scope.instance || !this.canRead()) return;
    const lease = new ReadLease();
    const detach = cancel.add(() => lease.close());
    const walk = Symbol("Owner work snapshot");
    const pages: Page<WorkItem>[] = [];
    let bytes = 128;
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      onSent();
      for (let index = 0; index < 4; index++) {
        const out = await this.operations.coreStatus(scope.instance, cursor, { cancel });
        const next = corePage(this.coreWorkState.peek(), scope, !cancel.cancelled && this.canRead(), cursors, index, out);
        if (next.kind === "obsolete") return;
        if (next.kind === "refused") {
          this.coreWorkState.value = { ...this.coreWorkState.peek(), error: next.error };
          return;
        }
        const { ref, release } = this.reads.store(walk, String(index), next.page, 0);
        lease.hold(ref, () => release);
        const page = ref.peek();
        if (!page) return;
        pages.push(page);
        bytes += retainedStringBytes(JSON.stringify(page));
        cursor = next.next;
        if (cursor === undefined) break;
        cursors.add(cursor);
      }
      const accepted = this.coreWorkCache.set(scope.instance, { pages }, bytes + retainedStringBytes(scope.instance));
      this.coreWorkState.value = { ...this.coreWorkState.peek(), error: accepted ? undefined : "Could not retain the work snapshot from Core" };
    } finally {
      detach();
      lease.close();
    }
  }
  private readonly listSig = signal<ThreadListState>(emptyPaged());
  private readonly childTotalDemand = new Map<string, { parent: ThreadContext; archiveMode: "only" | "exclude"; cancel: Cancel }>();
  private readonly childTotalCuts = signal<ReadonlyMap<string, ChildTotalCut>>(new Map());
  // Hints and read epochs qualify replacements, not the already displayed facts.
  readonly childTotals = computed(() => this.childTotalCuts.value);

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
      demand.cancel.cancel();
      const cuts = new Map(this.childTotalCuts.peek());
      cuts.delete(key);
      this.childTotalCuts.value = cuts;
    } };
  }

  private refreshChildTotals(): void {
    if (this.listRefs && this.childTotalDemand.size && this.canRead()) void this.refresher.requestFresh("child-totals");
  }

  private async readChildTotals(onSent: () => void): Promise<void> {
    const owner = this.owner.peek();
    if (owner.state !== "connected" || !owner.info.instance_id) return;
    const epoch = this.readQualificationEpoch, hint = this.listHint.peek();
    const current = (key: string) => {
      const lease = this.childTotalDemand.get(key);
      if (!this.listRefs || !this.canRead() || !lease) return;
      return { epoch: this.readQualificationEpoch, hint: this.listHint.peek(), lease };
    };
    for (const [key, demand] of [...this.childTotalDemand]) {
      const receipt = { epoch, hint, lease: demand };
      if (!admitsChildTotals(receipt, current(key))) continue;
      const cut = this.childTotalCuts.peek().get(key);
      if (cut?.epoch === epoch && cut.hint === hint) continue;
      const read = { selectedInstance: owner.info.instance_id, onSent, cancel: demand.cancel };
      const count = await this.operations.childCount(demand.parent, demand.archiveMode, undefined, read);
      if (!admitsChildTotals(receipt, current(key))) continue;
      const running = await this.operations.childCount(demand.parent, demand.archiveMode, "running", read);
      const settled = settleChildTotals(receipt, current(key), { count, running }, cut);
      if (settled) this.childTotalCuts.value = new Map(this.childTotalCuts.peek()).set(key, settled);
    }
  }

  private readonly childPages = new Map<string, ListPages & { parent: ThreadContext; refs: number }>();
  private readonly childCuts = signal<ReadonlyMap<string, { parent: ThreadContext; cut: ThreadListState }>>(new Map());
  readonly childLists = computed<ReadonlyMap<string, ChildPageState>>(() => {
    const cuts = this.childCuts.value;
    const canonical = this.threadRowsSig.value;
    const readable = this.canRead();
    const epoch = this.session.value.readEpoch, hint = this.listHint.value;
    return new Map([...cuts].map(([key, { parent, cut }]) => {
      const { shape, leasedRows, exactRows, continuation, ...state } = cut;
      const cursor = this.childCursor(cut, epoch, hint);
      return [key, { ...state, parent, firstLoading: !state.loaded && state.loading, partial: !state.loaded || continuation !== undefined,
        nextCursor: readable ? cursor : undefined, action: this.childAction(cut, readable, cursor),
        rows: projectRows(state.items, shape, canonical, leasedRows, exactRows) }];
    }));
  });
  private readonly listPages: ListPages = { state: this.listSig, depth: 1, displayed: [], cancel: undefined, args: listArgs };
  /** The Archive band: the same filter with `archived: "only"`, in pages like the list. */
  private readonly archivePages: ListPages = { state: signal<ThreadListState>(emptyPaged()), depth: 1, displayed: [], cancel: undefined, args: filter => listArgs({ ...filter, archived: "only" }) };
  private readonly retainedRows: RetainedMap<string, { row?: ThreadSummary; exact?: { generation: number; sequence: number } }>;
  private nextListRead?: "shape" | "full";
  private listCacheWatch?: () => void;
  private readonly threadRowsSig = signal<ReadonlyMap<string, ThreadSummary>>(new Map());
  private pinnedDisplay?: ReadLease;
  private pinnedCancel?: Cancel;
  private readonly pinnedCut = signal<ThreadListState>(emptyPaged());
  private readonly pinnedErrorSig = signal<OpError | undefined>(undefined);
  private activeWalk?: {
    epoch: number;
    position: ActivePosition;
    seen: Set<string>;
    cursorBytes: number;
    ids: Set<string>;
    hold?: RetainedReservation;
  };
  private readonly inboxTitleSources = signal<ReadonlySet<() => Iterable<string>>>(new Set());
  private stopInboxTitles?: () => void;
  private inboxIdHold?: RetainedReservation;
  private readonly activePartialSig = signal(false);
  readonly activePartial: ReadonlySignal<boolean> = this.activePartialSig;
  /** Accepted owner identity for tree focus and reveal, unchanged by transport gaps. */
  readonly sidebarOwner = computed(() => this.session.value.sidebarOwner);
  private readonly threadActionScopeSig = signal(new ThreadActionScope(false));
  readonly threadActionScope: ReadonlySignal<ThreadActionScope> = this.threadActionScopeSig;
  private activeIdsMemo: readonly string[] = [];
  private readonly activeThreadIdsSig = computed(() => {
    const ids = [...this.threadRowsSig.value.values()].filter(isActiveSummary).map(row => row.thread_id);
    if (!sameIds(ids, this.activeIdsMemo)) this.activeIdsMemo = ids;
    return this.activeIdsMemo;
  });
  private exactReadSequence = 0;
  private indexReadSequence = 0;
  private pinnedRequest?: number;
  private readonly bandDemand: Partial<Record<"archive" | "pinned", { filter: Readonly<ListFilter>; epoch: number; hint: number }>> = {};
  private readonly cutPayloads = new Map<Signal<ThreadListState>, Map<string, RetainedReservation>>();
  private readonly pendingCuts = new Set<{
    epoch: number; generation: number; members: Map<string, PendingMember>;
    holds: Map<string, RetainedReservation>; disqualified: boolean;
  }>();
  private listFactGeneration = 0;
  private readonly inboxThreadIdsSig = signal<readonly string[]>([]);
  private readonly filterSig = signal<ListFilter>({});
  private listRefs = 0;
  private entries = new Map<string, ThreadEntry>();
  private readonly deletionHint = signal<{ ids?: readonly string[] }>({});
  /** A hint without IDs invalidates every open deletion preview. */
  readonly deletePreviewHint: ReadonlySignal<{ ids?: readonly string[] }> = this.deletionHint;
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
  readonly failedAttempts: ReadonlySignal<number>;
  /** Connection status is separate from successful reads that happen to be empty. */
  readonly availability = computed<OwnerAvailability>(() => {
    if (this.connection.value !== "open") return this.failedAttempts.value >= 2 ? "authNeeded" : "connecting";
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
  readonly listen: ReadonlySignal<string | undefined>;
  /** Undecodable frames seen (count and last reason); a bug indicator, not a user message. */
  readonly invalidFrames: ReadonlySignal<{ count: number; last: string | undefined }>;
  /** Last `error` frame from the bridge (e.g. an invalid watch). */
  readonly bridgeError: ReadonlySignal<{ code: string; message: string } | undefined>;
  readonly threadList: ReadonlySignal<PagedState<ThreadSummary> & Pick<ThreadListState, "filter">>;
  readonly threadRows: ReadonlySignal<ReadonlyMap<string, ThreadSummary>>;
  readonly pinnedThreads: ReadonlySignal<readonly ThreadSummary[]>;
  readonly listThreadIds: ReadonlySignal<readonly string[]>;
  readonly threadListMeta: ReadonlySignal<Omit<ThreadListState, "items" | "continuation"> & Pick<PagedState<string>, "nextCursor">>;
  readonly pinnedThreadIds: ReadonlySignal<readonly string[]>;
  readonly pinnedError: ReadonlySignal<OpError | undefined>;
  /** Archived Threads for the sidebar's Archive band (`thread.list` with `archived: "only"`). */
  readonly archivedList: ReadonlySignal<PagedState<ThreadSummary> & Pick<ThreadListState, "filter">>;
  readonly archivedThreadIds: ReadonlySignal<readonly string[]>;
  readonly activeThreadIds: ReadonlySignal<readonly string[]>;
  readonly inboxThreadIds: ReadonlySignal<readonly string[]>;
  readonly listFilter: ReadonlySignal<ListFilter>;

  readonly retainedBudget: RetainedBudget;
  readonly reads: ReadCache;

  constructor(options: DataOptions) {
    this.ownerContext = options.ownerContext;
    this.binding = new OwnerBinding(this.ownerContext);
    this.artifactFiles = new ArtifactFiles(this.binding, options.pageFiles?.request);
    this.threadExporter = new ThreadExporter(this.binding, options.pageFiles);
    this.retainedBudget = options.retainedBudget;
    this.coreWorkCache = new RetainedMap(this.retainedBudget, undefined, true);
    this.reads = new ReadCache(this.retainedBudget, (scope, invalidate) => {
      if (typeof scope === "string") return this.watchHints(scope, invalidate);
      if (scope !== LIST_READ_SCOPE) return undefined;
      this.listCacheWatch = invalidate;
      this.scheduleWatch();
      return { cool() {}, close: () => { this.listCacheWatch = undefined; this.scheduleWatch(); } };
    });
    this.retainedRows = new RetainedMap(this.retainedBudget, id => {
      const next = new Map(this.threadRowsSig.peek());
      next.delete(id);
      this.threadRowsSig.value = next;
      // Pins and children are displayed from leased query cuts, not this summary cache.
      for (const pages of [this.listPages, this.archivePages]) {
        const current = pages.state.peek();
        if (current.items.includes(id)) {
          this.publishIndexCut(pages.state, { ...settleDisplayedObservation(current, id, { kind: "absent" }), stale: true });
        }
      }
    }, true);
    const endpoint = options.rescueSession === undefined ? this.ownerContext.endpoint
      : this.ownerContext.endpoint.replace(/\/ws$/, `/rescue-ws/${encodeURIComponent(options.rescueSession)}`);
    this.link = new Link(options.connect(endpoint));
    this.schedule = options.schedule ?? microtaskSchedule;
    this.deferWatch = options.deferWatch ?? microtaskSchedule;
    const newId = options.newId ?? defaultNewId;
    this.operations = new Operations(this.link, newId, () => this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW), this.reads, {
      binding: this.binding,
      generation: () => this.readQualificationEpoch,
      availability: () => {
        const status = this.availability.peek();
        // Repeated socket failures trigger a legacy UI prompt; they do not prove an auth failure.
        return status === "authNeeded" ? "ownerDown" : status;
      },
    });
    this.refresher = new Refresher((key, onSent) => this.read(key, onSent));
    this.connection = this.link.connection;
    this.failedAttempts = this.link.failedAttempts;
    this.owner = computed(() => this.session.value.owner);
    this.capabilities = computed(() => {
      const o = this.owner.value;
      return o.state === "connected" ? o.info.capabilities : [];
    });
    this.bridgeVersion = computed(() => this.session.value.bridgeVersion);
    this.dataDir = computed(() => this.session.value.dataDir);
    this.listen = computed(() => this.session.value.listen);
    this.invalidFrames = computed(() => this.session.value.invalidFrames);
    this.bridgeError = computed(() => this.session.value.bridgeError);
    const rowsOf = ({ shape, leasedRows: _leasedRows, exactRows, continuation, ...state }: ThreadListState) => {
      const items = projectRows(state.items, shape, this.threadRowsSig.value, undefined, exactRows);
      return { ...state, items, nextCursor: continuation?.cursor, acceptedRows: shape === undefined ? undefined : items };
    };
    this.threadList = computed(() => rowsOf(this.listSig.value));
    this.archivedList = computed(() => rowsOf(this.archivePages.state.value));
    this.archivedThreadIds = computed(() => this.archivePages.state.value.items);
    this.threadRows = this.threadRowsSig;
    this.pinnedThreads = computed(() => {
      const { items, shape, leasedRows, exactRows } = this.pinnedCut.value;
      return projectRows(items, shape, this.threadRowsSig.value, leasedRows, exactRows);
    });
    this.listThreadIds = computed(() => this.listSig.value.items);
    this.threadListMeta = computed(() => { const { items: _ids, exactRows: _exactRows, continuation, ...meta } = this.listSig.value; return { ...meta, nextCursor: continuation?.cursor }; });
    this.pinnedThreadIds = computed(() => this.pinnedThreads.value.map(row => row.thread_id));
    this.pinnedError = this.pinnedErrorSig;
    this.activeThreadIds = this.activeThreadIdsSig;
    this.inboxThreadIds = this.inboxThreadIdsSig;
    this.listFilter = this.filterSig;
    this.link.subscribe((e) => this.onEvent(e));
  }

  start(): void {
    this.link.start();
  }
  stop(): void { this.runLifecycle({ kind: "stop" }); }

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

  private invalidateThreadReads(id: string): void {
    this.reads.invalidate(id);
    const entry = this.entries.get(id);
    entry?.transition("invalidateReads");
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

  /** Show the Thread list: re-read on list hints until the handle is closed. */
  trackThreadList(): Handle {
    this.listRefs++;
    if (this.listRefs === 1) {
      this.pinRows();
      this.scheduleWatch();
      if (this.canRead()) {
        this.refreshChildTotals();
        for (const pages of this.childPages.values()) void this.refresher.requestFresh(`children:${pages.key}`);
        void this.refresher.request("list");
        void this.refresher.request("active");
      }
      else this.markListsStale();
    }
    let closed = false;
    return {
      close: () => {
        if (closed) return;
        closed = true;
        if (--this.listRefs === 0) {
          this.retireList(this.listPages);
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
      pages = { key, parent, refs: 1, depth: 1, displayed: [], state: signal({ ...emptyPaged(), filter: {} }), cancel: undefined,
        args: () => ({ archived: archiveMode, limit: PAGE_LIMIT }) };
      this.childPages.set(key, pages);
      this.publishChildLists();
      if (this.listRefs > 0 && this.canRead()) void this.refresher.requestFresh(`children:${key}`);
    }
    const tracked = pages;
    let closed = false;
    return { close: () => {
      if (closed) return;
      closed = true;
      if (this.childPages.get(key) !== tracked || --tracked.refs > 0) return;
      this.childPages.delete(key);
      this.retireList(tracked);
      this.publishChildLists();
      this.pinRows();
    } };
  }

  private childCursor(state: ThreadListState, epoch: number, hint: number): string | undefined {
    const boundary = state.continuation;
    return !state.stale && !state.error && boundary?.receipt.epoch === epoch && boundary.receipt.hint === hint
      ? boundary.cursor : undefined;
  }

  private childAction(state: ThreadListState, readable: boolean, cursor: string | undefined): ChildAction | undefined {
    if (!readable) return !state.loaded || state.stale || state.error || state.continuation ? "offline" : undefined;
    if (state.loading || state.loadingMore) return "busy";
    if (state.error) return "retry";
    if (cursor !== undefined) return "more";
  }

  loadMoreParentChildren(parent: ThreadContext, archiveMode: "only" | "exclude"): Promise<readonly string[] | undefined> {
    return this.binding.thread(parent, thread => this.loadMoreBoundChildren(thread, archiveMode), () => { return Promise.resolve(undefined); });
  }

  private loadMoreBoundChildren(parent: BoundThread, archiveMode: "only" | "exclude"): Promise<readonly string[] | undefined> {
    const pages = this.childPages.get(childPageKey(parent.threadId, archiveMode));
    if (!pages || pages.finishChildMore) return Promise.resolve(undefined);
    const state = pages.state.peek();
    const action = this.childAction(state, this.canRead(), this.childCursor(state, this.readQualificationEpoch, this.listHint.peek()));
    if (action !== "more" && action !== "retry") return Promise.resolve(undefined);
    pages.moreFor = action === "more" ? state.filter ?? {} : undefined;
    return new Promise(resolve => {
      pages.finishChildMore = resolve;
      void this.refresher.requestFresh(this.indexKey(pages));
    });
  }

  private finishChildMore(target: ListPages, rows?: readonly string[]): void {
    const finish = target.finishChildMore;
    target.finishChildMore = undefined;
    finish?.(rows);
  }

  private publishChildLists(): void {
    this.childCuts.value = new Map([...this.childPages].map(([key, pages]) => [key, { parent: pages.parent, cut: pages.state.peek() }]));
  }

  private invalidateChildReads(): void {
    for (const pages of this.childPages.values()) {
      pages.cancel?.cancel();
      pages.moreFor = undefined;
      this.finishChildMore(pages);
      const state = pages.state.peek();
      pages.state.value = { ...state, stale: state.loaded, loading: false, loadingMore: false };
    }
    this.publishChildLists();
  }

  private retireChildLists(): void {
    for (const pages of this.childPages.values()) this.retireList(pages);
    this.publishChildLists();
  }

  private retireList(target: ListPages): void {
    target.depth = 1;
    target.moreFor = undefined;
    this.finishChildMore(target);
    target.cancel?.cancel();
    this.publishIndexCut(target.state, { ...emptyPaged(), filter: target.state.peek().filter });
    for (const lease of target.displayed.splice(0)) lease.close();
  }

  private retireBands(): void {
    delete this.bandDemand.archive;
    delete this.bandDemand.pinned;
    this.retireList(this.archivePages);
    this.pinnedCancel?.cancel();
    this.publishIndexCut(this.pinnedCut, emptyPaged());
    this.pinnedErrorSig.value = undefined;
    this.pinnedDisplay?.close();
    this.pinnedDisplay = undefined;
  }

  /** A read for the old filter is no use: it's cancelled, and one for the new filter follows. */
  setListFilter(filter: ListFilter): void {
    this.filterSig.value = { ...filter };
    this.listPages.cancel?.cancel();
    if (this.listRefs > 0 && this.canRead()) void this.requestList();
  }

  private requestList(shape = false): Promise<void> {
    if (!shape || this.nextListRead === undefined) this.nextListRead = shape ? "shape" : "full";
    return this.refresher.requestFresh("list");
  }

  refreshThreadList(): Promise<void> {
    this.reads.invalidate(LIST_READ_SCOPE);
    for (const pages of this.childPages.values()) void this.refresher.requestFresh(`children:${pages.key}`);
    this.refreshBands();
    this.listPages.cancel?.cancel();
    return this.requestList();
  }

  private indexKey(target: ListPages): string {
    return target.parent ? `children:${target.key}` : target === this.listPages ? "list" : "archive";
  }

  private requestHintedIndex(key: string, refreshIdle = true): boolean {
    if (!this.listRefs || !this.canRead()) return false;
    if (key === "list" && this.nextListRead === "shape") this.nextListRead = "full";
    return this.refresher.hint(key, refreshIdle);
  }

  private ensureBandDemand(key: "archive" | "pinned", startIdle = true): boolean {
    const filter = this.bandFilter();
    if (!filter || !this.canRead()) return false;
    const demand = { filter, epoch: this.readQualificationEpoch, hint: this.listHint.peek() };
    const prior = this.bandDemand[key];
    if (prior?.epoch === demand.epoch && prior.hint === demand.hint && sameListFilter(prior.filter, filter)) return true;
    this.bandDemand[key] = demand;
    if (this.refresher.hint(key, startIdle)) return true;
    if (prior) this.bandDemand[key] = prior;
    else delete this.bandDemand[key];
    return false;
  }

  private refreshBands(): void {
    if (!this.bandFilter()) return;
    const archive = this.archivePages.state.peek();
    if (archive.loading || archive.loadingMore) {
      this.archivePages.cancel?.cancel();
      void this.refresher.requestFresh("archive");
    }
    if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) {
      this.pinnedCancel?.cancel();
      void this.refresher.requestFresh("pinned");
    }
  }

  /** Whether "show more" can do anything: more exist, and the bound isn't reached. */
  canLoadMoreThreads(): boolean {
    return canLoadMore(this.listPages);
  }

  loadMoreThreads(): Promise<void> {
    return this.loadMore(this.listPages);
  }

  canLoadMoreArchived(): boolean {
    return canLoadMore(this.archivePages);
  }

  loadMoreArchived(): Promise<void> {
    return this.loadMore(this.archivePages);
  }

  private loadMore(target: ListPages): Promise<void> {
    const state = target.state.peek();
    if (!state.filter || !state.continuation || state.loading || state.loadingMore) return Promise.resolve();
    target.moreFor = state.filter;
    return this.refresher.requestFresh(this.indexKey(target));
  }

  /** Track one Thread (detail, history, live preview). */
  openThread(context: ThreadContext, nextOrdinal: () => number): Outcome<ThreadHandle> {
    return this.binding.thread(context, thread => this.openBoundThread(thread, nextOrdinal),
      (): Outcome<never> => ({ ok: false, error: { kind: "not_applied", message: "Thread belongs to a different owner context" } }));
  }

  /** An inspector lease shares the existing bounded Thread entry without consuming its live tail. */
  observeThread(context: ThreadContext): Outcome<Pick<ThreadHandle, "context" | "threadId" | "detail" | "work" | "workBodies" | "definitions" | "observeDefinitions" | "panelReads" | "setWorkActive" | "close">> {
    return this.binding.thread(context, thread => this.openBoundThread(thread),
      (): Outcome<never> => ({ ok: false, error: { kind: "not_applied", message: "Thread belongs to a different owner context" } }));
  }

  private openBoundThread(context: BoundThread, nextOrdinal?: () => number): Outcome<ThreadHandle> {
    const { threadId } = context;
    let entry = this.entries.get(threadId);
    if (!entry) {
      if (!this.admitWatch(threadId))
        return { ok: false, error: { kind: "busy", message: `At most ${MAX_WATCHED_THREADS} Threads can be watched at once` } };
      entry = new ThreadEntry(context, this.schedule, this.retainedBudget);
      entry.retainHandle();
      this.entries.set(threadId, entry);
      this.scheduleWatch();
      if (this.canRead()) {
        const ref = this.reads.find<ThreadDetails>(threadId, ownerReadKey("thread.get", { thread_id: threadId }));
        const value = ref?.peek();
        if (ref && value) {
          const lease = new ReadLease();
          lease.hold(ref, ref.pin);
          entry.display("detail", lease);
          const scope = this.entryScope(entry);
          entry.observation.value = settleDetail(entry.observation.peek(), { ...scope, hint: entry.observation.peek().readHint }, scope, { ok: true, value })!.state;
        } else void this.requestThread(threadId, false);
        void this.refreshThreadRows([threadId], false);
      }
      else entry.transition("initiallyUnavailable");
    }
    if (nextOrdinal) {
      entry.liveOrdinal ??= nextOrdinal;
      entry.liveRefs++;
    }
    entry.transition("attach");
    const e = entry;
    const data = this;
    let closed = false;
    let watchingWork = false;
    const setWorkActive = (active: boolean) => {
      if (closed || watchingWork === active) return;
      watchingWork = active;
      const demand = this.setWorkDemand(e, active);
      if (demand.request) void this.refresher.requestFresh(`work:${threadId}`);
    };
    const readable = () => canObserve(e.observation.peek(), this.entryScope(e), !closed);
    const handle: ThreadHandle = {
      context,
      get panelReads() { return e.panelReads ??= new ThreadPanelReads(data, e.work); },
      captureDetail: () => {
        const receipt = this.entryScope(e);
        const valid = () => currentDetail(e.observation.peek(), receipt, this.entryScope(e), !closed);
        const value = e.detail.peek().value;
        return value && valid() ? { context, value, isCurrent: valid } : undefined;
      },
      threadId,
      detail: e.detail,
      work: e.work,
      workBodies: e.workBodies,
      setWorkActive,
      definitions: e.definitions,
      observeDefinitions: () => {
        if (closed) return () => {};
        e.transition("observeDefinitions");
        if (e.observation.peek().definitionRefs === 1 && readable()) for (const kind of definitionsNeeded(e.observation.peek())) {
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
      releaseAcceptedHandoff: attemptId => { if (!closed && !e.closed) e.live.releaseAccepted(attemptId); },
      historyTick: e.historyTick,
      readCache: this.reads,
      readWindow: async (args, cancel) => {
        const observation = e.observation.peek();
        const refused = windowRefusal(observation, !closed, this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW));
        if (refused) return refused;
        const receipt = { ownerEpoch: this.readQualificationEpoch, liveEpoch: e.live.epoch, hint: observation.readHint };
        const owner = this.owner.peek();
        const out = await this.operations.historyWindow(e.context, args, { cancel });
        if (out.ok && args.include_placement) {
          const placement = out.value.placement;
          const ids = args.outstanding_operation_ids ?? [];
          if (owner.state !== 'connected' || placement?.instance_id !== owner.info.instance_id
            || (placement.terminal !== undefined && placement.terminal.reply_id !== args.terminal_reply_id)
            || placement.outstanding_inputs.length !== ids.length
            || placement.outstanding_inputs.some((input, i) => input.client_operation_id !== ids[i])) {
            return { ok: false, error: { kind: 'invalid_response', message: 'History placement does not match its owner or request' } };
          }
        }
        return settleWindow(e.observation.peek(), receipt, {
          handleOpen: !closed, attached: this.entries.get(threadId) === e, cancelled: cancel.cancelled,
          readable: this.canRead(), ownerEpoch: this.readQualificationEpoch, liveEpoch: e.live.epoch,
        }, out);
      },
      cancelReads: () => batch(() => { e.live.advanceEpoch(); e.cancel.cancel(); }),
      refresh: () => { this.invalidateThreadReads(threadId); return this.requestThread(threadId); },
      pause: () => this.pauseEntry(e),
      resume: () => this.resumeEntry(e),
      close: () => {
        if (closed) return;
        closed = true;
        // setWorkActive normally rejects a closed handle; release its ownership directly.
        if (watchingWork) { watchingWork = false; this.setWorkDemand(e, false); }
        e.transition("release");
        if (nextOrdinal && --e.liveRefs === 0 && !e.closed) {
          e.liveOrdinal = undefined;
          e.live.discard("connection_closed");
        }
        if (e.closed) {
          e.panelReads?.close();
          e.live.discard("connection_closed");
          e.cancel.cancel();
          this.entries.delete(threadId);
          for (const lease of e.displayed.values()) lease.close();
          e.displayed.clear();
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
      entry.workState.value = markThreadWork(entry.workState.peek(), "pause");
      entry.live.advanceEpoch();
      entry.cancel.cancel();
      this.scheduleWatch();
    });
  }

  /** A later read asks only for what's new, unless a first walk was cancelled before it finished. */
  private resumeEntry(entry: ThreadEntry): void {
    if (!entry.paused || entry.closed) return;
    batch(() => {
      entry.transition("resume");
      entry.cancel = new Cancel();
      entry.live.advanceEpoch();
      this.scheduleWatch();
    });
    if (this.canRead()) this.requestThread(entry.id);
  }

  /** Re-read everything tracked (what `resync` and `owner: restarted` trigger). */
  resyncAll(): Promise<void> {
    const jobs: Promise<void>[] = [];
    if (this.listRefs > 0) {
      this.refreshChildTotals();
      for (const pages of this.childPages.values()) jobs.push(this.refresher.requestFresh(`children:${pages.key}`));
      jobs.push(this.refresher.request("list"));
      jobs.push(this.refresher.request("archive"));
      jobs.push(this.refresher.request("active"));
      if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) jobs.push(this.refresher.request("pinned"));
    }
    for (const id of this.entries.keys()) jobs.push(this.requestThread(id));
    // An open Thread's row is its own fact, read by ID whether or not a list page holds it.
    if (this.entries.size) jobs.push(this.refresher.request("open-rows"));
    if (this.inboxThreadIdsSig.peek().length) jobs.push(this.refresher.requestFresh("inbox-rows"));
    return Promise.all(jobs).then(() => undefined);
  }

  // ---- frames ----

  private onEvent(e: LinkEvent): void {
    switch (e.kind) {
      case "open":
      case "closed":
        this.runLifecycle(e);
        break;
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
        this.runLifecycle({ kind: "owner", frame: f });
        break;
      case "resync":
        this.runLifecycle({ kind: "resync" });
        break;
      case "changed": {
        const listOnly = f.list && !f.thread_ids.length;
        if (listOnly) {
          // Retain the displayed facts, but let reads launched after this hint qualify them again.
          this.listFactGeneration++;
          this.retireActiveWalk();
          this.activePartialSig.value = true;
        }
        if (f.list || f.thread_ids.length) {
          const hadWalk = this.activeWalk !== undefined;
          this.refreshCoreWork();
          if (this.listRefs > 0 && (hadWalk || this.activePartialSig.peek())) void this.refresher.requestFresh("active");
        }
        if (f.thread_ids.length) this.deletionHint.value = { ids: f.thread_ids };
        // Hints are not data: re-read the saved facts. Untracked Threads are ignored.
        this.invalidateResourceCuts(f.index_changed === true, f.retention_changed === true);
        if (f.config_changed) this.configChanged.value++;
        let replaceMain = false, replaceArchive = false;
        if (f.list) {
          this.listCacheWatch?.();
          this.listHint.value++;
          if (!this.listRefs) this.markListsStale();
          else {
            replaceMain = this.requestHintedIndex("list", listOnly || !this.listPages.state.peek().loaded);
            if (this.bandFilter()) {
              replaceArchive = this.ensureBandDemand("archive", listOnly);
              if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) this.ensureBandDemand("pinned");
            }
            this.refreshChildTotals();
            for (const pages of this.childPages.values()) this.requestHintedIndex(this.indexKey(pages));
          }
        }
        { const inboxIds = this.inboxThreadIdsSig.peek();
          const rows = f.list ? f.thread_ids : f.thread_ids.filter(id => this.entries.has(id) || inboxIds.includes(id));
          if (rows.length) void this.refreshThreadRows(rows, f.list, replaceMain, replaceArchive); }
        for (const id of f.thread_ids) {
          this.invalidateThreadReads(id);
          const entry = this.entries.get(id);
          if (entry) {
            entry.transition("changed");
            entry.workState.value = markThreadWork(entry.workState.peek(), "hint");
          }
          if (this.entries.has(id)) void this.requestThread(id, true, true);
        }
        if (listOnly || f.thread_ids.length) this.trimChange.value = listOnly ? {} : { ids: f.thread_ids };
        break;
      }
      case "live":
        { const entry=this.entries.get(f.thread_id);
          if (entry?.liveOrdinal) entry.live.apply(f); }
        break;
      case "attempt_end": {
        const entry = this.entries.get(f.thread_id);
        if (entry?.liveOrdinal) entry.live.end(f.attempt_id, f.outcome, f.output_limit, f.reply_id);
        if (entry && f.reply_id && this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT)) entry.transition("historyNotification");
        break;
      }
      case "live_end": {
        const entry = this.entries.get(f.thread_id);
        if (!entry?.liveOrdinal) break;
        entry.live.finish();
        if (entry.live.overflow.peek()) {
          this.invalidateThreadReads(f.thread_id);
          entry.transition("historyNotification");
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
          this.refreshCoreWork();
          this.invalidateDeletePreviews();
          this.configChanged.value++;
          this.invalidateResourceCuts(true, true);
          this.discardSessionPreviews("resync");
          this.trimChange.value = {};
        });
        this.listHint.value++;
        break;
      case "closed":
        batch(() => {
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
          this.session.value = next.state;
          this.invalidateDeletePreviews();
          this.clearSessionReads();
          const { owner } = next.state;
          if (owner.state === "connected" && owner.info.instance_id !== this.lastCoreWorkOwner) {
            this.coreWorkCache.clear();
            this.lastCoreWorkOwner = owner.info.instance_id;
          }
          if (next.identity) {
            this.threadActionScopeSig.peek().retire();
            this.threadActionScopeSig.value = new ThreadActionScope();
            this.activePartialSig.value = false;
          }
          if (next.identity === "replaced") {
            this.discardSessionPreviews("owner_restarted");
            this.retireOwnerIndex();
          }
          if (next.identity !== "replaced") this.invalidateChildReads();
          if (next.unavailable) {
            this.markSessionStale();
            this.discardSessionPreviews("owner_unreachable");
          }
          if (next.restarted) this.discardSessionPreviews("owner_restarted");
          this.publishPageTransport(next.identity === "replaced" ? "owner-replaced" : this.canRead() ? "available" : "unavailable");
        });
        if (!next.refreshTracked) return;
        break;
    }
    this.notifyHints(next.kind === "resync" ? "data" : "owner");
    if (this.canRead()) void this.resyncAll();
  }

  private clearSessionReads(): void {
    this.reads.clear();
    this.retireActiveWalk();
  }

  private discardSessionPreviews(reason: PreviewDiscardReason): void {
    this.clearSessionReads();
    for (const entry of this.entries.values()) {
      if (advancesLiveEpoch(reason)) entry.live.advanceEpoch();
      entry.live.discard(reason);
    }
  }

  private markSessionStale(): void {
    for (const entry of this.entries.values()) this.retireWorkLabels(entry);
    this.markAllStale();
  }

  private retireOwnerIndex(): void {
    this.childTotalCuts.value = new Map();
    for (const entry of this.entries.values()) this.retireWorkLabels(entry);
    this.retainedRows.clear();
    this.nextListRead = undefined;
    this.retireList(this.listPages);
    this.retireBands();
    this.retireChildLists();
    this.inboxIdHold?.release(); this.inboxIdHold = undefined;
    this.threadRowsSig.value = new Map(); this.inboxThreadIdsSig.value = [];
  }

  private admitRows(rows: readonly ThreadSummary[], generation: number): void {
    if (generation !== this.listFactGeneration) return;
    this.admitThreadFacts(rows.map(row => [row.thread_id, row] as const));
  }

  private admitThreadFacts(facts: Iterable<readonly [string, ThreadSummary | undefined]>, exact?: { generation: number; sequence: number }): boolean {
    let complete = true;
    const changed = new Map<string, ThreadSummary | undefined>();
    for (const [id, row] of facts) {
      const prior = this.retainedRows.peek(id);
      if (!admitsRow(this.listFactGeneration, prior?.exact, exact)) continue;
      const same = row ? sameRow(prior?.row, row) : !prior?.row;
      if (prior && same && prior.exact === exact) { this.retainedRows.touch(id); continue; }
      const accepted = same && prior?.row ? prior.row : row;
      if (!this.retainedRows.set(id, { row: accepted, exact }, 32 + (accepted ? rowBytes(accepted) : retainedStringBytes(id)))) complete = false;
      else if (!same) changed.set(id, accepted);
    }
    if (changed.size) {
      const next = new Map(this.threadRowsSig.peek());
      for (const [id, row] of changed) {
        if (row && this.retainedRows.peek(id)?.row === row) next.set(id, row);
        else if (!this.retainedRows.peek(id)?.row) next.delete(id);
      }
      this.threadRowsSig.value = next;
    }
    return complete;
  }

  private pinRows(): void {
    const held = new Set([...this.entries.keys(), ...this.inboxThreadIdsSig.peek()]);
    if (this.listRefs > 0) for (const id of [...this.activeThreadIdsSig.peek(), ...this.listSig.peek().items, ...this.archivePages.state.peek().items, ...this.pinnedCut.peek().items, ...[...this.childPages.values()].flatMap(pages => pages.state.peek().items)]) held.add(id);
    this.retainedRows.select(held);
  }

  private markListsStale(): void {
    for (const { state } of [this.listPages, this.archivePages]) if (state.value.loaded) state.value = { ...state.value, stale: true };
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
      unpaused: [...this.entries.values()].filter(entry => !entry.paused).map(entry => entry.id),
      hints: [...this.hintWatchers.keys()],
      list: this.listRefs > 0 || this.coreWorkState.peek().scope !== undefined || this.listCacheWatch !== undefined,
    };
  }

  private scheduleWatch(): void {
    this.sessionEvent({ kind: "queueWatch" });
  }

  private sessionEvent(event: SessionEvent): void {
    this.applyWatch(transitionSession(this.session.peek(), event));
  }

  private applyWatch({ state, command }: ReturnType<typeof transitionSession>): void {
    this.session.value = state;
    if (command?.kind === "deferWatch") {
      this.deferWatch(() => this.sessionEvent({ kind: "flushWatch", demand: this.watchDemand() }));
    } else if (command?.kind === "watch") {
      this.link.watch(command.threadIds, command.list);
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

  private async readKey(key: string, onSent: () => void): Promise<void> {
    if (key === "child-totals") return this.readChildTotals(onSent);
    if (key === "core-work") return this.readCoreWork(onSent);
    if (key === "inbox-rows") return this.readInboxRows();
    if (key === "open-rows") { await this.refreshActiveRows([...this.entries.keys()], this.readQualificationEpoch); return; }
    if (key === "pinned") return this.readPinned(onSent);
    if (key === "active") return this.readActive(onSent);
    if (key === "archive") return this.readList(this.archivePages, onSent);
    if (key.startsWith("children:")) {
      const pages = this.childPages.get(key.slice("children:".length));
      if (pages && this.canRead()) return this.readList(pages, onSent);
      return;
    }
    if (key === "list") {
      const shape = this.nextListRead === "shape";
      this.nextListRead = undefined;
      return this.readList(this.listPages, onSent, shape);
    }
    const sep = key.indexOf(":");
    const kind = key.slice(0, sep);
    const entry = this.entries.get(key.slice(sep + 1));
    if (!entry) return; // closed since the request
    if (kind === "thread") return this.readDetail(entry, onSent);
    if (kind === "schedule" || kind === "service") {
      const issued = beginDefinition(entry.observation.peek(), kind, this.entryScope(entry));
      if (!issued) return;
      const cancel = entry.cancel;
      // A Thread hint unindexes the slot, but Refresher already queues a successor.
      const lease = new ReadLease(true);
      const off = cancel.add(() => lease.close());
      // Retire unfinished cache writes with the demand even if the wire call is still running.
      const offDemand = entry.definitionLeases.add(() => lease.close());
      entry.observation.value = issued.state;
      const out = await this.operations.definitions(kind, entry.context, { onSent, cancel, retain: { scope: entry.id, lease } });
      off();
      offDemand();
      const settled = settleDefinition(entry.observation.peek(), issued.receipt, this.entryScope(entry), out);
      if (settled?.display) entry.display(kind, lease);
      else lease.close();
      if (settled) entry.observation.value = settled.state;
      return;
    }
    if (kind === "work") return this.readWork(entry, onSent);
    if (kind !== "history" || !this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW)) return;
    entry.transition("historyNotification"); // notification only; positional reads own history admission
  }

  refreshActiveStatus(): Promise<void> { return this.refresher.requestFresh("active"); }

  private idBytes(ids: Iterable<string>): number {
    let bytes = 128;
    for (const id of ids) bytes += this.walkIdBytes(id);
    return bytes;
  }

  private walkIdBytes(id: string): number { return 48 + retainedStringBytes(id); }

  private retireActiveWalk(): void {
    const walk = this.activeWalk;
    this.activeWalk = undefined;
    walk?.ids.clear();
    walk?.seen.clear();
    walk?.hold?.release();
  }

  private async readActive(onSent: () => void): Promise<void> {
    if (!this.canRead()) return;
    const epoch = this.readQualificationEpoch;
    const previous = this.activeWalk;
    if (previous && (previous.epoch !== epoch || !previous.position.retryable)) this.retireActiveWalk();
    const walk: NonNullable<typeof this.activeWalk> = this.activeWalk ?? {
      epoch, position: { source: 0, retryable: true }, seen: new Set(), cursorBytes: 0, ids: new Set(),
    };
    this.activeWalk = walk;
    let unpin = walk.hold?.pin();
    const currentWalk = () => epoch === this.readQualificationEpoch && this.activeWalk === walk;
    try {
      for (; walk.position.source < ACTIVE_SOURCES.length;) {
        const state = ACTIVE_SOURCES[walk.position.source];
        const cursor = walk.position.cursor;
        const out = state === undefined
          ? await this.operations.activeStatus(cursor, { onSent })
          : await this.operations.threadList({ state, archived: "include", limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) }, { onSent });
        if (epoch !== this.readQualificationEpoch || this.activeWalk !== walk) return;
        const page = nextActivePage(walk.position, walk.seen, out);
        if (page.kind === "partial") {
          walk.position = { ...walk.position, retryable: page.retryable };
          this.activePartialSig.value = true;
          return;
        }
        const next = page.position.cursor;
        const fresh: string[] = [];
        for (const id of page.ids) if (!walk.ids.has(id)) { walk.ids.add(id); fresh.push(id); }
        const cursorBytes = next === undefined ? 0 : walk.cursorBytes + this.walkIdBytes(next);
        const bytes = this.idBytes(walk.ids) + cursorBytes;
        if (!walk.hold) {
          walk.hold = this.retainedBudget.reserve(bytes, () => {
            if (this.activeWalk === walk) this.retireActiveWalk();
          });
          unpin = walk.hold?.pin();
        } else if (!walk.hold.resize(bytes)) this.retireActiveWalk();
        this.activePartialSig.value = true;
        if (!walk.hold || this.activeWalk !== walk) { if (this.activeWalk === walk) this.retireActiveWalk(); return; }
        walk.position = page.position;
        walk.cursorBytes = cursorBytes;
        if (next !== undefined) walk.seen.add(next);
        else walk.seen.clear();
        const store = this;
        await this.refreshActiveRows((function* () {
          for (const id of fresh) if (!store.threadRowsSig.peek().has(id)) yield id;
        })(), epoch, currentWalk);
        if (epoch !== this.readQualificationEpoch || this.activeWalk !== walk) return;
      }
      const current = this.activeThreadIdsSig.peek();
      const reconcile = function* () {
        yield* walk.ids;
        for (const id of current) if (!walk.ids.has(id)) yield id;
      };
      const reconciled = await this.refreshActiveRows(reconcile(), epoch, currentWalk);
      if (epoch !== this.readQualificationEpoch || this.activeWalk !== walk) return;
      batch(() => {
        this.activePartialSig.value = !reconciled;
        this.retireActiveWalk();
      });
    } finally { unpin?.(); }
  }

  /** Derive one charged read set from the Inbox owners' accepted pages. */
  trackInboxTitles(source: () => Iterable<string>): () => void {
    this.inboxTitleSources.value = new Set([...this.inboxTitleSources.peek(), source]);
    this.stopInboxTitles ??= effect(() => {
      const unique = new Set<string>();
      for (const read of this.inboxTitleSources.value) for (const id of read()) unique.add(id);
      untracked(() => void this.readActiveRows([...unique]));
    });
    return () => {
      const sources = new Set(this.inboxTitleSources.peek());
      sources.delete(source);
      this.inboxTitleSources.value = sources;
      if (!sources.size) {
        this.stopInboxTitles?.();
        this.stopInboxTitles = undefined;
        untracked(() => void this.readActiveRows([]));
      }
    };
  }

  readActiveRows(unique: readonly string[]): Promise<void> {
    const prior = this.inboxThreadIdsSig.peek();
    const next = new Set(unique);
    if (next.size === prior.length && prior.every(id => next.has(id))) return Promise.resolve();
    if (!unique.length) { this.inboxIdHold?.release(); this.inboxIdHold = undefined; }
    else if (this.inboxIdHold) this.inboxIdHold.resize(this.idBytes(unique));
    else this.inboxIdHold = this.retainedBudget.reserve(this.idBytes(unique), () => {}, true);
    this.inboxThreadIdsSig.value = unique;
    this.pinRows();
    return unique.length && this.canRead() ? this.refresher.requestFresh("inbox-rows") : Promise.resolve();
  }

  private async readInboxRows(): Promise<void> {
    const epoch = this.readQualificationEpoch;
    const ids = this.inboxThreadIdsSig.peek();
    await this.refreshActiveRows(ids, epoch);
  }

  private async refreshActiveRows(ids: Iterable<string>, epoch: number, current = () => true): Promise<boolean> {
    let complete = true;
    let page: string[] = [];
    for (const id of ids) {
      if (epoch !== this.readQualificationEpoch || !current()) return false;
      page.push(id);
      if (page.length === PAGE_LIMIT) {
        const accepted = await this.refreshThreadRows(page, false);
        complete &&= accepted;
        page = [];
      }
    }
    if (page.length && epoch === this.readQualificationEpoch && current()) {
      const accepted = await this.refreshThreadRows(page, false);
      complete &&= accepted;
    }
    return complete && epoch === this.readQualificationEpoch && current();
  }

  private bandFilter(): Readonly<ListFilter> | undefined {
    const filter = this.listPages.state.peek().filter;
    return this.listRefs && this.listPages.state.peek().loaded ? filter : undefined;
  }

  private disqualifyIndexCut(cut: { disqualified: boolean; members: Map<string, PendingMember>; holds: Map<string, RetainedReservation> }): void {
    cut.disqualified = true;
    cut.members.clear();
    for (const hold of cut.holds.values()) hold.release();
    cut.holds.clear();
  }

  private beginIndexCut(epoch: number, generation: number, cancel: Cancel) {
    const cut = { epoch, generation, members: new Map<string, PendingMember>(), holds: new Map<string, RetainedReservation>(), disqualified: false };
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
      } else if (!prior?.exact && fact?.exact?.generation === cut.generation) this.observePending(cut, id, fact.exact, fact.row);
    }
  }

  private retainCutCharge(bytes: number, previous?: RetainedReservation): RetainedReservation | undefined {
    if (previous) return previous.resize(bytes) ? previous : undefined;
    const hold = this.retainedBudget.reserve(bytes, () => {});
    hold?.pin(); // The cut owns this charge until replacement or retirement.
    return hold;
  }

  private observePending(cut: ReturnType<ShellboyData["beginIndexCut"]>["cut"], id: string, receipt: ExactReceipt, row?: ThreadSummary): void {
    const prior = cut.members.get(id);
    if (!admitsRow(receipt.generation, prior?.exact, receipt)) return;
    const oldHold = cut.holds.get(id);
    const usesPage = !!row && sameRow(prior?.row, row);
    const hold = row ? usesPage ? undefined : this.retainCutCharge(rowBytes(row), oldHold) : !prior?.row
      ? this.retainCutCharge(64 + retainedStringBytes(id), oldHold) : undefined;
    if (!row && !prior?.row && !hold) { this.disqualifyIndexCut(cut); return; }
    const observation = row ? usesPage ? { kind: "page" } as const : hold ? { kind: "present", fact: { receipt, row } } as const : { kind: "refused" } as const
      : { kind: "absent" } as const;
    // A refusal for an unseen ID still needs a charged receipt, or we cannot settle this cut.
    if (observation.kind === "refused" && !prior?.row && !oldHold) { this.disqualifyIndexCut(cut); return; }
    if (hold) cut.holds.set(id, hold);
    if (hold || usesPage || observation.kind === "absent" && prior?.row) {
      if (oldHold !== hold) oldHold?.release();
      if (!hold) cut.holds.delete(id);
    }
    const decision = observeCut(cut.members, id, receipt, observation);
    if (decision) cut.members.set(id, decision);
  }

  private indexStates(): Signal<ThreadListState>[] {
    return [this.pinnedCut, this.listSig, this.archivePages.state, ...[...this.childPages.values()].map(page => page.state)];
  }

  private publishIndexCut(state: Signal<ThreadListState>, next: ThreadListState, incoming?: Map<string, RetainedReservation>): void {
    const old = state.peek().exactRows;
    const holds = this.cutPayloads.get(state) ?? new Map<string, RetainedReservation>();
    for (const [id, hold] of holds) if (old?.get(id) !== next.exactRows?.get(id) && incoming?.get(id) !== hold) {
      hold.release();
      holds.delete(id);
    }
    for (const [id, fact] of next.exactRows ?? []) if (old?.get(id) !== fact) {
      const hold = incoming?.get(id);
      if (hold) { holds.set(id, hold); incoming!.delete(id); }
    }
    if (holds.size) this.cutPayloads.set(state, holds);
    else this.cutPayloads.delete(state);
    state.value = next;
  }

  private applyExactToCuts(facts: readonly (readonly [string, ThreadSummary | undefined])[], receipt: ExactReceipt, epoch: number) {
    for (const cut of this.pendingCuts) {
      if (cut.epoch !== epoch || cut.generation !== receipt.generation) continue;
      for (const [id, row] of facts) {
        if (cut.disqualified) break;
        this.observePending(cut, id, receipt, row);
      }
    }
    for (const state of this.indexStates()) {
      for (const [id, row] of facts) {
        const prior = state.peek();
        if (!prior.items.includes(id)) continue;
        const current = prior.exactRows?.get(id)?.row ?? this.threadRowsSig.peek().get(id) ?? prior.leasedRows?.get(id);
        if (row && sameRow(current, row)) continue;
        const hold = row ? this.retainCutCharge(rowBytes(row), this.cutPayloads.get(state)?.get(id)) : undefined;
        const observation: CutObservation = row ? hold ? { kind: "present", fact: { receipt, row } } : { kind: "refused" }
          : { kind: "absent" };
        this.publishIndexCut(state, settleDisplayedObservation(prior, id, observation), hold ? new Map([[id, hold]]) : undefined);
        if (state === this.pinnedCut && observation.kind === "refused") this.pinnedErrorSig.value = INDEX_RETENTION_REFUSAL;
      }
    }
    this.publishChildLists();
  }

  private async readPinned(onSent: () => void): Promise<void> {
    const filter = this.bandFilter(), epoch = this.readQualificationEpoch;
    if (!filter || !this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) return;
    this.pinnedCancel?.cancel();
    const cancel = this.pinnedCancel = new Cancel(), lease = new ReadLease(true);
    const off = cancel.add(() => lease.close());
    const args = listArgs({ ...filter, archived: "include", tags: [...(filter.tags ?? []), "pin"] });
    const generation = this.listFactGeneration;
    const receipt = { request: this.pinnedRequest = ++this.indexReadSequence, epoch, filter, hint: this.listHint.peek() };
    const pending = this.beginIndexCut(epoch, generation, cancel);
    let cursor: string | undefined;
    const seen = new Set<string>();
    try {
      do {
        if (cursor !== undefined) seen.add(cursor);
        const out = await this.operations.threadList({ ...args, ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });

        const page = nextListPage(receipt, { request: this.pinnedRequest, epoch: this.readQualificationEpoch,
          hint: this.listHint.peek(), filter: this.bandFilter(), leased: !cancel.cancelled }, seen, out);
        if (page.kind !== "page") {
          if (page.kind === "refused") this.pinnedErrorSig.value = page.error;
          return;
        }
        cursor = page.cursor;
        this.collectIndexPage(pending.cut, page.rows);
      } while (cursor !== undefined);
      const qualified = !pending.cut.disqualified && qualifiedRows(pending.cut.members);
      if (!qualified) { this.pinnedErrorSig.value = INDEX_RETENTION_REFUSAL; return; }
      const cut = settleCut(this.pinnedCut.peek(), receipt, qualified.rows, "replace", undefined, true, qualified.exactRows);
      batch(() => {
        const prior = this.pinnedDisplay;
        this.pinnedDisplay = lease;
        this.publishIndexCut(this.pinnedCut, cut.state, pending.cut.holds);
        this.pinnedErrorSig.value = undefined;
        this.pinRows();
        this.admitRows([...qualified.rows.values()].filter(row => !qualified.exactRows.has(row.thread_id)), generation);
        prior?.close();
      });
    } finally { pending.close(); off(); if (this.pinnedDisplay !== lease) lease.close(); }
  }

  private async readList(target: ListPages, onSent: () => void, shapeOnly = false): Promise<void> {
    const main = target === this.listPages;
    const applied = () => target.parent ? {} : main ? this.filterSig.peek() : this.bandFilter();
    const filter = applied(), epoch = this.readQualificationEpoch, generation = this.listFactGeneration;
    if (!this.listRefs || !filter || target.parent && this.childPages.get(target.key!) !== target) return;
    target.cancel?.cancel();
    const previous = target.state.peek();
    const hint = this.listHint.peek();
    const { sameScope, moreFor, shape, append, limit, pending } = startList(previous, filter, target.depth, target.moreFor, shapeOnly, { epoch, hint });
    target.moreFor = moreFor;
    const cancel = target.cancel = new Cancel();
    const receipt = { request: target.request = ++this.indexReadSequence, epoch, filter, hint };
    const pages: ReadLease[] = [];
    const off = cancel.add(() => { for (const page of pages) page.close(); });
    target.state.value = pending;
    if (target.parent) this.publishChildLists();
    const observation = this.beginIndexCut(epoch, generation, cancel);
    let cursor = append, depth = 0;
    const seen = new Set<string>();
    try {
      for (; depth < limit; depth++) {
        if (cursor !== undefined) seen.add(cursor);
        const lease = new ReadLease(true);
        pages.push(lease);
        const args = { ...target.args(filter), ...(cursor ? { cursor } : {}) };
        const read = { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } };
        const out = await (target.parent ? this.operations.childList(target.parent, args, read) : this.operations.threadList(args, read));

        const attached = !target.parent || this.childPages.get(target.key!) === target;
        const page = nextListPage(receipt, { request: target.request, epoch: this.readQualificationEpoch,
          hint: this.listHint.peek(), filter: applied(), leased: this.listRefs > 0 && attached && !cancel.cancelled }, seen, out);
        if (page.kind === "obsolete" || page.kind === "superseded") return;
        if (page.kind !== "page") {
          if (page.kind === "refused") {
            target.moreFor = undefined;
            this.finishChildMore(target);
          }
          target.state.value = failList(target.state.peek(), page.kind === "refused" ? page.error : undefined);
          if (target.parent) this.publishChildLists();
          return;
        }
        cursor = page.cursor;
        this.collectIndexPage(observation.cut, page.rows);
        if (cursor === undefined) { depth++; break; }
      }
      const qualified = !observation.cut.disqualified && qualifiedRows(observation.cut.members);
      if (!qualified) {
        target.state.value = failList(target.state.peek(), INDEX_RETENTION_REFUSAL);
        this.finishChildMore(target);
        if (target.parent) this.publishChildLists();
        return;
      }
      const cut = settleCut(target.state.peek(), receipt, qualified.rows, append ? "append" : shape ? "shape" : "replace", cursor, !!target.parent, qualified.exactRows);
      batch(() => {
        const index = cut.release === "none" ? target.displayed.length : 0;
        const replaced = target.displayed.splice(index, cut.release === "none" ? 0 : cut.release === "first" ? 1 : target.displayed.length, ...pages);
        pages.length = 0;
        target.moreFor = undefined;
        if (!shape) target.depth = append ? target.depth + depth : depth;
        if (main && bandsChanged(previous.filter, filter)) this.retireBands();
        this.publishIndexCut(target.state, cut.state, observation.cut.holds);
        const prior = new Set(previous.items);
        this.finishChildMore(target, cut.state.items.filter(id => !prior.has(id)));
        this.pinRows();
        this.admitRows([...qualified.rows.values()].filter(row => !qualified.exactRows.has(row.thread_id)), generation);
        if (target.parent) this.publishChildLists();
        for (const old of replaced) old.close();
      });
      if (main && (!sameScope || !previous.loaded)) {
        this.ensureBandDemand("archive");
        if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) this.ensureBandDemand("pinned");
      }
    } finally { observation.close(); off(); for (const page of pages) page.close(); }
  }

  private entryScope(entry: ThreadEntry): EntryScope {
    return { owner: this.ownerContext, ownerEpoch: this.readQualificationEpoch, cancellation: entry.cancel, cancelled: entry.cancel.cancelled,
      readable: this.canRead(), attached: this.entries.get(entry.id) === entry };
  }

  private async readDetail(entry: ThreadEntry, onSent: () => void): Promise<void> {
    const receipt = { ...this.entryScope(entry), hint: entry.observation.peek().readHint };
    const cancel = entry.cancel;
    entry.observation.value = beginDetail(entry.observation.peek());
    const lease = new ReadLease(true);
    const off = cancel.add(() => lease.close());
    const out = await this.operations.threadGet(entry.context, { onSent, cancel, retain: { scope: entry.id, lease } });
    off();
    const settled = settleDetail(entry.observation.peek(), receipt, this.entryScope(entry), out);
    if (settled?.display) entry.display("detail", lease);
    else lease.close();
    if (settled) entry.observation.value = settled.state;
  }

  private async refreshThreadRows(ids: readonly string[], listChanged: boolean, mainReplaced = false, archiveReplaced = false): Promise<boolean> {
    if (!ids.length || !this.canRead()) return false;
    const epoch = this.readQualificationEpoch;
    const exact = { generation: this.listFactGeneration, sequence: ++this.exactReadSequence };
    const out = await this.operations.threadList({ thread_ids: [...new Set(ids)] });
    if (!out.ok || epoch !== this.readQualificationEpoch || exact.generation !== this.listFactGeneration) return false;
    const receipts = new Map(ids.map(id => [id, this.retainedRows.peek(id)?.exact]));
    for (const cut of this.pendingCuts) if (cut.epoch === epoch && cut.generation === exact.generation) {
      for (const id of ids) {
        const observed = cut.members.get(id)?.exact;
        const cached = receipts.get(id);
        if (observed && admitsRow(exact.generation, cached, observed)) receipts.set(id, observed);
      }
    }
    for (const state of this.indexStates()) for (const id of ids) {
      const observed = state.peek().exactRows?.get(id)?.receipt;
      if (observed && admitsRow(exact.generation, receipts.get(id), observed)) receipts.set(id, observed);
    }
    const { eligible, accepted, facts } = exactFacts(ids, out.value, exact, receipts);
    if (!eligible.length) return true;
    ids = facts.map(([id]) => id);
    const before = this.threadRowsSig.peek();
    let admitted = false;
    batch(() => {
      const release = this.listRefs ? accepted.filter(isActiveSummary).map(row => this.retainedRows.pin(row.thread_id)) : [];
      this.applyExactToCuts(facts, exact, epoch);
      admitted = this.admitThreadFacts(facts, exact);
      this.pinRows();
      for (const close of release) close();
    });
    const after = this.threadRowsSig.peek();
    const shapeChanged = ids.some(id => {
      const old = before.get(id); const current = after.get(id);
      return old !== current && (!old || !current || old.parent_thread_id !== current.parent_thread_id);
    });
    const filter = this.listSig.peek().filter ?? {};
    const filterMembershipMayChange = ids.some(id => {
      const old = before.get(id); const current = after.get(id);
      if (!old || !current) return;
      return (filter.archived !== "include" && old.archived_at !== current.archived_at)
        || (!!filter.cwd && old.cwd !== current.cwd)
        || (!!filter.query && (old.title !== current.title || old.cwd !== current.cwd || old.excerpt !== current.excerpt))
        || (!!filter.awaiting && old.awaiting_named_count !== current.awaiting_named_count)
        || (!!filter.tags?.length && JSON.stringify(old.tags ?? []) !== JSON.stringify(current.tags ?? []));
    });
    // Archiving, unarchiving, a new parent or a changed filter field can move a Thread into or out of the Archive band.
    const archiveMayChange = shapeChanged || filterMembershipMayChange || ids.some(id => before.get(id)?.archived_at !== after.get(id)?.archived_at);
    if (listChanged && !mainReplaced && (shapeChanged || filterMembershipMayChange) && this.listRefs > 0) void this.requestList(shapeChanged);
    if (listChanged && !archiveReplaced && archiveMayChange) this.ensureBandDemand("archive");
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

  private retireWorkLabels(entry: ThreadEntry): void {
    const effects = entry.labelEffects;
    entry.labelEffects = undefined;
    effects?.detach();
    effects?.cancel.cancel();
    effects?.lease.close();
    entry.workState.value = retireLabels(entry.workState.peek());
  }

  private workScope(entry: ThreadEntry): WorkScope {
    return { owner: this.owner.peek(), live: entry.live.epoch, cancellation: entry.cancel, hint: entry.observation.peek().readHint,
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

function canLoadMore(pages: ListPages): boolean {
  const cur = pages.state.value;
  return cur.continuation !== undefined;
}

function listArgs(filter: ListFilter): ListQuery {
  return {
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
