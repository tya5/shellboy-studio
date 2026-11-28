import { RetainedBudget, RetainedMap, retainedStringBytes, type RetainedReservation } from "./retained-budget";
import type { DefinitionKind, ShellDefinition } from "./schedules";
import type { HistoryWindowInput } from './history-input';
import { Handoff, type HandoffRecord } from "./handoff";
// The view-model: signals holding saved facts re-read through the proxy, never invented.
// Hints (`changed`, `resync`, `owner`) are triggers only; their payloads carry no data.
import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import type { OpError, Outcome } from "./errors";
import { Link, type ConnectionState, type LinkEvent } from "./link";
import { microtaskSchedule, type Preview, type PreviewDiscardReason, type Schedule } from "./live";
import { Cancel, Operations } from "./operations";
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

/** Keep Needs-you exclusive with Core's query, tag and directory constraints. */
export function normalizeFilter(previous: ListFilter, next: ListFilter): ListFilter {
  const awaitingChanged = previous.awaiting !== next.awaiting;
  const otherChanged = previous.query !== next.query || previous.cwd !== next.cwd
    || JSON.stringify(previous.tags) !== JSON.stringify(next.tags);
  if (next.awaiting && awaitingChanged)
    return { ...next, query: undefined, tags: undefined, cwd: undefined };
  if (next.awaiting && otherChanged)
    return { ...next, awaiting: undefined };
  if (next.awaiting && (next.query !== undefined || !!next.tags?.length || next.cwd !== undefined))
    return { ...next, query: undefined, tags: undefined, cwd: undefined };
  return next;
}

interface ThreadListState extends PagedState<string> {
  /** Filter that produced the published rows and cursor, not the pending request. */
  filter?: Readonly<ListFilter>;
}

/** One paged `thread.list` read into the row cache: the sidebar's All list or its Archive band. */
type SidebarPage = { ids: string[]; input?: string; cursor?: string; key?: symbol };
interface ListPages {
  pages: symbol[];
  shape?: symbol;
  revision?: number;
  readonly state: Signal<ThreadListState>;
  gen: number;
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
  /** UUID v4 source for operation ids. Defaults to `crypto.randomUUID`. */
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

type WorkSnapshot = { value: Page<WorkItem>; bodies: Map<string, string>; bytes: number };
type DefinitionSnapshot = { value: ReadonlyMap<string, ShellDefinition>; bytes: number };
type ThreadSnapshots = { work?: WorkSnapshot; schedule?: DefinitionSnapshot; service?: DefinitionSnapshot };

class ThreadEntry {
  readonly retained: RetainedMap<string, true>;
  refs = 0;
  closed = false;
  detailOwnerEpoch = -1;
  unpinDetail?: () => void;
  unpinSnapshots?: () => void;
  watch?: HintWatch;
  detail = signal<Resource<ThreadDetails>>({ value: undefined, loading: false, stale: false, error: undefined });
  work = signal<Resource<Page<WorkItem>>>({ value: undefined, loading: false, stale: false, error: undefined });
  workRefs = 0;
  definitionRefs = 0;
  definitions = {
    schedule: signal<Resource<ReadonlyMap<string, ShellDefinition>>>({ value: undefined, loading: false, stale: true, error: undefined }),
    service: signal<Resource<ReadonlyMap<string, ShellDefinition>>>({ value: undefined, loading: false, stale: true, error: undefined }),
  };
  workGen = 0;
  workBodies = new Map<string, string>();
  /** Unsaved model text; its signal is the handle's `preview`. */
  live: Handoff;
  historyTick = signal(0);
  /** Cancels this Thread's reads: dropped if queued, a `cancel` frame if sent. Replaced on resume. */
  cancel = new Cancel();
  /** Nobody is looking: no reads, and no hints from the bridge. */
  paused = false;
  constructor(readonly id: string, schedule: Schedule, nextOrdinal: () => number, budget: RetainedBudget) {
    this.live = new Handoff(schedule, nextOrdinal, budget);
    this.retained = new RetainedMap(budget);
  }
  admit(slot: string, bytes: number): boolean {
    return batch(() => {
      if (this.retained.peek(slot)) return this.retained.set(slot, true, bytes);
      const pin = this.retained.pin(slot);
      if (this.retained.set(slot, true, bytes)) return true;
      pin();
      return false;
    });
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

const budgetBusy = (): OpError => ({ kind: "busy", message: "Retained data budget is full" });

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
  readonly coreStatusHint = signal(0);
  private coreStatusRefs = 0;
  watchCoreStatus(): Handle {
    this.coreStatusRefs++;
    this.scheduleWatch();
    let closed = false;
    return { close: () => { if (!closed) { closed = true; this.coreStatusRefs--; this.scheduleWatch(); } } };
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
  private readonly listPages: ListPages = { state: this.listSig, pages: [], gen: 0, cancel: undefined, args: listArgs };
  /** The Archive band: the same filter with `archived: "only"`, in pages like the list. */
  private readonly archivePages: ListPages = { state: signal<ThreadListState>(emptyPaged()), pages: [], gen: 0, cancel: undefined, args: filter => listArgs({ ...filter, archived: "only" }) };
  private readonly retainedRows: RetainedMap<string, ThreadSummary>;
  private readonly sidebarPages: RetainedMap<symbol, SidebarPage>;
  private readonly threadRowsSig = signal<ReadonlyMap<string, ThreadSummary>>(new Map());
  private readonly pinnedThreadIdsSig = signal<readonly string[]>([]);
  private readonly pinnedMoreSig = signal(false);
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
  private inboxIdHold?: RetainedReservation;
  private readonly activePartialSig = signal(false);
  readonly activePartial: ReadonlySignal<boolean> = this.activePartialSig;
  private readonly activeThreadIdsSig = signal<readonly string[]>([]);
  private readonly inboxThreadIdsSig = signal<readonly string[]>([]);
  private readonly filterSig = signal<ListFilter>({});
  private listRefs = 0;
  private entries = new Map<string, ThreadEntry>();
  private readonly details: RetainedMap<string, ThreadDetails>;
  private readonly snapshots: RetainedMap<string, ThreadSnapshots>;
  private readonly coldSnapshotWatches = new Map<string, Handle>();
  private watchQueued = false;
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
  /** A continuation was left: the pinned set is a lower bound. */
  readonly pinnedMore: ReadonlySignal<boolean>;
  readonly pinnedError: ReadonlySignal<OpError | undefined>;
  /** Archived Threads for the sidebar's Archive band (`thread.list` with `archived: "only"`); not read while Needs-you is on. */
  readonly archivedList: ReadonlySignal<PagedState<ThreadSummary> & { filter?: Readonly<ListFilter> }>;
  readonly archivedThreadIds: ReadonlySignal<readonly string[]>;
  readonly activeThreadIds: ReadonlySignal<readonly string[]>;
  readonly inboxThreadIds: ReadonlySignal<readonly string[]>;
  readonly listFilter: ReadonlySignal<ListFilter>;

  readonly retainedBudget: RetainedBudget;

  constructor(options: DataOptions) {
    this.retainedBudget = options.retainedBudget;
    this.details = new RetainedMap(this.retainedBudget, id => { if (!this.snapshots.peek(id)) this.closeSnapshotWatch(id); });
    this.sidebarPages = new RetainedMap(this.retainedBudget, key => {
      for (const target of [this.listPages, this.archivePages]) if (target.shape === key || target.pages.includes(key)) {
        target.cancel?.cancel();
        const state = target.state.peek();
        const present = new Set([...target.pages, target.shape].flatMap(id => id ? this.sidebarPages.peek(id)?.ids ?? [] : []));
        target.state.value = { ...state, items: state.items.filter(id => present.has(id)), stale: true, loading: false, loadingMore: false };
        this.scheduleWatch();
      }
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
    });
    this.snapshots = new RetainedMap(this.retainedBudget, id => { if (!this.details.peek(id)) this.closeSnapshotWatch(id); });
    this.link = new Link(options.transport);
    this.schedule = options.schedule ?? microtaskSchedule;
    const newId = options.newId ?? defaultNewId;
    this.operations = new Operations(this.link, () => withInstance(this.ownerSig.peek(), newId()), () => this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW));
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
    this.pinnedMore = this.pinnedMoreSig;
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
    for (const id of this.coldSnapshotWatches.keys()) { this.closeSnapshotWatch(id); this.snapshots.delete(id); }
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

  private notifyHints(): void {
    for (const listeners of this.hintWatchers.values()) for (const notify of listeners.keys()) notify();
  }

  // ---- tracking ----

  /** Show the Thread list: re-read on list hints until the handle is closed. */
  trackThreadList(): Handle {
    this.listRefs++;
    if (this.listRefs === 1) {
      this.pinRows();
      this.pinSidebarPages();
      this.scheduleWatch();
      if (this.canRead()) {
        if (!this.listSig.peek().loaded || this.listSig.peek().stale) void this.refresher.request("list");
        if (!this.archivePages.state.peek().loaded || this.archivePages.state.peek().stale) void this.refresher.request("archive");
        void this.refresher.request("active");
        if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) void this.refresher.request("pinned");
      }
      else this.markListsStale();
    }
    let closed = false;
    return {
      close: () => {
        if (closed) return;
        closed = true;
        if (--this.listRefs === 0) {
          this.listPages.cancel?.cancel(); this.archivePages.cancel?.cancel();
          for (const { state } of [this.listPages, this.archivePages]) {
            state.value = { ...state.peek(), loading: false, loadingMore: false };
          }
          this.pinSidebarPages();
          this.pinRows(); this.scheduleWatch();
        }
      },
    };
  }

  /** A read for the old filter is no use: it's cancelled, and one for the new filter follows. */
  setListFilter(filter: ListFilter): void {
    const next = normalizeFilter(this.filterSig.peek(), filter);
    this.filterSig.value = { ...next };
    this.listPages.cancel?.cancel();
    this.archivePages.cancel?.cancel();
    if (this.listRefs > 0 && this.canRead()) { void this.refresher.requestFresh("list"); void this.refresher.requestFresh("archive"); }
    if (this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) void this.refresher.requestFresh("pinned");
  }

  refreshThreadList(): Promise<void> {
    return this.refresher.request("list");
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

  private pinSidebarPages(): void {
    this.sidebarPages.select(new Set(this.listRefs ? [this.listPages, this.archivePages].flatMap(target => target.shape ? [...target.pages, target.shape] : target.pages) : []));
  }

  private admitSidebarPages(target: ListPages, pages: SidebarPage[], rows: readonly ThreadSummary[], mode: "append" | "replace" | "shape"): boolean {
    const staged = new Map<symbol, () => void>();
    const keys: symbol[] = [];
    let published = false;
    try {
      for (const page of pages) {
        if (page.key) { keys.push(page.key); continue; }
        const key = Symbol();
        keys.push(key);
        staged.set(key, this.sidebarPages.pin(key));
        if (!this.sidebarPages.set(key, page, 128 + page.ids.length * 16 + retainedStringBytes(page.input ?? "") + retainedStringBytes(page.cursor ?? ""))) return false;
      }
      if (!this.admitRows(rows)) return false;
      if (mode !== "append" && target.shape) this.sidebarPages.delete(target.shape);
      if (mode === "shape") target.shape = staged.keys().next().value;
      else if (mode === "replace") {
        for (const key of target.pages) if (!keys.includes(key)) this.sidebarPages.delete(key);
        target.pages = keys;
        target.shape = undefined;
      } else target.pages.push(...keys);
      this.pinSidebarPages();
      return published = true;
    } finally {
      for (const [key, release] of staged) {
        if (!published) this.sidebarPages.delete(key);
        release();
      }
    }
  }

  private async loadMore(pages: ListPages): Promise<void> {
    const cur = pages.state.value;
    const filter = cur.filter;
    if (!filter || !cur.nextCursor || cur.loadingMore || cur.loading) return;
    const gen = pages.gen;
    const epoch = this.readQualificationEpoch;
    const cancel = pages.cancel = new Cancel();
    pages.state.value = { ...cur, loadingMore: true };
    const out = await this.operations.threadList({ ...pages.args(filter), cursor: cur.nextCursor }, { cancel });
    if (gen !== pages.gen || cancel.cancelled || epoch !== this.readQualificationEpoch) return;
    const now = pages.state.peek();
    if (!out.ok) { pages.state.value = { ...now, loadingMore: false, error: out.error }; return; }
    if (out.value.next_cursor === cur.nextCursor) {
      pages.state.value = { ...now, loadingMore: false, error: { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" } };
      return;
    }
    batch(() => {
      const items = [...new Set([...now.items, ...out.value.items.map(row => row.thread_id)])];
      const cursor = out.value.next_cursor;
      if (!this.admitSidebarPages(pages, [{ ids: out.value.items.map(row => row.thread_id), input: cur.nextCursor, cursor }], out.value.items, "append")) {
        pages.state.value = { ...now, loadingMore: false, error: budgetBusy() };
        return;
      }
      pages.state.value = { ...now, items, nextCursor: cursor, loadingMore: false, error: undefined };
      this.pinRows();
    });
  }

  private closeSnapshotWatch(id: string): void {
    const watch = this.coldSnapshotWatches.get(id);
    this.coldSnapshotWatches.delete(id);
    watch?.close();
  }

  private retainSnapshot<K extends keyof ThreadSnapshots>(id: string, kind: K, value: NonNullable<ThreadSnapshots[K]>): boolean {
    const snapshots = { ...this.snapshots.peek(id), [kind]: value };
    return this.snapshots.set(id, snapshots, 128 + Object.values(snapshots).reduce((bytes, slot) => bytes + slot.bytes, 0));
  }

  /** Track one Thread (detail, history, live preview). */
  openThread(threadId: string, nextOrdinal: () => number): Outcome<ThreadHandle> {
    let entry = this.entries.get(threadId);
    if (!entry) {
      if (!this.admitWatch(threadId))
        return { ok: false, error: { kind: "busy", message: `At most ${MAX_WATCHED_THREADS} Threads can be watched at once` } };
      entry = new ThreadEntry(threadId, this.schedule, nextOrdinal, this.retainedBudget);
      const cached = this.details.peek(threadId);
      const unpin = this.details.pin(threadId);
      const unpinSnapshots = this.snapshots.pin(threadId);
      if (!entry.admit("handle", 768 + retainedStringBytes(threadId))) {
        unpin();
        unpinSnapshots();
        return { ok: false, error: budgetBusy() };
      }
      entry.unpinDetail = unpin;
      if (cached) {
        entry.detailOwnerEpoch = this.readQualificationEpoch;
        entry.detail.value = { value: cached, loading: false, stale: false, error: undefined };
      }
      entry.unpinSnapshots = unpinSnapshots;
      const snapshots = this.snapshots.peek(threadId);
      if (snapshots?.work) {
        entry.workBodies = snapshots.work.bodies;
        entry.work.value = { value: snapshots.work.value, loading: false, stale: false, error: undefined };
      }
      for (const kind of ["schedule", "service"] as const) {
        const snapshot = snapshots?.[kind];
        if (snapshot) entry.definitions[kind].value = { value: snapshot.value, loading: false, stale: false, error: undefined };
      }
      this.entries.set(threadId, entry);
      this.closeSnapshotWatch(threadId);
      entry.watch = this.watchHints(threadId, () => {
        if (this.entries.has(threadId)) return;
        this.closeSnapshotWatch(threadId);
        this.snapshots.delete(threadId);
        this.details.delete(threadId);
      });
      this.scheduleWatch();
      if (this.canRead()) { if (!cached) this.requestThread(threadId, false); void this.refreshThreadRows([threadId], false); }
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
      readWindow: async (args, cancel) => {
        if (e.closed || e.paused) return Promise.resolve({ ok: false, error: { kind: "cancelled", message: "thread is not being read" } });
        if (!this.capabilities.peek().includes(CAPABILITY_HISTORY_WINDOW)) return Promise.resolve({ ok: false, error: { kind: "invalid_response", message: "owner does not advertise history.window" } });
        const epoch = e.live.epoch;
        const readEpoch = this.readQualificationEpoch;
        const valid = () => !closed && !e.closed && !e.paused && !cancel.cancelled && epoch === e.live.epoch && readEpoch === this.readQualificationEpoch && this.canRead();
        const out = await this.operations.historyWindow({ thread_id: threadId, ...args }, { cancel });
        if (!out.ok || !valid()) return out.ok ? { ok: false, error: { kind: "cancelled", message: "window owner changed" } } : out;
        if (out.value.thread_id !== threadId) return { ok: false, error: { kind: "cancelled", message: "window Thread mismatch" } };
        // Saved ordinary nodes are independent of overlay/publication evidence.
        const saved = out.value;
        if (!valid()) return { ok: false, error: { kind: "cancelled", message: "window owner changed while materializing" } };
        return { ok: true, value: saved };
      },
      cancelReads: () => batch(() => { e.live.advanceEpoch(); e.cancel.cancel(); }),
      refresh: () => this.requestThread(threadId),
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
          const snapshots = this.snapshots.peek(threadId);
          const current = !e.paused && this.canRead() && (!snapshots?.work || (!e.work.peek().stale && !e.work.peek().loading))
            && (!snapshots?.schedule || (!e.definitions.schedule.peek().stale && !e.definitions.schedule.peek().loading)) && (!snapshots?.service || (!e.definitions.service.peek().stale && !e.definitions.service.peek().loading));
          if (e.watch && (snapshots && current || e.detailOwnerEpoch === this.readQualificationEpoch) && this.canRead()) {
            e.watch.cool();
            this.coldSnapshotWatches.set(threadId, e.watch);
          } else e.watch?.close();
          if (!current) this.snapshots.delete(threadId);
          this.entries.delete(threadId);
          e.unpinSnapshots?.();
          this.pinRows();
          if (!this.canRead() || e.detailOwnerEpoch !== this.readQualificationEpoch) this.details.delete(threadId);
          e.unpinDetail?.();
          e.retained.clear();
          e.detail.value = { value: undefined, loading: false, stale: true, error: undefined };
          e.work.value = { value: undefined, loading: false, stale: true, error: undefined };
          e.workBodies = new Map();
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
    return Promise.all(jobs).then(() => undefined);
  }

  // ---- frames ----

  private readQualificationEpoch = 0;

  private onEvent(e: LinkEvent): void {
    switch (e.kind) {
      case "open":
        ++this.readQualificationEpoch;
        this.flushWatch(); // the bridge session starts with an empty subscription
        break;
      case "closed":
        ++this.readQualificationEpoch;
        batch(() => {
          this.desktopSig.value = false;
          this.desktopDiagnosticSig.value = null;
          this.launcher.value = null;
          this.startupStage.value = null;
          this.coreManagement.value = false;
          this.ownerSig.value = { state: "unknown" };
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
        this.coreStatusHint.value++;
        this.invalidateDeletePreviews();
        this.configChanged.value++;
        this.listHint.value++;
        this.discardAllPreviews("resync");
        this.notifyHints();
        void this.resyncAll();
        break;
      case "changed":
        if (f.list || f.thread_ids.length) {
          const hadWalk = this.activeWalk !== undefined;
          this.activeWalk = undefined;
          this.coreStatusHint.value++;
          if (this.listRefs > 0 && (hadWalk || this.activePartialSig.peek())) void this.refresher.requestFresh("active");
        }
        if (f.thread_ids.length) this.deletionHint.value = { ids: f.thread_ids };
        // Hints are not data: re-read the saved facts. Untracked Threads are ignored.
        if (f.config_changed) this.configChanged.value++;
        if (f.list) {
          if (!this.listRefs) this.markListsStale();
          this.listHint.value++;
          if (this.listRefs > 0 && this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) void this.refresher.request("pinned");
        }
        { const rows = f.list ? f.thread_ids : f.thread_ids.filter(id => this.entries.has(id));
          if (rows.length) void this.refreshThreadRows(rows, f.list); }
        for (const id of f.thread_ids) {
          const entry = this.entries.get(id);
          if (entry) {
            entry.detailOwnerEpoch = -1;
            if (!entry.workRefs) entry.work.value = { ...entry.work.peek(), stale: true };
            if (!entry.definitionRefs) for (const rows of Object.values(entry.definitions)) rows.value = { ...rows.peek(), stale: true };
          }
          else this.details.delete(id);
          for (const notify of this.hintWatchers.get(id)?.keys() ?? []) notify();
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
        if (entry.live.overflow.peek()) entry.historyTick.value++;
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
    this.activeWalk = undefined;
    const previous = this.ownerSig.peek();
    if (previous.state === "connected" && owner.state === "connected" && previous.info.instance_id !== owner.info.instance_id) {
      this.discardAllPreviews("owner_restarted");
      this.retainedRows.clear();
      this.sidebarPages.clear();
      for (const target of [this.listPages, this.archivePages]) { target.pages = []; target.shape = undefined; }
      this.activeIdHold?.release(); this.activeIdHold = undefined;
      this.inboxIdHold?.release(); this.inboxIdHold = undefined;
      this.activePartialSig.value = false;
      this.threadRowsSig.value = new Map(); this.pinnedThreadIdsSig.value = []; this.pinnedMoreSig.value = false; this.pinnedErrorSig.value = undefined; this.activeThreadIdsSig.value = []; this.inboxThreadIdsSig.value = [];
    }
    this.ownerSig.value = owner;
    if (owner.state === "unreachable") {
      this.markAllStale();
      this.discardAllPreviews("owner_unreachable");
    }
  }

  private admitRows(rows: readonly ThreadSummary[]): boolean {
    const changed = new Map<string, ThreadSummary>();
    for (const row of rows) {
      const id = row.thread_id;
      if (sameRow(this.retainedRows.peek(id), row)) this.retainedRows.touch(id);
      else changed.set(id, row);
    }
    if (changed.size === 0) return true;
    const staging: [string, ThreadSummary, number, RetainedReservation, () => void][] = [];
    try {
      for (const [id, row] of changed) {
        const bytes = rowBytes(row);
        const hold = this.retainedBudget.reserve(bytes, () => {});
        if (!hold) return false;
        hold.pin();
        staging.push([id, row, bytes, hold, this.retainedRows.pin(id)]);
      }
      const next = new Map(this.threadRowsSig.peek());
      for (const [id, row, bytes, hold] of staging) {
        // Staging already paid for the whole replacement, including its entry overhead.
        hold.release();
        this.retainedRows.set(id, row, bytes);
        next.set(id, row);
      }
      this.threadRowsSig.value = next;
      return true;
    } finally {
      for (const [, , , hold, unpin] of staging) { hold.release(); unpin(); }
    }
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
      this.activeWalk = undefined;
      for (const id of this.coldSnapshotWatches.keys()) {
        this.closeSnapshotWatch(id);
        this.snapshots.delete(id);
      }
      for (const id of this.details.keys()) if (!this.entries.has(id)) this.details.delete(id);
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
    this.link.watch(watched, this.listRefs > 0 || this.coreStatusRefs > 0 || this.listSig.peek().loaded || this.archivePages.state.peek().loaded);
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
    if (key === "inbox-rows") return this.readInboxRows();
    if (key === "open-rows") return this.refreshActiveRows([...this.entries.keys()], this.readQualificationEpoch);
    if (key === "pinned") return this.readPinned(onSent);
    if (key === "active") return this.readActive(onSent);
    if (key === "archive") return this.filterSig.value.awaiting ? undefined : this.readList(this.archivePages, onSent);
    if (key.startsWith("list")) return this.readList(this.listPages, onSent, key === "list-shape");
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
      const out = await this.operations.definitions(kind, entry.id, { onSent, cancel });
      if (!valid()) return;
      if (out.ok && !this.retainSnapshot(entry.id, kind, { value: out.value, bytes: 128 + retainedStringBytes(JSON.stringify([...out.value])) })) {
        rows.value = { ...rows.peek(), loading: false, stale: true, error: budgetBusy() };
        return;
      }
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

  private publishActiveIds(ids: readonly string[], cursorBytes = 0): boolean {
    if (!cursorBytes && !this.activeWalk && sameIds(ids, this.activeThreadIdsSig.peek())) return true;
    const bytes = this.idBytes(ids) + cursorBytes;
    if (this.activeIdHold) {
      if (!this.activeIdHold.resize(bytes)) return false;
    } else {
      this.activeIdHold = this.retainedBudget.reserve(bytes, () => {});
      if (!this.activeIdHold) return false;
      this.activeIdHold.pin();
    }
    this.activeThreadIdsSig.value = ids;
    return true;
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
      if (!batch(() => {
        if (!this.publishActiveIds(merged, cursorBytes)) return false;
        this.pinRows();
        return true;
      })) {
        this.activePartialSig.value = true;
        await this.refreshActiveRows(ids, epoch);
        return;
      }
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
      const complete = this.publishActiveIds(active);
      this.activePartialSig.value = !complete;
      if (complete) this.activeWalk = undefined;
      this.pinRows();
    });
    await this.refreshActiveRows(this.activeThreadIdsSig.peek(), epoch);
  }

  /** The Inbox contributes its currently displayed awaiting-human IDs to the same cache. */
  async readActiveRows(ids: readonly string[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (!sameIds(unique, this.inboxThreadIdsSig.peek())) {
      if (!unique.length) { this.inboxIdHold?.release(); this.inboxIdHold = undefined; }
      else if (this.inboxIdHold) {
        if (!this.inboxIdHold.resize(this.idBytes(unique))) { this.activePartialSig.value = true; return; }
      } else {
        this.inboxIdHold = this.retainedBudget.reserve(this.idBytes(unique), () => {});
        if (!this.inboxIdHold) { this.activePartialSig.value = true; return; }
        this.inboxIdHold.pin();
      }
      this.inboxThreadIdsSig.value = unique;
      this.pinRows();
    }
    if (this.canRead()) await this.refresher.requestFresh("inbox-rows");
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

  /** Walk the pin filter until the owner is exhausted or staging reaches the byte budget. */
  private stageSummaryPage(staged: RetainedReservation[], rows: readonly ThreadSummary[], cursor: string | undefined): boolean {
    const hold = this.retainedBudget.reserve(rows.reduce((total, row) => total + rowBytes(row), retainedStringBytes(cursor ?? "")), () => {});
    if (!hold) return false;
    hold.pin();
    staged.push(hold);
    return true;
  }

  private async readPinned(onSent: () => void): Promise<void> {
    if (this.listRefs === 0 || !this.capabilities.peek().includes(CAPABILITY_THREAD_TAGS)) return;
    const epoch = this.readQualificationEpoch;
    const filter = this.filterSig.value;
    if (filter.awaiting) {
      this.pinnedErrorSig.value = undefined;
      return;
    }
    let rows: ThreadSummary[] = [];
    let cursor: string | undefined;
    const staged: RetainedReservation[] = [];
    try {
      do {
        // The pinned read keeps archived Threads only to feed the Archive band; the sidebar row filter hides them everywhere else.
        const out = await this.operations.threadList({ ...listArgs({ ...filter, archived: "include", tags: [...(filter.tags ?? []), "pin"] }), ...(cursor ? { cursor } : {}) }, { onSent });
        // A changed filter has already asked for a fresh read; keep the previous set until it lands.
        if (!out.ok) {
          if (epoch === this.readQualificationEpoch && this.listRefs > 0 && filter === this.filterSig.value) this.pinnedErrorSig.value = out.error;
          return;
        }
        if (epoch !== this.readQualificationEpoch || this.listRefs === 0 || filter !== this.filterSig.value) return;
        if (cursor && cursor === out.value.next_cursor) {
          this.pinnedErrorSig.value = { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" };
          return;
        }
        if (!this.stageSummaryPage(staged, out.value.items, out.value.next_cursor)) {
          this.pinnedMoreSig.value = true;
          this.pinnedErrorSig.value = budgetBusy();
          return;
        }
        rows = mergeRows(rows, out.value.items);
        cursor = out.value.next_cursor;
      } while (cursor);
      batch(() => {
        for (const reservation of staged) reservation.release();
        if (!this.admitRows(rows)) { this.pinnedMoreSig.value = true; this.pinnedErrorSig.value = budgetBusy(); return; }
        const ids = rows.map(row => row.thread_id);
        if (!sameIds(ids, this.pinnedThreadIdsSig.peek())) this.pinnedThreadIdsSig.value = ids;
        this.pinnedErrorSig.value = undefined;
        this.pinnedMoreSig.value = cursor !== undefined;
        this.pinRows();
      });
    } finally { for (const reservation of staged) reservation.release(); }
  }

  private async readList(target: ListPages, onSent: () => void, shapeOnly = false): Promise<void> {
    if (this.listRefs === 0) return;
    const gen = ++target.gen;
    const filter = this.filterSig.value;
    const epoch = this.readQualificationEpoch;
    const previous = target.state.value;
    const revision = this.listHint.peek();
    const repair = !shapeOnly && previous.stale && previous.filter === filter && target.revision === revision;
    const resident = new Map(repair ? target.pages.flatMap(key => {
      const page = this.sidebarPages.peek(key);
      return page ? [[page.input, { ...page, key }] as const] : [];
    }) : []);
    const pages = shapeOnly || previous.filter !== filter ? 1 : Math.max(1, target.pages.length);
    target.state.value = { ...previous, loading: true, loadingMore: false };
    const cancel = target.cancel = new Cancel();
    let items: ThreadSummary[] = [];
    let cursor: string | undefined;
    const staged: RetainedReservation[] = [];
    const indexes: SidebarPage[] = [];
    try {
      // Repair holes on the current chain; owner hints require a new chain.
      for (let page = 0; page < pages; page++) {
        const cached = resident.get(cursor);
        const rows = cached?.ids.flatMap(id => { const row = this.retainedRows.peek(id); return row ? [row] : []; });
        const reuse = cached && rows?.length === cached.ids.length ? cached : undefined;
        const out = reuse && rows ? { ok: true as const, value: { items: rows, next_cursor: reuse.cursor } }
          : await this.operations.threadList({ ...target.args(filter), ...(cursor ? { cursor } : {}) }, { onSent, cancel });
        if (gen !== target.gen || filter !== this.filterSig.value || cancel.cancelled) return;
        if (epoch !== this.readQualificationEpoch) {
          target.state.value = { ...target.state.value, loading: false, stale: previous.loaded };
          return;
        }
        if (!out.ok) {
          target.state.value = { ...previous, loading: false, loadingMore: false, stale: previous.loaded, error: out.error };
          return;
        }
        const repeated = cursor && out.value.next_cursor === cursor;
        if (repeated || !reuse && !this.stageSummaryPage(staged, out.value.items, out.value.next_cursor)) {
          target.state.value = { ...previous, loading: false, loadingMore: false, stale: previous.loaded, error: repeated ? { kind: "owner", code: "invalid_cursor", message: "Thread continuation did not advance" } : budgetBusy() };
          return;
        }
        indexes.push(reuse ?? { ids: out.value.items.map(row => row.thread_id), input: cursor, cursor: out.value.next_cursor });
        items = mergeRows(items, out.value.items);
        cursor = out.value.next_cursor;
        if (!cursor) break;
      }
      const published = shapeOnly && previous.filter === filter ? mergeRows(items, previous.items.flatMap(id => { const row = this.threadRowsSig.peek().get(id); return row ? [row] : []; })) : items;
      batch(() => {
        for (const reservation of staged) reservation.release();
        const ids = published.map(row => row.thread_id);
        const nextCursor = shapeOnly ? previous.nextCursor : cursor;
        if (!this.admitSidebarPages(target, indexes, items, shapeOnly && previous.filter === filter && previous.loaded ? "shape" : "replace")) {
          target.state.value = { ...previous, loading: false, loadingMore: false, stale: previous.loaded, error: budgetBusy() };
          return;
        }
        if (!shapeOnly) target.revision = revision;
        target.state.value = { filter, items: ids, nextCursor, loaded: true, loading: false, loadingMore: false, stale: false, error: undefined };
        this.pinRows();
      });
    } finally { for (const reservation of staged) reservation.release(); }
  }

  private async readDetail(entry: ThreadEntry, onSent: () => void): Promise<void> {
    const epoch = this.readQualificationEpoch;
    const cancel = entry.cancel;
    entry.detail.value = { ...entry.detail.value, loading: true };
    const out = await this.operations.threadGet(entry.id, { onSent, cancel });
    if (entry.closed || epoch !== this.readQualificationEpoch || cancel !== entry.cancel || cancel.cancelled) return;
    const cur = entry.detail.value;
    if (!out.ok && out.error.kind === "cancelled") {
      entry.detail.value = { ...cur, loading: false };
      return;
    }
    const bytes = out.ok ? 128 + retainedStringBytes(entry.id) + retainedStringBytes(JSON.stringify(out.value)) : 0;
    if (out.ok && !this.details.set(entry.id, out.value, bytes)) {
      entry.detail.value = { ...cur, loading: false, stale: true, error: { kind: "busy", message: "Retained data budget is full" } };
      return;
    }
    if (out.ok) entry.detailOwnerEpoch = epoch;
    entry.detail.value = out.ok
      ? { value: out.value, loading: false, stale: false, error: undefined }
      : { ...cur, loading: false, stale: cur.value !== undefined, error: out.error };
  }

  private async refreshThreadRows(ids: readonly string[], listChanged: boolean): Promise<void> {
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
      if (rowsChanged) {
        if (!this.admitRows(out.value.items)) return;
        const next = new Map(this.threadRowsSig.peek());
        for (const id of ids) if (!returned.has(id)) {
          next.delete(id);
          this.retainedRows.delete(id);
        }
        this.threadRowsSig.value = next;
      }
      if (activeChanged && this.activeWalk?.epoch !== epoch && !this.publishActiveIds(active)) this.activePartialSig.value = true;
      for (const { state } of [this.listPages, this.archivePages]) {
        const list = state.peek();
        if (!list.loaded) continue;
        const items = list.items.filter(id => !ids.includes(id) || returned.has(id));
        if (items.length !== list.items.length) state.value = { ...list, items };
      }
      this.pinRows();
    });
    if (listChanged && (shapeChanged || filterMembershipMayChange) && this.listRefs > 0) void this.refresher.requestFresh(shapeChanged ? "list-shape" : "list");
    if (listChanged && archiveMayChange && this.listRefs > 0) void this.refresher.requestFresh("archive");
  }

  /** ADR-C1: one resolver, at most eight starts until explicit retry/open. Hints never refill. */
  private async readWork(entry: ThreadEntry, onSent: () => void): Promise<void> {
    if (entry.workRefs === 0 || entry.paused) return;
    const cancel = entry.cancel; const epoch = entry.live.epoch;
    const generation = ++entry.workGen; const owner = this.ownerSig.peek();
    const valid = () => generation === entry.workGen && owner === this.ownerSig.peek() && !entry.closed && !entry.paused && entry.workRefs > 0 && entry.cancel === cancel && !cancel.cancelled && epoch === entry.live.epoch && this.canRead();
    entry.work.value = { ...entry.work.value, loading: true };
    if (!valid()) return;
    const out = await this.operations.threadWork(entry.id, { onSent, cancel });
    if (!valid()) return;
    let value = out.ok ? out.value : undefined;
    let workBodies = entry.workBodies;
    if (value && entry.workRefs > 0 && !entry.paused) {
      // Only the first eight pending originals are read. The cache belongs to this open
      // Thread and is replaced on every observation, so neither memory nor reads grow.
      const ids = value.items.filter((i) => i.kind === "message" && i.message_id && ["accepted", "held"].includes(i.state)).slice(0, 8).map((i) => i.message_id!);
      const bodies = await Promise.all(ids.map(async (id) => {
        const cached = entry.workBodies.get(id);
        if (cached !== undefined) return [id, cached] as const;
        if (!valid()) return [id, undefined] as const;
        const body = await this.operations.historyGet({ node_id: id, limit_bytes: 1024 }, { cancel });
        return [id, body.ok && body.value.kind === "user" ? body.value.text : undefined] as const;
      }));
      if (!valid()) return;
      workBodies = new Map(bodies.filter((pair): pair is readonly [string, string] => pair[1] !== undefined));
      value = { ...value, items: value.items.map((item) => {
        const text = item.message_id ? workBodies.get(item.message_id) : undefined;
        return text !== undefined ? { ...item, excerpt: text } : item;
      }) };
    }
    if (!valid()) return;
    const cur = entry.work.value;
    if (entry.workRefs === 0 || entry.paused || (!out.ok && out.error.kind === "cancelled")) {
      entry.work.value = { ...cur, loading: false };
      return;
    }
    if (out.ok && !this.retainSnapshot(entry.id, "work", { value: value!, bodies: workBodies, bytes: 128 + retainedStringBytes(JSON.stringify(value)) + retainedStringBytes(JSON.stringify([...workBodies])) })) {
      entry.work.value = { ...cur, loading: false, stale: true, error: budgetBusy() };
      return;
    }
    if (out.ok) entry.workBodies = workBodies;
    entry.work.value = out.ok
      ? { value: value!, loading: false, stale: false, error: undefined }
      : { ...cur, loading: false, stale: cur.value !== undefined, error: out.error };
  }


}

function canLoadMore(pages: ListPages): boolean {
  const cur = pages.state.value;
  return cur.nextCursor !== undefined;
}

function listArgs(filter: ListFilter): ThreadListArgs {
  const constrained = filter.query !== undefined || !!filter.tags?.length || filter.cwd !== undefined || filter.awaiting !== undefined;
  return {
    ...(filter.query !== undefined ? { query: filter.query } : {}),
    ...(filter.archived !== undefined ? { archived: filter.archived } : {}),
    ...(filter.awaiting !== undefined ? { awaiting: filter.awaiting } : {}),
    ...(filter.tags !== undefined ? { tags: filter.tags } : {}),
    ...(filter.cwd !== undefined ? { cwd: filter.cwd } : {}),
    ...(!constrained ? { order: "created" as const } : {}),
    limit: PAGE_LIMIT,
  };
}

/**
 * The owner accepts a client's operation ID only as `<instance_id>:<id>` (found on the real owner:
 * a bare UUID is refused with "operation ID has no active instance prefix"). Before the instance
 * is known the ID stays bare, and the owner's refusal is reported rather than hidden.
 */
function withInstance(owner: OwnerView, id: string): string {
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  return instance ? `${instance}:${id}` : id;
}

function defaultNewId(): string {
  const c = (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
  if (!c?.randomUUID) throw new Error("no crypto.randomUUID: pass newId");
  return c.randomUUID();
}
