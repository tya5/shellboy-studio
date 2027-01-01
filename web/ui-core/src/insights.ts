// Screen logic of Analytics, Resources and Settings: which owner reads run, and when. Reads run on
// opening a view or on request, never per render, and each has a stated bound.
import { batch, computed, effect, signal, type Signal } from "@preact/signals-core";
import { Cancel, lostConnection, memoryReadIssue, type MemoryFacts, type ModelListResult, type Operations, type OpError, type Outcome, type ReadOptions, type ThreadContext } from "../../data/src";
import { ReadLifecycle, followTransport, continuationRefused, type Lifecycle, type ReadResult, type Request } from "../../data/src/read-lifecycle";
import type { PageTransport } from "../../data/src/store";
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
  totalGroups,
  type TokenParts,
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
  unconfirmed?: boolean;
  retrying?: boolean;
  retryBlocked?: boolean;
  cutComplete?: boolean;
  bounds?: BucketBounds;
  conversationTotal?: TokenParts;
}

export function coverageComplete(c: WalkCoverage): boolean {
  return !c.scopeIncomplete && !c.excludedTime && !c.unknownTimeCompactions && !c.malformedCompactions;
}

const emptyWalk: WalkState = { status: "idle", groups: new Map(), coverage: EMPTY_COVERAGE, error: undefined, canContinue: false };

type UsageCut = Pick<WalkState, "groups" | "coverage" | "capped" | "readAt" | "suffix" | "bounds" | "conversationTotal">;
type ObserveUsageTransport = (notify: (event: PageTransport) => void) => () => void;

/** Each reply accepts groups, coverage and continuation together. The budget is walk intent, not read state. */
export class UsageWalk {
  readonly state: Signal<WalkState> = signal(emptyWalk);
  private readonly life = new ReadLifecycle<UsageCut>(state => this.publish(state));
  private remaining = 0;
  private looking = true;
  private pageOne = false;
  private unobserve?: () => void;
  private done?: () => void;
  private replacement?: UsageWalk;

  constructor(
    private readonly ops: Operations,
    private readonly groupBy: "day" | "hour" | "thread" | "model",
    private period: BucketBounds,
    private readonly context?: ThreadContext,
    private readonly observe?: ObserveUsageTransport,
    private readonly visibleBounds?: () => BucketBounds | undefined,
  ) {}

  reset(): void {
    this.looking = false;
    this.pageOne = false;
    this.unobserve?.();
    this.unobserve = undefined;
    this.cancelReplacement();
    this.remaining = 0;
    this.life.dispatch({ type: "retire" });
    this.publish(this.life.state);
  }

  start(): Promise<void> {
    this.reset();
    this.looking = true;
    return this.begin(() => {
      if (this.observe) this.unobserve = this.observe(event => this.transport(event));
      else this.bind(true);
    });
  }

  private publish(state: Lifecycle<UsageCut>): void {
    const cut = state.cut;
    const ready = state.mode.readiness === "ready";
    const error = state.failure?.error;
    if (error && !state.current) this.remaining = 0;
    const inProgress = this.remaining > 0;
    const status = error ? "failed" : inProgress && (ready || cut) ? "loading"
      : cut?.complete ? "done" : cut || (ready && state.mode.attachment === "active") ? "stopped" : "idle";
    this.state.value = { ...emptyWalk, ...cut?.value, status, error, unconfirmed: cut?.unconfirmed, cutComplete: cut?.complete,
      canContinue: status === "stopped" && ready && (!cut?.value.capped || this.pageOne) && (this.pageOne || !continuationRefused(state)),
      retrying: !!error && !!state.current, retryBlocked: !ready };
    if (!inProgress) this.settle();
  }

  private cancelReplacement(): void {
    this.replacement?.reset();
    this.replacement = undefined;
  }

  /** A route-return suffix remains provisional until complete, within the same instance. */
  async replace(bounds: BucketBounds, firstKey: string | undefined, publishPeriod: () => void): Promise<void> {
    const accepted = this.life.state.cut;
    if (!accepted?.complete || accepted.unconfirmed || this.state.peek().status !== "done") return;
    this.cancelReplacement();
    const walk = new UsageWalk(this.ops, this.groupBy, bounds, this.context);
    this.replacement = walk;
    await walk.start();
    if (this.replacement !== walk) return;
    this.replacement = undefined;
    const replacement = walk.life.state.cut;
    if (!replacement?.complete || this.life.state.cut?.token !== accepted.token) return;
    let next = replacement.value;
    if (firstKey !== undefined) {
      const groups = new Map([...accepted.value.groups].filter(([key]) => key < firstKey));
      for (const [key, group] of next.groups) groups.set(key, group);
      next = { ...next, groups, suffix: true, coverage: {
        ...next.coverage,
        scopeIncomplete: !coverageComplete(accepted.value.coverage) || !coverageComplete(next.coverage),
      } };
    }
    this.period = bounds;
    batch(() => {
      this.life.dispatch({ type: "revise", revise: () => next });
      publishPeriod();
    });
  }

  stop(): void {
    if (!this.remaining) return;
    this.remaining = 0;
    this.life.dispatch({ type: "cancel" });
    this.publish(this.life.state);
  }

  pause(): void {
    this.looking = false;
    this.cancelReplacement();
    this.life.dispatch({ type: "cancel" });
  }

  resume(): void {
    if (this.looking) return;
    this.looking = true;
    this.advance();
  }

  continue(): Promise<void> {
    return this.state.peek().canContinue ? this.begin(() => this.advance()) : Promise.resolve();
  }

  retry(): Promise<void> {
    return this.state.peek().status === "failed" && !this.state.peek().retryBlocked && !this.remaining ? this.begin(() => this.advance()) : Promise.resolve();
  }

  private begin(start: () => void): Promise<void> {
    return new Promise(resolve => {
      this.done = resolve;
      this.remaining = MAX_WINDOWS;
      start();
    });
  }

  private settle(): void {
    const done = this.done;
    this.done = undefined;
    done?.();
  }

  private bind(available: boolean): void {
    this.life.dispatch({ type: "demand", newScope: true, available, request: this.window("reconcile") });
    this.publish(this.life.state);
  }

  private advance(): void {
    const state = this.life.state;
    if (!this.looking || !this.remaining || state.current || state.mode.readiness !== "ready") return;
    const restart = this.pageOne || state.cut?.cursor === undefined;
    const intent = restart || continuationRefused(state) ? "reconcile" : "more";
    this.life.dispatch({ type: "demand", request: this.window(intent, restart) });
  }

  /** Refresh a visible day without discarding its last published summary. */
  refresh(): void {
    if (!this.looking || this.life.state.mode.readiness !== "ready") return;
    this.restartVisible();
  }

  private restartVisible(event?: "returned" | "owner-replaced" | "owner-moved"): void {
    const bounds = this.visibleBounds?.();
    if (!bounds) {
      if (event) this.life.dispatch(followTransport(event === "owner-moved" ? event : "unavailable", undefined, { keep: false }));
      return;
    }
    batch(() => {
      // Page one replaces the cut; the old buckets are useful only as a display summary until then.
      if (!event || event === "returned") this.life.dispatch({ type: "revise", revise: cut => ({ ...cut,
        groups: emptyWalk.groups,
      }) });
      this.period = bounds;
      this.pageOne = true;
      this.remaining = MAX_WINDOWS;
      const request = this.window("reconcile", true);
      this.life.dispatch(event ? followTransport(event, request, { keep: false, restartOnReturn: true })
        : { type: "demand", request, replace: true });
    });
  }

  private transport(event: PageTransport): void {
    if (this.life.state.mode.attachment === "retired") { this.bind(event !== "unavailable"); return; }
    if (this.visibleBounds && (event === "returned" || event === "owner-replaced" || event === "owner-moved")) {
      this.restartVisible(event);
      return;
    }
    if (event !== "available") this.cancelReplacement();
    if (event === "owner-replaced" || event === "owner-moved") {
      this.pageOne = true;
      if (this.life.state.cut?.complete && !this.life.state.failure) this.remaining = MAX_WINDOWS;
    }
    // A qualified return authorizes this already-wanted walk, not a click on an unconfirmed cut.
    const request = this.looking && this.remaining ? this.window("reconcile", this.pageOne) : undefined;
    this.life.dispatch(followTransport(event, request, { keep: true, unconfirmOnLoss: true, reconfirmOnReturn: true }));
  }

  private window(intent: "more" | "reconcile", restart = false): Request<UsageCut> {
    return { intent, execute: async (cancel, cut): Promise<ReadResult<UsageCut>> => {
      const p = this.period;
      const cursor = restart ? undefined : cut?.cursor;
      const out = await this.ops.usageGet(this.context, { group_by: this.groupBy, timezone: p.zone, since: p.since, until: p.until, limit: GROUP_LIMIT,
        ...(cursor !== undefined && { cursor }) }, { cancel });
      if (cancel.cancelled) return { kind: "cancelled" };
      if (!out.ok) {
        if (out.error.kind === "cancelled" || lostConnection(out.error)) return { kind: "cancelled" };
        return { kind: "failed", error: out.error };
      }
      const page = out.value;
      const next = typeof page.next_cursor === "string" ? page.next_cursor : undefined;
      if (!Array.isArray(page.items) || typeof page.more !== "boolean" || page.more !== (next !== undefined) || (next !== undefined && next === cursor)) {
        return { kind: "failed", error: { kind: "invalid_response", diagnosticText: "Invalid usage continuation" } };
      }
      const previous = cursor === undefined ? undefined : cut?.value;
      const groups = new Map(previous?.groups);
      let skipped = false;
      for (const item of page.items) {
        const g = readGroup(item);
        if (!g) { skipped = true; continue; }
        const had = groups.get(g.key);
        groups.set(g.key, had ? mergeGroups(had, g) : g);
      }
      const coverage = addCoverage(previous?.coverage ?? EMPTY_COVERAGE, page);
      if (skipped) coverage.scopeIncomplete = true;
      const capped = groups.size >= MAX_GROUPS && next !== undefined;
      return { kind: "accepted", value: { groups, coverage, capped, readAt: next === undefined ? p.until : undefined,
        ...(this.visibleBounds && { bounds: p, conversationTotal: totalGroups([...groups.values()])?.conversation }) },
        cursor: capped ? undefined : next, complete: next === undefined, depth: coverage.windows, leases: [], replace: "all",
        commit: () => {
          this.pageOne = false;
          this.remaining = next === undefined || capped ? 0 : this.remaining - 1;
        },
        afterNotify: () => this.advance() };
    } };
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
  observeUsageTransport: ObserveUsageTransport;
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

  protected start(): void {
    const forKey = this.key();
    if (!this.active.peek() || forKey === undefined) return;
    batch(() => {
      this.read.peek()?.source.reset();
      this.read.value = { forKey, source: this.fetch() };
    });
  }

  dispose(): void { this.read.peek()?.source.reset(); this.read.value = undefined; }

  get source(): S | undefined { return this.current.peek()?.source; }
}

class UsageReader extends EpochReader<WalkState, UsageWalk> {
  constructor(key: () => ReaderKey, ops: Operations, groupBy: "day" | "hour" | "thread" | (() => "day" | "hour"), period: () => BucketBounds, observe: ObserveUsageTransport) {
    super(key, emptyWalk, () => {
      const bounds = period();
      const walk = new UsageWalk(ops, typeof groupBy === "function" ? groupBy() : groupBy, bounds, undefined, observe);
      void walk.start();
      return walk;
    });
  }

  retry(): void { void this.source?.retry(); }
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

  constructor(ops: Operations, epoch: () => number, private readonly period: () => PeriodSelection, observe: ObserveUsageTransport) {
    // A suffix leaves the baseline bounds unchanged; accepting a new full preset moves them.
    this.walk = new UsageReader(() => {
      const { since, until, zone } = this.bounds.value;
      return `${epoch()}/${since}/${until}/${zone}`;
    }, ops, "hour", () => this.bounds.value, observe);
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
    if (!cut || cut.walk.unconfirmed || (cut.walk.status !== "done" &&
      !((cut.walk.status === "stopped" || cut.walk.status === "failed") && cut.walk.groups.size))) return undefined;
    return cut.interval;
  });

  constructor(ops: Operations, epoch: () => number, private readonly period: () => PeriodSelection, walk: UsageReader, observe: ObserveUsageTransport) {
    this.walk = walk;
    this.comparison = new RollingComparison(ops, epoch, period, observe);
  }

  reconcile(active: boolean): void {
    this.comparison.walk.reconcile(active && this.comparison.enabled.value);
    if (!active || !this.selectedKey.peek()) this.selected.value = undefined;
  }

  clearSelection(): void { this.selected.value = undefined; }

  setComparison(enabled: boolean): void { this.comparison.setEnabled(enabled); }
  retryComparison(): void { this.comparison.walk.retry(); }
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
  private readonly ownerInstance = signal<string | null | undefined>(undefined);
  private readonly drilldownThread = signal<ThreadContext | undefined>(undefined);
  private readonly disposeDrilldown: () => void;
  private readonly stopOwnerMoves: () => void;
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
    this.stopOwnerMoves = options.observeUsageTransport(event => { if (event === "owner-moved") this.retireOwnerResources(); });
    const epoch = () => this.epoch.value;
    const period = () => this.sel.value;
    this.daily = new UsageReader(epoch, ops, () => periodBucket(period()), period, options.observeUsageTransport);
    this.rolling = new RollingUsage(ops, epoch, period, this.daily, options.observeUsageTransport);
    this.byThread = new UsageReader(epoch, ops, "thread", period, options.observeUsageTransport);
    this.compactionRead = new EpochReader(() => {
      const thread = this.compactionThread.value;
      return thread === undefined ? undefined : JSON.stringify([epoch(), this.ownerInstance.value, thread.threadId]);
    }, emptyCompaction, () => this.readCompaction(this.compactionThread.peek()!, this.sel.peek()));
    this.disposeDrilldown = effect(() => {
      const owner = this.ownerInstance.value;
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
  activate(section: AnalyticsSection | undefined, context?: ThreadContext, connected = true): void {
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
      if (section === "compaction" && connected) this.compactionThread.value = context;
      this.daily.reconcile(section === "tokens" || section === "compaction" || section === "overview");
      this.byThread.reconcile(section === "threads");
      this.compactionRead.reconcile(section === "compaction" && connected);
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
    return new UsageWalk(this.ops, "model", period, context, this.options.observeUsageTransport);
  }

  private retireOwnerResources(): void {
    this.cancelReads();
    this.compactionRead.dispose();
    this.shown = undefined;
    this.ownerInstance.value = undefined;
    this.thread.value = { ...nothing, threadId: undefined };
    for (const target of [this.memory, this.storage, this.index, this.receipts, this.bridge, this.catalog] as Signal<ReadState<unknown>>[]) {
      // Late replies from the retired owner cannot republish a cleared fact.
      latestRead.set(target, (latestRead.get(target) ?? 0) + 1);
      target.value = nothing;
    }
  }

  /** A Core restart fences non-period reads but keeps the same owner's accepted facts. */
  observePeriodOwner(instanceId: string | null): void {
    if (this.ownerInstance.peek() === instanceId) return;
    this.rolling.clearSelection();
    this.cancelReads();
    this.freshResources = true;
    this.ownerInstance.value = instanceId;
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
    this.stopOwnerMoves();
    this.disposeDrilldown();
    this.clearBucketThreads();
    this.activate(undefined);
    this.daily.dispose();
    this.byThread.dispose();
    this.rolling.comparison.walk.dispose();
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
    const walk = continuation ?? new UsageWalk(this.ops, context === undefined ? "thread" : "model", bounds, context);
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
    await readInto(this.catalog, () => this.ops.modelList(connection !== undefined ? { connection } : {}), value => value);
  }
}
