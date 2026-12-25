import type { ThreadActionScope } from "../../data/src/thread-action-scope";
import { RetainedMap, retainedStringBytes, type RetainedBudget } from "../../data/src/retained-budget";
import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { Cancel, DELETE_SET_LIMIT, type Operations, type OpError, type Outcome, type HistoryWindowArgs, type HistoryWindowResult } from "../../data/src";
import { LANE_CONCURRENCY, LANE_EXCERPT_CHARS, LANE_OPENED_MAX, LANE_PAGE, LANE_QUEUE_MAX, LaneReader, laneGraph, needKey, type LaneNeed, type LaneSlice } from "./branch-lanes";
import { readFamily, readRewind, type BranchFamily as BranchFamilyPayload, type BranchItem, type RewindFacts } from "./branches";
import { CAPABILITY_TAGS, checkTag, TAGS_PER_CALL, type TagInvalid } from "./org";

const BRANCH_PAGE = 200;
const BRANCH_PAGES = 4;
const BRANCH_RESTARTS = 3;
const expired = (e: OpError) => e.kind === "owner" && e.code === "cursor_expired";

// A family read can refresh labels without changing the path that qualifies a point.
function samePath(shown: BranchItem | undefined, current: BranchItem | undefined): boolean {
  return !!shown && !!current && shown.threadId === current.threadId && shown.selectionRevision === current.selectionRevision
    && shown.tipNodeId === current.tipNodeId && shown.pathNodes === current.pathNodes;
}

export interface FamilyState {
  threadId: string | undefined;
  loading: boolean;
  family: BranchFamily | undefined;
  error: OpError | undefined;
}

type BranchFamily = BranchFamilyPayload & { context: import("../../data/src").ThreadContext };

/** One family read to its end, for the Branches screen. */
export async function readWholeFamily(ops: Operations, context: import("../../data/src").ThreadContext, cancel?: Cancel, budget?: RetainedBudget): Promise<{ ok: true; family: BranchFamily } | { ok: false; error: OpError }> {
  restart: for (let attempt = 0; ; attempt++) {
    const pages: Record<string, unknown>[] = [];
    const staging = budget?.reserve(0, () => {});
    if (budget && !staging) return { ok: false, error: { kind: "busy", message: "Family does not fit the retained read budget" } };
    const unpin = staging?.pin();
    let bytes = 0;
    try {
      let cursor: string | undefined;
      for (let n = 0; n < BRANCH_PAGES; n++) {
        const out = await ops.threadBranches(context, { limit: BRANCH_PAGE, ...(cursor !== undefined && { cursor }) }, cancel ? { cancel } : undefined);
        if (!out.ok) {
          if (expired(out.error) && attempt < BRANCH_RESTARTS) continue restart;
          return { ok: false, error: out.error };
        }
        bytes += retainedStringBytes(JSON.stringify(out.value));
        if (staging && !staging.resize(bytes)) return { ok: false, error: { kind: "busy", message: "Family does not fit the retained read budget" } };
        pages.push(out.value);
        cursor = typeof out.value.next_cursor === "string" ? out.value.next_cursor : undefined;
        if (cursor === undefined) break;
      }
      const family = { ...readFamily(pages), context };
      const revisions = new Map(family.items.map(row => [row.threadId, row.selectionRevision]));
      const inconsistent = family.items.some(row => row.parentId && revisions.has(row.parentId)
        && row.divergence?.parentSelectionRevision !== undefined
        && row.divergence.parentSelectionRevision !== revisions.get(row.parentId));
      if (inconsistent) {
        if (attempt < BRANCH_RESTARTS) continue;
        return { ok: false, error: { kind: "invalid_response", message: "Branch parent path changed during read" } };
      }
      return { ok: true, family };
    } finally { pages.length = 0; staging?.release(); unpin?.(); }
  }
}

export interface BranchTarget {
  threadId: string;
  nodeId: string;
}

export type RewindState =
  | { kind: "idle" }
  | { kind: "previewing" }
  | { kind: "ready"; facts: RewindFacts; target: BranchTarget }
  | { kind: "refused"; error: OpError }
  | { kind: "rewinding"; facts: RewindFacts; target: BranchTarget }
  | { kind: "done"; facts: RewindFacts }
  | { kind: "failed"; facts: RewindFacts; target: BranchTarget; error: OpError };

export type ForkState = { kind: "idle" } | { kind: "forking" } | { kind: "done"; threadId: string; title: string } | { kind: "failed"; error: OpError };

const sameTarget = (a: BranchTarget | undefined, b: BranchTarget): boolean => a?.threadId === b.threadId && a?.nodeId === b.nodeId;

interface Invocation {
  owner: string | undefined;
  generation: number;
  epoch: number;
  view: string | undefined;
  target?: BranchTarget;
}
type BranchKind = "fork" | "rewind";
type AttemptState = { kind: "branch_write" | "send_write" } | { kind: "ready" | "branch_not_sent" }
  | { kind: "uncertain"; followUp: boolean; receipt?: string };
interface BranchAttempt {
  id: string;
  kind: BranchKind;
  owner: string | undefined;
  target: BranchTarget;
  state: AttemptState;
  facts?: RewindFacts;
  destination?: string;
  destinationTitle?: string;
  running?: Promise<void>;
}
const definiteRefusal = (error: OpError): boolean =>
  error.kind === "not_applied" || error.kind === "busy" || error.kind === "not_connected"
  || (error.kind === "bridge" && ["not_allowed", "invalid_call"].includes(error.code))
  || (error.kind === "owner" && !error.code.startsWith("operation_") && error.code !== "owner_call_failed");

export class Branches {
  private readonly familyState = signal<Omit<FamilyState, "family">>({ threadId: undefined, loading: false, error: undefined });
  private readonly families: RetainedMap<string, BranchFamily>;
  private readonly familyKey = signal<string>();
  readonly state = computed<FamilyState>(() => ({ ...this.familyState.value, family: this.familyKey.value ? this.families.get(this.familyKey.value) : undefined }));
  readonly family = computed(() => this.state.value.family);
  private admittedEntry = false;
  private routeNode: string | undefined;
  readonly rewind: Signal<RewindState> = signal({ kind: "idle" });
  readonly actionError: Signal<string | undefined> = signal(undefined);
  private readonly requests: RetainedMap<string, string>;
  private readonly requestPins = new Map<string, () => void>();

  private draftKey(kind: "fork" | "rewind", target: BranchTarget): string {
    return JSON.stringify([kind, target.threadId, target.nodeId]);
  }
  requestDraft(kind: "fork" | "rewind", target: BranchTarget): string {
    return this.requests.get(this.draftKey(kind, target)) ?? "";
  }
  setRequestDraft(kind: BranchKind, target: BranchTarget, text: string): void {
    this.retainRequest(this.draftKey(kind, target), text);
  }
  private retainRequest(key: string, text: string): void {
    if (text) {
      if (!this.requestPins.has(key)) this.requestPins.set(key, this.requests.pin(key));
      this.requests.set(key, text, retainedStringBytes(key) + retainedStringBytes(text));
    } else {
      this.requests.delete(key);
      this.requestPins.get(key)?.();
      this.requestPins.delete(key);
    }
  }
  dispose(): void {
    this.leave();
    this.attempts.clear();
    this.requests.clear();
    this.families.clear();
    this.requestPins.clear();
  }

  private readonly recoveryRevision = signal(0);
  private readonly attempts = new Map<string, BranchAttempt>();
  private previewCancel = new Cancel();
  private refusal(message: string): void { this.actionError.value = message; }
  private projectionEpoch = 0;
  private ownerGeneration = 0;
  private observedOwner: string | undefined;
  private ownerObserved = false;
  ownerChanged(owner: string | undefined): void {
    if (!this.ownerObserved || owner !== this.observedOwner) {
      this.ownerObserved = true;
      this.observedOwner = owner;
      ++this.ownerGeneration;
      this.leave();
      this.families.clear();
      this.graphCuts.clear();
    }
  }
  private invocation(target?: BranchTarget): Invocation {
    this.ownerChanged(this.owner());
    return { owner: this.owner(), generation: this.ownerGeneration, epoch: this.projectionEpoch, view: this.currentView(), target: target ? { ...target } : undefined };
  }
  private visible(attempt: Pick<BranchAttempt, "owner">, token: Invocation): boolean {
    return !!token.owner && attempt.owner === token.owner && token.owner === this.owner() &&
      token.generation === this.ownerGeneration && token.epoch === this.projectionEpoch &&
      token.view === this.currentView() && (!token.target || sameTarget(this.target.peek(), token.target));
  }
  private runOnce(attempt: BranchAttempt, run: () => Promise<void>): Promise<void> {
    if (attempt.running) return attempt.running;
    let settle!: () => void;
    const running = attempt.running = new Promise<void>(resolve => { settle = resolve; });
    void run().finally(() => { attempt.running = undefined; this.recoveryRevision.value++; settle(); });
    return running;
  }

  readonly fork: Signal<ForkState> = signal({ kind: "idle" });
  readonly target: Signal<BranchTarget | undefined> = signal(undefined);
  readonly targetRevision = signal<number | undefined>(undefined);
  private familyGeneration = 0;
  private flight?: { cancel: Cancel; dirty: boolean; done: Promise<void> };
  private readonly projection = signal<Cancel>();
  private projectionRetries = 0;
  private get running(): boolean { return this.projection.peek() !== undefined; }

  private readonly emptyLanes = new LaneReader();
  private readonly graphCuts: RetainedMap<string, { family: BranchFamily; lanes: LaneReader; paths: Map<string, number> }>;
  private readonly graphKey = signal<string | undefined>(undefined);
  private readonly graphCut = computed(() => {
    const key = this.graphKey.value;
    return key ? this.graphCuts.get(key) : undefined;
  });
  get lanes(): LaneReader { return this.graphCut.value?.lanes ?? this.emptyLanes; }
  readonly graphFamily = computed(() => this.graphCut.value?.family);
  readonly graphCurrent = computed(() => {
    const shown = this.graphFamily.value, current = this.family.value;
    return !!shown && !!current && shown.items.length === current.items.length && shown.items.every((item, i) => {
      const next = current.items[i];
      return samePath(item, next) && item.parentId === next?.parentId && item.divergence?.nodeId === next?.divergence?.nodeId
        && item.divergence?.ordinal === next?.divergence?.ordinal
        && item.divergence?.parentSelectionRevision === next?.divergence?.parentSelectionRevision;
    });
  });
  readonly actionTarget = computed(() => {
    const target = this.target.value;
    return target && this.currentPath(target.threadId, this.graphFamily.value, this.family.value) ? target : undefined;
  });

  private currentPath(id: string, shown = this.graphFamily.peek(), current = this.family.peek()): boolean {
    return samePath(shown?.items.find(item => item.threadId === id), current?.items.find(item => item.threadId === id));
  }
  readonly graph = computed(() => {
    const family = this.graphFamily.value;
    if (!family) return undefined;
    this.lanes.version.value;
    return laneGraph(family, (id, ordinal) => this.lanes.nodeAt(id, ordinal), id => this.opened(id));
  });
  private readonly rangeRows = computed(() => new Map(this.graph.value?.rows.filter(row => row.kind === "run").map(row => [row.key, row])));
  private graphShown = true;

  readonly opening = signal<ReadonlySet<string>>(new Set());
  readonly openFailed = signal<ReadonlySet<string>>(new Set());
  private disclosed = new Map<string, Set<number>>();
  private get revisions(): ReadonlyMap<string, number> | undefined { return this.graphCut.peek()?.paths; }
  private seen = new Map<string, number>();
  private failed = new Set<string>();
  private queued = new Map<string, LaneNeed>();
  private pending = new Set<string>();
  private laneCancel = new Cancel();

  constructor(private readonly ops: Operations, private readonly budget: RetainedBudget, private readonly owner: () => string | undefined = () => "synthetic-owner", private readonly view?: () => string | undefined, private readonly historyWindow: () => boolean = () => true) {
    this.requests = new RetainedMap(budget, undefined, true);
    this.families = new RetainedMap(budget, undefined, true);
    this.graphCuts = new RetainedMap(budget);

  }

  private retireLaneReads(): void {
    const old = this.laneCancel;
    this.laneCancel = new Cancel();
    this.failed.clear(); this.queued.clear(); this.pending.clear();
    if (this.opening.peek().size) this.opening.value = new Set();
    if (this.openFailed.peek().size) this.openFailed.value = new Set();
    old.cancel();
  }

  private resetLanes(): void {
    this.retireLaneReads();
    this.disclosed.clear(); this.seen.clear();
  }

  private showGraph(key: string): void {
    this.graphCuts.select(new Set([key]));
    this.graphCuts.touch(key);
    this.graphKey.value = key;
  }

  private admitGraph(family: BranchFamily, snapshots: readonly LaneSlice[], replace: boolean, paths: Map<string, number>): boolean {
    const key = this.graphKey.peek();
    if (!key) return false;
    const { lanes, bytes } = this.lanes.projected(snapshots, replace);
    return this.graphCuts.set(key, { family, lanes, paths }, retainedStringBytes(key) + retainedStringBytes(JSON.stringify(family)) + bytes + 64 * paths.size);
  }

  opened(id: string): number[] { return [...(this.disclosed.get(id) ?? [])].filter(o => this.lanes.nodeAt(id, o) !== undefined); }
  private get disclosedCount(): number { return [...this.disclosed.values()].reduce((n, set) => n + set.size, 0); }
  expansion(key: string) {
    const family = this.graphFamily.value;
    if (!family || !this.historyWindow()) return { kind: "unavailable" } as const;
    const row = this.rangeRows.value.get(key);
    if (row?.from === undefined || row.to === undefined) return { kind: "unavailable" } as const;
    const opening = this.opening.value;
    if (opening.has(key)) return { kind: "opening" } as const;
    if (this.projection.value || !this.graphCurrent.value || opening.size) return { kind: "blocked" } as const;
    if (this.disclosedCount >= LANE_OPENED_MAX) return { kind: "limit" } as const;
    return { kind: "ready", family, id: row.lane, from: row.from, to: row.to } as const;
  }
  failedFor(need: LaneNeed): boolean { return this.failed.has(needKey(need)); }
  release(need: LaneNeed): void { this.queued.delete(needKey(need)); }

  private history(family: BranchFamily, args: HistoryWindowArgs, cancel: Cancel) {
    const { thread_id, ...input } = args;
    return this.ops.historyWindow({ owner: family.context.owner, threadId: thread_id }, { before: 0, after: 0, excerpt_chars: LANE_EXCERPT_CHARS, ...input }, { cancel });
  }

  private observe({ thread_id: id, revision }: HistoryWindowResult): void {
    this.seen.set(id, Math.max(this.seen.get(id) ?? 0, revision));
  }

  // A window must agree with the revision saved in the family snapshot, even at the same tip and size.
  private async admit(family: BranchFamily, id: string, cancel: Cancel, s?: HistoryWindowResult, cut?: Map<string, number>) {
    const lane = family.items.find(i => i.threadId === id);
    if (!lane) return false;
    const { pathNodes: size, tipNodeId: tip, selectionRevision } = lane;
    const paths = cut ?? new Map(this.revisions);
    let guard: HistoryWindowResult | undefined;
    if (!paths.has(id)) {
      if (size && tip && !s?.items.some(i => i.selection?.ordinal === size - 1 && i.node_id === tip)) {
        const out = await this.history(family, { thread_id: id, ordinal: size - 1, expect_node_id: tip, excerpt_chars: 0 }, cancel);
        if (cancel.cancelled) return false;
        if (!out.ok) return expired(out.error) ? "changed" as const : out.error;
        guard = out.value;
      } else if (!cut && (!size || !tip)) return false;
    }
    if (cancel.cancelled || (!cut && (this.running || this.graphFamily.peek() !== family || !this.graphCurrent.peek()))) return false;
    let rev = paths.get(id);
    for (const w of [guard, s]) {
      if (!w) continue;
      this.observe(w);
      if (selectionRevision !== w.revision || (rev ?? w.revision) !== w.revision || this.seen.get(id) !== w.revision ||
          (size !== undefined && size !== w.total) ||
          (tip !== undefined && w.items.some(i => i.selection?.ordinal === w.total - 1 && i.node_id !== tip))) return "changed" as const;
      rev = w.revision;
    }
    if (rev !== undefined) paths.set(id, rev);
    if (!cut && s && !this.admitGraph(family, [s], false, paths)) return false;
    return true;
  }

  private async extend(s: HistoryWindowResult, family: BranchFamily, cancel: Cancel, fail: () => void) {
    const result = await this.admit(family, s.thread_id, cancel, s);
    if (result === true || cancel.cancelled || this.running || this.graphFamily.peek() !== family || !this.graphCurrent.peek()) return;
    if (result === "changed") void this.read(this.state.peek().threadId!);
    else fail();
  }

  want(need: LaneNeed): void {
    const key = needKey(need);
    const id = need.kind === "node" ? need.nodeId : this.lanes.nodeAt(need.threadId, need.start);
    if (!this.graphCurrent.peek() || !this.historyWindow() || this.lanes.node(id) || this.failed.has(key) || this.pending.has(key)) return;
    this.queued.set(key, need);
    if (this.queued.size > LANE_QUEUE_MAX) this.queued.delete(this.queued.keys().next().value!);
    this.drain();
  }

  private drain(): void {
    const family = this.graphFamily.peek();
    if (!family || !this.graphCurrent.peek() || this.running) return;
    while (this.pending.size < LANE_CONCURRENCY && this.queued.size) {
      const [key, need] = this.queued.entries().next().value!;
      this.queued.delete(key); this.pending.add(key);
      const cancel = this.laneCancel;
      const args = need.kind === "node" ? { node_id: need.nodeId } : need.split !== undefined ? { node_id: need.split, after: 1 } : { ordinal: need.start };
      void this.history(family, { thread_id: need.threadId, ...args }, cancel).then(async out => {
        if (cancel.cancelled) return;
        const fail = () => { this.failed.add(key); this.lanes.touch(); };
        if (out.ok) {
          await this.extend(out.value, family, cancel, fail);
        } else fail();
        if (!cancel.cancelled) { this.pending.delete(key); this.drain(); }
      });
    }
  }

  async open(key: string): Promise<void> {
    const admission = this.expansion(key);
    if (admission.kind !== "ready") return;
    const { family, id, from, to } = admission;
    const count = Math.min(LANE_PAGE, to - from + 1, LANE_OPENED_MAX - this.disclosedCount);
    const anchor = this.lanes.nodeAt(id, from - 1);
    const cancel = this.laneCancel;
    this.opening.value = new Set([key]); this.openFailed.value = new Set();
    const out = await this.history(family, { thread_id: id, ...(anchor ? { ordinal: from - 1, expect_node_id: anchor, after: count } : { ordinal: from, after: count - 1 }) }, cancel);
    if (cancel.cancelled || family !== this.graphFamily.peek() || !this.graphCurrent.peek()) return;
    const result = out.ok ? await this.admit(family, id, cancel, out.value) : false;
    if (cancel.cancelled || family !== this.graphFamily.peek() || !this.graphCurrent.peek()) return;
    batch(() => {
      this.opening.value = new Set();
      if (result !== true) { this.openFailed.value = new Set([key]); return; }
      const shown = this.disclosed.get(id) ?? new Set<number>();
      this.disclosed.set(id, shown);
      for (let o = from; o < from + count; o++) shown.add(o);
      this.lanes.touch();
    });
    if (result === "changed" && family.threadId) void this.read(family.threadId);
  }

  private async readCut(family: BranchFamily, target: BranchTarget | undefined, cancel: Cancel, stage: (out: HistoryWindowResult) => boolean) {
    const paths = new Map<string, number>();
    const busy: OpError = { kind: "busy", message: "Branch History staging does not fit the retained read budget" };
    for (const { item: { threadId, pathNodes }, start } of laneGraph(family).lanes) {
      const ordinals = new Set(this.disclosed.get(threadId));
      if (this.lanes.nodeAt(threadId, start) !== undefined) ordinals.add(start);
      const positions = [...ordinals].filter(o => pathNodes === undefined || o < pathNodes).sort((a, b) => a - b);
      if (positions.length || target?.threadId === threadId) {
        const result = await this.admit(family, threadId, cancel, undefined, paths);
        if (typeof result === "object") return { error: result };
        if (result !== true) return;
      }
      for (let i = 0; i < positions.length;) {
        const from = positions[i++]!;
        let to = from;
        while (positions[i] === to + 1 && to - from + 1 < LANE_PAGE) to = positions[i++]!;
        const out = await this.history(family, { thread_id: threadId, ordinal: from, after: to - from }, cancel);
        if (!out.ok) return expired(out.error) ? undefined : { error: out.error };
        if (await this.admit(family, threadId, cancel, out.value, paths) !== true) return;
        if (!stage(out.value)) return { error: busy };
      }
    }
    let point: number | undefined;
    if (target && family.items.some(i => i.threadId === target.threadId)) {
      const out = await this.history(family, { thread_id: target.threadId, node_id: target.nodeId }, cancel);
      if (cancel.cancelled) return;
      let selected: HistoryWindowResult;
      if (out.ok) {
        selected = out.value;
        if (selected.items[0]?.node_id !== target.nodeId) return;
        point = selected.revision;
      } else {
        const e = out.error;
        if (e.kind !== "owner" || !expired(e)) return { error: e };
        const { revision, total } = (e.details ?? {}) as Record<string, number>;
        if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(total) || revision! < 0 || total! < 0) return;
        selected = { thread_id: target.threadId, revision: revision!, total: total!, items: [] };
      }
      if (await this.admit(family, target.threadId, cancel, selected, paths) !== true) return;
      if (out.ok && !stage(selected)) return { error: busy };
    }
    if ([...paths].some(([id, revision]) => revision < (this.seen.get(id) ?? 0))) return;
    return { paths, point };
  }
  private currentView(): string | undefined { return this.view ? this.view() : this.state.peek().threadId; }

  leave(): void {
    this.admittedEntry = false;
    this.routeNode = undefined;
    ++this.familyGeneration;
    const flight = this.flight;
    this.flight = undefined;
    flight?.cancel.cancel();
    this.leaveGraph();
    batch(() => {
      this.familyKey.value = undefined;
      this.familyState.value = { threadId: undefined, loading: false, error: undefined };
      this.families.select(new Set());
    });
  }

  private leaveGraph(): void {
    ++this.projectionEpoch;
    this.projectionRetries = 0;
    const projection = this.projection.peek();
    this.projection.value = undefined;
    projection?.cancel();
    batch(() => {
      if (this.graphKey.peek()) {
        this.target.value = undefined;
        this.targetRevision.value = undefined;
      }
      this.graphKey.value = undefined;
      this.graphCuts.select(new Set());
      this.resetLanes();
      this.clearActions();
    });
  }

  /** One owner/Thread family flight, with one trailing dirty level. */
  async read(threadId: string): Promise<void> {
    const owner = this.owner();
    this.ownerChanged(owner);
    if (!owner) return;
    const key = JSON.stringify([owner, threadId]);
    if (this.familyKey.peek() !== key) {
      this.leave();
      batch(() => {
        this.families.select(new Set([key]));
        this.familyKey.value = key;
        this.familyState.value = { threadId, loading: true, error: undefined };
      });
    }
    if (this.graphShown && this.graphKey.peek() !== key) this.showGraph(key);
    if (this.flight) { this.flight.dirty = true; return this.flight.done; }
    const flight = { cancel: new Cancel(), dirty: false, done: Promise.resolve() };
    this.flight = flight;
    flight.done = this.runFamily(key, threadId, flight);
    return flight.done;
  }

  private async runFamily(key: string, threadId: string, flight: NonNullable<Branches["flight"]>): Promise<void> {
    try {
      do {
        flight.dirty = false;
        const out = await readWholeFamily(this.ops, this.ops.threadContext(threadId), flight.cancel, this.budget);
        if (this.flight !== flight) return;
        if (!out.ok) this.familyState.value = { threadId, loading: false, error: out.error };
        else {
          batch(() => {
            const accepted = this.families.set(key, out.family, retainedStringBytes(key) + retainedStringBytes(JSON.stringify(out.family)));
            this.familyState.value = { threadId, loading: false, error: accepted ? undefined : { kind: "busy", message: "Family does not fit the retained read budget" } };
            if (accepted && !this.admittedEntry) {
              this.admittedEntry = true;
              this.select(threadId, this.routeNode);
            }
            const target = this.target.peek();
            if (accepted && target && this.graphFamily.peek() && !this.currentPath(target.threadId)
              && ["ready", "previewing", "refused"].includes(this.rewind.peek().kind)) this.clearPreview();
          });
          if (this.graphShown && this.family.peek() === out.family) void this.projectFamily(out.family);
        }
      } while (this.flight === flight && flight.dirty);
    } finally { if (this.flight === flight) this.flight = undefined; }
  }

  private async projectFamily(family: BranchFamily): Promise<void> {
    if (!this.graphShown) return;
    const refused = () => { this.familyState.value = { ...this.familyState.peek(), error: { kind: "busy", message: "Branch graph does not fit the retained read budget" } }; };
    if (!this.historyWindow()) { batch(() => { if (!this.admitGraph(family, [], true, new Map())) refused(); }); return; }
    const prior = this.projection.peek();
    const cancel = new Cancel();
    batch(() => {
      this.projection.value = cancel;
      this.retireLaneReads();
    });
    prior?.cancel();
    const target = this.target.peek();
    const slices: LaneSlice[] = [];
    // Keep the candidate separate until both the lane positions and their family fit.
    let bytes = 128 + 64 * family.items.length;
    const hold = this.budget.reserve(bytes, () => {});
    const drop = () => { slices.length = 0; hold?.release(); };
    const off = cancel.add(drop);
    try {
      if (!hold) { refused(); return; }
      hold.pin();
      const cut = await this.readCut(family, target, cancel, ({ thread_id, items }) => {
        const slice = { thread_id, items: items.map(({ node_id, kind, excerpt, selection }) => ({ node_id, kind, excerpt, selection: selection && { ordinal: selection.ordinal } })) };
        bytes += retainedStringBytes(JSON.stringify(slice));
        if (!hold.resize(bytes)) return false;
        slices.push(slice);
        return true;
      });
      if (cancel.cancelled || this.family.peek() !== family) return;
      if (!cut) {
        const threadId = this.state.peek().threadId;
        if (threadId && this.projectionRetries++ < BRANCH_RESTARTS) void this.read(threadId);
        else this.familyState.value = { threadId, loading: false, error: { kind: "invalid_response", message: "Branch path changed during read" } };
        return;
      }
      if (cut.error) { this.familyState.value = { ...this.familyState.peek(), error: cut.error }; return; }
      if (target !== this.target.peek()) { void this.projectFamily(family); return; }
      this.projectionRetries = 0;
      batch(() => {
        hold.release();
        if (!this.admitGraph(family, slices, true, cut.paths)) { refused(); return; }
        if (target && cut.point === undefined) this.choose(undefined);
        else if (this.targetRevision.peek() !== cut.point) {
          this.targetRevision.value = cut.point;
          if (["ready", "previewing", "refused"].includes(this.rewind.peek().kind)) this.clearPreview();
        }
      });
    } finally {
      off(); drop();
      if (this.projection.peek() === cancel) { this.projection.value = undefined; this.drain(); }
    }
  }

  show(owner: string | undefined, threadId: string | undefined, graph: boolean, nodeId?: string): void {
    this.ownerChanged(owner);
    const graphChanged = graph !== this.graphShown;
    this.graphShown = graph;
    if (!owner || !threadId) { if (this.familyKey.peek()) this.leave(); return; }
    if (graphChanged && !graph) this.leaveGraph();
    if (this.familyKey.peek() !== JSON.stringify([owner, threadId])) void this.read(threadId);
    else if (graphChanged && graph) {
      this.showGraph(JSON.stringify([owner, threadId]));
      const family = this.family.peek();
      if (family) void this.projectFamily(family);
    }
    if (nodeId !== this.routeNode) {
      this.routeNode = nodeId;
      if (this.admittedEntry) this.select(threadId, nodeId);
    }
  }

  hint(threadId: string, ids?: readonly string[]): void {
    const state = this.state.peek();
    if (state.threadId !== threadId) return;
    // Core marks the child and both parents on a move. A not-yet-seen child
    // therefore still intersects a known family through its new parent.
    if (!ids || ids.some(id => id === threadId || state.family?.items.some(row => row.threadId === id || row.parentId === id))) void this.read(threadId);
  }

  private clearPreview(): void {
    const old = this.previewCancel;
    this.previewCancel = new Cancel();
    this.rewind.value = { kind: "idle" };
    old.cancel();
  }

  clearActions(): void {
    const previous = this.previewCancel;
    const marker = this.previewCancel = new Cancel();
    const generation = this.familyGeneration;
    previous.cancel();
    if (marker !== this.previewCancel || generation !== this.familyGeneration) return;
    batch(() => {
      this.rewind.value = { kind: "idle" };
      this.fork.value = { kind: "idle" };
    });
  }

  choose(next: BranchTarget | undefined): void {
    const cur = this.target.peek();
    if (next ? sameTarget(cur, next) : cur === undefined) return;
    batch(() => {
      this.targetRevision.value = next ? this.revisions?.get(next.threadId) : undefined;
      this.target.value = next ? { ...next } : undefined;
      this.clearActions();
    });
  }

  select(viewed: string | undefined, nodeId: string | undefined): void {
    if (!nodeId || !viewed) return this.choose(undefined);
    const family = this.family.peek();
    if (family?.threadId !== viewed) return;
    const items = family?.items ?? [];
    const ids = new Set(items.map(i => i.threadId));
    const parents = items.filter(i => i.parentId && ids.has(i.parentId) && i.divergence?.nodeId === nodeId).map(i => i.parentId!);
    this.choose({ threadId: parents.includes(viewed) ? viewed : parents[0] ?? viewed, nodeId });
  }

  private superseded({ threadId }: BranchTarget): boolean {
    return (this.seen.get(threadId) ?? 0) > (this.targetRevision.peek() ?? this.revisions?.get(threadId) ?? 0);
  }

  async previewRewind(target: BranchTarget): Promise<void> {
    const token = this.invocation(target);
    if (this.state.peek().error || this.superseded(target) || (this.graphFamily.peek() && !this.currentPath(target.threadId))) return;
    const previewOwner = { owner: token.owner };
    if (!this.visible(previewOwner, token)) return;
    const previous = this.previewCancel;
    const cancel = this.previewCancel = new Cancel();
    previous.cancel();
    if (cancel !== this.previewCancel || !this.visible(previewOwner, token)) { cancel.cancel(); return; }
    this.rewind.value = { kind: "previewing" };
    if (cancel !== this.previewCancel || !this.visible(previewOwner, token)) { cancel.cancel(); return; }
    const out = await this.ops.threadRewindPreview(this.ops.threadContext(target.threadId), { node_id: target.nodeId }, { cancel });
    if (cancel !== this.previewCancel || cancel.cancelled || !this.visible(previewOwner, token)) return;
    this.rewind.value = out.ok ? { kind: "ready", facts: readRewind(out.value), target } : { kind: "refused", error: out.error };
  }

  confirmRewind(text?: string): Promise<void> | undefined {
    const state = this.rewind.peek();
    if (state.kind !== "ready" && state.kind !== "failed" && state.kind !== "rewinding") return;
    return this.submit("rewind", state.target, text, state.facts);
  }

  forkAt(target: BranchTarget, text?: string): Promise<void> | undefined {
    return this.submit("fork", target, text);
  }

  private submit(kind: BranchKind, target: BranchTarget, text?: string, facts?: RewindFacts): Promise<void> | undefined {
    const token = this.invocation(target);
    if (!this.visible(token, token) || this.superseded(target) || this.state.peek().error || (this.graphFamily.peek() && !this.currentPath(target.threadId))) return;
    const draft = this.requestDraft(kind, target);
    const request = (text ?? draft).trim();
    const active = [...this.attempts.values()].find(a => a.kind === kind && a.running && a.state.kind === "branch_write" && sameTarget(target, a.target));
    if (active) return active.running;
    const attempt: BranchAttempt = {
      id: this.ops.localMutationKey(), kind, target: { ...target }, owner: token.owner, facts,
      state: { kind: "branch_write" },
    };
    this.attempts.set(attempt.id, attempt);
    return this.runOnce(attempt, () => this.write(attempt, token, false, { text: request, draft, consume: text === undefined || text === draft }));
  }

  heldActions() {
    this.recoveryRevision.value;
    const selected = this.target.value;
    return [...this.attempts.values()].flatMap(attempt => {
      const { id, kind, target, state } = attempt;
      if (state.kind !== "uncertain" && state.kind !== "ready" && state.kind !== "branch_not_sent") return [];
      const canWrite = !!attempt.owner && attempt.owner === this.owner();
      const followUp = state.kind === "ready" || (state.kind === "uncertain" && state.followUp);
      const notSent = state.kind === "branch_not_sent";
      const choice = state.kind === "ready" ? canWrite ? "send" as const : undefined
        : state.kind === "uncertain" && state.receipt ? "check" as const
        : canWrite && (followUp || sameTarget(selected, target)) ? "restart" as const : undefined;
      return [{ id, kind, target, destination: attempt.destination, destinationTitle: attempt.destinationTitle,
        text: this.requests.get(id) ?? "", running: !!attempt.running, followUp, notSent, choice }];
    });
  }

  recover(id: string, discard = false): Promise<void> | undefined {
    const attempt = this.attempts.get(id);
    const action = this.heldActions().find(row => row.id === id);
    if (!attempt || !action || attempt.running) return;
    if (discard) { this.retire(attempt); return; }
    if (!action.choice) return;
    if (action.choice === "check") return this.runOnce(attempt, () => this.check(attempt));
    const token = this.invocation(action.followUp ? undefined : attempt.target);
    return this.runOnce(attempt, () => this.write(attempt, token, action.followUp));
  }

  private retire(attempt: BranchAttempt): void {
    if (!this.attempts.delete(attempt.id)) return;
    batch(() => {
      this.retainRequest(attempt.id, "");
      this.recoveryRevision.value++;
    });
  }

  private async write(attempt: BranchAttempt, token: Invocation, followUp: boolean,
    fresh?: { text: string; draft: string; consume: boolean }): Promise<void> {
    const { id, kind, target, facts } = attempt;
    const canSend = () => this.attempts.has(id) && this.visible(attempt, token)
      && (!fresh || this.requestDraft(kind, target) === fresh.draft);
    let restoreProgress: (() => void) | undefined;
    if (!followUp && canSend()) {
      if (kind === "fork") {
        const prior = this.fork.peek();
        const progress: ForkState = { kind: "forking" };
        restoreProgress = () => { if (this.fork.peek() === progress) this.fork.value = prior; };
        this.fork.value = progress;
      } else if (facts) {
        const prior = this.rewind.peek();
        const progress: RewindState = { kind: "rewinding", target, facts };
        restoreProgress = () => { if (this.rewind.peek() === progress) this.rewind.value = prior; };
        this.rewind.value = progress;
      }
    }
    let dispatched = false;
    let receipt: string | undefined;
    const dispatch = { canSend, onSent: () => {
      dispatched = true;
      attempt.state = { kind: followUp ? "send_write" : "branch_write" };
      batch(() => {
        if (fresh) {
          this.retainRequest(id, fresh.text);
          if (fresh.consume) this.setRequestDraft(kind, target, "");
        }
        this.recoveryRevision.value++;
      });
    } };
    const announce = (operationId: string) => { receipt = operationId; };
    const destination = attempt.destination;
    const args = { thread_id: target.threadId, node_id: target.nodeId };
    const out = !canSend() ? { ok: false as const, error: { kind: "cancelled" as const, message: "Write cancelled before dispatch" } }
      : followUp ? await this.ops.messageSend({ thread_id: destination!, text: this.requests.get(id)! }, undefined, announce, dispatch)
      : kind === "fork" ? await this.ops.threadFork(args, undefined, announce, dispatch)
      : await this.ops.threadRewind(args, undefined, announce, dispatch);
    if (!this.attempts.has(id)) return;
    if (!dispatched) {
      restoreProgress?.();
      if (fresh) this.retire(attempt);
      if (!out.ok && out.error.kind !== "cancelled") this.showFailure(attempt, token, followUp, out.error);
      return;
    }
    this.finish(attempt, token, followUp, out, receipt);
  }

  private async check(attempt: BranchAttempt): Promise<void> {
    const state = attempt.state;
    if (state.kind !== "uncertain" || !state.receipt) return;
    const { receipt, followUp } = state;
    const { target, kind } = attempt;
    const token = this.invocation(followUp ? undefined : target);
    const out = followUp ? await this.ops.sendReceipt(receipt, attempt.destination!)
      : kind === "fork" ? await this.ops.forkReceipt(receipt)
      : await this.ops.rewindReceipt(receipt, { thread_id: target.threadId, node_id: target.nodeId });
    // A receipt read never takes ownership. Only terminal proof can advance the row.
    if (this.attempts.has(attempt.id) && token.owner === attempt.owner && this.owner() === attempt.owner
      && (out.ok || out.error.kind === "not_applied")) {
      this.finish(attempt, token, followUp, out, receipt);
    }
  }

  private finish(attempt: BranchAttempt, token: Invocation, followUp: boolean, out: Outcome<unknown>, receipt?: string): void {
    if (!out.ok) {
      if (!definiteRefusal(out.error)) attempt.state = { kind: "uncertain", followUp, receipt };
      else if (followUp) attempt.state = { kind: "ready" };
      else attempt.state = { kind: "branch_not_sent" };
      this.showFailure(attempt, token, followUp, out.error);
      return;
    }
    if (followUp) {
      this.retire(attempt);
      if (this.visible(attempt, token)) this.actionError.value = undefined;
      return;
    }
    const { kind, target } = attempt;
    let projection: ForkState | RewindState;
    if (kind === "fork") {
      const child = out.value as { thread_id: string; title: string };
      attempt.destination = child.thread_id;
      attempt.destinationTitle = child.title;
      projection = { kind: "done", threadId: child.thread_id, title: child.title };
    } else {
      attempt.destination = target.threadId;
      const title = (out.value as Record<string, unknown>).title;
      if (typeof title === "string") attempt.destinationTitle = title;
      projection = { kind: "done", facts: readRewind(out.value as Record<string, unknown>) };
    }
    if (this.requests.get(attempt.id)) attempt.state = { kind: "ready" };
    else this.retire(attempt);
    if (!this.visible(attempt, token)) return;
    this.actionError.value = undefined;
    if (!this.visible(attempt, token)) return;
    if ("threadId" in projection) this.fork.value = projection;
    else this.rewind.value = projection;
    if (this.visible(attempt, token)) void this.read(this.state.peek().threadId ?? target.threadId);
  }

  private showFailure(attempt: BranchAttempt, token: Invocation, followUp: boolean, error: OpError): void {
    if (!this.visible(attempt, token)) return;
    if (!followUp) {
      if (attempt.kind === "fork") this.fork.value = { kind: "failed", error };
      else if (attempt.facts) this.rewind.value = { kind: "failed", error, target: attempt.target, facts: attempt.facts };
    }
    if (this.visible(attempt, token)) this.actionError.value = error.message;
  }
}
export type MoveState =
  | { kind: "idle" }
  | { kind: "picking"; threadId: string; title?: string; parentId?: string }
  | { kind: "preview"; threadId: string; parent: string }
  | { kind: "moving"; threadId: string; parent: string }
  | { kind: "moved"; threadId: string; parent: string }
  | { kind: "refused"; threadId: string; parent: string; message: string };

export type TagAction = { kind: "idle" } | { kind: "running" } | { kind: "missing"; targets: readonly string[] } | { kind: "failed"; limit: boolean; message: string };

export interface TagDraft {
  id: number;
  action: TagAction;
  open: boolean;
  target: string | undefined;
  add: string[];
  remove: ReadonlySet<string>;
}

type SelectedThread = { title: string; archived: boolean };
type SelectionArchive = { kind: "pending" } | { kind: "error"; message: string } | { kind: "result"; verb: "archive" | "unarchive"; result: { archived?: string[]; unarchived?: string[]; already?: string[]; not_found?: string[] } };
type SelectionState = {
  session?: object;
  /** The open review's identity; closing and reopening the review makes a new one (Studio 640). */
  reviewing: object | undefined;
  descendants: boolean;
  selected: ReadonlyMap<string, SelectedThread>;
  archive?: SelectionArchive;
};

function emptySelection(): SelectionState {
  return { reviewing: undefined, descendants: true, selected: new Map() };
}

function subtractSubmitted(selected: SelectionState["selected"], submitted: SelectionState["selected"], ids: readonly string[]) {
  const next = new Map(selected);
  for (const id of ids) if (next.get(id) === submitted.get(id)) next.delete(id);
  return next;
}


export class ThreadActions {
  moveOpener: HTMLElement | null = null;
  tagOpener: HTMLElement | null = null;
  readonly move: Signal<MoveState> = signal({ kind: "idle" });
  readonly tagDraft: Signal<TagDraft> = signal({ id: 0, action: { kind: "idle" }, open: false, target: undefined, add: [], remove: new Set() });

  private readonly selectionState = signal(emptySelection());
  readonly selection: ReadonlySignal<SelectionState> = this.selectionState;
  readonly deletion = signal<{ threadId: string; rowKey?: string; opener: HTMLElement | null } | undefined>();
  constructor(private readonly ops: Operations, readonly scope: ThreadActionScope) {}

  run<T>(work: (ops: Operations) => Promise<T>, receive: (value: T) => void): Promise<void> {
    return this.scope.submit(() => work(this.ops), receive);
  }

  private selectionFor(session: object | undefined): SelectionState | undefined {
    const current = this.selectionState.peek();
    return session && current.session === session ? current : undefined;
  }

  private changeSelection(session: object | undefined, change: (current: SelectionState) => SelectionState): boolean {
    return this.scope.admit(() => {
      const current = this.selectionFor(session);
      if (!current) return false;
      this.selectionState.value = change(current);
      return true;
    }) ?? false;
  }

  startSelection(): boolean {
    return this.scope.admit(() => {
      if (this.selectionState.peek().session) return false;
      this.selectionState.value = { ...emptySelection(), session: {} };
      return true;
    }) ?? false;
  }

  closeSelection(session: object | undefined): boolean {
    return this.changeSelection(session, emptySelection);
  }

  toggleSelectedThread(session: object | undefined, id: string, title: string, archived: boolean): void {
    this.changeSelection(session, current => {
      const selected = new Map(current.selected);
      if (!selected.delete(id)) {
        if (selected.size >= DELETE_SET_LIMIT) return current;
        selected.set(id, { title, archived });
      }
      return { ...current, selected };
    });
  }

  toggleSelectionDescendants(session: object | undefined): void {
    this.changeSelection(session, current => ({ ...current, descendants: !current.descendants }));
  }

  reviewSelectedDelete(session: object | undefined, reviewing: boolean): void {
    this.changeSelection(session, current => ({ ...current, reviewing: reviewing && current.selected.size > 0 ? current.reviewing ?? {} : undefined }));
  }

  selectedDeleteIds(session: object | undefined): string[] {
    return this.scope.admit(() => {
      const current = this.selectionFor(session);
      return current?.reviewing ? [...current.selected.keys()] : [];
    }) ?? [];
  }

  /**
   * Marks the open review's delete as out (on the owner scope, so no selection or sheet change ends it) and returns
   * its settlement. Accepted, the deleted Threads leave the selection; only the opening that sent the delete stops
   * reviewing, and the selection ends once nothing is left.
   */
  captureSelectedDelete(session: object | undefined, ids: readonly string[]): ((accepted: boolean) => void) | undefined {
    return this.scope.admit(() => {
      const current = this.selectionFor(session);
      const opening = current?.reviewing;
      if (!current || !opening || current.selected.size !== ids.length || ids.some(id => !current.selected.has(id))) return;
      const end = this.scope.sendSetDelete();
      if (!end) return;
      const submitted = current.selected;
      return (accepted: boolean) => {
        end();
        if (accepted) this.changeSelection(session, state => {
          const selected = subtractSubmitted(state.selected, submitted, ids);
          return selected.size ? { ...state, selected, reviewing: state.reviewing === opening ? undefined : state.reviewing } : emptySelection();
        });
      };
    });
  }

  archive(verb: "archive" | "unarchive", ids: string[], session: object | undefined): Promise<void> {
    const start = this.selectionFor(session);
    if (!start || !ids.length || ids.some(id => !start.selected.has(id)) || start.archive?.kind === "pending") return Promise.resolve();
    const attempt = { kind: "pending" } as const;
    return this.run(ops => {
      this.selectionState.value = { ...start, archive: attempt };
      return verb === "archive" ? ops.threadArchive(ids, { descendants: start.descendants }) : ops.threadUnarchive(ids, { descendants: start.descendants });
    }, out => {
      const state = this.selection.peek();
      if (state.archive !== attempt) return;
      if (!out.ok) { this.selectionState.value = { ...state, archive: { kind: "error", message: out.error.message } }; return; }
      const confirmed = (verb === "archive" ? out.value.archived : out.value.unarchived) ?? [];
      const selected = subtractSubmitted(state.selected, start.selected, confirmed.filter(id => ids.includes(id)));
      this.selectionState.value = { ...state, selected, archive: { kind: "result", verb, result: out.value } };
    });
  }

  pickParent(threadId: string, title?: string, parentId?: string, opener: HTMLElement | null = null): void {
    this.moveOpener = opener;
    this.move.value = { kind: "picking", threadId, title, parentId };
  }

  previewMove(expected: Extract<MoveState, {kind: "picking"}>, parent: string): void {
    this.scope.admit(() => { if (this.move.peek() === expected) this.move.value = { kind: "preview", threadId: expected.threadId, parent }; });
  }

  cancelMove(expected: MoveState): void {
    this.scope.admit(() => { if (this.move.peek() === expected) { this.moveOpener = null; this.move.value = { kind: "idle" }; } });
  }

  /** `closed` receives a failure that arrives after the picker closed: closing hid the move, not stopped it (Studio 635). */
  async confirmMove(expected: MoveState, closed: (error: OpError) => void): Promise<void> {
    const m = this.move.peek();
    if (m !== expected || m.kind !== "preview") return;
    const attempt: MoveState = { kind: "moving", threadId: m.threadId, parent: m.parent };
    await this.run(ops => { this.move.value = attempt; return ops.threadSetParent(m.threadId, m.parent); }, out => {
      if (this.move.peek() !== attempt) {
        if (!out.ok) closed(out.error);
        return;
      }
      if (!out.ok) {
        this.move.value = { kind: "refused", threadId: m.threadId, parent: m.parent, message: out.error.message };
        return;
      }
      this.move.value = { kind: "moved", threadId: m.threadId, parent: m.parent };
    });
  }

  openTags(on: boolean, draftId: number): void {
    this.scope.admit(() => { const draft = this.tagDraft.peek(); if (draft.id === draftId) { if (!on) this.tagOpener = null; this.tagDraft.value = { ...draft, open: on }; } });
  }

  openTagsFor(threadId: string, opener: HTMLElement | null = null): void {
    this.tagOpener = opener;
    const draft = this.tagDraft.peek();
    if (draft.target === threadId) {
      this.tagDraft.value = { ...draft, open: true };
      return;
    }
    this.tagDraft.value = { id: draft.id + 1, action: { kind: "idle" }, open: true, target: threadId, add: [], remove: new Set() };
  }

  private editableTags(draftId: number): TagDraft | undefined {
    return this.scope.admit(() => {
      const draft = this.tagDraft.peek();
      return draft.id === draftId && draft.open && draft.action.kind !== "running" ? draft : undefined;
    });
  }

  addTag(raw: string, draftId: number): TagInvalid | undefined {
    const draft = this.editableTags(draftId);
    if (!draft) return;
    const checked = checkTag(raw);
    if (!checked.ok) return checked.invalid;
    if (draft.remove.has(checked.tag)) return "both";
    if (draft.add.includes(checked.tag)) return undefined;
    if (draft.add.length >= TAGS_PER_CALL) return "many";
    this.tagDraft.value = { ...draft, add: [...draft.add, checked.tag] };
    return undefined;
  }

  unaddTag(tag: string, draftId: number): void {
    const draft = this.editableTags(draftId);
    if (!draft) return;
    this.tagDraft.value = { ...draft, add: draft.add.filter((t) => t !== tag) };
  }

  toggleRemoveTag(tag: string, draftId: number): void {
    const draft = this.editableTags(draftId);
    if (!draft) return;
    const remove = new Set(draft.remove);
    if (!remove.delete(tag)) remove.add(tag);
    this.tagDraft.value = { ...draft, add: draft.add.filter((t) => t !== tag), remove };
  }

  /** A result belongs to the draft that sent it. `closed` receives its failure when that draft is no longer the open one
   *  (another Thread's draft, or closed); the same draft still keeps it for a reopen (Studio 635). */
  async applyTags(draftId: number, closed: (error: OpError) => void): Promise<void> {
    const draft = this.editableTags(draftId);
    const id = draft?.target;
    if (!draft || !id || (draft.add.length === 0 && draft.remove.size === 0)) return;
    const remove = [...draft.remove];
    await this.run(ops => {
      this.tagDraft.value = { ...draft, action: { kind: "running" } };
      return ops.threadTag({ thread_ids: [id], ...(draft.add.length > 0 && { add: draft.add }), ...(remove.length > 0 && { remove }) });
    }, out => {
      const current = this.tagDraft.peek();
      if (!out.ok && !(current.id === draft.id && current.open)) closed(out.error);
      if (current.id !== draft.id) return;
      if (!out.ok) {
        this.tagDraft.value = { ...current, action: { kind: "failed", limit: out.error.kind === "owner" && out.error.code === "input_limit", message: out.error.message } };
      } else {
        const missing = out.value.not_found;
        this.tagDraft.value = { ...current, add: [], remove: new Set(),
          action: missing.length ? { kind: "missing", targets: missing } : { kind: "idle" } };
      }
    });
  }
}
