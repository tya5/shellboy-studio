import { ACTIVE_SOURCES, INDEX_RETENTION_REFUSAL, admitsRow, bandsChanged, exactFacts, failList, nextActivePage, nextListPage, observeCut, projectRows, qualifiedRows, settleDisplayedObservation, sameListFilter, settleCut, startList, type ActivePosition, type ChildPageState, type CutObservation, type ListFilter, type ExactReceipt, type PagedState, type PendingMember, type ThreadListState } from "./store-index";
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
import { Cancel, ownerReadKey, Operations } from "./operations";
import { isActiveThreadActivity } from "./activity";

import type {
  HistoryItem,
  HistoryWindowArgs,
  HistoryWindowResult,
  ThreadDetails,
  ThreadListArgs,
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
  readonly args: (filter: ListFilter) => ThreadListArgs;
  readonly parentId?: string;
}

export interface HintWatch extends Handle { cool(): void }

export interface Handle {
  close(): void;
}

export function childPageKey(parent: string, archiveMode: "only" | "exclude"): string {
  return JSON.stringify([archiveMode, parent]);
}

/** One borrowed detail observation, qualified by its successful read's owner epoch. */
export interface ThreadDetailObservation {
  readonly value: ThreadDetails;
  isCurrent(): boolean;
}

export interface ThreadHandle extends Handle {
  captureDetail(): ThreadDetailObservation | undefined;
  readonly threadId: string;
  readonly detail: ReadonlySignal<Resource<ThreadDetails>>;
  readonly work: ReadonlySignal<Resource<Page<WorkItem>>>;
  readonly workBodies: ReadonlySignal<ReadonlyMap<string, string>>;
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
  readWindow(args: Omit<HistoryWindowArgs, "thread_id">, cancel: Cancel): Promise<Outcome<HistoryWindowInput>>;
  /** Cancels this Thread's reads (what leaving the view does). */
  cancelReads(): void;
  refresh(): Promise<void>;
  /** Stops reads and hints for this Thread, keeping what it has. */
  pause(): void;
  resume(): void;
}

export interface DataOptions {
  transport: Transport;
  retainedBudget: RetainedBudget;
  /** UUID source for client-local pending keys. Defaults to `crypto.randomUUID`. */
  newId?: () => string;
  /** When live text is shown: called once per burst of frames. The app passes an animation frame. */
  schedule?: Schedule;
  /** End-of-task watch coalescing, separate from live preview frames. */
  deferWatch?: Schedule;
}

const emptyPaged = <T>(): PagedState<T> => ({
  items: [],
  nextCursor: undefined,
  loaded: false,
  loading: false,
  loadingMore: false,
  stale: false,
  error: undefined,
});

const EMPTY_WORK_BODIES: ReadonlyMap<string, string> = new Map();

/** One accepted Work cut owns label reads and the pins for its settled labels. */
class WorkLabelObservation {
  readonly bodies = signal<ReadonlyMap<string, string>>(EMPTY_WORK_BODIES);
  readonly cancel = new Cancel();
  readonly lease = new ReadLease(true);
  private phase: "reading" | "settled" | "retired" = "reading";
  private detach?: () => void;
  constructor(readonly cut: Page<WorkItem>) {}

  get reading(): boolean { return this.phase === "reading"; }
  attach(detach: () => void): void {
    if (this.phase === "reading") this.detach = detach;
    else detach();
  }
  settle(bodies: ReadonlyMap<string, string>): void {
    if (this.phase !== "reading") return;
    this.phase = "settled";
    this.detach?.();
    this.detach = undefined;
    this.bodies.value = bodies;
  }
  retire(): void {
    if (this.phase === "retired") return;
    this.phase = "retired";
    this.detach?.();
    this.detach = undefined;
    this.cancel.cancel();
    this.lease.close();
    this.bodies.value = EMPTY_WORK_BODIES;
  }
}

type CoreWorkCut = { pages: readonly Page<WorkItem>[] };

export const coreWorkKey = (row: WorkItem) => `${row.kind}:${row.id}`;
const isCoreWork = (row: WorkItem) => row.kind === "run" || row.kind === "shell";

class ThreadEntry {
  readonly retained: RetainedMap<string, true>;
  refs = 0;
  closed = false;
  detailOwnerEpoch = -1;
  historyHint = 0;
  readonly displayed = new Map<string, ReadLease>();
  display(key: string, lease: ReadLease): void {
    this.displayed.get(key)?.close();
    this.displayed.set(key, lease);
  }
  detail = signal<Resource<ThreadDetails>>({ value: undefined, loading: false, stale: false, error: undefined });
  work = signal<Resource<Page<WorkItem>>>({ value: undefined, loading: false, stale: false, error: undefined });
  workLabel = signal<WorkLabelObservation | undefined>(undefined);
  workBodies = computed(() => this.workLabel.value?.bodies.value ?? EMPTY_WORK_BODIES);
  workRefs = 0;
  definitionRefs = 0;
  definitions = {
    schedule: signal<Resource<ReadonlyMap<string, ShellDefinition>>>({ value: undefined, loading: false, stale: true, error: undefined }),
    service: signal<Resource<ReadonlyMap<string, ShellDefinition>>>({ value: undefined, loading: false, stale: true, error: undefined }),
  };
  workGen = 0;
  /** Unsaved model text; its signal is the handle's `preview`. */
  live: Handoff;
  historyTick = signal(0);
  /** Cancels this Thread's reads: dropped if queued, a `cancel` frame if sent. Replaced on resume. */
  cancel = new Cancel();
  /** Nobody is looking: no reads, and no hints from the bridge. */
  paused = false;
  constructor(readonly id: string, schedule: Schedule, nextOrdinal: () => number, budget: RetainedBudget) {
    this.live = new Handoff(schedule, nextOrdinal, budget);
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
  readonly link: Link;
  readonly operations: Operations;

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
  readonly pathBrowse = computed(() => this.session.value.pathBrowse);
  readonly coreManagement = computed(() => this.session.value.coreManagement);
  readonly bundledServicesVersion = computed(() => this.session.value.bundledServicesVersion);
  private coreStatusRefs = 0;
  private coreWorkScope?: { instance: string; cancel: Cancel };
  private readonly coreWorkCache: RetainedMap<string, CoreWorkCut>;
  private readonly coreWorkInstance = signal<string>();
  private lastCoreWorkOwner?: string | null;
  private readonly coreWorkError = signal<string>();
  readonly coreWork = computed(() => {
    const instance = this.coreWorkInstance.value;
    const cut = instance ? this.coreWorkCache.get(instance) : undefined;
    const error = this.coreWorkError.value;
    if (!instance || !cut) return { error };
    const pages = cut.pages;
    const rows = new Map<string, WorkItem>();
    for (const page of pages) for (const row of page.items) {
      const key = coreWorkKey(row);
      if (isCoreWork(row) && !rows.has(key)) rows.set(key, row);
    }
    return { error, snapshot: { instance, rows: [...rows.values()], complete: pages.at(-1)?.next_cursor === undefined } };
  });

  private stopCoreWorkWatch?: () => void;
  watchCoreStatus(): Handle {
    if (++this.coreStatusRefs === 1) {
      const instance = computed(() => {
        const owner = this.owner.value;
        return this.coreManagement.value && owner.state === "connected" ? owner.info.instance_id : undefined;
      });
      this.stopCoreWorkWatch = effect(() => {
        const id = instance.value;
        untracked(() => {
          this.retireCoreWork();
          if (id) {
            this.coreWorkScope = { instance: id, cancel: new Cancel() };
            this.coreWorkCache.select(new Set([id]));
            this.coreWorkInstance.value = id;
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
      if (--this.coreStatusRefs === 0) {
        this.stopCoreWorkWatch?.();
        this.stopCoreWorkWatch = undefined;
        this.retireCoreWork();
        this.scheduleWatch();
      }
    } };
  }

  private refreshCoreWork(): void {
    if (this.coreWorkScope) void this.refresher.requestFresh("core-work");
  }

  private retireCoreWork(): void {
    this.coreWorkScope?.cancel.cancel();
    this.coreWorkScope = undefined;
    batch(() => {
      this.coreWorkInstance.value = undefined;
      this.coreWorkCache.select(new Set());
      this.coreWorkError.value = undefined;
    });
  }

  private async readCoreWork(onSent: () => void): Promise<void> {
    const scope = this.coreWorkScope;
    const owner = this.owner.peek();
    if (!scope || owner.state !== "connected" || owner.info.instance_id !== scope.instance || !this.canRead()) return;
    const valid = () => this.coreWorkScope === scope && !scope.cancel.cancelled && this.canRead();
    const lease = new ReadLease();
    const detach = scope.cancel.add(() => lease.close());
    const walk = Symbol("Owner work snapshot");
    const pages: Page<WorkItem>[] = [];
    let bytes = 128;
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      onSent();
      for (let index = 0; index < 4; index++) {
        const out = await this.operations.coreStatus(scope.instance, cursor, { cancel: scope.cancel });
        if (!valid()) return;
        if (!out.ok) {
          this.coreWorkError.value = out.error.message;
          return;
        }
        const { ref, release } = this.reads.store(walk, String(index), out.value, 0);
        lease.hold(ref, () => release);
        const page = ref.peek();
        if (!page) return;
        pages.push(page);
        bytes += retainedStringBytes(JSON.stringify(page));
        cursor = out.value.next_cursor;
        if (cursor === undefined || cursors.has(cursor)) break;
        cursors.add(cursor);
      }
      const accepted = this.coreWorkCache.set(scope.instance, { pages }, bytes + retainedStringBytes(scope.instance));
      this.coreWorkError.value = accepted ? undefined : "Owner work snapshot could not be retained";
    } finally {
      detach();
      lease.close();
    }
  }
  private readonly listSig = signal<ThreadListState>(emptyPaged());
  private readonly childPages = new Map<string, ListPages>();
  private readonly childCuts = signal<ReadonlyMap<string, ThreadListState>>(new Map());
  readonly childLists = computed<ReadonlyMap<string, ChildPageState>>(() => {
    const cuts = this.childCuts.value;
    const canonical = this.threadRowsSig.value;
    return new Map([...cuts].map(([key, { shape, leasedRows, exactRows, ...state }]) => [key, { ...state,
      rows: projectRows(state.items, shape, canonical, leasedRows, exactRows) }]));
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
  readonly configChanged = signal(0);
  readonly retentionChanged = signal(0);
  private readonly hintWatchers = new Map<string, Map<() => void, boolean>>();
  private readonly schedule: Schedule;
  private readonly refresher: Refresher;

  readonly connection: ReadonlySignal<ConnectionState>;
  readonly failedAttempts: ReadonlySignal<number>;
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
  readonly threadListMeta: ReadonlySignal<Omit<ThreadListState, "items">>;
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
    this.link = new Link(options.transport);
    this.schedule = options.schedule ?? microtaskSchedule;
    this.deferWatch = options.deferWatch ?? microtaskSchedule;
    const newId = options.newId ?? defaultNewId;
    this.operations = new Operations(this.link, newId, () => this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW), this.reads);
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
    const rowsOf = ({ shape, leasedRows: _leasedRows, exactRows, ...state }: ThreadListState) => {
      const items = projectRows(state.items, shape, this.threadRowsSig.value, undefined, exactRows);
      return { ...state, items, acceptedRows: shape === undefined ? undefined : items };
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
    this.threadListMeta = computed(() => { const { items: _ids, exactRows: _exactRows, ...meta } = this.listSig.value; return meta; });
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
      for (const notify of watchers.keys()) notify();
      this.scheduleWatch();
    }
    return true;
  }

  /** Cold subscriptions invalidate retained facts but can never block an active read. */
  watchHints(id: string, notify: () => void): HintWatch | undefined {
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
    if (entry) entry.historyHint++;
    for (const notify of [...this.hintWatchers.get(id)?.keys() ?? []]) notify();
  }

  private notifyHints(): void {
    for (const notify of [...this.hintWatchers.values()].flatMap(listeners => [...listeners.keys()])) notify();
  }

  // ---- tracking ----

  /** Show the Thread list: re-read on list hints until the handle is closed. */
  trackThreadList(): Handle {
    this.listRefs++;
    if (this.listRefs === 1) {
      this.pinRows();
      this.scheduleWatch();
      if (this.canRead()) {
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

  /** The sidebar aggregates visible occurrences before tracking each query once. */
  trackParentChildren(parentId: string, archiveMode: "only" | "exclude"): Handle {
    const key = childPageKey(parentId, archiveMode);
    const pages: ListPages = { key, parentId, depth: 1, displayed: [], state: signal({ ...emptyPaged(), filter: {} }), cancel: undefined,
      args: () => ({ parent: parentId, archived: archiveMode, limit: PAGE_LIMIT }) };
    if (this.childPages.has(key)) throw new Error("Child query already tracked");
    this.childPages.set(key, pages);
    this.publishChildLists();
    if (this.canRead()) void this.refresher.requestFresh(`children:${key}`);
    return { close: () => {
      if (this.childPages.get(key) !== pages) return;
      this.childPages.delete(key);
      this.retireList(pages);
      this.publishChildLists();
      this.pinRows();
    } };
  }

  loadMoreParentChildren(parentId: string, archiveMode: "only" | "exclude"): Promise<readonly string[] | undefined> {
    const pages = this.childPages.get(childPageKey(parentId, archiveMode));
    if (!pages || pages.finishChildMore) return Promise.resolve(undefined);
    const state = pages.state.peek();
    if (state.loading || state.loadingMore || !state.nextCursor && !state.error) return Promise.resolve(undefined);
    pages.moreFor = state.loaded ? state.filter ?? {} : undefined;
    return new Promise(resolve => {
      pages.finishChildMore = resolve;
      const cursor = state.error || state.stale ? undefined : state.nextCursor;
      void this.readList(pages, undefined, false, cursor);
    });
  }

  private finishChildMore(target: ListPages, rows?: readonly string[]): void {
    const finish = target.finishChildMore;
    target.finishChildMore = undefined;
    finish?.(rows);
  }

  private publishChildLists(): void {
    this.childCuts.value = new Map([...this.childPages].map(([key, pages]) => [key, pages.state.peek()]));
  }

  private markChildListsStale(): void {
    for (const pages of this.childPages.values()) {
      if (pages.state.peek().loaded) pages.state.value = { ...pages.state.peek(), stale: true, loading: false, loadingMore: false };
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
    this.replaceBandReads(false);
    this.listPages.cancel?.cancel();
    return this.requestList();
  }

  private replaceBandReads(all: boolean): boolean {
    if (!this.bandFilter()) return false;
    const archive = this.archivePages.state.peek();
    const replaceArchive = all || archive.loading || archive.loadingMore;
    if (replaceArchive) {
      this.archivePages.cancel?.cancel();
      void this.refresher.requestFresh("archive");
    }
    if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) {
      this.pinnedCancel?.cancel();
      void this.refresher.requestFresh("pinned");
    }
    return replaceArchive;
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
    if (!state.filter || !state.nextCursor || state.loading || state.loadingMore) return Promise.resolve();
    target.moreFor = state.filter;
    return this.readList(target, undefined, false, state.stale ? undefined : state.nextCursor);
  }

  /** Track one Thread (detail, history, live preview). */
  openThread(threadId: string, nextOrdinal: () => number): Outcome<ThreadHandle> {
    let entry = this.entries.get(threadId);
    if (!entry) {
      if (!this.admitWatch(threadId))
        return { ok: false, error: { kind: "busy", message: `At most ${MAX_WATCHED_THREADS} Threads can be watched at once` } };
      entry = new ThreadEntry(threadId, this.schedule, nextOrdinal, this.retainedBudget);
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
          entry.detailOwnerEpoch = this.readQualificationEpoch;
          entry.detail.value = { value, loading: false, stale: false, error: undefined };
        } else void this.requestThread(threadId, false);
        void this.refreshThreadRows([threadId], false);
      }
      else batch(() => {
        entry!.detail.value = { ...entry!.detail.value, stale: true };
      });
    }
    entry.refs++;
    const e = entry;
    let closed = false;
    const handleClosed = signal(false);
    let watchingWork = false;
    const setWorkActive = (active: boolean) => {
      if (closed || watchingWork === active) return;
      watchingWork = active;
      e.workRefs += active ? 1 : -1;
      if (active && e.workRefs === 1 && (!e.work.peek().value || e.work.peek().stale) && !e.paused && this.canRead()) void this.refresher.request(`work:${threadId}`);
    };
    const readable = () => !closed && !e.closed && !e.paused && !e.cancel.cancelled && this.entries.get(threadId) === e && this.canRead();
    const handle: ThreadHandle = {
      captureDetail: () => {
        const epoch = this.readQualificationEpoch;
        const cancel = e.cancel;
        const valid = () => readable() && epoch === this.readQualificationEpoch && cancel === e.cancel
          && e.detailOwnerEpoch === epoch && !e.detail.peek().stale && !e.detail.peek().error;
        const value = e.detail.peek().value;
        return value && valid() ? { value, isCurrent: valid } : undefined;
      },
      threadId,
      detail: e.detail,
      work: e.work,
      workBodies: e.workBodies,
      setWorkActive,
      definitions: e.definitions,
      observeDefinitions: () => {
        if (closed) return () => {};
        if (++e.definitionRefs === 1 && readable()) for (const kind of ["schedule", "service"] as const) {
          const state = e.definitions[kind].peek();
          if (!state.value || state.stale) void this.refresher.request(`${kind}:${threadId}`);
        }
        let observing = true;
        return () => {
          if (!observing) return;
          observing = false;
          if (--e.definitionRefs === 0) for (const rows of Object.values(e.definitions))
            rows.value = { ...rows.peek(), loading: false };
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
        if (e.closed || e.paused) return Promise.resolve({ ok: false, error: { kind: "cancelled", message: "thread is not being read" } });
        if (!this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW)) return Promise.resolve({ ok: false, error: { kind: "invalid_response", message: "owner does not advertise history.window" } });
        const epoch = e.live.epoch, readEpoch = this.readQualificationEpoch, hint = e.historyHint;
        const out = await this.operations.historyWindow({ thread_id: threadId, ...args }, { cancel });
        if (hint !== e.historyHint || closed || e.closed || e.paused || cancel.cancelled || epoch !== e.live.epoch || readEpoch !== this.readQualificationEpoch || !this.canRead()) {
          return { ok: false, error: { kind: "cancelled", message: "window owner changed" } };
        }
        if (out.ok && out.value.thread_id !== threadId) return { ok: false, error: { kind: "cancelled", message: "window Thread mismatch" } };
        return out;
      },
      cancelReads: () => batch(() => { e.live.advanceEpoch(); e.cancel.cancel(); }),
      refresh: () => { this.invalidateThreadReads(threadId); return this.requestThread(threadId); },
      pause: () => this.pauseEntry(e),
      resume: () => this.resumeEntry(e),
      close: () => {
        if (closed) return;
        closed = true;
        handleClosed.value = true;
        // setWorkActive normally rejects a closed handle; release its ownership directly.
        if (watchingWork) { watchingWork = false; e.workRefs--; }
        if (--e.refs === 0) {
          e.closed = true;
          e.live.discard("connection_closed");
          e.cancel.cancel();
          this.entries.delete(threadId);
          for (const lease of e.displayed.values()) lease.close();
          e.displayed.clear();
          this.pinRows();
          e.retained.clear();
          e.detail.value = { value: undefined, loading: false, stale: true, error: undefined };
          e.work.value = { value: undefined, loading: false, stale: true, error: undefined };
          this.retireWorkLabels(e);
          for (const resource of Object.values(e.definitions)) resource.value = { value: undefined, loading: false, stale: true, error: undefined };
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
      entry.paused = true;
      entry.work.value = { ...entry.work.peek(), stale: true, loading: false };
      for (const rows of Object.values(entry.definitions)) rows.value = { ...rows.peek(), stale: true, loading: false };
      entry.live.advanceEpoch();
      entry.cancel.cancel();
      this.scheduleWatch();
    });
  }

  /** A later read asks only for what's new, unless a first walk was cancelled before it finished. */
  private resumeEntry(entry: ThreadEntry): void {
    if (!entry.paused || entry.closed) return;
    batch(() => {
      entry.paused = false;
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
        if (f.config_changed) this.configChanged.value++;
        if (f.retention_changed) this.retentionChanged.value++;
        let replaceMain = false, replaceArchive = false;
        if (f.list) {
          this.listCacheWatch?.();
          if (!this.listRefs) this.markListsStale();
          else {
            const list = this.listPages.state.peek();
            replaceMain = listOnly || !list.loaded || list.loading || list.loadingMore;
            if (replaceMain) {
              this.listPages.cancel?.cancel();
              void this.requestList();
            }
            replaceArchive = this.replaceBandReads(listOnly);
          }
          this.listHint.value++;
          if (this.listRefs > 0) for (const pages of this.childPages.values()) {
            void this.refresher.requestFresh(`children:${pages.key}`);
          }
        }
        { const inboxIds = this.inboxThreadIdsSig.peek();
          const rows = f.list ? f.thread_ids : f.thread_ids.filter(id => this.entries.has(id) || inboxIds.includes(id));
          if (rows.length) void this.refreshThreadRows(rows, f.list, replaceMain, replaceArchive); }
        for (const id of f.thread_ids) {
          this.invalidateThreadReads(id);
          const entry = this.entries.get(id);
          if (entry) {
            entry.detailOwnerEpoch = -1;
            if (!entry.workRefs) entry.work.value = { ...entry.work.peek(), stale: true };
            if (!entry.definitionRefs) for (const rows of Object.values(entry.definitions)) rows.value = { ...rows.peek(), stale: true };
          }
          if (this.entries.has(id)) void this.requestThread(id);
        }
        break;
      }
      case "live":
        { const entry=this.entries.get(f.thread_id);
          entry?.live.apply(f); }
        break;
      case "attempt_end":
        this.entries.get(f.thread_id)?.live.end(f.attempt_id, f.outcome, f.output_limit);
        break;
      case "live_end": {
        const entry = this.entries.get(f.thread_id);
        if (!entry) break;
        entry.live.finish();
        if (entry.live.overflow.peek()) {
          this.invalidateThreadReads(f.thread_id);
          entry.historyTick.value++;
        }
        void this.requestThread(f.thread_id, false); // history ownership is reconciled separately
        break;
      }
    }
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
        this.link.stop();
        return;
      case "resync":
        batch(() => {
          this.session.value = next.state;
          this.markChildListsStale();
          this.listCacheWatch?.();
          this.refreshCoreWork();
          this.invalidateDeletePreviews();
          this.configChanged.value++;
          this.retentionChanged.value++;
          this.discardSessionPreviews("resync");
        });
        this.listHint.value++;
        break;
      case "closed":
        batch(() => {
          this.session.value = next.state;
          this.reads.clear();
          this.markSessionStale();
          this.markChildListsStale();
          this.discardSessionPreviews("connection_closed");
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
          if (next.unavailable) {
            this.markSessionStale();
            this.discardSessionPreviews("owner_unreachable");
          }
          if (next.restarted) this.discardSessionPreviews("owner_restarted");
        });
        if (!next.refreshTracked) return;
        break;
    }
    this.notifyHints();
    void this.resyncAll();
  }

  private clearSessionReads(): void {
    this.reads.clear();
    this.retireActiveWalk();
  }

  private discardSessionPreviews(reason: PreviewDiscardReason): void {
    this.clearSessionReads();
    for (const entry of this.entries.values()) {
      if (reason !== "resync") entry.live.advanceEpoch();
      entry.live.discard(reason);
    }
  }

  private markSessionStale(): void {
    for (const entry of this.entries.values()) this.retireWorkLabels(entry);
    this.markAllStale();
  }

  private retireOwnerIndex(): void {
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
      const d = e.detail.value;
      if (d.value !== undefined) e.detail.value = { ...d, stale: true };
      for (const rows of Object.values(e.definitions)) rows.value = { ...rows.peek(), stale: true, loading: false };
      const w = e.work.value;
      if (w.value !== undefined) e.work.value = { ...w, stale: true };
    }
  }

  // ---- subscription ----

  private watchDemand(): WatchDemand {
    return {
      unpaused: [...this.entries.values()].filter(entry => !entry.paused).map(entry => entry.id),
      hints: [...this.hintWatchers.keys()],
      list: this.listRefs > 0 || this.coreWorkScope !== undefined || this.listCacheWatch !== undefined,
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

  private requestDefinitions(id: string): Promise<void>[] {
    return [this.refresher.request(`schedule:${id}`), this.refresher.request(`service:${id}`)];
  }

  private requestThread(id: string, history = true): Promise<void> {
    if (this.entries.get(id)?.paused) return Promise.resolve();
    const readWindow = history && this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW);
    return Promise.all([this.refresher.request(`thread:${id}`), ...(readWindow ? [this.refresher.request(`history:${id}`)] : []), ...(this.entries.get(id)?.workRefs ? [this.refresher.request(`work:${id}`)] : []), ...(this.entries.get(id)?.definitionRefs ? this.requestDefinitions(id) : [])]).then(
      () => undefined,
    );
  }

  private async read(key: string, onSent: () => void): Promise<void> {
    const epoch = this.readQualificationEpoch;
    await this.readKey(key, onSent);
    // A queued read revoked by an owner change or resync runs once more.
    if (shouldRequalifyRead(this.session.peek(), epoch, this.link.connection.peek() === "open")) void this.refresher.requestFresh(key);
  }

  private async readKey(key: string, onSent: () => void): Promise<void> {
    if (key === "core-work") return this.readCoreWork(onSent);
    if (key === "inbox-rows") return this.readInboxRows();
    if (key === "open-rows") { await this.refreshActiveRows([...this.entries.keys()], this.readQualificationEpoch); return; }
    if (key === "pinned") return this.readPinned(onSent);
    if (key === "active") return this.readActive(onSent);
    if (key === "archive") return this.readList(this.archivePages, onSent);
    if (key.startsWith("children:")) {
      const pages = this.childPages.get(key.slice("children:".length));
      if (pages) return this.readList(pages, onSent);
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
      const epoch = this.readQualificationEpoch;
      const cancel = entry.cancel;
      const valid = () => entry.definitionRefs > 0 && !entry.closed && !entry.paused && !cancel.cancelled && entry.cancel === cancel && epoch === this.readQualificationEpoch && this.canRead();
      if (!valid()) return;
      const rows = entry.definitions[kind];
      rows.value = { ...rows.peek(), loading: true };
      const lease = new ReadLease();
      const off = cancel.add(() => lease.close());
      const out = await this.operations.definitions(kind, entry.id, { onSent, cancel, retain: { scope: entry.id, lease } });
      off();
      if (!valid() || !out.ok) lease.close();
      if (!valid()) return;
      if (out.ok) entry.display(kind, lease);
      rows.value = out.ok
        ? { value: out.value, loading: false, stale: false, error: undefined }
        : { ...rows.peek(), loading: false, stale: true, error: out.error };
      return;
    }
    if (kind === "work") return this.readWork(entry, onSent);
    if (kind !== "history" || !this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW)) return;
    entry.historyTick.value++; // notification only; positional reads own history admission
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
    const cancel = this.pinnedCancel = new Cancel(), lease = new ReadLease();
    const off = cancel.add(() => lease.close());
    const args = listArgs({ ...filter, archived: "include", tags: [...(filter.tags ?? []), "pin"] });
    const generation = this.listFactGeneration;
    const receipt = { request: this.pinnedRequest = ++this.indexReadSequence, epoch, filter };
    const pending = this.beginIndexCut(epoch, generation, cancel);
    let cursor: string | undefined;
    const seen = new Set<string>();
    try {
      do {
        if (cursor !== undefined) seen.add(cursor);
        const out = await this.operations.threadList({ ...args, ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });

        const page = nextListPage(receipt, { request: this.pinnedRequest, epoch: this.readQualificationEpoch,
          filter: this.bandFilter(), leased: !cancel.cancelled }, seen, out);
        if (page.kind !== "page") {
          if (page.kind === "refused") this.pinnedErrorSig.value = page.error;
          return;
        }
        cursor = page.cursor;
        this.collectIndexPage(pending.cut, page.rows);
      } while (cursor !== undefined);
      const qualified = !pending.cut.disqualified && qualifiedRows(pending.cut.members);
      if (!qualified) { this.pinnedErrorSig.value = INDEX_RETENTION_REFUSAL; return; }
      const cut = settleCut(this.pinnedCut.peek(), filter, qualified.rows, "replace", undefined, true, qualified.exactRows);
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

  private async readList(target: ListPages, onSent?: () => void, shapeOnly = false, append?: string): Promise<void> {
    const main = target === this.listPages;
    const applied = () => target.parentId ? {} : main ? this.filterSig.peek() : this.bandFilter();
    const filter = applied(), epoch = this.readQualificationEpoch, generation = this.listFactGeneration;
    if (!this.listRefs || !filter || target.parentId && this.childPages.get(target.key!) !== target) return;
    target.cancel?.cancel();
    const previous = target.state.peek();
    const { sameScope, moreFor, shape, limit, pending } = startList(previous, filter, target.depth, target.moreFor, shapeOnly, append);
    target.moreFor = moreFor;
    const cancel = target.cancel = new Cancel();
    const receipt = { request: target.request = ++this.indexReadSequence, epoch, filter };
    const pages: ReadLease[] = [];
    const off = cancel.add(() => { for (const page of pages) page.close(); });
    target.state.value = pending;
    if (target.parentId) this.publishChildLists();
    const observation = this.beginIndexCut(epoch, generation, cancel);
    let cursor = append, depth = 0;
    const seen = new Set<string>();
    try {
      for (; depth < limit; depth++) {
        if (cursor !== undefined) seen.add(cursor);
        const lease = new ReadLease();
        pages.push(lease);
        const args = target.args(filter);
        const out = await this.operations.threadList({ ...args, ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });

        const attached = !target.parentId || this.childPages.get(target.key!) === target;
        const page = nextListPage(receipt, { request: target.request, epoch: this.readQualificationEpoch,
          filter: applied(), leased: this.listRefs > 0 && attached && !cancel.cancelled,
          child: target.parentId ? { key: target.key!, attached, cancelled: cancel.cancelled, readable: this.canRead(),
            state: target.state.peek(), previousLoaded: previous.loaded } : undefined }, seen, out);
        if (page.kind === "obsolete") return;
        if (page.kind === "requalifyChild") {
          target.state.value = page.state;
          this.publishChildLists();
          if (page.requestFresh) void this.refresher.requestFresh(page.requestFresh);
          return;
        }
        if (page.kind !== "page") {
          if (page.kind === "refused") {
            target.moreFor = undefined;
            this.finishChildMore(target);
          }
          target.state.value = failList(target.state.peek(), page.kind === "refused" ? page.error : undefined);
          if (target.parentId) this.publishChildLists();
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
        if (target.parentId) this.publishChildLists();
        return;
      }
      const cut = settleCut(target.state.peek(), filter, qualified.rows, append ? "append" : shape ? "shape" : "replace", cursor, !!target.parentId, qualified.exactRows);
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
        if (target.parentId) this.publishChildLists();
        for (const old of replaced) old.close();
      });
      if (main && (!sameScope || !previous.loaded)) {
        void this.refresher.requestFresh("archive");
        if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) void this.refresher.requestFresh("pinned");
      }
    } finally { observation.close(); off(); for (const page of pages) page.close(); }
  }

  private async readDetail(entry: ThreadEntry, onSent: () => void): Promise<void> {
    const epoch = this.readQualificationEpoch;
    const cancel = entry.cancel;
    entry.detail.value = { ...entry.detail.value, loading: true };
    const lease = new ReadLease();
    const off = cancel.add(() => lease.close());
    const out = await this.operations.threadGet(entry.id, { onSent, cancel, retain: { scope: entry.id, lease } });
    off();
    const current = !entry.closed && epoch === this.readQualificationEpoch && cancel === entry.cancel && !cancel.cancelled;
    if (!current || !out.ok) lease.close();
    if (!current) return;
    const cur = entry.detail.peek();
    if (!out.ok && out.error.kind === "cancelled") {
      entry.detail.value = { ...cur, loading: false };
      return;
    }
    if (out.ok) entry.display("detail", lease);
    if (out.ok) entry.detailOwnerEpoch = epoch;
    entry.detail.value = out.ok
      ? { value: out.value, loading: false, stale: false, error: undefined }
      : { ...cur, loading: false, stale: cur.value !== undefined, error: out.error };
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
    if (listChanged && !archiveReplaced && archiveMayChange && this.listRefs > 0) void this.refresher.requestFresh("archive");
    return admitted && out.value.next_cursor === undefined;
  }

  private retireWorkLabels(entry: ThreadEntry): void {
    entry.workLabel.value?.retire();
    entry.workLabel.value = undefined;
  }

  /** ADR-C1: one status resolver; bounded body reads enrich labels separately. */
  private async readWork(entry: ThreadEntry, onSent: () => void): Promise<void> {
    if (entry.workRefs === 0 || entry.paused) return;
    const cancel = entry.cancel; const epoch = entry.live.epoch;
    const generation = ++entry.workGen; const owner = this.owner.peek();
    const valid = () => generation === entry.workGen && owner === this.owner.peek() && !entry.closed && !entry.paused && entry.workRefs > 0 && entry.cancel === cancel && !cancel.cancelled && epoch === entry.live.epoch && this.canRead();
    entry.work.value = { ...entry.work.value, loading: true };
    if (!valid()) return;
    const lease = new ReadLease();
    const detachStatus = cancel.add(() => lease.close());
    let accepted = false;
    try {
      const out = await this.operations.threadWork(entry.id, { onSent, cancel, retain: { scope: entry.id, lease } });
      if (!valid() || !out.ok) {
        if (valid() && !out.ok && out.error.kind !== "cancelled") {
          const cur = entry.work.value;
          entry.work.value = { ...cur, loading: false, stale: cur.value !== undefined, error: out.error };
        }
        return;
      }

      const ids = out.value.items.filter(item => item.kind === "message" && item.message_id && ["accepted", "held"].includes(item.state))
        .slice(0, 8).map(item => item.message_id!);
      const observation = ids.length ? new WorkLabelObservation(out.value) : undefined;
      batch(() => {
        entry.display("work", lease);
        this.retireWorkLabels(entry);
        entry.work.value = { value: out.value, loading: false, stale: false, error: undefined };
        entry.workLabel.value = observation;
      });
      accepted = true;
      if (observation) {
        observation.attach(cancel.add(() => observation.retire()));
        void this.readWorkBodies(entry, observation, ids, owner);
      }
    } finally {
      detachStatus();
      if (!accepted && entry.displayed.get("work") !== lease) lease.close();
    }
  }

  private async readWorkBodies(
    entry: ThreadEntry,
    observation: WorkLabelObservation,
    ids: readonly string[],
    owner: OwnerView,
  ): Promise<void> {
    const current = () => observation.reading
      && entry.workLabel.peek() === observation
      && entry.work.peek().value === observation.cut
      && this.entries.get(entry.id) === entry
      && !entry.closed && !entry.paused
      && owner === this.owner.peek()
      && this.canRead();
    const bodies = await Promise.all(ids.map(async id => {
      if (!current()) return [id, undefined] as const;
      const out = await this.operations.historyGet({ node_id: id, limit_bytes: 1024 }, {
        cancel: observation.cancel,
        retain: { scope: entry.id, lease: observation.lease },
      });
      return [id, out.ok && out.value.kind === "user" ? out.value.text : undefined] as const;
    }));
    if (!current()) {
      if (entry.workLabel.peek() === observation) this.retireWorkLabels(entry);
      return;
    }
    const labels = new Map<string, string>();
    for (const [id, text] of bodies) if (text !== undefined) labels.set(id, text);
    observation.settle(labels);
  }


}

function canLoadMore(pages: ListPages): boolean {
  const cur = pages.state.value;
  return cur.nextCursor !== undefined;
}

function listArgs(filter: ListFilter): ThreadListArgs {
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
