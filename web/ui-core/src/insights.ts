// Screen logic of Analytics, Resources and Settings: which owner reads run, and when. Reads run on
// opening a view or on request, never per render, and each has a stated bound.
import { batch, computed, effect, signal, type Signal } from "@preact/signals-core";
import { Cancel, lostConnection, memoryReadIssue, type MemoryFacts, type ModelListResult, type Operations, type OpError, type Outcome, type ReadOptions, type ThreadContext } from "../../data/src";
import { lastAcceptedPage } from "./accepted-page";
import {
  addCoverage,
  EMPTY_COVERAGE,
  mergeGroups,
  periodOf,
  periodBucket,
  hourlyPeriod,
  rollingBounds,
  rollingUsagePeriod,
  extendPeriod,
  lastReadBucket,
  presetDuration,
  readCompactionEvent,
  readGroup,
  type CompactionEvent,
  type Period,
  type PeriodDays,
  type UsageGroup,
  type WalkCoverage,
} from "./analytics";
import type { AnalyticsSection, SettingsSection } from "./route";
import { readIndex, readReceipts, readStorage, readThreadSettingsSnapshot, type IndexFacts, type ReceiptFacts, type StorageFacts, type ThreadSettings } from "./resources";

/** Replies one walk reads before it stops and offers to continue. */
export const MAX_WINDOWS = 64;
/** Groups one walk keeps. Days can't reach it; a by-Thread walk can, and then stops and says so. */
export const MAX_GROUPS = 2000;
/** The owner's largest group page. */
const GROUP_LIMIT = 168;
/** Rows of one Thread's `compact.list`. */
export const COMPACTION_ROWS = 50;

export type WalkStatus = "idle" | "loading" | "done" | "stopped" | "failed";

export interface WalkState {
  status: WalkStatus;
  groups: ReadonlyMap<string, UsageGroup>;
  coverage: WalkCoverage;
  /** Why it isn't complete. Values read so far stay shown. */
  error: OpError | undefined;
  /** More windows exist; `continue` reads them. */
  canContinue: boolean;
  /** Stopped at `MAX_GROUPS`, so some groups aren't counted. */
  capped?: boolean;
  readAt?: string;
  suffix?: boolean;
}

function coverageComplete(c: WalkCoverage): boolean {
  return !c.scopeIncomplete && !c.excludedTime && !c.unknownTimeCompactions && !c.malformedCompactions;
}

const emptyWalk: WalkState = { status: "idle", groups: new Map(), coverage: EMPTY_COVERAGE, error: undefined, canContinue: false };

/** Follows one grouped `usage.get` to its end: one call at a time, up to `MAX_WINDOWS`, then asks. */
export class UsageWalk {
  readonly state: Signal<WalkState> = signal(emptyWalk);
  private generation = 0;
  private cursor: string | undefined;
  private cancel = new Cancel();
  /** Stopped because nobody is looking, not by the person: reading continues on return. */
  private paused = false;
  private replacement: UsageWalk | undefined;

  constructor(
    private readonly ops: Operations,
    private readonly groupBy: "day" | "hour" | "thread" | "model",
    private readonly period: () => Pick<Period, "since" | "until" | "zone">,
    private readonly context?: ThreadContext,
  ) {}

  reset(): void {
    this.cancelReplacement();
    this.generation++;
    this.cancel.cancel();
    this.paused = false;
    this.cursor = undefined;
    this.state.value = emptyWalk;
  }

  start(): Promise<void> {
    this.reset();
    return this.run();
  }

  private cancelReplacement(): void {
    this.replacement?.reset();
    this.replacement = undefined;
  }

  /** Publish a full or suffix replacement only when its walk completes. */
  async replace(bounds: BucketBounds, firstKey: string | undefined, publishPeriod: () => void): Promise<void> {
    const accepted = this.state.peek();
    if (accepted.status !== "done") return;
    this.cancelReplacement();
    const walk = new UsageWalk(this.ops, this.groupBy, () => bounds, this.context);
    this.replacement = walk;
    await walk.start();
    if (this.replacement !== walk) return;
    this.replacement = undefined;
    const replacement = walk.state.peek();
    if (replacement.status !== "done") return;
    let next = replacement;
    if (firstKey !== undefined) {
      const groups = new Map([...accepted.groups].filter(([key]) => key < firstKey));
      for (const [key, group] of replacement.groups) groups.set(key, group);
      next = { ...replacement, groups, suffix: true, coverage: {
        ...replacement.coverage,
        // Exclusions have no bucket key. Keep the combined cut incomplete
        // without adding counts that may refer to the same excluded records.
        scopeIncomplete: !coverageComplete(accepted.coverage) || !coverageComplete(replacement.coverage),
      } };
    }
    batch(() => {
      this.state.value = next;
      publishPeriod();
    });
  }

  /** Cancels the call on the wire. Values read so far stay. */
  stop(): void {
    this.generation++;
    this.cancel.cancel();
    const s = this.state.peek();
    if (s.status === "loading") this.state.value = { ...s, status: "stopped", canContinue: true };
  }

  /** Leaving what shows this: stop, keep what's read, and carry on from the same place on return. */
  pause(): void {
    this.cancelReplacement();
    if (this.state.peek().status !== "loading") return;
    this.stop();
    this.paused = true;
  }

  /** If the walk was paused, carries on. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    void this.run();
  }

  /** Reads further windows from where the walk stopped. */
  continue(): Promise<void> {
    return this.state.peek().canContinue ? this.run() : Promise.resolve();
  }

  private async run(): Promise<void> {
    const generation = ++this.generation;
    this.cancel = new Cancel();
    const cancel = this.cancel;
    const p = this.period();
    this.state.value = { ...this.state.peek(), status: "loading", error: undefined, canContinue: false };
    for (let read = 0; read < MAX_WINDOWS; read++) {
      const out = await this.ops.usageGet(this.context, { group_by: this.groupBy, timezone: p.zone, since: p.since, until: p.until, limit: GROUP_LIMIT, ...(this.cursor !== undefined && { cursor: this.cursor }) }, { cancel });
      if (generation !== this.generation) return;
      if (!out.ok) {
        if (out.error.kind === "cancelled") { this.stop(); return; }
        // A cursor doesn't survive an owner restart: continuing can't help, only a new walk can.
        const expired = out.error.kind === "owner" && out.error.code === "cursor_expired";
        if (expired) this.cursor = undefined;
        this.state.value = { ...this.state.peek(), status: "failed", error: out.error, canContinue: !expired && this.state.peek().coverage.windows > 0 };
        return;
      }
      const page = out.value;
      const groups = new Map(this.state.peek().groups);
      for (const item of Array.isArray(page.items) ? page.items : []) {
        const g = readGroup(item);
        if (!g) continue;
        const had = groups.get(g.key);
        groups.set(g.key, had ? mergeGroups(had, g) : g);
      }
      const next = typeof page.next_cursor === "string" ? page.next_cursor : undefined;
      const more = page.more === true && next !== undefined;
      this.cursor = more ? next : undefined;
      const coverage = addCoverage(this.state.peek().coverage, page);
      if (groups.size >= MAX_GROUPS && more) {
        this.cursor = undefined;
        this.state.value = { status: "stopped", groups, coverage, error: undefined, canContinue: false, capped: true };
        return;
      }
      this.state.value = { status: more ? "loading" : "done", groups, coverage, error: undefined, canContinue: false, readAt: more ? undefined : p.until };
      if (!more) return;
    }
    this.state.value = { ...this.state.peek(), status: "stopped", canContinue: true };
  }
}

export interface ReadState<T> {
  loading: boolean;
  value: T | undefined;
  error: OpError | undefined;
  ownerOperationId?: string;
  readAt?: string;
}

/** The last accepted, completed read authorizes a resource action; Core decides from live state at commit (#532). */
export function qualifiedResource<T>(read: ReadState<T>): T | undefined {
  return read.readAt !== undefined ? lastAcceptedPage(read) : undefined;
}

const nothing: ReadState<never> = { loading: false, value: undefined, error: undefined };

/** The newest read of each value: a reply to an older one, cancelled or not, is dropped. */
const latestRead = new WeakMap<object, number>();

async function readInto<T, Wire>(target: Signal<ReadState<T>>, read: () => Promise<Outcome<Wire>>, parse: (v: Wire) => T, readAt?: string): Promise<void> {
  const me = (latestRead.get(target) ?? 0) + 1;
  latestRead.set(target, me);
  target.value = { ...target.peek(), loading: true };
  const out = await read();
  if (latestRead.get(target) !== me || (!out.ok && out.error.kind === "cancelled")) return;
  // A failed read keeps the last value, marked with the error.
  target.value = out.ok ? { loading: false, value: parse(out.value), error: undefined, readAt } : { ...target.peek(), loading: false, error: out.error, ownerOperationId: out.ownerOperationId };
}

interface CompactionRows {
  status: WalkStatus;
  events: CompactionEvent[];
  limited: boolean;
  more: boolean;
  error: OpError | undefined;
}

const emptyCompaction: CompactionRows = { status: "idle", events: [], limited: false, more: false, error: undefined };

export type ResourceRead = "memory" | "storage" | "index" | "receipts" | "bridge";

export interface BridgeMemory {
  rssBytes: number | undefined;
  reason: string | undefined;
}

const readBridgeMemory = (v: Record<string, unknown>): BridgeMemory => ({
  rssBytes: typeof v.rss_bytes === "number" ? v.rss_bytes : undefined,
  reason: typeof v.unavailable_reason === "string" ? v.unavailable_reason : undefined,
});


export interface InsightsOptions {
  nowMs: () => number;
  retentionGeneration: () => number;
  /** Minutes east of UTC. */
  offsetMinutes: () => number;
}

type PeriodSelection = Period & { kind: "days" | "rolling" };
type ReaderKey = number | string;
type ReadSource<T> = { state: Signal<T>; reset(): void; pause?(): void; resume?(): void };

/** The current key is checked by the view too, before route reconciliation can run. */
class EpochReader<T extends { status: WalkStatus }, S extends ReadSource<T>> {
  private readonly active = signal(false);
  private readonly read = signal<{ forKey: ReaderKey; source: S } | undefined>(undefined);
  private readonly current = computed(() => {
    const read = this.read.value;
    return this.active.value && read?.forKey === this.key() ? read : undefined;
  });
  readonly state = computed(() => this.current.value?.source.state.value ??
    (this.active.value && this.key() !== undefined ? { ...this.empty, status: "loading" as const } : this.empty));

  constructor(private readonly key: () => ReaderKey | undefined, private readonly empty: T, private readonly fetch: () => S) {}

  reconcile(active: boolean): void {
    const read = this.read.peek();
    const key = this.key();
    const state = read?.source.state.peek();
    if (read && (read.forKey !== key || (!active && state?.status === "loading" && !read.source.pause))) {
      this.read.value = undefined;
      read.source.reset();
    }
    this.active.value = active;
    const source = this.read.peek()?.source;
    if (!active) source?.pause?.();
    else if (source) source.resume?.();
    else if (key !== undefined) this.start();
  }

  start(): void {
    const forKey = this.key();
    if (!this.active.peek() || forKey === undefined) return;
    batch(() => {
      this.read.peek()?.source.reset();
      this.read.value = { forKey, source: this.fetch() };
    });
  }

  get source(): S | undefined { return this.current.peek()?.source; }
}

class UsageReader extends EpochReader<WalkState, UsageWalk> {
  constructor(key: () => ReaderKey, ops: Operations, groupBy: "day" | "hour" | "thread" | (() => "day" | "hour"), period: () => BucketBounds) {
    super(key, emptyWalk, () => {
      const bounds = period();
      const walk = new UsageWalk(ops, typeof groupBy === "function" ? groupBy() : groupBy, () => bounds);
      void walk.start();
      return walk;
    });
  }

  stop(): void { this.source?.stop(); }
  continue(): void { void this.source?.continue(); }
}

class RollingComparison {
  private readonly comparing = signal(false);
  readonly enabled = computed(() => this.comparing.value);
  private readonly bounds = computed(() => {
    const p = this.period();
    return rollingBounds(Date.parse(p.since), p.offsetMinutes);
  });
  readonly interval = computed(() => {
    if (this.walk.state.value.status === "idle") return undefined;
    return this.walk.source ? hourlyPeriod(this.bounds.value) : undefined;
  });
  readonly walk: UsageReader;

  constructor(ops: Operations, epoch: () => number, private readonly period: () => PeriodSelection) {
    // A suffix leaves the baseline bounds unchanged; accepting a new full preset moves them.
    this.walk = new UsageReader(() => {
      const { since, until, zone } = this.bounds.value;
      return `${epoch()}/${since}/${until}/${zone}`;
    }, ops, "hour", () => this.bounds.value);
  }

  setEnabled(enabled: boolean): void { this.comparing.value = enabled; }
}

class RollingUsage {
  readonly walk: UsageReader;
  readonly comparison: RollingComparison;
  private readonly selected = signal<string | undefined>(undefined);
  private readonly interval = computed(() => {
    const period = this.period();
    return period.kind === "rolling" ? hourlyPeriod(period) : undefined;
  });
  readonly displayed = computed(() => {
    const walk = this.walk.state.value;
    const interval = this.interval.value;
    if (walk.status === "idle" || !interval) return undefined;
    const selection = interval.hours.find(hour => hour.key === this.selected.value);
    const partial = walk.status !== "done" || walk.coverage.scopeIncomplete === true || walk.coverage.excludedTime > 0;
    return { interval, walk, selection, partial };
  });
  readonly selectedKey = computed(() => this.displayed.value?.selection?.key);
  readonly admitted = computed(() => {
    const cut = this.displayed.value;
    if (!cut || (cut.walk.status !== "done" &&
      !((cut.walk.status === "stopped" || cut.walk.status === "failed") && cut.walk.groups.size))) return undefined;
    return cut.interval;
  });

  constructor(ops: Operations, epoch: () => number, private readonly period: () => PeriodSelection, walk: UsageReader) {
    this.walk = walk;
    this.comparison = new RollingComparison(ops, epoch, period);
  }

  reconcile(active: boolean): void {
    this.comparison.walk.reconcile(active && this.comparison.enabled.value);
    if (!active || !this.selectedKey.peek()) this.selected.value = undefined;
  }

  clearSelection(): void { this.selected.value = undefined; }

  setComparison(enabled: boolean): void { this.comparison.setEnabled(enabled); }
  retryComparison(): void { this.comparison.walk.start(); }
  stop(): void { this.walk.stop(); }

  select(key: string): void {
    if (this.displayed.peek()?.interval.hours.some(h => h.key === key)) this.selected.value = key;
  }

  step(delta: -1 | 1): void {
    const cut = this.displayed.peek();
    if (!cut) return;
    const hours = cut.interval.hours;
    const index = cut.selection ? hours.indexOf(cut.selection) : delta > 0 ? -1 : 0;
    this.select(hours[(index + delta + hours.length) % hours.length]!.key);
  }
}

// Selected-bucket panel transitions (events for an obsolete attempt are ignored):
// Event                          | Displayed                         | Attempt
// Select                         | Empty until a result              | Idle until admitted, then reading
// Deselect / leave               | Remove panel                      | Cancel
// Period change                  | Clear prior bounds and rows      | Cancel; read admitted replacement
// Key change (owner/bucket/scope) | Clear bounds + rows               | Cancel; admit the new key independently
// First page refused             | Keep displayed, mark stale        | Failed; Retry from page one
// Later page refused             | Keep displayed, mark stale        | Failed; discard attempt pages, Retry from page one
// Completed empty                | Publish new bounds + empty rows   | Settled
// Settled with data              | Publish new bounds + rows         | Settled; may Continue if bounded
// Stop                           | Publish partial if data; else keep | Settled/incomplete, with explicit Continue
// Retry / Continue               | Keep displayed, mark stale        | Read from page one / explicit saved cursor
// Bounds are part of the request key, not the mounted panel identity. Same-bucket
// bounds may change with the period; the old bounds remain attached to the old rows.
type BucketBounds = Pick<Period, "since" | "until" | "zone">;
interface BucketKey {
  bucket: string;
  owner: string;
  context: ThreadContext | undefined;
  admitted?: { epoch: number; bounds: BucketBounds };
}
type BucketReading = { state: "reading"; walk: UsageWalk };
type BucketAttempt = { state: "idle" } | BucketReading | { state: "failed"; error: OpError | undefined }
  | { state: "settled"; continuation?: UsageWalk; windows: number; stopped: boolean };
interface BucketPanel {
  key: BucketKey;
  displayed?: { bounds: BucketBounds; rows: WalkState["groups"]; complete: boolean; stale: boolean };
  attempt: BucketAttempt;
}

export class Insights {
  private readonly sel: Signal<PeriodSelection>;
  private readonly epoch = signal(0);
  readonly period = computed(() => this.sel.value);
  get usageEpoch(): number { return this.epoch.value; }
  readonly daily: UsageReader;
  readonly rolling: RollingUsage;
  readonly byThread: UsageReader;
  private readonly bucketPanel = signal<BucketPanel | undefined>(undefined);
  readonly bucketDrilldown = computed(() => this.bucketPanel.value);
  private readonly ownerScope = signal<string | undefined>(undefined);
  private readonly drilldownThread = signal<ThreadContext | undefined>(undefined);
  private readonly disposeDrilldown: () => void;
  private readonly compactionThread = signal<ThreadContext | undefined>(undefined);
  private readonly compactionRead: EpochReader<CompactionRows, ReadSource<CompactionRows>>;
  readonly compaction = computed(() => ({ ...this.compactionRead.state.value, threadId: this.compactionThread.value?.threadId }));

  readonly memory: Signal<ReadState<MemoryFacts>> = signal(nothing);
  readonly storage: Signal<ReadState<StorageFacts>> = signal(nothing);
  readonly index: Signal<ReadState<IndexFacts>> = signal(nothing);
  readonly receipts: Signal<ReadState<ReceiptFacts | undefined>> = signal(nothing);
  readonly bridge: Signal<ReadState<BridgeMemory>> = signal(nothing);
  readonly thread: Signal<ReadState<ThreadSettings> & { threadId: string | undefined }> = signal({ ...nothing, threadId: undefined });
  /** Model catalog: an explicit request only, because it makes a network request. */
  readonly catalog: Signal<ReadState<ModelListResult>> = signal(nothing);

  private shown: string | undefined;
  private periodSection: AnalyticsSection | undefined;
  private lastSection: AnalyticsSection | undefined;
  private freshResources = false;
  /** Reads for whatever is showing. Replaced when it's cancelled. */
  private reads = new Cancel();
  private threadGeneration = 0;

  constructor(
    private readonly ops: Operations,
    private readonly options: InsightsOptions,
  ) {
    this.sel = signal(this.capture("days", 7));
    const epoch = () => this.epoch.value;
    const period = () => this.sel.value;
    this.daily = new UsageReader(epoch, ops, () => periodBucket(period()), period);
    this.rolling = new RollingUsage(ops, epoch, period, this.daily);
    this.byThread = new UsageReader(epoch, ops, "thread", period);
    this.compactionRead = new EpochReader(() => {
      const thread = this.compactionThread.value;
      return thread === undefined ? undefined : `${epoch()}:${thread.threadId}`;
    }, emptyCompaction, () => this.readCompaction(this.compactionThread.peek()!, this.sel.peek()));
    this.disposeDrilldown = effect(() => {
      const owner = this.ownerScope.value;
      const epoch = this.epoch.value;
      const admitted = this.rolling.admitted.value;
      const key = this.rolling.selectedKey.value;
      const context = this.drilldownThread.value;
      if (!owner || !key) {
        this.clearBucketThreads();
        this.drilldownThread.value = undefined;
        return;
      }
      const hour = admitted?.hours.find(h => h.key === key);
      const target = hour && admitted ? { epoch, bounds: { since: hour.since, until: hour.until, zone: admitted.zone } } : undefined;
      const prior = this.bucketPanel.peek();
      const old = prior?.key.admitted;
      const same = prior?.key.owner === owner && prior.key.bucket === key && prior.key.context?.threadId === context?.threadId && prior.key.context?.owner === context?.owner &&
        old?.epoch === target?.epoch && old?.bounds.since === target?.bounds.since &&
        old?.bounds.until === target?.bounds.until && old?.bounds.zone === target?.bounds.zone;
      if (same) return;
      this.cancelBucketRead(prior);
      const next: BucketPanel = {
        key: { bucket: key, owner, context, admitted: target },
        displayed: undefined,
        attempt: { state: "idle" },
      };
      if (target) this.readBucket(next);
      else this.bucketPanel.value = next;
    });
  }

  private capture(kind: PeriodSelection["kind"], days: PeriodDays, now = this.options.nowMs()): PeriodSelection {
    const offset = this.options.offsetMinutes();
    const bounds = kind === "rolling" ? rollingUsagePeriod(now, offset, days) : periodOf(days, now, offset);
    return { ...bounds, kind };
  }

  setRollingPeriod(): void { this.pick("rolling", this.sel.peek().days); }
  setPeriod(days: PeriodDays): void { this.pick("days", days); }

  private pick(kind: PeriodSelection["kind"], days: PeriodDays): void {
    const current = this.sel.peek();
    if (current.kind === kind && current.days === days) return;
    batch(() => {
      this.sel.value = this.capture(kind, days);
      this.epoch.value = this.epoch.peek() + 1;
    });
  }

  /** Route activation is the only input that opens period readers. */
  activate(section: AnalyticsSection | undefined, context?: ThreadContext): void {
    const returning = section !== undefined && this.periodSection === undefined && section === this.lastSection;
    const changed = section !== undefined && section !== this.lastSection;
    this.periodSection = section;
    if (section) this.lastSection = section;
    batch(() => {
      if (changed) {
        this.freshResources = true;
        const { kind, days } = this.sel.peek();
        this.sel.value = this.capture(kind, days);
        this.epoch.value = this.epoch.peek() + 1;
      }
      this.epoch.value;
      const rolling = section === "overview" && this.sel.value.kind === "rolling";
      if (section === "compaction") this.compactionThread.value = context;
      this.daily.reconcile(section === "tokens" || section === "compaction" || section === "overview");
      this.byThread.reconcile(section === "threads");
      this.compactionRead.reconcile(section === "compaction");
      this.rolling.reconcile(rolling);
    });
    if (returning) this.returnToAnalytics();
  }

  /** Routes and tab visibility use the same accepted cut. */
  returnToAnalytics(): void {
    const walk = this.daily.source;
    const period = this.sel.peek();
    const now = this.options.nowMs();
    if (!walk || now <= Date.parse(period.until)) return;
    const publish = (next: PeriodSelection) => { this.sel.value = next; };
    // Return transitions: rebase to a fresh preset if the anchored span no longer fits;
    // otherwise replace the suffix. Both keep the previous cut until the read completes.
    if (now - Date.parse(period.since) > presetDuration(period)) {
      const next = this.capture(period.kind, period.days, now);
      void walk.replace(next, undefined, () => publish(next));
      return;
    }
    const { start, key } = lastReadBucket(period);
    const next = extendPeriod(period, now);
    const since = new Date(Math.max(start, Date.parse(period.since))).toISOString();
    void walk.replace({ ...next, since }, key, () => publish(next));
  }

  showing(section: string | undefined): boolean {
    if (section === this.shown) return false;
    this.shown = section;
    this.cancelReads();
    return true;
  }

  private cancelReads(): void {
    this.reads.cancel();
    this.reads = new Cancel();
    this.threadGeneration++;
    if (this.thread.peek().loading) this.thread.value = { ...this.thread.peek(), threadId: undefined, loading: false };
    // Not loading any more: if the same thing is shown again it must read again.
    for (const target of [this.memory, this.storage, this.index, this.receipts, this.bridge] as Signal<ReadState<unknown>>[]) {
      if (target.peek().loading) target.value = { ...target.peek(), loading: false };
    }
  }

  private indexDemand = 0;

  indexChanged(): void {
    this.indexDemand++;
    this.invalidateDemanded(this.index, "index", this.shown === "storage" || this.shown === "index");
  }

  retentionChanged(): void {
    this.invalidateDemanded(this.storage, "storage", this.shown === "settings:storage" || this.shown === "storage");
  }

  private invalidateDemanded<T>(target: Signal<ReadState<T>>, kind: "index" | "storage", shown: boolean): void {
    batch(() => {
      const current = target.peek();
      target.value = { loading: current.loading, value: current.value, error: undefined };
      if (shown && !current.loading) this.refreshRead(kind);
    });
  }

  /** A resource section opened or the owner came back. */
  ensureAnalytics(section: AnalyticsSection): void {
    const opened = this.showing(section);
    const fresh = this.freshResources;
    this.freshResources = false;
    const read = (kind: ResourceRead) => {
      if (fresh) this.refreshRead(kind);
      else if (!this.resource(kind).peek().readAt) this.ensureRead(kind, opened);
    };
    switch (section) {
      case "storage":
        read("storage");
        read("index");
        read("receipts");
        return;
      case "memory":
        read("memory");
        read("bridge");
        return;
      case "index":
        read("index");
        return;
    }
  }

  modelWalk(context: ThreadContext, period: Period): UsageWalk {
    return new UsageWalk(this.ops, "model", () => period, context);
  }

  /** Owner identity scopes the optional bucket drill-down; list hints do not refresh Analytics. */
  observePeriodOwner(instanceId: string | null): void {
    const scope = instanceId ?? undefined;
    if (this.ownerScope.peek() === scope) return;
    this.lastSection = undefined;
    this.rolling.clearSelection();
    this.ownerScope.value = scope;
  }

  selectBucketThreads(key: string): void {
    if (!this.rolling.displayed.peek()?.interval.hours.some(hour => hour.key === key)) return;
    batch(() => {
      if (this.rolling.displayed.peek()?.selection?.key !== key) this.drilldownThread.value = undefined;
      this.rolling.select(key);
    });
  }

  stepBucket(delta: -1 | 1): void {
    batch(() => {
      this.drilldownThread.value = undefined;
      this.rolling.step(delta);
    });
  }

  setBucketThread(context: ThreadContext | undefined): void {
    const current = this.bucketDrilldown.peek();
    if (!current || (context && !current.displayed?.rows.has(context.threadId))) return;
    this.drilldownThread.value = context;
  }

  dispose(): void {
    this.disposeDrilldown();
    this.clearBucketThreads();
    this.activate(undefined);
    this.cancelReads();
  }

  retryBucket(): void {
    const panel = this.bucketPanel.peek();
    if (panel?.attempt.state === "failed") this.readBucket(panel);
  }

  continueBucket(): void {
    const panel = this.bucketPanel.peek();
    if (panel?.attempt.state === "settled" && panel.attempt.continuation) this.readBucket(panel, panel.attempt.continuation);
  }

  stopBucket(): void {
    const panel = this.bucketPanel.peek();
    if (panel?.attempt.state !== "reading") return;
    panel.attempt.walk.stop();
    this.settleBucket(panel.attempt);
  }

  private readBucket(panel: BucketPanel, continuation?: UsageWalk): void {
    const bounds = panel.key.admitted?.bounds;
    if (!bounds) return;
    const { context } = panel.key;
    const walk = continuation ?? new UsageWalk(this.ops, context === undefined ? "thread" : "model", () => bounds, context);
    const attempt: BucketReading = { state: "reading", walk };
    // Continuing the same bounds keeps the accepted ranking as it is; a read in flight is not a state.
    this.bucketPanel.value = { ...panel, displayed: continuation ? panel.displayed : this.staleRanking(panel.displayed), attempt };
    void (continuation ? walk.continue() : walk.start()).then(() => this.settleBucket(attempt));
  }

  private settleBucket(attempt: BucketReading): void {
    const panel = this.bucketPanel.peek();
    if (panel?.attempt !== attempt) return;
    const bounds = panel.key.admitted!.bounds;
    const walk = attempt.walk.state.peek();
    if (walk.status === "failed") {
      this.bucketPanel.value = { ...panel, displayed: this.staleRanking(panel.displayed), attempt: { state: "failed", error: walk.error } };
      return;
    }
    if (walk.status !== "done" && walk.status !== "stopped") return;
    const { scopeIncomplete, excludedTime, unknownTimeCompactions, malformedCompactions, windows } = walk.coverage;
    const complete = walk.status === "done" && !scopeIncomplete && !excludedTime && !unknownTimeCompactions && !malformedCompactions && !walk.capped;
    const displayed = walk.status === "done" || walk.groups.size
      ? { bounds, rows: walk.groups, complete, stale: false } : panel.displayed;
    this.bucketPanel.value = { ...panel, displayed, attempt: {
      state: "settled", windows, stopped: walk.status === "stopped", continuation: walk.canContinue ? attempt.walk : undefined,
    } };
  }

  private staleRanking(displayed: BucketPanel["displayed"]): BucketPanel["displayed"] {
    return displayed && (displayed.stale ? displayed : { ...displayed, stale: true });
  }

  private cancelBucketRead(panel: BucketPanel | undefined): void {
    if (panel?.attempt.state === "reading") panel.attempt.walk.reset();
  }

  private clearBucketThreads(): void {
    this.cancelBucketRead(this.bucketPanel.peek());
    this.bucketPanel.value = undefined;
  }

  /** One bounded history read; cancelling also removes its source from the reader. */
  private readCompaction(context: ThreadContext, p: Period): ReadSource<CompactionRows> {
    const cancel = new Cancel();
    const state = signal<CompactionRows>({ ...emptyCompaction, status: "loading" });
    void this.ops.compactList(context, { since: p.since, until: p.until, limit: COMPACTION_ROWS }, { cancel }).then(out => {
      if (cancel.cancelled) return;
      state.value = out.ok ? {
        status: "done",
        events: (Array.isArray(out.value.items) ? out.value.items : []).flatMap(i => readCompactionEvent(i) ?? []),
        limited: (out.value.coverage as Record<string, unknown> | undefined)?.candidate_limit_reached === true,
        more: out.value.more === true,
        error: undefined,
      } : { ...emptyCompaction, status: "failed", error: out.error };
    });
    return { state, reset: () => cancel.cancel() };
  }

  /** A sheet opening can recover a kept, unqualified catalogue without rereading a qualified one. */
  ensureIndexReview(): void { this.ensureRead("index", true); }

  private ensureRead(kind: ResourceRead, opened = false): void {
    const s = this.resource(kind).peek();
    const disconnected = kind === "memory" ? memoryReadIssue(s.error) === "disconnected" : lostConnection(s.error);
    const staleResource = opened && (kind === "storage" || kind === "index") && s.value !== undefined && s.readAt === undefined;
    if (!s.loading && (staleResource || (s.value === undefined && (s.error === undefined || disconnected)))) this.refreshRead(kind);
  }

  private resource(kind: ResourceRead): Signal<ReadState<unknown>> {
    return { memory: this.memory, storage: this.storage, index: this.index, receipts: this.receipts, bridge: this.bridge }[kind] as Signal<ReadState<unknown>>;
  }

  private async readDemanded<T>(target: Signal<ReadState<T>>, generationNow: () => number,
    read: (options: ReadOptions) => Promise<Outcome<Record<string, unknown>>>, decode: (value: Record<string, unknown>) => T): Promise<void> {
    const previous = target.peek();
    if (previous.loading) return;
    const cancel = this.reads;
    target.value = { ...previous, loading: true };
    // Coalesce hints that arrive during a read into one successor, without publishing its stale sample.
    while (!cancel.cancelled) {
      const generation = generationNow();
      const at = new Date(this.options.nowMs()).toISOString();
      const out = await read({ cancel });
      if (cancel.cancelled || (!out.ok && out.error.kind === "cancelled")) return;
      if (generation !== generationNow()) continue;
      target.value = out.ok ? { loading: false, value: decode(out.value), error: undefined, readAt: at }
        : { ...target.peek(), loading: false, error: out.error, ownerOperationId: out.ownerOperationId };
      return;
    }
  }

  /** One finite owner read, when a section opens and on request. There is no periodic sampling. */
  refreshRead(kind: ResourceRead): void {
    const read: ReadOptions = { cancel: this.reads };
    const at = new Date(this.options.nowMs()).toISOString();
    switch (kind) {
      case "memory":
        void readInto(this.memory, () => this.ops.memoryStatus(read), value => value, at);
        return;
      case "storage":
        void this.readDemanded(this.storage, () => this.options.retentionGeneration(), options => this.ops.storageStatus(options), readStorage);
        return;
      case "index":
        void this.readDemanded(this.index, () => this.indexDemand, options => this.ops.indexStatus(options), readIndex);
        return;
      case "receipts":
        void readInto(this.receipts, () => this.ops.statusSummary(read), readReceipts, at);
        return;
      case "bridge":
        void readInto(this.bridge, () => this.ops.bridgeMemory(read), readBridgeMemory, at);
        return;
    }
  }

  /** A Settings section opened. `thread.get` doesn't open the Thread's history. */
  ensureSettings(section: SettingsSection, context: ThreadContext | undefined): void {
    const opened = this.showing(`settings:${section}`);
    switch (section) {
      case "storage":
        this.ensureRead("storage", opened);
        this.ensureRead("memory");
        this.ensureRead("receipts");
        return;
      // The Index settings show only configuration: no index.status count is read for them (Core 136).
      case "index":
      case "general":
        return;
      default:
        if (context && this.thread.peek().threadId !== context.threadId) void this.readThread(context);
    }
  }

  async readThread(context: ThreadContext): Promise<void> {
    const { threadId } = context;
    const generation = ++this.threadGeneration;
    this.thread.value = { ...this.thread.peek(), threadId, loading: true };
    const out = await this.ops.threadGet(context, { cancel: this.reads });
    if (generation !== this.threadGeneration) return;
    this.thread.value = out.ok ? { threadId, loading: false, value: readThreadSettingsSnapshot(out.value), error: undefined } : { threadId, loading: false, value: undefined, error: out.error };
  }

  /** One GET to the connection's model list. Only ever from an explicit press. */
  async readCatalog(connection?: string): Promise<void> {
    this.catalog.value = { ...this.catalog.peek(), loading: true };
    const out = await this.ops.modelList(connection !== undefined ? { connection } : {});
    this.catalog.value = out.ok ? { loading: false, value: out.value, error: undefined } : { ...this.catalog.peek(), loading: false, error: out.error };
  }
}
