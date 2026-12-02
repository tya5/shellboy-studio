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

function sameListFilter(a: Readonly<ListFilter> | undefined, b: Readonly<ListFilter> | undefined): boolean {
  return a === b || !!a && !!b && a.query === b.query && a.cwd === b.cwd && a.archived === b.archived
    && a.awaiting === b.awaiting && (a.tags ?? []).length === (b.tags ?? []).length && (a.tags ?? []).every((tag, index) => tag === b.tags?.[index]);
}

export interface Resource<T> {
  value: T | undefined;
  loading: boolean;
  /** Last read failed or the link/owner dropped since the value was read. */
  stale: boolean;
  error: OpError | undefined;
}

export interface PagedState<T> {
  items: T[];
  acceptedRows?: readonly ThreadSummary[];
  nextCursor: string | undefined;
  /** At least one successful read happened. */
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  stale: boolean;
  error: OpError | undefined;
}

export interface ChildPageState extends PagedState<string> { rows: readonly ThreadSummary[] }

export type ListFilter = Pick<ThreadListArgs, "query" | "archived" | "awaiting" | "tags" | "cwd">;


interface ThreadListState extends PagedState<string> {
  /** Filter and owner rows that produced the published IDs and cursor. */
  filter?: Readonly<ListFilter>;
}

/** One paged `thread.list` read into the row cache: the sidebar's All list or its Archive band. */
interface ListPages {
  key?: string;
  depth: number;
  moreFor?: Readonly<ListFilter>;
  finishChildMore?: (rows?: readonly string[]) => void;
  displayed: ReadLease[];
  readonly state: Signal<ThreadListState>;
  cancel: Cancel | undefined;
  readonly args: (filter: ListFilter) => ThreadListArgs;
  readonly parentId?: string;
  readonly band?: "pins" | "all" | "archive";
  readonly archiveMode?: "exclude" | "only";
  refs?: number;
  bandRefs?: Map<"pins" | "all" | "archive", number>;
}

export type OwnerView = { state: "unknown" } | OwnerState;

export interface HintWatch extends Handle { cool(): void }

export interface Handle {
  close(): void;
}

export interface ParentChildrenHandle extends Handle {
  setBands(bands: readonly ("pins" | "all" | "archive")[]): void;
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
        const owner = this.ownerSig.value;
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
    const owner = this.ownerSig.peek();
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
  private readonly desktopDiagnosticSig = signal<string | null>(null);
  readonly desktopDiagnostic: ReadonlySignal<string | null> = this.desktopDiagnosticSig;

  private readonly ownerSig = signal<OwnerView>({ state: "unknown" });
  private readonly bridgeVersionSig = signal<string | undefined>(undefined);
  private readonly listenSig = signal<string | undefined>(undefined);
  private readonly dataDirSig = signal<string | undefined>(undefined);
  private readonly invalidSig = signal<{ count: number; last: string | undefined }>({ count: 0, last: undefined });
  private readonly bridgeErrorSig = signal<{ code: string; message: string } | undefined>(undefined);
  private readonly listSig = signal<ThreadListState>(emptyPaged());
  private readonly childPages = new Map<string, ListPages>();
  private readonly childListsSig = signal<ReadonlyMap<string, ChildPageState>>(new Map());
  readonly childLists: ReadonlySignal<ReadonlyMap<string, ChildPageState>> = this.childListsSig;
  private readonly listPages: ListPages = { state: this.listSig, depth: 1, displayed: [], cancel: undefined, args: listArgs };
  /** The Archive band: the same filter with `archived: "only"`, in pages like the list. */
  private readonly archivePages: ListPages = { state: signal<ThreadListState>(emptyPaged()), depth: 1, displayed: [], cancel: undefined, args: filter => listArgs({ ...filter, archived: "only" }) };
  private readonly retainedRows: RetainedMap<string, { row?: ThreadSummary; exact?: { generation: number; sequence: number } }>;
  private nextListRead?: "shape" | "full";
  private listCacheWatch?: () => void;
  private readonly threadRowsSig = signal<ReadonlyMap<string, ThreadSummary>>(new Map());
  private pinnedDisplay?: ReadLease;
  private pinnedCancel?: Cancel;
  private readonly pinnedThreadIdsSig = signal<readonly string[]>([]);
  private readonly pinnedAcceptedRowsSig = signal<ReadonlyMap<string, ThreadSummary>>(new Map());
  private readonly pinnedErrorSig = signal<OpError | undefined>(undefined);
  private activeWalk?: {
    epoch: number;
    source: number;
    cursor?: string;
    seen: Set<string>;
    cursorBytes: number;
    retryable: boolean;
    ids: Set<string>;
    hold?: RetainedReservation;
  };
  private readonly inboxTitleSources = signal<ReadonlySet<() => Iterable<string>>>(new Set());
  private stopInboxTitles?: () => void;
  private inboxIdHold?: RetainedReservation;
  private readonly activePartialSig = signal(false);
  readonly activePartial: ReadonlySignal<boolean> = this.activePartialSig;
  private activeOwner?: string | null;
  private activeIdsMemo: readonly string[] = [];
  private readonly activeThreadIdsSig = computed(() => {
    const ids = [...this.threadRowsSig.value.values()].filter(isActiveSummary).map(row => row.thread_id);
    if (!sameIds(ids, this.activeIdsMemo)) this.activeIdsMemo = ids;
    return this.activeIdsMemo;
  });
  private exactReadSequence = 0;
  private listFactGeneration = 0;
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
  readonly threadList: ReadonlySignal<PagedState<ThreadSummary> & Pick<ThreadListState, "filter" | "acceptedRows">>;
  readonly threadRows: ReadonlySignal<ReadonlyMap<string, ThreadSummary>>;
  readonly pinnedThreads: ReadonlySignal<readonly ThreadSummary[]>;
  readonly listThreadIds: ReadonlySignal<readonly string[]>;
  readonly threadListMeta: ReadonlySignal<Omit<ThreadListState, "items">>;
  readonly pinnedThreadIds: ReadonlySignal<readonly string[]>;
  readonly pinnedError: ReadonlySignal<OpError | undefined>;
  /** Archived Threads for the sidebar's Archive band (`thread.list` with `archived: "only"`). */
  readonly archivedList: ReadonlySignal<PagedState<ThreadSummary> & Pick<ThreadListState, "filter" | "acceptedRows">>;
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
      for (const pages of [this.listPages, this.archivePages, ...this.childPages.values()]) {
        const current = pages.state.peek();
        if (current.items.includes(id)) {
          pages.state.value = { ...current, items: current.items.filter(item => item !== id), acceptedRows: current.acceptedRows?.filter(row => row.thread_id !== id), stale: true };
          if (pages.parentId) this.publishChildLists();
        }
      }
      const pinned = this.pinnedThreadIdsSig.peek();
      if (pinned.includes(id)) {
        this.pinnedThreadIdsSig.value = pinned.filter(item => item !== id);
        const accepted = new Map(this.pinnedAcceptedRowsSig.peek());
        accepted.delete(id);
        this.pinnedAcceptedRowsSig.value = accepted;
      }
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
    const rowsOf = (state: ThreadListState) => {
      const accepted = new Map((state.acceptedRows ?? []).map(row => [row.thread_id, row]));
      return { ...state, items: state.items.flatMap(id => {
        const row = this.threadRowsSig.value.get(id);
        if (!row) return [];
        const scoped = accepted.get(id);
        return [{ ...row, has_children: !!scoped?.has_children }];
      }) };
    };
    this.threadList = computed(() => rowsOf(this.listSig.value));
    this.archivedList = computed(() => rowsOf(this.archivePages.state.value));
    this.archivedThreadIds = computed(() => this.archivePages.state.value.items);
    this.threadRows = this.threadRowsSig;
    this.pinnedThreads = computed(() => {
      const accepted = this.pinnedAcceptedRowsSig.value;
      return this.pinnedThreadIdsSig.value.flatMap(id => accepted.get(id) ?? []);
    });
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
    this.retireActiveWalk();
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
        for (const pages of this.childPages.values()) if ((pages.refs ?? 0) > 0) void this.refresher.requestFresh(`children:${pages.key}`);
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

  /** Read direct children only while their parent is visible and expanded in one sidebar band. */
  trackParentChildren(bands: readonly ("pins" | "all" | "archive")[], parentId: string, archiveMode: "only" | "exclude"): ParentChildrenHandle {
    if (!bands.length) throw new Error("A child query must have a visible band owner");
    const effectiveArchiveMode = archiveMode;
    const key = this.childOwnerKey(parentId, effectiveArchiveMode);
    let pages = this.childPages.get(key);
    if (!pages) {
      pages = { key, parentId, band: bands[0], archiveMode: effectiveArchiveMode, refs: 0, bandRefs: new Map(), depth: 1, displayed: [], state: signal({ ...emptyPaged(), filter: {} }), cancel: undefined,
        args: _filter => ({ parent: parentId, archived: effectiveArchiveMode, limit: PAGE_LIMIT }) };
      this.childPages.set(key, pages);
    }
    pages.refs = (pages.refs ?? 0) + 1;
    let ownedBands = new Set<"pins" | "all" | "archive">();
    const setBands = (nextBands: readonly ("pins" | "all" | "archive")[]) => {
      const next = new Set(nextBands);
      if (next.size === ownedBands.size && [...next].every(band => ownedBands.has(band))) return;
      const bandRefs = pages!.bandRefs!;
      for (const band of ownedBands) if (!next.has(band)) {
        const remaining = Math.max(0, (bandRefs.get(band) ?? 0) - 1);
        if (remaining) bandRefs.set(band, remaining); else bandRefs.delete(band);
      }
      for (const band of next) if (!ownedBands.has(band)) bandRefs.set(band, (bandRefs.get(band) ?? 0) + 1);
      ownedBands = next;
      this.publishChildLists();
    };
    setBands(bands);
    if (pages.refs === 1 && this.canRead()) void this.refresher.requestFresh(`children:${key}`);
    let closed = false;
    return { setBands, close: () => {
      if (closed) return;
      closed = true;
      pages!.refs = Math.max(0, (pages!.refs ?? 0) - 1);
      setBands([]);
      if (pages!.refs === 0) {
        this.retireList(pages!);
        this.childPages.delete(key);
        this.publishChildLists();
        this.pinRows();
      }
    } };
  }

  childPageKey(band: "pins" | "all" | "archive", parentId: string, archiveMode: "only" | "exclude" = band === "archive" ? "only" : "exclude"): string { return JSON.stringify([band, archiveMode, parentId]); }

  private childOwnerKey(parentId: string, archiveMode: "only" | "exclude"): string { return JSON.stringify([archiveMode, parentId]); }

  loadMoreParentChildren(parentId: string, archiveMode: "only" | "exclude"): Promise<readonly string[] | undefined> {
    const pages = this.childPages.get(this.childOwnerKey(parentId, archiveMode));
    if (!pages?.refs || pages.finishChildMore) return Promise.resolve(undefined);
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
    const lists = new Map<string, ChildPageState>();
    for (const pages of this.childPages.values()) for (const band of pages.bandRefs?.keys() ?? []) {
      const key = this.childPageKey(band, pages.parentId!, pages.archiveMode);
      lists.set(key, { ...pages.state.value, rows: pages.state.value.acceptedRows ?? [] });
    }
    this.childListsSig.value = lists;
  }

  private markChildListsStale(): void {
    for (const pages of this.childPages.values()) {
      if (pages.state.peek().loaded) pages.state.value = { ...pages.state.peek(), stale: true, loading: false, loadingMore: false };
    }
    this.publishChildLists();
  }

  private retireChildLists(): void {
    for (const [id, pages] of this.childPages) {
      pages.cancel?.cancel();
      for (const lease of pages.displayed.splice(0)) lease.close();
      pages.depth = 0;
      pages.moreFor = undefined;
      this.finishChildMore(pages);
      pages.state.value = { ...emptyPaged(), filter: this.bandFilter() };
      if (!(pages.refs ?? 0)) this.childPages.delete(id);
    }
    this.publishChildLists();
  }

  private retireList(target: ListPages): void {
    target.moreFor = undefined;
    this.finishChildMore(target);
    target.cancel?.cancel();
    target.state.value = { ...emptyPaged(), filter: target.state.peek().filter };
    for (const lease of target.displayed.splice(0)) lease.close();
  }

  private retireBands(): void {
    this.retireList(this.archivePages);
    this.pinnedCancel?.cancel();
    this.pinnedThreadIdsSig.value = [];
    this.pinnedAcceptedRowsSig.value = new Map();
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
    for (const pages of this.childPages.values()) if ((pages.refs ?? 0) > 0) void this.refresher.requestFresh(`children:${pages.key}`);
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
      for (const pages of this.childPages.values()) if ((pages.refs ?? 0) > 0) jobs.push(this.refresher.requestFresh(`children:${pages.key}`));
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
          this.markChildListsStale();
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
        this.markChildListsStale();
        this.listCacheWatch?.();
        this.refreshCoreWork();
        this.invalidateDeletePreviews();
        this.configChanged.value++;
        this.discardAllPreviews("resync");
        this.listHint.value++;
        this.notifyHints();
        void this.resyncAll();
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
            if ((pages.refs ?? 0) > 0) {
              void this.refresher.requestFresh(`children:${pages.key}`);
            }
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
      case "error":
        this.bridgeErrorSig.value = { code: f.error.code, message: f.error.message };
        break;
    }
  }

  private setOwner(owner: OwnerState): void {
    ++this.readQualificationEpoch;
    this.reads.clear();
    this.retireActiveWalk();
    if (owner.state === "connected" && owner.info.instance_id !== this.lastCoreWorkOwner) {
      this.coreWorkCache.clear();
      this.lastCoreWorkOwner = owner.info.instance_id;
    }
    if (owner.state === "connected" && this.activeOwner !== owner.info.instance_id) {
      const replacing = this.activeOwner !== undefined;
      this.activeOwner = owner.info.instance_id;
      this.activePartialSig.value = false;
      this.markChildListsStale();
      if (replacing) {
        this.discardAllPreviews("owner_restarted");
        for (const entry of this.entries.values()) this.retireWorkLabels(entry);
        this.retainedRows.clear();
        for (const target of [this.listPages, this.archivePages]) for (const lease of target.displayed.splice(0)) lease.close();
        this.retireChildLists();
        this.pinnedCancel?.cancel();
        this.pinnedDisplay?.close(); this.pinnedDisplay = undefined;
        this.inboxIdHold?.release(); this.inboxIdHold = undefined;
        this.threadRowsSig.value = new Map(); this.pinnedThreadIdsSig.value = []; this.pinnedErrorSig.value = undefined; this.inboxThreadIdsSig.value = [];
      }
    }
    this.ownerSig.value = owner;
    if (owner.state === "unreachable") {
      for (const entry of this.entries.values()) this.retireWorkLabels(entry);
      this.markAllStale();
      this.discardAllPreviews("owner_unreachable");
    }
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
      if (prior?.exact?.generation === this.listFactGeneration && (exact === undefined || prior.exact.sequence > exact.sequence)) continue;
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
    if (this.listRefs > 0) for (const id of [...this.activeThreadIdsSig.peek(), ...this.listSig.peek().items, ...this.archivePages.state.peek().items, ...this.pinnedThreadIdsSig.peek(), ...[...this.childPages.values()].filter(pages => (pages.refs ?? 0) > 0).flatMap(pages => pages.state.peek().items)]) held.add(id);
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
      this.retireActiveWalk();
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
    if (previous && (previous.epoch !== epoch || !previous.retryable)) this.retireActiveWalk();
    const walk: NonNullable<typeof this.activeWalk> = this.activeWalk ?? {
      epoch, source: 0, seen: new Set(), cursorBytes: 0, retryable: true, ids: new Set(),
    };
    this.activeWalk = walk;
    const sources = [undefined, "failed", "recovery_wait"] as const;
    let unpin = walk.hold?.pin();
    const currentWalk = () => epoch === this.readQualificationEpoch && this.activeWalk === walk;
    try {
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
        const fresh = walk.ids.values();
        for (let i = 0, n = walk.ids.size; i < n; i++) fresh.next();
        for (const item of out.value.items) {
          if ("activity" in item || (item.kind === "run" && ["live", "stopping", "running", "waiting", "recovery_wait"].includes(item.state))) walk.ids.add(item.thread_id);
        }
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
        walk.cursor = next;
        walk.cursorBytes = cursorBytes;
        if (next !== undefined) walk.seen.add(next);
        else { walk.seen.clear(); walk.source++; }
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

  private async readPinned(onSent: () => void): Promise<void> {
    const filter = this.bandFilter(), epoch = this.readQualificationEpoch;
    if (!filter || !this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) return;
    this.pinnedCancel?.cancel();
    const cancel = this.pinnedCancel = new Cancel(), lease = new ReadLease();
    const off = cancel.add(() => lease.close());
    const args = listArgs({ ...filter, archived: "include", tags: [...(filter.tags ?? []), "pin"] });
    const generation = this.listFactGeneration;
    let rows: ThreadSummary[] = [], cursor: string | undefined;
    const seen = new Set<string>();
    try {
      do {
        if (cursor !== undefined) seen.add(cursor);
        const out = await this.operations.threadList({ ...args, ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });

        if (cancel.cancelled || epoch !== this.readQualificationEpoch || !sameListFilter(filter, this.bandFilter())) return;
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
        this.pinnedAcceptedRowsSig.value = new Map(rows.map(row => [row.thread_id, row]));
        this.pinnedErrorSig.value = undefined;
        this.pinRows();
        this.admitRows(rows, generation);
        prior?.close();
      });
    } finally { off(); if (this.pinnedDisplay !== lease) lease.close(); }
  }

  private async readList(target: ListPages, onSent?: () => void, shapeOnly = false, append?: string): Promise<void> {
    const main = target === this.listPages;
    const applied = () => target.parentId ? {} : main ? this.filterSig.peek() : this.bandFilter();
    const filter = applied(), epoch = this.readQualificationEpoch, generation = this.listFactGeneration;
    if (!this.listRefs || !filter || target.parentId && !(target.refs ?? 0)) return;
    target.cancel?.cancel();
    const previous = target.state.peek(), sameScope = sameListFilter(previous.filter, filter);
    if (!sameListFilter(target.moreFor, filter)) target.moreFor = undefined;
    const more = sameListFilter(target.moreFor, filter);
    const shape = shapeOnly && sameScope && previous.loaded && !more;
    const limit = append || shape || !sameScope ? 1 : target.depth + Number(more);
    const cancel = target.cancel = new Cancel();
    const pages: ReadLease[] = [];
    const off = cancel.add(() => { for (const page of pages) page.close(); });
    const current = () => this.listRefs > 0 && (!target.parentId || (target.refs ?? 0) > 0) && target.cancel === cancel && sameListFilter(filter, applied()) && epoch === this.readQualificationEpoch && !cancel.cancelled;
    target.state.value = { ...previous, loading: !append, loadingMore: !!append };
    if (target.parentId) this.publishChildLists();
    let items: ThreadSummary[] = [], cursor = append, depth = 0;
    const seen = new Set<string>();
    try {
      for (; depth < limit; depth++) {
        if (cursor !== undefined) seen.add(cursor);
        const lease = new ReadLease();
        pages.push(lease);
        const args = target.args(filter);
        const out = await this.operations.threadList({ ...args, ...(cursor ? { cursor } : {}) }, { onSent, cancel, retain: { scope: LIST_READ_SCOPE, lease } });

        if (!current()) {
          // A connection/owner qualification change invalidates this cut; clear pending UI and retry only while leased.
          if (target.cancel === cancel && !cancel.cancelled && target.parentId && (target.refs ?? 0) > 0) {
            target.state.value = { ...target.state.peek(), loading: false, loadingMore: false, stale: previous.loaded };
            this.publishChildLists();
            if (this.canRead()) void this.refresher.requestFresh(`children:${target.key}`);
          }
          return;
        }
        cursor = out.ok ? out.value.next_cursor : undefined;
        if (!out.ok || cursor !== undefined && seen.has(cursor)) {
          if (out.ok || out.error.kind !== "cancelled") {
            target.moreFor = undefined;
            this.finishChildMore(target);
          }
          target.state.value = { ...previous, loading: false, loadingMore: false, stale: previous.loaded,
            error: out.ok ? { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" } : out.error.kind === "cancelled" ? undefined : out.error };
          if (target.parentId) this.publishChildLists();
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
        // Pins and Archive depend on tags, not the All-only directory/search filters.
        if (main && (previous.filter?.query !== filter.query || previous.filter?.awaiting !== filter.awaiting
          || JSON.stringify(previous.filter?.tags ?? []) !== JSON.stringify(filter.tags ?? []))) this.retireBands();
        const freshRows = new Map(items.map(row => [row.thread_id, row]));
        const priorRows = new Map((previous.acceptedRows ?? []).map(row => [row.thread_id, row]));
        const acceptedRows = ids.flatMap(id => { const row = freshRows.get(id) ?? priorRows.get(id); return row ? [row] : []; });
        target.state.value = { filter, items: ids, nextCursor: shape ? previous.nextCursor : cursor,
          loaded: true, loading: false, loadingMore: false, stale: false, error: undefined,
          acceptedRows };
        if (target.finishChildMore) {
          const prior = new Set(previous.items);
          this.finishChildMore(target, ids.filter(id => !prior.has(id)));
        }
        this.pinRows();
        this.admitRows(items, generation);
        if (target.parentId) this.publishChildLists();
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

  private async refreshThreadRows(ids: readonly string[], listChanged: boolean, mainReplaced = false, archiveReplaced = false): Promise<boolean> {
    if (!ids.length || !this.canRead()) return false;
    const epoch = this.readQualificationEpoch;
    const exact = { generation: this.listFactGeneration, sequence: ++this.exactReadSequence };
    const out = await this.operations.threadList({ thread_ids: [...new Set(ids)] });
    if (!out.ok || epoch !== this.readQualificationEpoch || exact.generation !== this.listFactGeneration) return false;
    ids = ids.filter(id => {
      const accepted = this.retainedRows.peek(id)?.exact;
      return accepted?.generation !== exact.generation || accepted.sequence <= exact.sequence;
    });
    if (!ids.length) return true;
    const requested = new Set(ids);
    const accepted = out.value.items.filter(row => requested.has(row.thread_id));
    const returned = new Map(accepted.map(row => [row.thread_id, row]));
    if (out.value.next_cursor !== undefined) ids = ids.filter(id => returned.has(id));
    const before = this.threadRowsSig.peek();
    let admitted = false;
    batch(() => {
      const release = this.listRefs ? accepted.filter(isActiveSummary).map(row => this.retainedRows.pin(row.thread_id)) : [];
      admitted = this.admitThreadFacts(ids.map(id => [id, returned.get(id)]), exact);
      for (const { state } of [this.listPages, this.archivePages]) {
        const list = state.peek();
        if (!list.loaded) continue;
        const items = list.items.filter(id => this.retainedRows.peek(id)?.exact === undefined || this.retainedRows.peek(id)?.row);
        if (items.length !== list.items.length) {
          const remaining = new Set(items);
          state.value = { ...list, items, acceptedRows: list.acceptedRows?.filter(row => remaining.has(row.thread_id)) };
        }
      }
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
    const generation = ++entry.workGen; const owner = this.ownerSig.peek();
    const valid = () => generation === entry.workGen && owner === this.ownerSig.peek() && !entry.closed && !entry.paused && entry.workRefs > 0 && entry.cancel === cancel && !cancel.cancelled && epoch === entry.live.epoch && this.canRead();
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
