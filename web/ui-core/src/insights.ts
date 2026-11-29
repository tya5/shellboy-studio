// Screen logic of Analytics, Resources and Settings: which owner reads run, and when. Reads run on
// opening a view or on request, never per render, and each has a stated bound.
import { batch, computed, effect, signal, type Signal } from "@preact/signals-core";
import { Cancel, lostConnection, memoryReadIssue, type MemoryFacts, type ModelListResult, type Operations, type OpError, type Outcome, type ReadOptions } from "../../data/src";
import {
  addCoverage,
  EMPTY_COVERAGE,
  mergeGroups,
  periodOf,
  rollingPeriod,
  rollingUsagePeriod,
  readCompactionEvent,
  readGroup,
  type CompactionEvent,
  type Period,
  type PeriodDays,
  type UsageGroup,
  type WalkCoverage,
} from "./analytics";
import type { AnalyticsSection, SettingsSection } from "./route";
import { readIndex, readReceipts, readStorage, readThreadSettings, type IndexFacts, type ReceiptFacts, type StorageFacts, type ThreadSettings } from "./resources";

/**
 * Scan windows one walk reads before it stops and offers to continue. Each window is at most 10,000
 * model attempts plus 10,000 metadata rows on the owner, and the owner has no way to start at a date,
 * so a walk reads from the first attempt ever saved.
 */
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

  constructor(
    private readonly ops: Operations,
    private readonly groupBy: "day" | "hour" | "thread" | "model",
    private readonly period: () => Pick<Period, "since" | "until" | "zone">,
    private readonly threadId?: string,
  ) {}

  reset(): void {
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

  /** Cancels the call on the wire. Values read so far stay. */
  stop(): void {
    this.generation++;
    this.cancel.cancel();
    const s = this.state.peek();
    if (s.status === "loading") this.state.value = { ...s, status: "stopped", canContinue: true };
  }

  /** Leaving what shows this: stop, keep what's read, and carry on from the same place on return. */
  pause(): void {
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
      const out = await this.ops.usageGet({ group_by: this.groupBy, ...(this.threadId !== undefined && { thread_id: this.threadId }), timezone: p.zone, since: p.since, until: p.until, limit: GROUP_LIMIT, ...(this.cursor !== undefined && { cursor: this.cursor }) }, { cancel });
      if (generation !== this.generation) return;
      if (!out.ok) {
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
      this.state.value = { status: more ? "loading" : "done", groups, coverage, error: undefined, canContinue: false };
      if (!more) return;
    }
    this.state.value = { ...this.state.peek(), status: "stopped", canContinue: true };
  }
}

/** One epoch-tagged owner reader. Rows are visible only for the selected period key. */
export class UsageReader {
  readonly active = signal(false);
  readonly rows = signal<WalkState>(emptyWalk);
  readonly forKey = signal<number | undefined>(undefined);
  readonly status = computed(() => this.visible.value.status);
  readonly visible = computed(() => this.forKey.value === this.epoch()
    ? this.rows.value
    : { ...emptyWalk, status: this.active.value ? "loading" as const : "idle" as const });

  constructor(readonly walk: UsageWalk, private readonly epoch: () => number) {}

  activate(): void {
    this.active.value = true;
    const key = this.epoch();
    if (this.forKey.peek() === key) return;
    this.rows.value = emptyWalk;
    void this.walk.start().then(() => {
      if (this.active.peek() && this.epoch() === key) {
        this.rows.value = this.walk.state.peek();
        this.forKey.value = key;
      }
    });
  }

  deactivate(): void {
    if (!this.active.peek()) return;
    this.active.value = false;
    this.walk.reset();
  }
}

export interface ReadState<T> {
  loading: boolean;
  value: T | undefined;
  error: OpError | undefined;
  ownerOperationId?: string;
}

const nothing: ReadState<never> = { loading: false, value: undefined, error: undefined };

/** The newest read of each value: a reply to an older one, cancelled or not, is dropped. */
const latestRead = new WeakMap<object, number>();

async function readInto<T, Wire>(target: Signal<ReadState<T>>, read: () => Promise<Outcome<Wire>>, parse: (v: Wire) => T): Promise<void> {
  const me = (latestRead.get(target) ?? 0) + 1;
  latestRead.set(target, me);
  target.value = { ...target.peek(), loading: true };
  const out = await read();
  if (latestRead.get(target) !== me || (!out.ok && out.error.kind === "cancelled")) return;
  // A failed read keeps the last value, marked with the error.
  target.value = out.ok ? { loading: false, value: parse(out.value), error: undefined } : { ...target.peek(), loading: false, error: out.error, ownerOperationId: out.ownerOperationId };
}

export interface CompactionState {
  threadId: string | undefined;
  loading: boolean;
  events: CompactionEvent[];
  /** The owner's source bound was reached: narrow the period to see older events. */
  limited: boolean;
  more: boolean;
  error: OpError | undefined;
}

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
  /** Minutes east of UTC. */
  offsetMinutes: () => number;
}

type RollingPeriod = ReturnType<typeof rollingPeriod>;

/** Independent previous-window cursor and cancellation, aligned to one captured current cut. */
export class RollingComparison {
  readonly enabled = signal(false);
  readonly interval = signal<RollingPeriod | undefined>(undefined);
  readonly walk: UsageWalk;

  constructor(ops: Operations) {
    this.walk = new UsageWalk(ops, "hour", () => this.interval.peek()!);
  }

  align(current: RollingPeriod | undefined): void {
    batch(() => {
      if (this.enabled.peek() && current) {
        this.interval.value = rollingPeriod(Date.parse(current.since), current.offsetMinutes);
        void this.walk.start();
      } else {
        this.walk.reset();
        this.interval.value = undefined;
      }
    });
  }
}

/** The visible rolling Overview owns one current walk and its last settled cut. */
export class RollingUsage {
  readonly enabled: Signal<boolean>;
  readonly interval = signal<RollingPeriod | undefined>(undefined);
  readonly walk: UsageWalk;
  readonly comparison: RollingComparison;
  private readonly accepted = signal<{ interval: RollingPeriod; walk: WalkState } | undefined>(undefined);
  private readonly selected = signal<string | undefined>(undefined);
  readonly selectedKey = computed(() => this.selected.value);
  private readonly admission = signal<{ interval: RollingPeriod; owner: string; hint: number } | undefined>(undefined);
  /** Only a settled interval from the current owner hint may admit follow-up reads. */
  readonly admitted = computed(() => this.admission.value);
  private scope: { owner: string; hint: number; scheduled: boolean } | undefined;

  readonly displayed = computed(() => {
    const active = this.walk.state.value;
    const retained = this.hasSettledCut(active) ? undefined : this.accepted.value;
    const interval = retained?.interval ?? this.interval.value;
    if (!interval) return undefined;
    const key = this.selected.value;
    const selection = interval.hours.find(hour => hour.key === key);
    const walk = retained?.walk ?? active;
    const partial = walk.status !== "done" || walk.coverage.scopeIncomplete === true || walk.coverage.excludedTime > 0;
    return { interval, walk, stale: retained !== undefined, selection, partial };
  });

  constructor(ops: Operations, private readonly selectedRange: () => RollingPeriod | undefined, isSelected: () => boolean) {
    this.enabled = computed(isSelected) as Signal<boolean>;
    this.walk = new UsageWalk(ops, "hour", () => this.interval.peek()!);
    this.comparison = new RollingComparison(ops);
  }

  observe(owner: string | undefined, hint: number): void {
    if (owner !== this.scope?.owner) {
      this.leave();
      if (owner === undefined) return;
      this.scope = { owner, hint, scheduled: false };
      void this.start();
    } else if (this.scope && hint !== this.scope.hint) {
      const scope = this.scope;
      scope.hint = hint;
      if (scope.scheduled) return;
      scope.scheduled = true;
      // Close the obsolete generation now; coalesce only the replacement read.
      batch(() => {
        this.retainSettled();
        this.admission.value = undefined;
        this.interval.value = undefined;
        this.walk.reset();
        this.comparison.align(undefined);
      });
      queueMicrotask(() => {
        if (this.scope !== scope) return;
        scope.scheduled = false;
        void this.start();
      });
    }
  }

  leave(): void {
    this.scope = undefined;
    batch(() => {
      this.admission.value = undefined;
      this.walk.reset();
      this.interval.value = undefined;
      this.accepted.value = undefined;
      this.comparison.align(undefined);
      this.selected.value = undefined;
    });
  }

  refreshSelection(): void {
    if (this.scope && !this.scope.scheduled) void this.start();
  }

  setComparison(enabled: boolean): void {
    if (this.comparison.enabled.peek() === enabled) return;
    batch(() => {
      this.comparison.enabled.value = enabled;
      this.comparison.align(this.scope?.scheduled ? undefined : this.interval.peek());
    });
  }

  retryComparison(): void {
    if (this.scope && !this.scope.scheduled) this.comparison.align(this.interval.peek());
  }

  retry(): void { if (this.scope && !this.scope.scheduled) void this.start(); }

  stop(): void {
    batch(() => {
      this.walk.stop();
      this.retainSettled();
    });
  }

  continue(): void {
    if (this.scope && !this.scope.scheduled) void this.finish(this.scope, this.walk.continue());
  }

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

  private async start(): Promise<void> {
    const scope = this.scope!;
    const interval = this.selectedRange();
    if (!interval) return;
    const read = batch(() => {
      this.retainSettled();
      this.admission.value = undefined;
      this.interval.value = interval;
      const read = this.walk.start();
      this.comparison.align(interval);
      return read;
    });
    await this.finish(scope, read);
  }

  private async finish(scope: NonNullable<RollingUsage["scope"]>, read: Promise<void>): Promise<void> {
    const interval = this.interval.peek();
    await read;
    if (this.scope !== scope || !interval || this.interval.peek() !== interval) return;
    this.retainSettled();
  }

  private hasSettledCut(walk: WalkState): boolean {
    // A completed empty read is a new fact; a stopped or failed read needs data to replace the display.
    return walk.status === "done" || ((walk.status === "stopped" || walk.status === "failed") && walk.groups.size > 0);
  }

  private retainSettled(): void {
    const interval = this.interval.peek();
    const walk = this.walk.state.peek();
    const scope = this.scope;
    if (!interval || !scope || !this.hasSettledCut(walk)) return;
    batch(() => {
      if (!interval.hours.some(h => h.key === this.selected.peek())) this.selected.value = undefined;
      this.accepted.value = { interval, walk };
      this.admission.value = { interval, owner: scope.owner, hint: scope.hint };
    });
  }
}

// Selected-bucket panel transitions (events for an obsolete attempt are ignored):
// Event                          | Displayed                         | Attempt
// Select                         | Empty until a result              | Idle until admitted, then reading
// Deselect / leave               | Remove panel                      | Cancel
// Owner hint, same logical key    | Retain bounds + rows, mark stale  | Cancel; read admitted replacement
// Key change (owner/bucket/scope) | Clear bounds + rows               | Cancel; admit the new key independently
// First page refused             | Keep displayed, mark stale        | Failed; Retry from page one
// Later page refused             | Keep displayed, mark stale        | Failed; discard attempt pages, Retry from page one
// Completed empty                | Publish new bounds + empty rows   | Settled
// Settled with data              | Publish new bounds + rows         | Settled; may Continue if bounded
// Stop                           | Publish partial if data; else keep | Settled/incomplete, with explicit Continue
// Retry / Continue               | Keep displayed, mark stale        | Read from page one / explicit saved cursor
// Bounds are part of the request key, not the mounted panel identity. Same-bucket
// bounds may change on a hint; the old bounds remain attached to the old rows.
type BucketBounds = Pick<Period, "since" | "until" | "zone">;
interface BucketKey {
  bucket: string;
  owner: string;
  threadId: string | undefined;
  admitted?: { hint: number; bounds: BucketBounds };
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
  readonly selection: Signal<{ kind: "days" | "rolling"; days: PeriodDays; since: string; until: string; offset: number }>;
  readonly epoch = signal(0);
  readonly periodDays: Signal<PeriodDays>;
  readonly period: Signal<Period>;
  readonly daily: UsageWalk;
  readonly tokensReader: UsageReader;
  readonly rolling: RollingUsage;
  readonly byThread: UsageWalk;
  private readonly bucketPanel = signal<BucketPanel | undefined>(undefined);
  readonly bucketDrilldown = computed(() => this.bucketPanel.value);
  private readonly drilldownOwner = signal<{ owner: string; hint: number } | undefined>(undefined);
  private readonly drilldownThread = signal<string | undefined>(undefined);
  private readonly disposeDrilldown: () => void;
  readonly compaction: Signal<CompactionState> = signal({ threadId: undefined, loading: false, events: [], limited: false, more: false, error: undefined });

  readonly memory: Signal<ReadState<MemoryFacts>> = signal(nothing);
  readonly storage: Signal<ReadState<StorageFacts>> = signal(nothing);
  readonly index: Signal<ReadState<IndexFacts>> = signal(nothing);
  readonly receipts: Signal<ReadState<ReceiptFacts | undefined>> = signal(nothing);
  readonly bridge: Signal<ReadState<BridgeMemory>> = signal(nothing);
  readonly thread: Signal<ReadState<ThreadSettings> & { threadId: string | undefined }> = signal({ ...nothing, threadId: undefined });
  /** Model catalog: an explicit request only, because it makes a network request. */
  readonly catalog: Signal<ReadState<ModelListResult>> = signal(nothing);

  private shown: string | undefined;
  private rollingOwner: { owner: string; hint: number } | undefined;
  private compactionGeneration = 0;
  private compactionCancel = new Cancel();
  /** Reads for whatever is showing. Replaced when it's cancelled. */
  private reads = new Cancel();
  private compactionPeriod: Period | undefined;
  private compactionThread: string | undefined;
  private threadGeneration = 0;

  constructor(
    private readonly ops: Operations,
    private readonly options: InsightsOptions,
  ) {
    const initial = periodOf(7, options.nowMs(), options.offsetMinutes());
    this.selection = signal({ kind: "days", days: 7, since: initial.since, until: initial.until, offset: initial.offsetMinutes });
    this.periodDays = computed(() => this.selection.value.days) as Signal<PeriodDays>;
    this.period = computed(() => {
      const s = this.selection.value;
      return s.kind === "rolling"
        ? rollingUsagePeriod(Date.parse(s.until), s.offset, s.days)
        : { ...periodOf(s.days, Date.parse(s.until), s.offset), since: s.since, until: s.until };
    }) as Signal<Period>;
    this.rolling = new RollingUsage(ops, () => {
      const s = this.selection.peek();
      return s.kind === "rolling" ? rollingPeriod(Date.parse(s.until), s.offset) : undefined;
    }, () => this.selection.value.kind === "rolling");
    this.daily = new UsageWalk(ops, "day", () => this.period.peek());
    this.tokensReader = new UsageReader(new UsageWalk(ops, "day", () => this.period.peek()), () => this.epoch.value);
    this.byThread = new UsageWalk(ops, "thread", () => this.period.peek());
    this.disposeDrilldown = effect(() => {
      const owner = this.drilldownOwner.value;
      const admitted = this.rolling.admitted.value;
      const key = this.rolling.selectedKey.value;
      const threadId = this.drilldownThread.value;
      if (!owner || !key) {
        this.clearBucketThreads();
        this.drilldownThread.value = undefined;
        return;
      }
      const hour = admitted?.owner === owner.owner && admitted.hint === owner.hint
        ? admitted.interval.hours.find(h => h.key === key) : undefined;
      const target = hour && admitted ? { hint: admitted.hint, bounds: { since: hour.since, until: hour.until, zone: admitted.interval.zone } } : undefined;
      const prior = this.bucketPanel.peek();
      const old = prior?.key.admitted;
      const same = prior?.key.owner === owner.owner && prior.key.bucket === key && prior.key.threadId === threadId &&
        old?.hint === target?.hint && old?.bounds.since === target?.bounds.since &&
        old?.bounds.until === target?.bounds.until && old?.bounds.zone === target?.bounds.zone;
      if (same) return;
      this.cancelBucketRead(prior);
      const next: BucketPanel = {
        key: { bucket: key, owner: owner.owner, threadId, admitted: target },
        displayed: undefined,
        attempt: { state: "idle" },
      };
      if (target) this.readBucket(next);
      else this.bucketPanel.value = next;
    });
  }

  /** Select a range; selecting the already active choice has no effect. */
  setRollingPeriod(): void {
    if (this.selection.peek().kind === "rolling") return;
    const interval = rollingPeriod(this.options.nowMs(), this.options.offsetMinutes());
    this.changeSelection({ kind: "rolling", days: this.periodDays.peek(), since: interval.since, until: interval.until, offset: interval.offsetMinutes });
  }

  setPeriod(days: PeriodDays): void {
    const current = this.selection.peek();
    if (current.kind === "days" && current.days === days) return;
    const period = periodOf(days, this.options.nowMs(), this.options.offsetMinutes());
    this.changeSelection({ kind: "days", days, since: period.since, until: period.until, offset: period.offsetMinutes });
  }

  refreshUsage(): void {
    const current = this.selection.peek();
    const next = current.kind === "rolling"
      ? (() => { const p = rollingPeriod(this.options.nowMs(), this.options.offsetMinutes()); return { ...current, since: p.since, until: p.until, offset: p.offsetMinutes }; })()
      : current;
    this.changeSelection(next);
  }

  private changeSelection(selection: typeof this.selection.value): void {
    batch(() => {
      this.selection.value = selection;
      this.epoch.value++;
      this.rolling.leave();
      this.daily.reset();
      this.byThread.reset();
      this.clearBucketThreads();
      if (this.shown === "compaction") {
        const id = this.compaction.peek().threadId;
        if (id) void this.showCompaction(id);
      }
    });
  }

  /**
   * What's showing changed. Reads for anything no longer showing are cancelled, and walks carry on from
   * where they were when shown again. `undefined` means neither Analytics nor Settings is showing.
   */
  showing(section: string | undefined): void {
    if (section === this.shown) return;
    this.shown = section;
    if (section !== "rolling-overview") {
      this.rolling.leave();
      this.clearBucketThreads();
    }
    if (section !== "overview" && section !== "tokens" && section !== "compaction") this.daily.pause();
    if (section !== "threads") this.byThread.pause();
    if (section !== "tokens") this.tokensReader.deactivate();
    if (section !== "compaction") this.cancelCompaction();
    this.cancelReads();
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

  private cancelCompaction(): void {
    if (!this.compaction.peek().loading) return;
    this.compactionGeneration++;
    this.compactionCancel.cancel();
    this.compactionPeriod = undefined;
    this.compaction.value = { ...this.compaction.peek(), loading: false };
  }

  /** A section opened or the owner came back: reads what that section shows, once. */
  ensureAnalytics(section: AnalyticsSection, threadId: string | undefined): void {
    this.showing(section);
    switch (section) {
      case "overview":
        this.ensureWalk(this.daily);
        return;
      case "tokens":
        this.tokensReader.activate();
        return;
      case "compaction":
        this.ensureWalk(this.daily);
        this.ensureCompaction(threadId);
        return;
      case "threads":
        this.ensureWalk(this.byThread);
        return;
      case "storage":
        this.ensureRead("storage");
        this.ensureRead("receipts");
        return;
      case "memory":
        this.ensureRead("memory");
        this.ensureRead("bridge");
        return;
      case "index":
        this.ensureRead("index");
        return;
    }
  }

  modelWalk(threadId: string, period: Period): UsageWalk {
    return new UsageWalk(this.ops, "model", () => period, threadId);
  }

  /** The period owner observes data freshness regardless of which section is open. */
  observePeriodOwner(owner: string | undefined, hint: number): void {
    if (owner === undefined) return;
    const prior = this.rollingOwner;
    this.rollingOwner = { owner, hint };
    if (!prior || (prior.owner === owner && prior.hint === hint)) return;
    batch(() => {
      const current = this.selection.peek();
      if (current.kind === "rolling") {
        const interval = rollingPeriod(this.options.nowMs(), this.options.offsetMinutes());
        this.selection.value = { ...current, since: interval.since, until: interval.until, offset: interval.offsetMinutes };
      }
      this.epoch.value++;
      this.daily.reset();
      this.byThread.reset();
      this.clearBucketThreads();
      if (this.shown === "compaction") {
        const id = this.compaction.peek().threadId;
        if (id) void this.showCompaction(id);
      }
    });
  }

  /** The Overview hourly reader follows the period owner's current selection. */
  observeRollingReader(owner: string | undefined, hint: number, instance: string | undefined): void {
    this.rolling.observe(owner, hint);
    const previous = this.drilldownOwner.peek();
    if (previous?.owner !== instance || previous?.hint !== hint) {
      this.drilldownOwner.value = instance === undefined ? undefined : { owner: instance, hint };
    }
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

  setBucketThread(threadId: string | undefined): void {
    const current = this.bucketDrilldown.peek();
    if (!current || (threadId !== undefined && !current.displayed?.rows.has(threadId))) return;
    this.drilldownThread.value = threadId;
  }

  dispose(): void {
    this.disposeDrilldown();
    this.clearBucketThreads();
    this.rolling.leave();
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
    const { threadId } = panel.key;
    const walk = continuation ?? new UsageWalk(this.ops, threadId === undefined ? "thread" : "model", () => bounds, threadId);
    const attempt: BucketReading = { state: "reading", walk };
    this.bucketPanel.value = { ...panel, displayed: this.staleRanking(panel.displayed), attempt };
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

  private ensureWalk(walk: UsageWalk): void {
    walk.resume();
    const s = walk.state.peek();
    if (s.status === "idle" || (s.status === "failed" && lostConnection(s.error))) void walk.start();
  }

  private ensureCompaction(threadId: string | undefined): void {
    if (this.compactionThread === undefined && threadId !== undefined) this.compactionThread = threadId;
    const s = this.compaction.peek();
    const id = this.compactionThread;
    if (id === undefined) return;
    if (s.loading && this.compactionPeriod !== this.period.peek()) {
      void this.showCompaction(id);
      return;
    }
    if (!s.loading && (s.threadId === undefined || this.compactionPeriod !== this.period.peek() || lostConnection(s.error))) void this.showCompaction(id);
  }

  /** One `compact.list` of one Thread, within the period. The owner has no list across Threads. */
  async showCompaction(threadId: string): Promise<void> {
    this.compactionThread = threadId;
    const generation = ++this.compactionGeneration;
    this.compactionCancel.cancel();
    const cancel = new Cancel();
    this.compactionCancel = cancel;
    const p = this.period.peek();
    const prior = this.compaction.peek();
    const sameScope = prior.threadId === threadId && this.compactionPeriod?.since === p.since && this.compactionPeriod?.until === p.until;
    this.compactionPeriod = p;
    this.compaction.value = { threadId, loading: true, events: sameScope ? prior.events : [], limited: sameScope && prior.limited, more: sameScope && prior.more, error: undefined };
    const out = await this.ops.compactList({ thread_id: threadId, since: p.since, until: p.until, limit: COMPACTION_ROWS }, { cancel });
    if (generation !== this.compactionGeneration) return;
    if (!out.ok) {
      this.compaction.value = { threadId, loading: false, events: [], limited: false, more: false, error: out.error };
      return;
    }
    const items = Array.isArray(out.value.items) ? out.value.items : [];
    const coverage = out.value.coverage as Record<string, unknown> | undefined;
    this.compaction.value = {
      threadId,
      loading: false,
      events: items.flatMap((i) => readCompactionEvent(i) ?? []),
      limited: coverage?.candidate_limit_reached === true,
      more: out.value.more === true,
      error: undefined,
    };
  }

  private ensureRead(kind: ResourceRead): void {
    const s = this.resource(kind).peek();
    const disconnected = kind === "memory" ? memoryReadIssue(s.error) === "disconnected" : lostConnection(s.error);
    if (!s.loading && s.value === undefined && (s.error === undefined || disconnected)) this.refreshRead(kind);
  }

  private resource(kind: ResourceRead): Signal<ReadState<unknown>> {
    return { memory: this.memory, storage: this.storage, index: this.index, receipts: this.receipts, bridge: this.bridge }[kind] as Signal<ReadState<unknown>>;
  }

  /** One finite owner read, when a section opens and on request. There is no periodic sampling. */
  refreshRead(kind: ResourceRead): void {
    const read: ReadOptions = { cancel: this.reads };
    switch (kind) {
      case "memory":
        void readInto(this.memory, () => this.ops.memoryStatus(read), value => value);
        return;
      case "storage":
        void readInto(this.storage, () => this.ops.storageStatus(read), readStorage);
        return;
      case "index":
        void readInto(this.index, () => this.ops.indexStatus(read), readIndex);
        return;
      case "receipts":
        void readInto(this.receipts, () => this.ops.statusSummary(read), readReceipts);
        return;
      case "bridge":
        void readInto(this.bridge, () => this.ops.bridgeMemory(read), readBridgeMemory);
        return;
    }
  }

  /** A Settings section opened. `thread.get` doesn't open the Thread's history. */
  ensureSettings(section: SettingsSection, threadId: string | undefined): void {
    this.showing(`settings:${section}`);
    switch (section) {
      case "index":
        this.ensureRead("index");
        return;
      case "storage":
        this.ensureRead("storage");
        this.ensureRead("memory");
        this.ensureRead("receipts");
        return;
      case "general":
        return;
      default:
        if (threadId !== undefined && this.thread.peek().threadId !== threadId) void this.readThread(threadId);
    }
  }

  async readThread(threadId: string): Promise<void> {
    const generation = ++this.threadGeneration;
    this.thread.value = { ...this.thread.peek(), threadId, loading: true };
    const out = await this.ops.threadGet(threadId, { cancel: this.reads });
    if (generation !== this.threadGeneration) return;
    this.thread.value = out.ok ? { threadId, loading: false, value: readThreadSettings(out.value), error: undefined } : { threadId, loading: false, value: undefined, error: out.error };
  }

  /** One GET to the connection's model list. Only ever from an explicit press. */
  async readCatalog(connection?: string): Promise<void> {
    this.catalog.value = { ...this.catalog.peek(), loading: true };
    const out = await this.ops.modelList(connection !== undefined ? { connection } : {});
    this.catalog.value = out.ok ? { loading: false, value: out.value, error: undefined } : { ...this.catalog.peek(), loading: false, error: out.error };
  }
}
