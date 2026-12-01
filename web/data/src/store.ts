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
import { Cancel, ownerReadKey, Operations, THREAD_WORK_STATES } from "./operations";
import { isActiveThreadActivity } from "./activity";

import type {
  HistoryItem,
  HistoryWindowArgs,
  HistoryWindowResult,
  OwnerState,
  LauncherState,
  StartupStage,
  ThreadDetails,
  ThreadListArgs,
  ThreadSummary,
  WorkItem,
  Page,
} from "./protocol";
import { Refresher } from "./refresher";
import type { Transport } from "./transport";

/** Bridge wire bound for simultaneously watched IDs; not a retained snapshot limit. */
export const MAX_WATCHED_THREADS = 64;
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

export interface PagedState<T> {
  items: T[];
  nextCursor: string | undefined;
  /** At least one successful read happened. */
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  stale: boolean;
  error: OpError | undefined;
}

export type ListFilter = Pick<ThreadListArgs, "query" | "archived" | "awaiting" | "tags" | "cwd">;


interface ThreadListState extends PagedState<string> {
  /** Filter that produced the published rows and cursor, not the pending request. */
  filter?: Readonly<ListFilter>;
}

/** One paged `thread.list` read into the row cache: the sidebar's All list or its Archive band. */
interface ListPages {
  depth: number;
  moreFor?: Readonly<ListFilter>;
  displayed: ReadLease[];
  readonly state: Signal<ThreadListState>;
  cancel: Cancel | undefined;
  readonly args: (filter: ListFilter) => ThreadListArgs;
}

export type OwnerView = { state: "unknown" } | OwnerState;

export interface HintWatch extends Handle { cool(): void }

export interface Handle {
  close(): void;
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

type WorkObservation = { instance: string; order: number; page: Page<WorkItem> };
type CoreWorkCut = { instance: string; order: number; pages: readonly Page<WorkItem>[] };

export const coreWorkKey = (row: WorkItem) => `${row.kind}:${row.id}`;
const isCoreWork = (row: WorkItem) => row.kind === "run" || row.kind === "shell";
const threadWorkStates = new Set<string>(THREAD_WORK_STATES);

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
  workObservation?: WorkObservation;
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

/** Keeps the first seen of each Thread, in order, within the bound. */
function mergeRows(first: readonly ThreadSummary[], then: readonly ThreadSummary[]): ThreadSummary[] {
  const seen = new Set<string>();
  const out: ThreadSummary[] = [];
  for (const row of [...first, ...then]) {
    if (seen.has(row.thread_id)) continue;
    seen.add(row.thread_id);
    out.push(row);
  }
  return out;
}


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

  private readonly desktopSig = signal(false);
  readonly desktop: ReadonlySignal<boolean> = this.desktopSig;
  readonly launcher = signal<LauncherState | null>(null);
  readonly managedInstance = computed(() => this.launcher.value?.instance_id ?? null);
  readonly startupStage = signal<StartupStage | null>(null);
  readonly coreManagement = signal(false);
  private coreStatusRefs = 0;
  private coreWorkScope?: { instance: string; cancel: Cancel };
  private workOrder = 0;
  private readonly coreWorkCut = signal<CoreWorkCut>();
  private readonly coreWorkError = signal<string>();
  // Overlap is bounded by the accepted owner cut, and never adds coverage.
  private readonly coreWorkOverlap = signal<ReadonlyMap<string, WorkItem | null>>(new Map());
  readonly coreWork = computed(() => {
    const cut = this.coreWorkCut.value;
    const error = this.coreWorkError.value;
    if (!cut) return { error };
    const overlap = this.coreWorkOverlap.value;
    const rows: WorkItem[] = [];
    const seen = new Set<string>();
    for (const page of cut.pages) for (const row of page.items) {
      if (!isCoreWork(row)) continue;
      const key = coreWorkKey(row);
      if (seen.has(key)) continue;
      seen.add(key);
      const latest = overlap.has(key) ? overlap.get(key) : row;
      if (latest) rows.push(latest);
    }
    return { error, snapshot: { instance: cut.instance, rows, complete: !cut.pages.at(-1)?.next_cursor } };
  });

  private stopCoreWorkWatch?: () => void;
  watchCoreStatus(): Handle {
    if (++this.coreStatusRefs === 1) {
      const instance = computed(() => {
        const owner = this.ownerSig.value;
        return this.coreManagement.value && owner.state === "connected" ? owner.info.instance_id : undefined;
      });
      this.stopCoreWorkWatch = effect(() => {
        const id = instance.value;
        untracked(() => {
          this.retireCoreWork();
          if (id) {
            this.coreWorkScope = { instance: id, cancel: new Cancel() };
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

  refreshCoreWork(): void {
    if (this.coreWorkScope) void this.refresher.requestFresh("core-work");
  }

  private retireCoreWork(): void {
    this.coreWorkScope?.cancel.cancel();
    this.coreWorkScope = undefined;
    batch(() => {
      this.coreWorkCut.value = undefined;
      this.coreWorkError.value = undefined;
      this.coreWorkOverlap.value = new Map();
    });
  }

  private applyCoreWorkOverlap(cut: CoreWorkCut, overlap: Map<string, WorkItem | null>, threadId: string, observation: WorkObservation): void {
    if (observation.instance !== cut.instance || observation.order <= cut.order) return;
    const byKey = new Map(observation.page.items.filter(isCoreWork).map(row => [coreWorkKey(row), row]));
    for (const page of cut.pages) for (const row of page.items) {
      if (row.thread_id !== threadId || !isCoreWork(row)) continue;
      const key = coreWorkKey(row);
      const latest = byKey.get(key);
      // Missing IDs are evidence only in an exhausted Thread page with the same state scope.
      if (latest) overlap.set(key, { ...latest, thread_title: latest.thread_title ?? row.thread_title });
      else if (!observation.page.next_cursor && threadWorkStates.has(row.state)) overlap.set(key, null);
    }
  }

  private async readCoreWork(onSent: () => void): Promise<void> {
    const scope = this.coreWorkScope;
    const owner = this.ownerSig.peek();
    if (!scope || owner.state !== "connected" || owner.info.instance_id !== scope.instance || !this.canRead()) return;
    const valid = () => this.coreWorkScope === scope && !scope.cancel.cancelled && this.canRead();
    const order = ++this.workOrder;
    const pages: Page<WorkItem>[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    onSent();
    for (let index = 0; index < 4; index++) {
      const out = await this.operations.coreStatus(scope.instance, cursor, { cancel: scope.cancel });
      if (!valid()) return;
      if (!out.ok) {
        this.coreWorkError.value = out.error.message;
        return;
      }
      pages.push(out.value);
      cursor = out.value.next_cursor;
      if (!cursor || cursors.has(cursor)) break;
      cursors.add(cursor);
    }
    const cut = { instance: scope.instance, order, pages };
    const overlap = new Map<string, WorkItem | null>();
    for (const entry of this.entries.values()) {
      if (entry.workObservation) this.applyCoreWorkOverlap(cut, overlap, entry.id, entry.workObservation);
    }
    batch(() => {
      this.coreWorkCut.value = cut;
      this.coreWorkOverlap.value = overlap;
      this.coreWorkError.value = undefined;
    });
  }
  private readonly desktopDiagnosticSig = signal<string | null>(null);
  readonly desktopDiagnostic: ReadonlySignal<string | null> = this.desktopDiagnosticSig;

  private readonly ownerSig = signal<OwnerView>({ state: "unknown" });
  private readonly bridgeVersionSig = signal<string | undefined>(undefined);
  private readonly listenSig = signal<string | undefined>(undefined);
  private readonly dataDirSig = signal<string | undefined>(undefined);
  private readonly invalidSig = signal<{ count: number; last: string | undefined }>({ count: 0, last: undefined });
  private readonly bridgeErrorSig = signal<{ code: string; message: string } | undefined>(undefined);
  private readonly listSig = signal<ThreadListState>(emptyPaged());
  private readonly listPages: ListPages = { state: this.listSig, depth: 1, displayed: [], cancel: undefined, args: listArgs };
  /** The Archive band: the same filter with `archived: "only"`, in pages like the list. */
  private readonly archivePages: ListPages = { state: signal<ThreadListState>(emptyPaged()), depth: 1, displayed: [], cancel: undefined, args: filter => listArgs({ ...filter, archived: "only" }) };
  private readonly retainedRows: RetainedMap<string, ThreadSummary>;
  private nextListRead?: "shape" | "full";
  private listCacheWatch?: () => void;
  private readonly threadRowsSig = signal<ReadonlyMap<string, ThreadSummary>>(new Map());
  private pinnedDisplay?: ReadLease;
  private pinnedCancel?: Cancel;
  private readonly pinnedThreadIdsSig = signal<readonly string[]>([]);
  private readonly pinnedErrorSig = signal<OpError | undefined>(undefined);
  private activeIdHold?: RetainedReservation;
  private activeWalk?: {
    epoch: number;
    source: number;
    cursor?: string;
    seen: Set<string>;
    cursorBytes: number;
    retryable: boolean;
    published: boolean;
  };
  private readonly inboxTitleSources = signal<ReadonlySet<() => Iterable<string>>>(new Set());
  private stopInboxTitles?: () => void;
  private inboxIdHold?: RetainedReservation;
  private readonly activePartialSig = signal(false);
  readonly activePartial: ReadonlySignal<boolean> = this.activePartialSig;
  private readonly activeThreadIdsSig = signal<readonly string[]>([]);
  private readonly inboxThreadIdsSig = signal<readonly string[]>([]);
  private readonly filterSig = signal<ListFilter>({});
  private listRefs = 0;
  private entries = new Map<string, ThreadEntry>();
  private watchQueued = false;
  private watchKey?: string;
  private readonly deletionHint = signal<{ ids?: readonly string[] }>({});
  /** A hint without IDs invalidates every open deletion preview. */
  readonly deletePreviewHint: ReadonlySignal<{ ids?: readonly string[] }> = this.deletionHint;
  readonly listHint = signal(0);
  readonly configChanged = signal(0);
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
  readonly threadList: ReadonlySignal<PagedState<ThreadSummary> & { filter?: Readonly<ListFilter> }>;
  readonly threadRows: ReadonlySignal<ReadonlyMap<string, ThreadSummary>>;
  readonly pinnedThreads: ReadonlySignal<readonly ThreadSummary[]>;
  readonly listThreadIds: ReadonlySignal<readonly string[]>;
  readonly threadListMeta: ReadonlySignal<Omit<ThreadListState, "items">>;
  readonly pinnedThreadIds: ReadonlySignal<readonly string[]>;
  readonly pinnedError: ReadonlySignal<OpError | undefined>;
  /** Archived Threads for the sidebar's Archive band (`thread.list` with `archived: "only"`). */
  readonly archivedList: ReadonlySignal<PagedState<ThreadSummary> & { filter?: Readonly<ListFilter> }>;
  readonly archivedThreadIds: ReadonlySignal<readonly string[]>;
  readonly activeThreadIds: ReadonlySignal<readonly string[]>;
  readonly inboxThreadIds: ReadonlySignal<readonly string[]>;
  readonly listFilter: ReadonlySignal<ListFilter>;

  readonly retainedBudget: RetainedBudget;
  readonly reads: ReadCache;

  constructor(options: DataOptions) {
    this.retainedBudget = options.retainedBudget;
    this.reads = new ReadCache(this.retainedBudget, (scope, invalidate) => {
      if (scope !== LIST_READ_SCOPE) return this.watchHints(scope, invalidate);
      this.listCacheWatch = invalidate;
      this.scheduleWatch();
      return { cool() {}, close: () => { this.listCacheWatch = undefined; this.scheduleWatch(); } };
    });
    this.retainedRows = new RetainedMap(this.retainedBudget, id => {
      const next = new Map(this.threadRowsSig.peek());
      next.delete(id);
      this.threadRowsSig.value = next;
      for (const { state } of [this.listPages, this.archivePages]) {
        const current = state.peek();
        if (current.items.includes(id)) state.value = { ...current, items: current.items.filter(item => item !== id), stale: true };
      }
      const pinned = this.pinnedThreadIdsSig.peek();
      if (pinned.includes(id)) this.pinnedThreadIdsSig.value = pinned.filter(item => item !== id);
    }, true);
    this.link = new Link(options.transport);
    this.schedule = options.schedule ?? microtaskSchedule;
    const newId = options.newId ?? defaultNewId;
    this.operations = new Operations(this.link, newId, () => this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW), this.reads);
    this.refresher = new Refresher((key, onSent) => this.read(key, onSent));
    this.connection = this.link.connection;
    this.failedAttempts = this.link.failedAttempts;
    this.owner = this.ownerSig;
    this.capabilities = computed(() => {
      const o = this.ownerSig.value;
      return o.state === "connected" ? o.info.capabilities : [];
    });
    this.bridgeVersion = this.bridgeVersionSig;
    this.dataDir = this.dataDirSig;
    this.listen = this.listenSig;
    this.invalidFrames = this.invalidSig;
    this.bridgeError = this.bridgeErrorSig;
    const rowsOf = (state: ThreadListState) => ({ ...state, items: state.items.flatMap(id => { const row = this.threadRowsSig.value.get(id); return row ? [row] : []; }) });
    this.threadList = computed(() => rowsOf(this.listSig.value));
    this.archivedList = computed(() => rowsOf(this.archivePages.state.value));
    this.archivedThreadIds = computed(() => this.archivePages.state.value.items);
    this.threadRows = this.threadRowsSig;
    this.pinnedThreads = computed(() => this.pinnedThreadIdsSig.value.flatMap(id => { const row = this.threadRowsSig.value.get(id); return row ? [row] : []; }));
    this.listThreadIds = computed(() => this.listSig.value.items);
    this.threadListMeta = computed(() => { const { items: _ids, ...meta } = this.listSig.value; return meta; });
    this.pinnedThreadIds = this.pinnedThreadIdsSig;
    this.pinnedError = this.pinnedErrorSig;
    this.activeThreadIds = this.activeThreadIdsSig;
    this.inboxThreadIds = this.inboxThreadIdsSig;
    this.listFilter = this.filterSig;
    this.link.subscribe((e) => this.onEvent(e));
  }

  start(): void {
    this.link.start();
  }
  stop(): void {
    ++this.readQualificationEpoch;
    this.reads.clear();
    this.link.stop();
  }

  private admitWatch(id: string): boolean {
    const ids = new Set([...this.entries.keys(), ...this.hintWatchers.keys()]);
    if (ids.has(id) || ids.size < MAX_WATCHED_THREADS) return true;
    for (const [thread, watchers] of this.hintWatchers) {
      if (this.entries.has(thread) || [...watchers.values()].some(active => active)) continue;
      this.hintWatchers.delete(thread);
      for (const notify of watchers.keys()) notify();
      this.scheduleWatch();
      return true;
    }
    return false;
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
          this.pinRows(); this.scheduleWatch();
        }
      },
    };
  }

  private retireList(target: ListPages): void {
    target.moreFor = undefined;
    target.cancel?.cancel();
    target.state.value = { ...emptyPaged(), filter: target.state.peek().filter };
    for (const lease of target.displayed.splice(0)) lease.close();
  }

  private retireBands(): void {
    this.retireList(this.archivePages);
    this.pinnedCancel?.cancel();
    this.pinnedThreadIdsSig.value = [];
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

  private readQualificationEpoch = 0;

  private onEvent(e: LinkEvent): void {
    switch (e.kind) {
      case "open":
        ++this.readQualificationEpoch;
        this.reads.clear();
        this.watchKey = undefined;
        this.flushWatch(); // the bridge session starts with an empty subscription
        break;
      case "closed":
        ++this.readQualificationEpoch;
        this.reads.clear();
        batch(() => {
          this.desktopSig.value = false;
          this.desktopDiagnosticSig.value = null;
          this.launcher.value = null;
          this.startupStage.value = null;
          this.coreManagement.value = false;
          this.ownerSig.value = { state: "unknown" };
          for (const entry of this.entries.values()) this.retireWorkLabels(entry);
          this.markAllStale();
          this.discardAllPreviews("connection_closed");
        });
        break;
      case "invalid_frame":
        this.invalidSig.value = { count: this.invalidSig.value.count + 1, last: e.reason };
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
        this.invalidateDeletePreviews();
        this.desktopSig.value = f.desktop === true;
        this.coreManagement.value = f.core_management === true;
        this.bridgeVersionSig.value = f.bridge_version;
        this.dataDirSig.value = f.data_dir;
        this.listenSig.value = typeof f.listen === "string" ? f.listen : undefined;
        this.setOwner(f.owner);
        if (f.owner.state === "connected") { this.notifyHints(); void this.resyncAll(); }
        break;
      case "startup_stage":
        this.startupStage.value = f.stage;
        return;
      case "launcher_state":
        this.launcher.value = f.state;
        return;
      case "launcher_diagnostic":
        this.desktopDiagnosticSig.value = f.message;
        break;
      case "owner":
        this.invalidateDeletePreviews();
        batch(() => {
          this.setOwner(f.owner);
          if (f.event === "restarted") this.discardAllPreviews("owner_restarted");
        });
        if (f.event === "restarted") { this.notifyHints(); void this.resyncAll(); }
        break;
      case "resync":
        this.listCacheWatch?.();
        this.refreshCoreWork();
        this.invalidateDeletePreviews();
        this.configChanged.value++;
        this.discardAllPreviews("resync");
        this.listHint.value++;
        this.notifyHints();
        void this.resyncAll();
        break;
      case "changed":
        if (f.list || f.thread_ids.length) {
          const hadWalk = this.activeWalk !== undefined;
          this.activeWalk = undefined;
          this.refreshCoreWork();
          if (this.listRefs > 0 && (hadWalk || this.activePartialSig.peek())) void this.refresher.requestFresh("active");
        }
        if (f.thread_ids.length) this.deletionHint.value = { ids: f.thread_ids };
        // Hints are not data: re-read the saved facts. Untracked Threads are ignored.
        if (f.config_changed) this.configChanged.value++;
        let replaceMain = false, replaceArchive = false;
        if (f.list) {
          this.listCacheWatch?.();
          if (!this.listRefs) this.markListsStale();
          else {
            const list = this.listPages.state.peek(), listOnly = !f.thread_ids.length;
            replaceMain = listOnly || !list.loaded || list.loading || list.loadingMore;
            if (replaceMain) {
              this.listPages.cancel?.cancel();
              void this.requestList();
            }
            replaceArchive = this.replaceBandReads(listOnly);
          }
          this.listHint.value++;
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
      case "error":
        this.bridgeErrorSig.value = { code: f.error.code, message: f.error.message };
        break;
    }
  }

  private setOwner(owner: OwnerState): void {
    ++this.readQualificationEpoch;
    this.reads.clear();
    this.activeWalk = undefined;
    const previous = this.ownerSig.peek();
    if (previous.state === "connected" && owner.state === "connected" && previous.info.instance_id !== owner.info.instance_id) {
      this.discardAllPreviews("owner_restarted");
      for (const entry of this.entries.values()) this.retireWorkLabels(entry);
      this.retainedRows.clear();
      for (const target of [this.listPages, this.archivePages]) for (const lease of target.displayed.splice(0)) lease.close();
      this.pinnedCancel?.cancel();
      this.pinnedDisplay?.close(); this.pinnedDisplay = undefined;
      this.activeIdHold?.release(); this.activeIdHold = undefined;
      this.inboxIdHold?.release(); this.inboxIdHold = undefined;
      this.activePartialSig.value = false;
      this.threadRowsSig.value = new Map(); this.pinnedThreadIdsSig.value = []; this.pinnedErrorSig.value = undefined; this.activeThreadIdsSig.value = []; this.inboxThreadIdsSig.value = [];
    }
    this.ownerSig.value = owner;
    if (owner.state === "unreachable") {
      for (const entry of this.entries.values()) this.retireWorkLabels(entry);
      this.markAllStale();
      this.discardAllPreviews("owner_unreachable");
    }
  }

  private admitRows(rows: readonly ThreadSummary[]): void {
    const changed = new Map<string, ThreadSummary>();
    for (const row of rows) {
      const id = row.thread_id;
      if (sameRow(this.retainedRows.peek(id), row)) this.retainedRows.touch(id);
      else if (this.retainedRows.set(id, row, rowBytes(row))) changed.set(id, row);
    }
    if (!changed.size) return;
    const next = new Map(this.threadRowsSig.peek());
    for (const [id, row] of changed) if (this.retainedRows.peek(id) === row) next.set(id, row);
    this.threadRowsSig.value = next;
  }

  private pinRows(): void {
    const held = new Set([...this.entries.keys(), ...this.activeThreadIdsSig.peek(), ...this.inboxThreadIdsSig.peek()]);
    if (this.listRefs > 0) for (const id of [...this.listSig.peek().items, ...this.archivePages.state.peek().items, ...this.pinnedThreadIdsSig.peek()]) held.add(id);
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

  private discardAllPreviews(reason: PreviewDiscardReason): void {
    // Revoke every old read before any synchronous clear/discard observer can run.
    batch(() => {
      ++this.readQualificationEpoch;
      this.reads.clear();
      this.activeWalk = undefined;
      for (const e of this.entries.values()) {
        if (reason !== "resync") e.live.advanceEpoch();
        e.live.discard(reason);
      }
    });
  }

  // ---- subscription ----

  private scheduleWatch(): void {
    if (this.watchQueued) return;
    this.watchQueued = true;
    void Promise.resolve().then(() => {
      this.watchQueued = false;
      this.flushWatch();
    });
  }

  private flushWatch(): void {
    const watched = [...new Set([...this.entries.values()].filter((e) => !e.paused).map((e) => e.id).concat([...this.hintWatchers.keys()]))];
    const list = this.listRefs > 0 || this.coreWorkScope !== undefined || this.listCacheWatch !== undefined;
    const key = JSON.stringify([watched, list]);
    if (key === this.watchKey) return;
    this.watchKey = key;
    this.link.watch(watched, list);
  }

  // ---- reads ----

  private canRead(): boolean {
    return this.link.connection.value === "open" && this.ownerSig.value.state === "connected";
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
    if (epoch !== this.readQualificationEpoch && this.canRead()) void this.refresher.requestFresh(key);
  }

  private async readKey(key: string, onSent: () => void): Promise<void> {
    if (key === "core-work") return this.readCoreWork(onSent);
    if (key === "inbox-rows") return this.readInboxRows();
    if (key === "open-rows") return this.refreshActiveRows([...this.entries.keys()], this.readQualificationEpoch);
    if (key === "pinned") return this.readPinned(onSent);
    if (key === "active") return this.readActive(onSent);
    if (key === "archive") return this.readList(this.archivePages, onSent);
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
    for (const id of ids) bytes += 48 + retainedStringBytes(id);
    return bytes;
  }

  private publishActiveIds(ids: readonly string[], cursorBytes = 0): void {
    if (!cursorBytes && !this.activeWalk && sameIds(ids, this.activeThreadIdsSig.peek())) return;
    const bytes = this.idBytes(ids) + cursorBytes;
    if (this.activeIdHold) this.activeIdHold.resize(bytes);
    else this.activeIdHold = this.retainedBudget.reserve(bytes, () => {}, true);
    this.activeThreadIdsSig.value = ids;
  }

  private async readActive(onSent: () => void): Promise<void> {
    if (!this.canRead()) return;
    const epoch = this.readQualificationEpoch;
    const previous = this.activeWalk;
    const resume = previous?.epoch === epoch && previous.retryable;
    const walk = resume ? previous : { epoch, source: 0, seen: new Set<string>(), cursorBytes: 0, retryable: true, published: false };
    this.activeWalk = walk;
    let ids = resume && walk.published ? this.activeThreadIdsSig.peek() : [];
    const sources = [undefined, "failed", "recovery_wait"] as const;
    for (; walk.source < sources.length;) {
      const state = sources[walk.source];
      const cursor = walk.cursor;
      const out = state === undefined
        ? await this.operations.activeStatus(cursor, { onSent })
        : await this.operations.threadList({ state, archived: "include", limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) }, { onSent });
      if (epoch !== this.readQualificationEpoch || this.activeWalk !== walk) return;
      if (!out.ok) {
        walk.retryable = !(out.error.kind === "owner" && out.error.code === "cursor_expired");
        this.activePartialSig.value = true;
        return;
      }
      const next = out.value.next_cursor;
      if (next !== undefined && walk.seen.has(next)) {
        walk.retryable = false;
        this.activePartialSig.value = true;
        return;
      }
      const page = out.value.items.flatMap(item => "activity" in item || ("kind" in item && item.kind === "run" && ["running", "waiting", "recovery_wait"].includes(item.state)) ? [item.thread_id] : []);
      const merged = [...new Set([...ids, ...page])];
      const cursorBytes = next === undefined ? 0 : walk.cursorBytes + retainedStringBytes(next);
      batch(() => { this.publishActiveIds(merged, cursorBytes); this.pinRows(); });
      ids = merged;
      walk.published = true;
      walk.cursor = next;
      walk.cursorBytes = cursorBytes;
      if (next !== undefined) walk.seen.add(next);
      else {
        walk.seen.clear();
        walk.source++;
      }
    }
    const active = [...new Set([...ids, ...this.activeThreadIdsSig.peek().filter(id => {
      const row = this.threadRowsSig.peek().get(id);
      return row !== undefined && isActiveSummary(row);
    })])];
    batch(() => {
      this.publishActiveIds(active);
      this.activePartialSig.value = false;
      this.activeWalk = undefined;
      this.pinRows();
    });
    await this.refreshActiveRows(this.activeThreadIdsSig.peek(), epoch);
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

  private async refreshActiveRows(ids: readonly string[], epoch: number): Promise<void> {
    for (let i = 0; i < ids.length; i += PAGE_LIMIT) {
      if (epoch !== this.readQualificationEpoch) return;
      await this.refreshThreadRows(ids.slice(i, i + PAGE_LIMIT), false);
      if (epoch !== this.readQualificationEpoch) return;
    }
  }

  private bandFilter(): Readonly<ListFilter> | undefined {
    const filter = this.listPages.state.peek().filter;
    return this.listRefs && this.listPages.state.peek().loaded ? filter : undefined;
  }

  private async readPinned(onSent: () => void): Promise<void> {
    const filter = this.bandFilter(), epoch = this.readQualificationEpoch;
    if (!filter || !this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) return;
    this.pinnedCancel?.cancel();
    const cancel = this.pinnedCancel = new Cancel(), lease = new ReadLease();
    const off = cancel.add(() => lease.close());
    const args = listArgs({ ...filter, archived: "include", tags: [...(filter.tags ?? []), "pin"] });
    let rows: ThreadSummary[] = [], cursor: string | undefined;
    const seen = new Set<string>();
    try {
      do {
        if (cursor !== undefined) seen.add(cursor);
        const out = await this.operations.threadList({ ...args, ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });
        if (cancel.cancelled || epoch !== this.readQualificationEpoch || filter !== this.bandFilter()) return;
        if (!out.ok) { if (out.error.kind !== "cancelled") this.pinnedErrorSig.value = out.error; return; }
        cursor = out.value.next_cursor;
        if (cursor !== undefined && seen.has(cursor)) {
          this.pinnedErrorSig.value = { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" };
          return;
        }
        rows = mergeRows(rows, out.value.items);
      } while (cursor !== undefined);
      batch(() => {
        const prior = this.pinnedDisplay;
        this.pinnedDisplay = lease;
        const ids = rows.map(row => row.thread_id);
        if (!sameIds(ids, this.pinnedThreadIdsSig.peek())) this.pinnedThreadIdsSig.value = ids;
        this.pinnedErrorSig.value = undefined;
        this.pinRows();
        this.admitRows(rows);
        prior?.close();
      });
    } finally { off(); if (this.pinnedDisplay !== lease) lease.close(); }
  }

  private async readList(target: ListPages, onSent?: () => void, shapeOnly = false, append?: string): Promise<void> {
    const main = target === this.listPages;
    const applied = () => main ? this.filterSig.peek() : this.bandFilter();
    const filter = applied(), epoch = this.readQualificationEpoch;
    if (!this.listRefs || !filter) return;
    target.cancel?.cancel();
    const previous = target.state.peek(), sameScope = previous.filter === filter;
    if (target.moreFor !== filter) target.moreFor = undefined;
    const more = target.moreFor === filter;
    const shape = shapeOnly && sameScope && previous.loaded && !more;
    const limit = append || shape || !sameScope ? 1 : target.depth + Number(more);
    const cancel = target.cancel = new Cancel();
    const pages: ReadLease[] = [];
    const off = cancel.add(() => { for (const page of pages) page.close(); });
    const current = () => this.listRefs > 0 && target.cancel === cancel && filter === applied() && epoch === this.readQualificationEpoch && !cancel.cancelled;
    target.state.value = { ...previous, loading: !append, loadingMore: !!append };
    let items: ThreadSummary[] = [], cursor = append, depth = 0;
    const seen = new Set<string>();
    try {
      for (; depth < limit; depth++) {
        if (cursor !== undefined) seen.add(cursor);
        const lease = new ReadLease();
        pages.push(lease);
        const out = await this.operations.threadList({ ...target.args(filter), ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });
        if (!current()) return;
        cursor = out.ok ? out.value.next_cursor : undefined;
        if (!out.ok || cursor !== undefined && seen.has(cursor)) {
          if (out.ok || out.error.kind !== "cancelled") target.moreFor = undefined;
          target.state.value = { ...previous, loading: false, loadingMore: false, stale: previous.loaded,
            error: out.ok ? { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" } : out.error.kind === "cancelled" ? undefined : out.error };
          return;
        }
        items = mergeRows(items, out.value.items);
        if (cursor === undefined) { depth++; break; }
      }
      batch(() => {
        const index = append ? target.displayed.length : 0;
        const replaced = target.displayed.splice(index, append ? 0 : shape ? 1 : target.displayed.length, ...pages);
        pages.length = 0;
        target.moreFor = undefined;
        if (!shape) target.depth = append ? target.depth + depth : depth;
        const fresh = items.map(row => row.thread_id);
        const ids = append ? [...new Set([...previous.items, ...fresh])] : shape ? [...new Set([...fresh, ...previous.items])] : fresh;
        // Band results belong to the previous applied filter until their readers replace them.
        if (main && !sameScope) this.retireBands();
        target.state.value = { filter, items: ids, nextCursor: shape ? previous.nextCursor : cursor,
          loaded: true, loading: false, loadingMore: false, stale: false, error: undefined };
        this.pinRows();
        this.admitRows(items);
        for (const old of replaced) old.close();
      });
      if (main && (!sameScope || !previous.loaded)) {
        void this.refresher.requestFresh("archive");
        if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) void this.refresher.requestFresh("pinned");
      }
    } finally { off(); for (const page of pages) page.close(); }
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

  private async refreshThreadRows(ids: readonly string[], listChanged: boolean, mainReplaced = false, archiveReplaced = false): Promise<void> {
    if (!ids.length || !this.canRead()) return;
    const epoch = this.readQualificationEpoch;
    const before = this.threadRowsSig.peek();
    const out = await this.operations.threadList({ thread_ids: [...new Set(ids)] });
    if (!out.ok || epoch !== this.readQualificationEpoch) return;
    const returned = new Map(out.value.items.map(row => [row.thread_id, row]));
    const activeStatus = new Set(this.activeThreadIdsSig.peek());
    for (const row of out.value.items) {
      if (isActiveSummary(row)) activeStatus.add(row.thread_id);
      else activeStatus.delete(row.thread_id);
    }
    for (const id of ids) if (!returned.has(id)) activeStatus.delete(id);
    const shapeChanged = ids.some(id => {
      const old = before.get(id); const current = returned.get(id);
      return !old || !current || old.parent_thread_id !== current.parent_thread_id;
    });
    const filter = this.listSig.peek().filter ?? {};
    const filterMembershipMayChange = ids.some(id => {
      const old = before.get(id); const current = returned.get(id);
      if (!old || !current) return false;
      return (filter.archived !== "include" && old.archived_at !== current.archived_at)
        || (!!filter.cwd && old.cwd !== current.cwd)
        || (!!filter.query && (old.title !== current.title || old.cwd !== current.cwd || old.excerpt !== current.excerpt))
        || (!!filter.awaiting && old.awaiting_named_count !== current.awaiting_named_count)
        || (!!filter.tags?.length && JSON.stringify(old.tags ?? []) !== JSON.stringify(current.tags ?? []));
    });
    // Archiving, unarchiving, a new parent or a changed filter field can move a Thread into or out of the Archive band.
    const archiveMayChange = shapeChanged || filterMembershipMayChange || ids.some(id => before.get(id)?.archived_at !== returned.get(id)?.archived_at);
    // Rows another read stored meanwhile stay: start from the current cache, not from `before`.
    const current = this.threadRowsSig.peek();
    // A hint that changed nothing keeps every identity, so nothing derived from the rows rebuilds.
    const rowsChanged = out.value.items.some(row => !sameRow(current.get(row.thread_id), row))
      || ids.some(id => !returned.has(id) && current.has(id));
    const active = [...activeStatus];
    const activeChanged = !sameIds(active, this.activeThreadIdsSig.peek());
    batch(() => {
      if (activeChanged && this.activeWalk?.epoch !== epoch) this.publishActiveIds(active);
      for (const { state } of [this.listPages, this.archivePages]) {
        const list = state.peek();
        if (!list.loaded) continue;
        const items = list.items.filter(id => !ids.includes(id) || returned.has(id));
        if (items.length !== list.items.length) state.value = { ...list, items };
      }
      this.pinRows();
      if (rowsChanged) {
        this.admitRows(out.value.items);
        const next = new Map(this.threadRowsSig.peek());
        for (const id of ids) if (!returned.has(id)) {
          next.delete(id);
          this.retainedRows.delete(id);
        }
        this.threadRowsSig.value = next;
      }
    });
    if (listChanged && !mainReplaced && (shapeChanged || filterMembershipMayChange) && this.listRefs > 0) void this.requestList(shapeChanged);
    if (listChanged && !archiveReplaced && archiveMayChange && this.listRefs > 0) void this.refresher.requestFresh("archive");
  }

  private retireWorkLabels(entry: ThreadEntry): void {
    entry.workLabel.value?.retire();
    entry.workLabel.value = undefined;
  }

  /** ADR-C1: one status resolver; bounded body reads enrich labels separately. */
  private async readWork(entry: ThreadEntry, onSent: () => void): Promise<void> {
    if (entry.workRefs === 0 || entry.paused) return;
    const cancel = entry.cancel; const epoch = entry.live.epoch;
    const generation = ++entry.workGen; const owner = this.ownerSig.peek();
    const valid = () => generation === entry.workGen && owner === this.ownerSig.peek() && !entry.closed && !entry.paused && entry.workRefs > 0 && entry.cancel === cancel && !cancel.cancelled && epoch === entry.live.epoch && this.canRead();
    entry.work.value = { ...entry.work.value, loading: true };
    if (!valid()) return;
    const order = ++this.workOrder;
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
        if (owner.state === "connected" && owner.info.instance_id) {
          const fact = { instance: owner.info.instance_id, order, page: out.value };
          entry.workObservation = fact;
          const cut = this.coreWorkCut.peek();
          if (cut && fact.instance === cut.instance && fact.order > cut.order) {
            const overlap = new Map(this.coreWorkOverlap.peek());
            this.applyCoreWorkOverlap(cut, overlap, entry.id, fact);
            this.coreWorkOverlap.value = overlap;
          }
        }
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
      && owner === this.ownerSig.peek()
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
